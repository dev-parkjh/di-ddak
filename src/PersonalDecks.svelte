<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { ArrowLeft, ChevronRight, Copy, FolderOpen, Layers2, Pencil, Plus, Trash2 } from '@lucide/svelte';
  import CollectionArt from './CollectionArt.svelte';
  import PersonalDeckEditor from './PersonalDeckEditor.svelte';
  import { workspaceViewportBounds } from './lib/workspace-viewport';
  import DeckDistributionChart from './components/DeckDistributionChart.svelte';
  import { cardArtCandidates } from './lib/card-details';
  import type { CollectionCard, ScanCoverage } from './lib/collection-catalog';
  import type { Scan, PackDropRates } from './model';
  import { deckCounts, newDeckId, personalDeckLibrary, type DeckChange, type PersonalDeck } from './lib/personal-decks';

  let { collection, scrollViewport, initialDeckId, coverage, scan, dropRates }: {
    collection: CollectionCard[]; scrollViewport?: HTMLElement; initialDeckId: string;
    coverage: ScanCoverage; scan: Scan | null; dropRates?: PackDropRates;
  } = $props();
  const byId = $derived(new Map(collection.map(card => [card.id, card])));
  const date = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
  let decks = $state.raw<PersonalDeck[]>([]);
  let selectedId = $state(untrack(() => initialDeckId));
  const selected = $derived(decks.find(deck => deck.id === selectedId));
  const previews = $derived(decks.map(deck => {
    const lines = deck.cards.map(({ id, count, egg }) => ({
      card: byId.get(id) ?? { id, level: null, type: '', colors: [] },
      need: count, egg
    }));
    // Use the highest-level main card as the cover. Ties keep deck insertion order.
    const main = lines.filter(line => !line.egg);
    const cover = lines.find(line => line.card.id === deck.coverId)?.card ?? (main.length ? main.reduce((best, line) =>
      (line.card.level ?? -1) > (best.card.level ?? -1) ? line : best).card : lines[0]?.card);
    return { deck, counts: deckCounts(deck.cards), cover, chart: { id: deck.id, lines } };
  }));
  let loaded = $state(false);
  const selectedCover = $derived(previews.find(preview => preview.deck.id === selectedId)?.cover);
  let movingDeck = $state('');
  let transition: ViewTransition | undefined;
  let listScrollTop = 0;
  let saving = $state(false);
  let error = $state('');
  let heading = $state<HTMLHeadingElement>();
  let panel = $state<HTMLElement>();
  let dialog: HTMLDialogElement;
  let nameInput = $state<HTMLInputElement>();
  let action = $state<'create' | 'rename' | 'duplicate' | 'delete'>('create');
  let target = $state.raw<PersonalDeck>();
  let name = $state('');
  let dialogError = $state('');
  let revision = 0;

  async function reload() {
    if (saving) return;
    const request = ++revision;
    try {
      const stored = await personalDeckLibrary();
      if (request !== revision) return;
      decks = stored;
      loaded = true;
      error = '';
    } catch {
      if (request === revision) error = '덱 목록을 불러오지 못했습니다. 기기의 저장 공간과 권한을 확인해 주세요.';
    }
  }
  onMount(() => {
    void reload();
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  });

  onDestroy(() => transition?.skipTransition());

  async function selectDeck(id: string, returnToId?: string) {
    const changed = id !== selectedId;
    selectedId = id;
    await tick();
    const row = returnToId && document.getElementById('personal-deck-row-' + returnToId);
    if (changed && scrollViewport && panel) {
      if (row) scrollViewport.scrollTop = listScrollTop;
      else {
        const offset = panel.getBoundingClientRect().top - workspaceViewportBounds(scrollViewport).top;
        if (offset < 0) scrollViewport.scrollBy(0, offset);
      }
    }
    (row || heading)?.focus({ preventScroll: true });
  }

  async function navigateDeck(id: string) {
    if (transition) {
      transition.skipTransition();
      await transition.finished.catch(() => {});
    }
    if (id === selectedId) return;
    const previous = selectedId;
    if (id) listScrollTop = scrollViewport?.scrollTop ?? 0;
    const update = () => selectDeck(id, id ? undefined : previous);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
    if (!document.startViewTransition) {
      await update();
      heading?.closest('.library')?.animate?.([
        { opacity: 0.6, transform: 'translateY(' + (id ? 6 : -6) + 'px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ], { duration: 160, easing: 'ease-out' });
      return;
    }
    movingDeck = id || previous;
    await tick();
    const current = document.startViewTransition(update);
    transition = current;
    void current.ready.catch(() => {});
    try {
      await current.finished;
    } finally {
      if (transition === current) {
        transition = undefined;
        movingDeck = '';
      }
    }
  }

  async function save(change: DeckChange) {
    if (saving) return false;
    saving = true;
    revision++;
    error = dialogError = '';
    try {
      decks = await personalDeckLibrary(change);
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '덱을 저장하지 못했습니다. 다시 시도해 주세요.';
      if (dialog?.open) dialogError = message;
      else error = message;
      return false;
    } finally {
      saving = false;
    }
  }

  async function promptAction(next: typeof action, deck?: PersonalDeck) {
    action = next;
    target = deck;
    name = next === 'duplicate' ? (deck?.name ?? '').slice(0, 76) + ' 복사본' : deck?.name ?? '';
    dialogError = '';
    await tick();
    dialog.showModal();
    if (next !== 'delete') { nameInput?.focus(); nameInput?.select(); }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    let change: DeckChange;
    let nextId = selectedId;
    if (action === 'create') {
      nextId = newDeckId();
      change = { type: 'create', id: nextId, name };
    } else {
      if (!target) return;
      if (action === 'duplicate') {
        nextId = newDeckId();
        change = { type: 'duplicate', id: target.id, newId: nextId, name };
      } else if (action === 'delete') {
        nextId = '';
        change = { type: 'delete', id: target.id };
      } else change = { type: 'rename', id: target.id, name };
    }
    if (!await save(change)) return;
    dialog?.close();
    await selectDeck(nextId);
  }
</script>

{#snippet thumbnail(id: string)}
  <CollectionArt images={cardArtCandidates(id, null, byId.get(id)?.image)} alt={byId.get(id)?.name ?? id}>
    {#snippet empty()}<Layers2 size={20} aria-hidden="true" />{/snippet}
  </CollectionArt>
{/snippet}

{#snippet listActions()}
  <div class="actions list-actions">
    <button class="button primary" disabled={!loaded} onclick={() => promptAction('create')}><Plus size={14} /> 신규작성</button>
    <button class="button outline" type="button" disabled><FolderOpen size={14} /> 불러오기</button>
  </div>
{/snippet}

{#if error}
  <div class="notice warning error" role="alert">{error}<button class="text-button" onclick={reload}>다시 불러오기</button></div>
{/if}
<div class="workspace-card-panel">
  {#if selected}
    <section class="panel library" bind:this={panel}
      data-deck-motion={movingDeck ? 'open' : undefined} aria-labelledby="personal-deck-title">
      <div class="toolbar editor-head">
        <div class="editor-title">
          <button class="button outline" onclick={() => navigateDeck('')}><ArrowLeft size={14} /> 덱 목록</button>
          <span class="cover editor-cover" class:moving-cover={movingDeck === selected.id} aria-hidden="true">
            {#if selectedCover}{@render thumbnail(selectedCover.id)}{:else}<Layers2 size={17} />{/if}
          </span>
          <h2 bind:this={heading} class:moving-name={movingDeck === selected.id} tabindex="-1" id="personal-deck-title">{selected.name}</h2>
        </div>
        <div class="actions">
          <button class="button outline" disabled={saving} onclick={() => promptAction('rename', selected)}><Pencil size={14} /> 이름 변경</button>
          <button class="button outline" disabled={saving} onclick={() => promptAction('duplicate', selected)}><Copy size={14} /> 복제</button>
          <button class="icon-button" disabled={saving} aria-label="덱 삭제" title="덱 삭제" onclick={() => promptAction('delete', selected)}><Trash2 size={16} /></button>
        </div>
      </div>
      {#key selected.id}
        <PersonalDeckEditor deck={selected} {collection} {byId} {saving} {scan} {coverage} {dropRates}
          onEdit={edit => save({ ...edit, id: selectedId })} />
      {/key}
    </section>
  {:else}
    <section class="panel library" bind:this={panel}
      data-deck-motion={movingDeck ? 'back' : undefined} aria-labelledby="personal-deck-list">
      {#if !loaded || decks.length}
        <div class="toolbar">
          <h2 id="personal-deck-list" tabindex="-1" bind:this={heading}>덱 목록 {#if loaded}<span>{decks.length}</span>{/if}</h2>
          {@render listActions()}
        </div>
      {/if}
      {#if !loaded}
        {#if !error}<p class="loading" role="status">덱 목록을 불러오는 중…</p>{/if}
      {:else if !decks.length}
        <div class="empty-library">
          <div class="card-fan" aria-hidden="true">
            {#each ['ST2-08', 'ST1-09', 'ST3-08'] as id}
              <div class="fan-card">{@render thumbnail(id)}</div>
            {/each}
          </div>
          <h2 id="personal-deck-list" tabindex="-1" bind:this={heading}>첫 덱을 만들어 보세요</h2>
          {@render listActions()}
        </div>
      {:else}
        <ul class="decks">
          {#each previews as { deck, counts, cover, chart } (deck.id)}
            <li class="deck-preview">
              <button class="deck-row" id={'personal-deck-row-' + deck.id} aria-label={deck.name + ' 덱 편집'} onclick={() => navigateDeck(deck.id)}>
                <span class="cover" class:moving-cover={movingDeck === deck.id}>{#if cover}{@render thumbnail(cover.id)}{:else}<Layers2 size={23} aria-hidden="true" />{/if}</span>
                <span class="deck-label">
                  <span class="deck-name"><strong class:moving-name={movingDeck === deck.id}>{deck.name}</strong><ChevronRight size={14} aria-hidden="true" /></span>
                  <small>메인 {counts.main}/50장 · 디지타마 {counts.eggs}/5장</small>
                  <small class="updated">{date.format(deck.updatedAt)} 수정</small>
                </span>
              </button>
              <div class="distribution" role="group" aria-label={deck.name + ' 메인 덱 분포'}>
                <DeckDistributionChart deck={chart} showEmptyAxis />
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>

<dialog class="review-dialog reset-scan-dialog" bind:this={dialog} aria-labelledby="deck-action-title"
  oncancel={(event) => { if (saving) event.preventDefault(); }}>
  <header class="review-dialog-header">
    <h2 id="deck-action-title">{{ create: '신규작성', duplicate: '덱 복제', rename: '덱 이름 변경', delete: '덱을 삭제할까요?' }[action]}</h2>
  </header>
  <form class="reset-scan-content" onsubmit={submit}>
    {#if action === 'delete'}
      <p>‘{target?.name}’ 덱과 이 덱의 구성을 삭제합니다. 삭제한 덱은 복구할 수 없습니다.</p>
    {:else}
      <label class="name-field">덱 이름<input bind:this={nameInput} bind:value={name} maxlength="80" required placeholder="예: 워그레이몬 덱" /></label>
    {/if}
    {#if dialogError}<p class="error" role="alert">{dialogError}</p>{/if}
    <div class="reset-scan-actions">
      <button type="button" class="button outline" disabled={saving} onclick={() => dialog.close()}>취소</button>
      <button class="button" class:primary={action !== 'delete'} class:destructive={action === 'delete'} disabled={saving || (action !== 'delete' && !name.trim())}>
        {{ create: '만들기', rename: '저장', duplicate: '복제', delete: '삭제' }[action]}
      </button>
    </div>
  </form>
</dialog>

<style>
  .library { --deck-inset: var(--workspace-toolbar-inset); }
  .toolbar, .actions, .editor-title { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .toolbar { justify-content: space-between; padding: 14px var(--deck-inset) 8px; }
  .editor-head { padding-bottom: 12px; border-bottom: 1px solid var(--section-divider); }
  .editor-title { gap: 10px; min-width: 0; }
  .toolbar .button, .toolbar .icon-button, .list-actions .button { min-height: 32px; }
  .toolbar .icon-button { width: 32px; }
  .toolbar h2 { font-size: 15px; overflow-wrap: anywhere; }
  h2 span { margin-left: 4px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .loading { margin: 0 var(--deck-inset); padding: 10px 0 14px; border-top: 1px solid var(--section-divider); color: var(--muted); font-size: 12px; }
  .empty-library { display: grid; justify-items: center; gap: 12px; padding: clamp(80px, 12cqi, 144px) var(--deck-inset); }
  .empty-library h2 { margin: 0; font-size: 16px; }
  .card-fan { display: grid; place-items: center; width: 132px; height: 96px; isolation: isolate; }
  .fan-card { grid-area: 1 / 1; width: 58px; border-radius: 4px; overflow: clip; }
  .fan-card:first-child { transform: translate(-25px, 3px) rotate(-16deg); }
  .fan-card:last-child { transform: translate(25px, 3px) rotate(16deg); }
  .fan-card:nth-child(2) { z-index: 1; }
  .decks { list-style: none; margin: 0; padding: 0 calc(var(--deck-inset) - 10px) 8px; }
  .deck-preview {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(165px, 220px); gap: 16px; align-items: center;
    padding: 10px; position: relative; isolation: isolate; border-radius: 8px;
  }
  .deck-preview + .deck-preview { margin-top: 4px; }
  .deck-preview + .deck-preview::before {
    content: ''; position: absolute; inset: -2px 10px auto; border-top: 1px solid var(--section-divider);
  }
  .deck-preview:has(.deck-row:hover) { background: light-dark(var(--wash), #3a3a3a); }
  .deck-row { display: flex; align-items: flex-start; gap: 14px; min-width: 0; padding: 0; border: 0; background: transparent; text-align: start; }
  .deck-row::after { content: ''; position: absolute; inset: 0; border-radius: 8px; }
  .deck-row:focus-visible { outline: none; }
  :global(:root[data-keyboard-navigation]) .deck-row:focus-visible::after { outline: 2px solid var(--accent); outline-offset: -2px; }
  .cover { display: grid; place-items: center; flex: 0 0 64px; aspect-ratio: 5/7; border-radius: 5px; color: var(--muted); background: var(--art-surface); }
  .deck-label { display: grid; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
  .deck-name { display: flex; align-items: center; gap: 6px; }
  .deck-name strong { font-size: 17px; line-height: 1.25; }
  .deck-name :global(svg), .deck-label small { color: var(--muted); }
  .deck-label small { font-size: 12px; }
  .deck-label .updated { font-size: 11px; }
  .distribution { position: relative; z-index: 1; min-width: 0; }
  .error { margin-block: 10px; }
  .error { color: var(--danger); }
  .name-field { display: grid; gap: 7px; font-weight: 600; }
  .name-field input { width: 100%; padding: 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--control-surface); }
  .reset-scan-content p { overflow-wrap: anywhere; }
  @container workspace (max-width: 550px) {
    .library { --deck-inset: 14px; }
    .deck-preview { grid-template-columns: minmax(0, 1fr); gap: 8px; }
    .cover { flex-basis: 52px; }
    .deck-row { gap: 10px; }
    .distribution { width: min(100%, 220px); justify-self: end; }
  }
  .cover.editor-cover { flex: 0 0 28px; }
  .moving-cover { view-transition-name: personal-deck-cover; }
  .moving-name { view-transition-name: personal-deck-name; }
</style>
