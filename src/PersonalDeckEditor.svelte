<script lang="ts">
  import { onMount } from 'svelte';
  import { Bookmark, Layers2, Minus, Plus, Star } from '@lucide/svelte';
  import CollectionArt from './CollectionArt.svelte';
  import CollectionCardDetail from './CollectionCardDetail.svelte';
  import DeckCardPicker from './DeckCardPicker.svelte';
  import { cardArtCandidates } from './lib/card-details';
  import { openCardDetail } from './lib/card-detail-transition';
  import { localCardEffects } from './lib/personal-art';
  import { collectionQuantityLabel, type CollectionCard, type ScanCoverage } from './lib/collection-catalog';
  import { deckCounts, type DeckEdit, type PersonalDeck } from './lib/personal-decks';
  import type { CardEffectSection, Scan, PackDropRates } from './model';

  let { deck, collection, byId, saving, scan, coverage, dropRates, onEdit }: {
    deck: PersonalDeck; collection: CollectionCard[]; byId: Map<string, CollectionCard>; saving: boolean;
    scan: Scan | null; coverage: ScanCoverage; dropRates?: PackDropRates;
    onEdit: (edit: DeckEdit) => Promise<boolean>;
  } = $props();
  let missingOnly = $state(false);
  let detail = $state.raw<{ card: CollectionCard; trigger: HTMLButtonElement }>();
  let effects = $state.raw<Record<string, CardEffectSection[]>>({});
  onMount(() => {
    let current = true;
    void localCardEffects().then(value => { if (current) effects = value; }).catch(() => {});
    return () => { current = false; };
  });

  const counts = $derived(deckCounts(deck.cards));
  const quantities = $derived(new Map(deck.cards.map(card => [card.id, card.count])));
  const candidates = $derived(new Set(deck.candidates));
  const shortages = $derived.by(() => {
    const known = new Map<string, number>();
    for (const entry of deck.cards) {
      const owned = byId.get(entry.id)?.quantity;
      if (owned != null && owned < entry.count) known.set(entry.id, entry.count - owned);
    }
    return known;
  });
  const filterMissing = $derived(missingOnly && coverage !== 'none');
  const displayed = $derived(filterMissing ? deck.cards.filter(card => shortages.has(card.id)) : deck.cards);
  const groups = $derived([
    { label: '메인 덱', count: counts.main, limit: 50, entries: displayed.filter(card => !card.egg) },
    { label: '디지타마', count: counts.eggs, limit: 5, entries: displayed.filter(card => card.egg) }
  ].filter(group => !filterMissing || group.entries.length));

  function inspect(card: CollectionCard, button: HTMLButtonElement) {
    openCardDetail(button, trigger => detail = { card, trigger });
  }

  function canAdd(egg: boolean) {
    return !saving && (egg ? counts.eggs < 5 : counts.main < 50);
  }

  function changeQuantity(id: string, egg: boolean, delta: 1 | -1) {
    return onEdit({ type: 'quantity', cardId: id, egg, delta });
  }
</script>

