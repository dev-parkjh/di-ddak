<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ChevronLeft, ChevronRight, CornerDownLeft, Grid2X2, LayoutList, Layers2, Search } from '@lucide/svelte';
  import CollectionArt from './CollectionArt.svelte';
  import Select from './Select.svelte';
  import { cardArtCandidates } from './lib/card-details';
  import { COLOR_LABELS, TYPE_LABELS, buildCollectionSearch, emptyCollectionFilters, filterCollection, type CollectionCard } from './lib/collection-catalog';
  import type { CardEffectSection, Color } from './model';

  let { collection, effects, hasHoldings, controls, inspect, add, canAdd }: {
    collection: CollectionCard[]; effects: Record<string, CardEffectSection[]>;
    hasHoldings: boolean;
    controls: Snippet<[CollectionCard]>; inspect: (card: CollectionCard, button: HTMLButtonElement) => void;
    add: (card: CollectionCard) => Promise<boolean>; canAdd: (card: CollectionCard) => boolean;
  } = $props();
  const types = [{ value: '', label: '모든 종류' }, ...Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }))];
  const palette = Object.keys(COLOR_LABELS) as Color[];
  let colors = $state<Color[]>([]);
  let query = $state('');
  let type = $state('');
  let level = $state('');
  let ownedOnly = $state(false);
  const levels = $derived([{ value: '', label: '모든 레벨' },
    ...[...new Set(collection.flatMap(card => card.level == null ? [] : [card.level]))].sort((a, b) => a - b)
      .map(value => ({ value: String(value), label: 'Lv.' + value }))]);
  let page = $state(0);
  let grid = $state(true);
  const pageSize = 12;
  const search = $derived(buildCollectionSearch(collection, effects));
  const pool = $derived(ownedOnly && hasHoldings ? collection.filter(card => (card.quantity ?? 0) > 0) : collection);
  const results = $derived(filterCollection(pool, { ...emptyCollectionFilters(), query, colors, type: type ? [type] : [], level: level ? [level] : [] },
    'relevance', query.trim() ? search : undefined));
  const pages = $derived(Math.ceil(results.length / pageSize));
  const current = $derived(Math.max(0, Math.min(page, pages - 1)));
  const visible = $derived(results.slice(current * pageSize, (current + 1) * pageSize));
  const quickCard = $derived.by(() => {
    const text = query.trim().toLowerCase();
    if (!text) return;
    if (results.length === 1) return results[0];
    const exact = results.filter(card => [card.id, card.name, card.englishName].some(value => value.toLowerCase() === text));
    return exact.length === 1 ? exact[0] : undefined;
  });
  let input = $state<HTMLInputElement>();
  async function quickAdd() {
    if (quickCard && canAdd(quickCard) && await add(quickCard)) {
      input?.focus();
      input?.select();
    }
  }
</script>