{#snippet quantityControl(id: string, egg: boolean)}
  {@const label = byId.get(id)?.name ?? id}
  {@const count = quantities.get(id) ?? 0}
  <span class="stepper">
    {#if count}
      <button class="icon-button" disabled={saving} aria-label={label + ' 한 장 빼기'} title="한 장 빼기"
        onclick={() => changeQuantity(id, egg, -1)}><Minus size={14} /></button>
      <b aria-label={'편성 ' + count + '장'}>{count}</b>
    {/if}
    <button class="icon-button add" disabled={!canAdd(egg)} aria-label={label + ' 한 장 담기'} title="한 장 담기"
      onclick={() => changeQuantity(id, egg, 1)}><Plus size={14} /></button>
  </span>
{/snippet}

{#snippet candidateButton(id: string)}
  {@const kept = candidates.has(id)}
  <button class="icon-button" aria-pressed={kept} disabled={saving} aria-label={(byId.get(id)?.name ?? id) + ' 후보 카드'}
    title={kept ? '후보에서 빼기' : '후보에 보관'} onclick={() => onEdit({ type: 'candidate', cardId: id, keep: !kept })}>
    <Bookmark size={14} fill={kept ? 'currentColor' : 'none'} />
  </button>
{/snippet}

{#snippet cardInfo(id: string)}
  {@const card = byId.get(id)}
  <button class="card-info" disabled={!card} aria-label={(card?.name ?? id) + ' 상세 보기'} onclick={e => card && inspect(card, e.currentTarget)}>
    <span class="thumb" aria-hidden="true"><CollectionArt images={cardArtCandidates(id, null, card?.image)} alt="">
      {#snippet empty()}<Layers2 size={14} />{/snippet}
    </CollectionArt></span>
    <span class="identity">
      <strong>{card?.name ?? id}</strong>
      <small>{id}
        {#if shortages.has(id)}<span class="missing"> · {shortages.get(id)}장 부족</span>
        {:else if card?.quantity == null && coverage !== 'none'} · 보유 미확인{/if}
      </small>
    </span>
  </button>
{/snippet}

<div class="columns">
  <DeckCardPicker {collection} {effects} {inspect} hasHoldings={coverage !== 'none'} canAdd={card => canAdd(card.type === 'Digi-Egg')}
    add={card => changeQuantity(card.id, card.type === 'Digi-Egg', 1)}>
    {#snippet controls(card: CollectionCard)}
      {@render candidateButton(card.id)}
      {@render quantityControl(card.id, card.type === 'Digi-Egg')}
    {/snippet}
  </DeckCardPicker>
  <section class="composition" aria-labelledby="deck-composition-title">
    <div class="section-head"><h3 id="deck-composition-title">덱 구성</h3>
      {#if coverage !== 'none'}
        <button class="button outline shortage-filter" aria-pressed={missingOnly} onclick={() => missingOnly = !missingOnly}>
          부족한 카드만 · {shortages.size}종
        </button>
      {/if}
    </div>
    {#each groups as group (group.label)}
      <div class="group-head"><h4>{group.label}</h4><span><b>{group.count}</b> / {group.limit}장</span></div>
      {#if group.entries.length}
        <ul class="entries">
          {#each group.entries as entry (entry.id)}
            <li>
              {@render cardInfo(entry.id)}
              <button class="icon-button" disabled={saving} aria-pressed={deck.coverId === entry.id}
                aria-label={(byId.get(entry.id)?.name ?? entry.id) + ' 대표 카드'} title={deck.coverId === entry.id ? '자동 대표 카드로 전환' : '대표 카드로 지정'}
                onclick={() => onEdit({ type: 'cover', cardId: deck.coverId === entry.id ? undefined : entry.id })}>
                <Star size={14} fill={deck.coverId === entry.id ? 'currentColor' : 'none'} />
              </button>
              {@render quantityControl(entry.id, entry.egg)}
            </li>
          {/each}
        </ul>
      {:else}
        <p class="group-empty">{group.label === '메인 덱' ? '카드 목록에서 메인 덱에 넣을 카드를 선택하세요.' : '담은 디지타마가 없습니다.'}</p>
      {/if}
    {:else}
      <p class="group-empty">부족이 확인된 카드가 없습니다.</p>
    {/each}
    {#if candidates.size && !filterMissing}
      <div class="group-head"><h4>후보 카드</h4><span>{candidates.size}종</span></div>
      <ul class="entries">
        {#each [...candidates] as id (id)}
          <li>
            {@render cardInfo(id)}
            {@render candidateButton(id)}
            {#if byId.has(id)}{@render quantityControl(id, byId.get(id)?.type === 'Digi-Egg')}{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

{#if detail}
  <CollectionCardDetail card={detail.card} trigger={detail.trigger} {scan} {dropRates} gameEffects={effects[detail.card.id]}
    quantity={coverage !== 'none' ? collectionQuantityLabel(detail.card.quantity, coverage) : undefined}
    onClose={() => detail = undefined} />
{/if}

<style>
  .columns { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, .85fr); }
  .composition { min-width: 0; padding: 14px var(--deck-inset); }
  .section-head, .group-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
  .section-head { min-height: 30px; margin-bottom: 8px; }
  h3, h4 { margin: 0; }
  h3 { font-size: 15px; }
  h4 { font-size: 13px; }
  .group-head { padding: 6px 0; border-bottom: 1px solid var(--border); }
  .group-head:not(:first-of-type) { margin-top: 10px; }
  .group-head span, small, .group-empty { font-size: 12px; color: var(--muted); }
  .group-head b { color: var(--accent); }
  .group-head span, .stepper { font-variant-numeric: tabular-nums; }
  .group-empty { padding: 8px 0; line-height: 1.5; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 4px; align-items: center; padding: 4px 0; min-width: 0; }
  li + li { border-top: 1px solid var(--subtle-border); }
  .card-info { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; border: 0; border-radius: 4px; padding: 0; text-align: start; background: transparent; }
  .card-info:hover:enabled strong { text-decoration: underline; }
  .thumb { width: 24px; flex: none; border-radius: 3px; }
  .identity { display: grid; gap: 1px; min-width: 0; overflow-wrap: anywhere; }
  .identity strong { font-size: 13px; }
  .identity small { font-size: 11px; }
  .missing { color: var(--warning-ink); }
  .stepper { display: inline-flex; align-items: center; gap: 2px; }
  .stepper b { min-width: 2ch; text-align: center; font-size: 12px; }
  .icon-button { width: 26px; min-height: 28px; }
  .icon-button:disabled { opacity: .45; }
  .add, .icon-button[aria-pressed="true"], .shortage-filter[aria-pressed="true"] { background: var(--wash); color: var(--accent); }
  .shortage-filter { min-height: 28px; padding-inline: 8px; font-size: 11px; }
  @container workspace (max-width: 720px) {
    .columns { grid-template-columns: minmax(0, 1fr); }
  }
</style>