<section class="catalog" aria-labelledby="deck-catalog-title">
  <div class="catalog-head"><h3 id="deck-catalog-title">카드 담기 <small>{results.length}종</small></h3>
    <div class="view-toggle" role="group" aria-label="검색 결과 보기">
      <button class="icon-button" aria-label="이미지 보기" aria-pressed={grid} onclick={() => grid = true}><Grid2X2 size={15} /></button>
      <button class="icon-button" aria-label="목록 보기" aria-pressed={!grid} onclick={() => grid = false}><LayoutList size={15} /></button>
    </div>
  </div>
  <div class="filters">
    <label class="search"><Search size={15} aria-hidden="true" />
      <input type="search" aria-label="카드 검색" placeholder="이름, 번호, 효과 검색" bind:this={input}
        bind:value={() => query, value => { query = value; page = 0; }}
        onkeydown={e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void quickAdd(); } }} />
    </label>
    {#if quickCard}
      <button class="button outline" disabled={!canAdd(quickCard)} onclick={quickAdd} title={quickCard.name + ' 한 장 담기 (Enter)'}>
        <CornerDownLeft size={13} /> 빠른 추가
      </button>
    {/if}
    <Select label="카드 종류" options={types} bind:value={() => type, value => { type = value; page = 0; }} />
    <Select label="카드 레벨" options={levels} bind:value={() => level, value => { level = value; page = 0; }} />
  </div>
  <div class="colors" role="group" aria-label="카드 색상">
    <button aria-pressed={!colors.length} onclick={() => { colors = []; page = 0; }}>전체</button>
    {#each palette as color}
      <button aria-pressed={colors.includes(color)} onclick={() => {
        colors = colors.includes(color) ? colors.filter(value => value !== color) : [...colors, color]; page = 0;
      }}><span class="color-dot" data-color={color}></span>{COLOR_LABELS[color]}</button>
    {/each}
  </div>
  {#if hasHoldings}
    <label class="owned-filter"><input type="checkbox" bind:checked={() => ownedOnly, value => { ownedOnly = value; page = 0; }} /> 보유 카드만</label>
  {/if}
  <ul class="matches" class:grid>
    {#each visible as card (card.id)}
      <li>
        <button class="inspect" aria-label={card.name + ' 상세 보기'} onclick={e => inspect(card, e.currentTarget)}>
          <span class="art">
            <CollectionArt images={cardArtCandidates(card.id, null, card.image)} alt="">
              {#snippet empty()}<Layers2 size={16} />{/snippet}
            </CollectionArt>
          </span>
          <span class="caption"><strong>{card.name}</strong><small>{card.id}{card.quantity !== null ? ' · 보유 ' + card.quantity + '장' : ''}</small></span>
        </button>
        <div class="card-controls">{@render controls(card)}</div>
      </li>
    {/each}
  </ul>
  {#if !results.length}<p class="count">조건에 맞는 카드가 없습니다.</p>{/if}
  {#if pages > 1}
    <nav aria-label="카드 검색 결과 페이지">
      <button class="icon-button" disabled={!current} aria-label="이전 페이지" onclick={() => page = current - 1}><ChevronLeft size={16} /></button>
      <span>{current + 1} / {pages}</span>
      <button class="icon-button" disabled={current >= pages - 1} aria-label="다음 페이지" onclick={() => page = current + 1}><ChevronRight size={16} /></button>
    </nav>
  {/if}
</section>

<style>
  .catalog { min-width: 0; padding: 14px var(--deck-inset); border-inline-end: 1px solid var(--section-divider); }
  .catalog-head, .filters, .colors, .view-toggle, nav, .card-controls { display: flex; align-items: center; gap: 6px; }
  .catalog-head { justify-content: space-between; margin-bottom: 8px; }
  h3 { margin: 0; font-size: 15px; }
  .filters, .colors { flex-wrap: wrap; }
  .filters .search { min-width: min(100%, 145px); border-color: var(--border); }
  .filters .button { min-height: 32px; }
  .colors { gap: 4px; margin-top: 8px; }
  .colors button { display: inline-flex; align-items: center; gap: 4px; min-height: 26px; padding-inline: 6px; border: 1px solid var(--panel-border); border-radius: 5px; background: var(--control-surface); font-size: 11px; }
  button[aria-pressed="true"] { background: var(--wash); color: var(--accent); }
  .colors button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); }
  .icon-button { width: 30px; min-height: 30px; }
  button:disabled { opacity: .5; }
  .count, small, nav { font-size: 11px; color: var(--muted); }
  .count { margin: 10px 0 6px; }
  .owned-filter { display: inline-flex; align-items: center; gap: 4px; margin-top: 8px; font-size: 12px; }
  .owned-filter input { margin: 0; accent-color: var(--accent); }
  .matches { list-style: none; margin: 10px 0 0; padding: 0; }
  .matches li { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 4px 0; border-bottom: 1px solid var(--subtle-border); }
  .inspect { display: flex; align-items: center; flex: 1; min-width: 0; gap: 8px; padding: 0; text-align: left; border: 0; border-radius: 4px; background: transparent; }
  .inspect:hover strong { text-decoration: underline; }
  .art { width: 28px; flex: none; border-radius: 4px; }
  .caption { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
  strong { font-size: 12px; line-height: 1.35; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 108px), 1fr)); gap: 12px 8px; }
  .grid li { display: flex; flex-direction: column; align-items: stretch; justify-content: space-between; gap: 4px; }
  .grid .inspect { display: grid; align-content: start; align-items: start; gap: 5px; }
  .grid .art { width: 100%; }
  .grid .card-controls { justify-content: space-between; }
  nav { justify-content: center; gap: 8px; margin-top: 8px; }
  @container workspace (max-width: 720px) {
    .catalog { border-inline-end: 0; border-bottom: 1px solid var(--section-divider); }
  }
</style>
