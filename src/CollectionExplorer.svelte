<script lang="ts">
  import { workspaceViewportBounds } from './lib/workspace-viewport';
  import { tick, untrack } from 'svelte';
  import {
    ChevronDown, Layers2, LoaderCircle, RotateCcw, Search, SlidersHorizontal, X
  } from '@lucide/svelte';
  import { canonicalCardId } from '../shared/card-data.mjs';
  import { CARD_FINISHES, cardFinish } from '../shared/card-printings.mjs';
  import type { Art, CardEffectSection, Color, Item, PackDropRates, Scan } from './model';
  import CollectionArt from './CollectionArt.svelte';
  import CollectionCardDetail from './CollectionCardDetail.svelte';
  import CollectionScope from './CollectionScope.svelte';
  import Select from './Select.svelte';
  import { localCardArt, localCardEffects } from './lib/personal-art';
  import { openCardDetail } from './lib/card-detail-transition';
  import { cardArtCandidates } from './lib/card-details';
  import { CARD_EFFECT_GROUPS, CARD_EFFECT_OPTIONS } from './lib/collection-effects';
  import { collectionGalleryLayout, collectionGalleryRows, type GalleryCard } from './lib/collection-gallery';
  import { collectionGamePrintings, collectionPrintingCounts, collectionPrintingQuantity, isOwnedPrintingItem } from './lib/collection-printings';
  import type { CollectionView } from './lib/collection-url';
  import { gameCardTexts } from './lib/game-card-localization';
  import { printingFace } from './lib/game-faces';
  import {
    COLOR_LABELS, TYPE_LABELS, buildCollectionSearch, collectionFacets, collectionQuantityLabel, collectionSearchFilters, emptyCollectionFilters,
    filterCollection, productLabel, type CollectionCard, type CollectionFacetField, type CollectionSort, type ScanCoverage, type Scope
  } from './lib/collection-catalog';

  let { collection, scan, coverage = 'complete', dropRates, onReview, onFindDecks, layoutWidth, view = $bindable(), ready, scope, scopeCounts, scopeDocked,
    scrollViewport, onScopeChange, onDockChange, catalogOnly = false, hasPending = false }: {
    collection: CollectionCard[]; scan?: Scan | null; coverage?: ScanCoverage; dropRates?: PackDropRates; onReview?: (id: string) => void;
    onFindDecks: (id: string) => void;
    layoutWidth: number; view: CollectionView; ready: boolean; scope: Scope; scopeCounts: Record<Scope, number>;
    scopeDocked: boolean; scrollViewport?: HTMLElement;
    onScopeChange: (scope: Scope) => void; onDockChange: (docked: boolean) => void; catalogOnly?: boolean; hasPending?: boolean;
  } = $props();

  const number = new Intl.NumberFormat('ko-KR');
  const recentArtLimit = 128;
  const packPreviewCount = 4;
  const printingIndicatorDuration = 150;
  type FacetOption = { value: string; label: string };
  type FacetGroup = { field: CollectionFacetField; label: string; options: FacetOption[]; extraOptions?: FacetOption[]; disabled?: boolean };
  const effectPreviewKeys = ['jamming', 'when-attacking', 'draw', 'reboot', '블로커', '진화시'];
  const effectPreview = effectPreviewKeys.flatMap(value => CARD_EFFECT_OPTIONS.filter(option => option.value === value));
  const finishOptions = CARD_FINISHES.map(finish => ({ value: finish, label: finish }));
  const quantityOptions: FacetOption[] = [
    { value: '1', label: '1장' }, { value: '2', label: '2장' },
    { value: '3', label: '3장' }, { value: '4+', label: '4장 이상' }
  ];
  const sortOptions: { value: CollectionSort; label: string }[] = [
    { value: 'relevance', label: '검색 관련도순' },
    { value: 'id', label: '카드 번호순' }, { value: 'name', label: '이름순' },
    { value: 'quantity-desc', label: '보유 수량 많은순' }, { value: 'quantity-asc', label: '보유 수량 적은순' },
    { value: 'level', label: '레벨순' }
  ];
  const visibleSortOptions = $derived(catalogOnly ? sortOptions.filter(({ value }) => !value.startsWith('quantity-')) : sortOptions);

  const filters = $derived(view.filters);
  const searchFilters = $derived(collectionSearchFilters(filters));
  const finishes = $derived(searchFilters.finishes);
  const showPrintings = $derived(view.showPrintings);
  const showFinishLabels = $derived(showPrintings || Boolean(finishes));
  let advancedOpen = $state(false);
  let searchActivated = $state(false);
  let effectsExpanded = $state(false);
  let packsExpanded = $state(false);
  let opened = $state.raw<{ key: string; trigger: HTMLButtonElement }>();
  let focusedKey = $state('');
  let morphTargetKey = $state('');
  let switchingPrintings = $state(false);
  let loadingOffset = $state(32);
  let printingFrame = 0;
  let printingTimer: ReturnType<typeof setTimeout>;
  const localImages = $state<Record<string, Art>>({});
  let localEffects = $state.raw<Record<string, CardEffectSection[]>>({});
  let explorer = $state<HTMLDivElement>();
  let stickyStart = $state<HTMLDivElement>();
  let controls = $state<HTMLDivElement>();
  let controlsHeight = $state(0);
  let gallery = $state<HTMLUListElement>();
  let galleryWidth = $state(0);
  let visibleRange = $state.raw<{ start: number; end: number }>();
  let frame = 0;
  const scoped = $derived(scope === 'all' ? collection : collection.filter(card =>
    ((card.quantity ?? 0) > 0) === (scope === 'owned')));
  const facets = $derived(collectionFacets(collection));
  const packOptions = $derived(facets.packs.map(value => ({ value, label: productLabel(value) })));
  const quantityAvailable = $derived(scope !== 'missing' && coverage !== 'none');
  const facetGroups: FacetGroup[] = $derived([
    { field: 'effect', label: '카드 효과', options: CARD_EFFECT_OPTIONS },
    { field: 'type', label: '카드 종류', options: facets.types.map(value => ({ value, label: TYPE_LABELS[value] || value })) },
    { field: 'level', label: '레벨', options: facets.levels.map(level => ({ value: String(level), label: 'Lv.' + level })) },
    { field: 'rarity', label: '레어리티', options: facets.rarities.map(value => ({ value, label: value })) },
    { field: 'finish', label: '가공', options: finishOptions },
    { field: 'pack', label: '획득 상품', options: packOptions.slice(0, packPreviewCount), extraOptions: packOptions.slice(packPreviewCount) },
    { field: 'quantity', label: '보유 수량', options: catalogOnly ? [] : quantityOptions, disabled: !quantityAvailable }
  ]);
  const search = $derived(buildCollectionSearch(collection, localEffects));
  const hasSearchQuery = $derived(Boolean(filters.query.trim()));
  const results = $derived(filterCollection(scoped, filters, view.sort,
    searchFilters.query || filters.effect.length ? search : undefined, searchFilters));
  const filterTags = $derived(facetGroups.flatMap(({ field, options, extraOptions = [] }) => {
    const choices = [...options, ...extraOptions];
    return filters[field].map(value => ({ field, value, label: choices.find(option => option.value === value)?.label ?? value }));
  }));
  const filtered = $derived(Boolean(hasSearchQuery || filters.colors.length || filterTags.length));
  const selected = $derived((ready || opened) && view.cardId ? collection.find(card => card.id === view.cardId) : undefined);
  const grid = $derived(collectionGalleryLayout(galleryWidth || layoutWidth, layoutWidth || galleryWidth, showFinishLabels));
  const ownedByCard = $derived.by(() => {
    const groups = new Map<string, Item[]>();
    if (!showFinishLabels) return groups;
    for (const item of scan?.items ?? []) {
      if (!item.id || !isOwnedPrintingItem(item)) continue;
      const id = canonicalCardId(item.id);
      if (scan?.manualQuantities?.[id] !== undefined) continue;
      const group = groups.get(id);
      if (group) group.push(item);
      else groups.set(id, [item]);
    }
    return groups;
  });
  const galleryOrder = $derived.by(() => {
    const tiles: (GalleryCard & { index: number })[] = [];
    for (const card of results) {
      const printings = showFinishLabels ? collectionGamePrintings(card.id) : [];
      if (!finishes && printings.length < 2) {
        tiles.push({ index: tiles.length, key: card.id, card, quantity: card.quantity });
        continue;
      }
      const matching = finishes ? printings.filter(printing => finishes.includes(cardFinish(printing))) : printings;
      const visible = showPrintings ? matching : matching.slice(0, 1);
      const counts = collectionPrintingCounts(printings, ownedByCard.get(card.id) ?? [], card.quantity);
      for (const [index, printing] of visible.entries()) {
        tiles.push({
          index: tiles.length, key: index === 0 ? card.id : `${card.id}:${printing.id}`,
          card, printing, quantity: collectionPrintingQuantity(counts, printing.id),
          unassigned: index === 0 ? counts.unassigned : undefined
        });
      }
    }
    return tiles;
  });
  const galleryByKey = $derived(new Map(galleryOrder.map(tile => [tile.key, tile])));
  const galleryColumns = $derived(grid.columns);
  const galleryRowCount = $derived(Math.ceil(galleryOrder.length / galleryColumns));
  const selectedTile = $derived(selected ? matchingGalleryTile(selected.id, view.printingId) : undefined);
  const selectedIndex = $derived(selectedTile?.index ?? -1);
  const previousCard = $derived(galleryOrder[selectedIndex - 1]);
  const nextCard = $derived(selectedIndex < 0 ? undefined : galleryOrder[selectedIndex + 1]);
  const pinnedKeys = $derived(new Set([focusedKey, selectedTile?.key, opened?.key, morphTargetKey]
    .filter((key): key is string => Boolean(key))));
  const galleryCards = $derived.by(() => {
    const { start, end } = visibleRange ?? { start: 0, end: galleryColumns * 2 };
    const visible = galleryOrder.slice(start, end);
    const outside = [];
    for (const key of pinnedKeys) {
      const tile = galleryByKey.get(key);
      if (tile && (tile.index < start || tile.index >= end)) outside.push(tile);
    }
    return outside.length ? [...visible, ...outside].sort((a, b) => a.index - b.index) : visible;
  });

  $effect.pre(() => {
    if (ready && !quantityAvailable && filters.quantity.length) filters.quantity = [];
    if (catalogOnly && view.sort.startsWith('quantity-')) view.sort = 'relevance';
  });

  $effect(() => {
    void results;
    void showPrintings;
    untrack(() => {
      if (scrollViewport && stickyStart && controls) {
        const offset = stickyStart.getBoundingClientRect().top - controls.getBoundingClientRect().top;
        if (offset < 0) scrollViewport.scrollBy(0, offset);
      }
      scheduleLayout();
    });
  });

  $effect(() => {
    const viewport = scrollViewport;
    if (!explorer || !controls || !viewport) return;
    const observer = new ResizeObserver(scheduleLayout);
    observer.observe(viewport);
    observer.observe(explorer);
    observer.observe(controls);
    if (gallery) observer.observe(gallery);
    viewport.addEventListener('scroll', scheduleLayout, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', scheduleLayout);
    };
  });

  $effect(() => {
    void grid;
    void galleryRowCount;
    scheduleLayout();
  });

  $effect(() => () => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(printingFrame);
    clearTimeout(printingTimer);
  });

  function scheduleLayout() {
    if (!frame) frame = requestAnimationFrame(measureLayout);
  }

  function measureLayout() {
    frame = 0;
    if (!stickyStart || !controls || !scrollViewport) return;
    const bounds = workspaceViewportBounds(scrollViewport);
    const toolbar = controls.getBoundingClientRect();
    const docked = stickyStart.getBoundingClientRect().top <= bounds.top + .5 && toolbar.bottom > bounds.top;
    if (!catalogOnly) onDockChange(docked);
    if (!gallery) return;

    const list = gallery.getBoundingClientRect();
    const viewportBottom = bounds.top + bounds.height;
    const viewportTop = docked ? Math.min(toolbar.bottom, viewportBottom) : bounds.top;
    if (switchingPrintings) {
      const top = Math.max(list.top, viewportTop);
      const bottom = Math.min(list.bottom, viewportBottom);
      loadingOffset = bottom > top ? (top + bottom) / 2 - list.top : 32;
    }
    const rows = collectionGalleryRows(galleryRowCount, grid.stride, viewportTop - list.top, viewportBottom - list.top);
    const start = rows.start * galleryColumns;
    const end = rows.end * galleryColumns;
    if (visibleRange?.start !== start || visibleRange.end !== end) visibleRange = { start, end };
  }

  // Imported effects are only used in search and by details without bundled text.
  const needsLocalEffects = $derived(searchActivated || hasSearchQuery || advancedOpen || filters.effect.length > 0 ||
    Boolean(selected && !gameCardTexts(selected.id, view.printingId || collectionGamePrintings(selected.id)[0]?.id).ko));
  let effectsRequest: ReturnType<typeof localCardEffects>;
  $effect(() => {
    if (!needsLocalEffects) return;
    let current = true;
    effectsRequest ??= localCardEffects();
    void effectsRequest.then(effects => {
      if (current && Object.keys(effects).length) localEffects = effects;
    });
    return () => { current = false; };
  });

  const visibleIds = $derived.by(() => {
    const ids = new Set(galleryCards.map(({ card }) => card.id));
    if (selected) ids.add(selected.id);
    return [...ids].join(',');
  });
  let artQueue = Promise.resolve();
  const cachedArtIds = new Set<string>();
  $effect(() => {
    let current = true;
    const ids = visibleIds ? visibleIds.split(',') : [];
    // Finish work already in flight and skip windows the user has since scrolled past.
    artQueue = artQueue.then(async () => {
      if (!current) return;
      const needed = ids.filter(id => !cachedArtIds.has(id));
      if (needed.length) {
        const images = await localCardArt(needed).catch((): Record<string, Art> => ({}));
        for (const id of needed) {
          if (images[id]) localImages[id] = images[id];
        }
      }
      // Keep nearby results available when the scroll direction changes.
      for (const id of ids) {
        cachedArtIds.delete(id);
        cachedArtIds.add(id);
      }
      const limit = Math.max(recentArtLimit, ids.length);
      for (const id of cachedArtIds) {
        if (cachedArtIds.size <= limit) break;
        cachedArtIds.delete(id);
        delete localImages[id];
      }
    });
    return () => { current = false; };
  });

  function quantityLabel(card: CollectionCard) {
    return collectionQuantityLabel(card.quantity, coverage);
  }

  function toggleValue<T>(values: T[], value: T): T[] {
    return values.includes(value) ? values.filter(entry => entry !== value) : [...values, value];
  }

  function togglePrintings() {
    if (switchingPrintings) return;
    if (!results.length) {
      view.showPrintings = !showPrintings;
      return;
    }

    switchingPrintings = true;
    scheduleLayout();
    const started = performance.now();
    // Paint the indicator before recalculating the gallery.
    printingFrame = requestAnimationFrame(() => {
      printingFrame = requestAnimationFrame(() => {
        view.showPrintings = !showPrintings;
        printingFrame = requestAnimationFrame(() => {
          const remaining = Math.max(0, printingIndicatorDuration - (performance.now() - started));
          printingTimer = setTimeout(() => switchingPrintings = false, remaining);
        });
      });
    });
  }

  function selectAdjacentCard(key: string) {
    const tile = galleryByKey.get(key);
    if (view.cardId && tile) selectTile(tile);
  }

  function selectTile(tile: GalleryCard) {
    view.cardId = tile.card.id;
    view.printingId = tile.printing?.id ?? '';
  }

  function openGalleryCard(button: HTMLButtonElement, tile: GalleryCard) {
    openCardDetail(button, trigger => {
      opened = { key: tile.key, trigger };
      selectTile(tile);
    });
  }

  function galleryButton(key: string) {
    return gallery?.querySelector<HTMLButtonElement>(`[data-card-key="${CSS.escape(key)}"] > button`);
  }

  function matchingGalleryTile(cardId: string, printingId?: string) {
    return (printingId ? galleryByKey.get(`${cardId}:${printingId}`) : undefined) ?? galleryByKey.get(cardId);
  }

  async function prepareMorphTarget(cardId: string, printingId?: string) {
    const tile = matchingGalleryTile(cardId, printingId);
    morphTargetKey = tile?.key ?? '';
    if (!tile) return;

    // A target outside the virtualized range needs to mount before it can be measured.
    await tick();
    return galleryButton(tile.key) ?? undefined;
  }

  function closeGalleryDetail() {
    view.cardId = '';
    view.printingId = '';
    opened = undefined;
    morphTargetKey = '';
  }

  async function moveCardFocus(event: KeyboardEvent, index: number) {
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    const next = index + (event.shiftKey ? -1 : 1);
    const tile = galleryOrder[next];
    if (!tile) return;
    event.preventDefault();
    focusedKey = tile.key;
    await tick();
    const button = galleryButton(tile.key);
    if (!button) return;
    button.focus({ preventScroll: true });
    revealGalleryCard(button);
  }

  function revealGalleryCard(button: HTMLButtonElement) {
    if (!scrollViewport) return;
    const bounds = workspaceViewportBounds(scrollViewport);
    const viewportBottom = bounds.top + bounds.height;
    const rect = button.getBoundingClientRect();
    const top = Math.max(bounds.top, controls?.getBoundingClientRect().bottom ?? 0) + 4;
    if (rect.top < top) scrollViewport.scrollBy(0, rect.top - top);
    else if (rect.bottom > viewportBottom && rect.top > top) {
      scrollViewport.scrollBy(0, Math.min(rect.top - top, rect.bottom - viewportBottom + 4));
    }
  }

</script>

{#snippet facetButton(field: CollectionFacetField, { value, label }: FacetOption, disabled?: boolean)}
  <button type="button" class="facet-choice" aria-pressed={filters[field].includes(value)} {disabled}
    onclick={() => filters[field] = toggleValue(filters[field], value)}>{label}</button>
{/snippet}

<div class="collection-explorer" bind:this={explorer} bind:clientWidth={galleryWidth}>
  {#if !catalogOnly}
    <div class="collection-tools" class:docked={scopeDocked} inert={scopeDocked}>
      <CollectionScope {scope} counts={scopeCounts} hasHoldings={coverage !== 'none'} onChange={onScopeChange} />
    </div>
    {#if coverage === 'partial' && scan?.mode !== 'manual' && scope !== 'owned'}
      <p class="scope-note">현재 카드풀에 보유 기록이 없는 카드는 0으로 표시됩니다. 전체 목록 스캔과 검토를 마치면 실제 미보유 여부를 확인할 수 있습니다.</p>
    {/if}
  {/if}
  <div class="sticky-start" bind:this={stickyStart} aria-hidden="true"></div>
  <div class="explorer-controls" bind:this={controls} bind:offsetHeight={controlsHeight} style:--controls-height={`${controlsHeight}px`}>
    <div class="filter-controls">
      <div class="search-tools">
        <label class="search catalog-search">
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="카드 통합검색" placeholder="카드 이름, 효과, 속성 통합검색"
            onfocus={() => searchActivated = true} bind:value={filters.query} />
        </label>
        <button class="button outline advanced-toggle" class:enabled={advancedOpen || filterTags.length > 0}
          aria-expanded={advancedOpen} aria-controls="collection-advanced" onclick={() => advancedOpen = !advancedOpen}>
          <SlidersHorizontal size={15} aria-hidden="true" /> 상세 필터
          {#if filterTags.length}<span class="filter-count">{filterTags.length}</span>{/if}
        </button>
      </div>

      <div class="filter-row">
        {#if facets.colors.length}
          <div class="color-filter" role="group" aria-label="카드 색상">
            <span class="field-heading">색상</span>
            <button type="button" class="facet-choice" aria-pressed={!filters.colors.length}
              onclick={() => filters.colors = []}>전체</button>
            {#each facets.colors as color (color)}
              <button type="button" class="facet-choice" aria-pressed={filters.colors.includes(color)}
                onclick={() => filters.colors = toggleValue(filters.colors, color)}>
                <span class="color-dot" data-color={color} aria-hidden="true"></span>{COLOR_LABELS[color]}
              </button>
            {/each}
          </div>
        {/if}
        <button type="button" class="facet-choice printing-toggle" aria-pressed={showPrintings} aria-disabled={switchingPrintings}
          aria-controls={results.length ? 'collection-card-results' : undefined} onclick={togglePrintings}>
          가공별로 보기
        </button>
      </div>

      <div id="collection-advanced" class="filter-collapse" class:expanded={advancedOpen} inert={!advancedOpen}>
        <div class="filter-collapse-content">
          <div class="advanced-filters">
            {#each facetGroups as { field, label, options, extraOptions, disabled } (field)}
              {#if options.length}
                <div class="facet-row" class:effect-expanded={field === 'effect' && effectsExpanded}
                  role="group" aria-labelledby={`collection-facet-${field}`}>
                  <span class="facet-heading" id={`collection-facet-${field}`}>{label}</span>
                  <div class="facet-options">
                    {#if field === 'effect'}
                      {@const extraSelected = filters.effect.filter(value => !effectPreviewKeys.includes(value)).length}
                      <button type="button" class="facet-disclosure" aria-expanded={effectsExpanded} aria-controls="collection-effect-options"
                        onclick={() => effectsExpanded = !effectsExpanded}>
                        {effectsExpanded ? '효과 접기' : `효과 전체 ${options.length}개 보기`}
                        {#if !effectsExpanded && extraSelected}<span class="extra-selection">{extraSelected}개 선택</span>{/if}
                        <ChevronDown size={14} aria-hidden="true" />
                      </button>
                      {#if !effectsExpanded}
                        {#each effectPreview as option (option.value)}
                          {@render facetButton(field, option)}
                        {/each}
                      {/if}
                      <div class="effect-groups" id="collection-effect-options" hidden={!effectsExpanded}>
                        {#each CARD_EFFECT_GROUPS as group (group.label)}
                          {#if group.options.length}
                            <div class="effect-group" role="group" aria-label={group.label}>
                              <span class="effect-group-label" aria-hidden="true">{group.label}</span>
                              <div class="facet-options">
                                {#each group.options as option (option.value)}
                                  {@render facetButton(field, option)}
                                {/each}
                              </div>
                            </div>
                          {/if}
                        {/each}
                      </div>
                    {:else}
                      {#each options as option (option.value)}
                        {@render facetButton(field, option, disabled)}
                      {/each}
                    {/if}
                    {#if extraOptions?.length}
                      {@const extraSelected = extraOptions.filter(({ value }) => filters[field].includes(value)).length}
                      <button type="button" class="facet-disclosure" aria-expanded={packsExpanded} aria-controls="collection-extra-packs"
                        onclick={() => packsExpanded = !packsExpanded}>
                        {packsExpanded ? '접기' : `${extraOptions.length}개 더 보기`}
                        {#if !packsExpanded && extraSelected}<span class="extra-selection">{extraSelected}개 선택</span>{/if}
                        <ChevronDown size={14} aria-hidden="true" />
                      </button>
                      <div class="facet-options extra-packs" id="collection-extra-packs" hidden={!packsExpanded}>
                        {#each extraOptions as option (option.value)}
                          {@render facetButton(field, option)}
                        {/each}
                      </div>
                    {/if}
                  </div>
                </div>
              {/if}
            {/each}
          </div>
        </div>
      </div>

      {#if filterTags.length}
        <div class="filter-collapse" class:expanded={!advancedOpen} inert={advancedOpen}>
          <div class="filter-collapse-content">
            <div class="filter-tags" aria-label="적용한 상세 필터">
              {#each filterTags as tag (`${tag.field}:${tag.value}`)}
                <button type="button" aria-label={tag.label + ' 필터 해제'}
                  onclick={() => filters[tag.field] = filters[tag.field].filter(value => value !== tag.value)}>
                  {tag.label}<X size={12} aria-hidden="true" />
                </button>
              {/each}
            </div>
          </div>
        </div>
      {/if}
    </div>
    <div class="view-toolbar">
      <span class="result-count" aria-live="polite"><b>{number.format(results.length)}</b>종</span>
      <button type="button" class="facet-choice" aria-label="필터 초기화" disabled={!filtered}
        onclick={() => view.filters = emptyCollectionFilters()}>
        <RotateCcw size={13} aria-hidden="true" /> 초기화
      </button>
      <div class="card-sort">
        <Select label="카드 정렬" options={visibleSortOptions} bind:value={view.sort} />
      </div>
    </div>
  </div>

  {#if results.length}
    <div class="gallery-region">
      <ul class="card-gallery" id="collection-card-results" aria-busy={switchingPrintings}
        role="list" aria-label={showFinishLabels ? '검색된 카드와 가공' : '검색된 카드'} bind:this={gallery}
        style:grid-template-columns={`repeat(${galleryColumns}, minmax(0, 1fr))`}
        style:grid-template-rows={`repeat(${galleryRowCount}, ${grid.rowHeight}px)`}
        style:gap={`${grid.rowGap}px ${grid.columnGap}px`} style:padding-inline={`${grid.inset}px`}
        style:--caption-height={`${grid.captionHeight}px`}>
        {#each galleryCards as tile (tile.key)}
          {@const { card, index, key, printing, quantity, unassigned } = tile}
          {@const rarity = printing?.rarity || card.rarity}
          {@const face = printing && printingFace(printing)}
          {@const images = face ? [face] : !printing || printing.kind === 'base' ? cardArtCandidates(card.id, localImages[card.id], card.image) : []}
          {@const unknown = Boolean(printing && quantity === null)}
          {@const unassignedLabel = unassigned ? `가공 미확인 ${number.format(unassigned)}장` : ''}
          <li data-card-key={key} class:pinned={pinnedKeys.has(key)} aria-setsize={galleryOrder.length} aria-posinset={index + 1}
            style:grid-row={Math.floor(index / galleryColumns) + 1} style:grid-column={index % galleryColumns + 1}>
            <button class="card-tile" class:unowned={!catalogOnly && !quantity} aria-haspopup="dialog"
              onclick={(event) => openGalleryCard(event.currentTarget, tile)}
              onfocus={() => focusedKey = key} onblur={() => { if (focusedKey === key) focusedKey = ''; }}
              onkeydown={(event) => moveCardFocus(event, index)}
              aria-label={[card.name, card.id, printing?.label,
                catalogOnly ? '' : unknown ? '보유 수량 미확인' : collectionQuantityLabel(quantity, coverage),
                unassignedLabel, '상세 보기'].filter(Boolean).join(', ')}>
              <span class="card-face"><CollectionArt {images} surface={printing?.surface} foilPlaying={!selected} /></span>
              <span class="card-caption" class:with-printing={Boolean(printing)}>
                <span class="card-name" title={card.name}>{card.name}</span>
                {#if printing}<span class="printing-name" title={printing.label}>{printing.label}</span>{/if}
                <span class="card-meta">{card.id}{#if rarity}<span class="meta-rule"></span>{rarity}{/if}</span>
                {#if !catalogOnly}
                  <span class="card-quantity" class:unknown title={unassignedLabel || undefined}>
                    {unknown ? '미확인' : number.format(quantity ?? 0)}
                  </span>
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
      {#if switchingPrintings}
        <div class="gallery-loading" role="status" style:top={`${loadingOffset}px`}>
          <LoaderCircle size={28} class="spin" aria-hidden="true" />
          <span>카드 목록 전환 중</span>
        </div>
      {/if}
    </div>
  {:else if scoped.length}
    <div class="empty">
      <span class="empty-icon"><Search size={24} strokeWidth={1.5} /></span>
      <strong>조건에 맞는 카드가 없습니다</strong>
      <button class="button outline" onclick={() => view.filters = emptyCollectionFilters()}>필터 초기화</button>
    </div>
  {:else}
    <div class="empty">
      <span class="empty-icon"><Layers2 size={27} strokeWidth={1.5} /></span>
      {#if catalogOnly}
        <strong>표시할 카드가 없습니다</strong>
      {:else if scope === 'missing'}
        <strong>도감의 모든 카드를 보유하고 있습니다</strong>
      {:else}
        <strong>집계된 카드가 없습니다</strong>
        {#if hasPending}<p>검토 대기에서 카드 번호와 수량을 확인하세요.</p>{/if}
      {/if}
      {#if !catalogOnly}<button class="button outline" onclick={() => onScopeChange('all')}>전체 보기</button>{/if}
    </div>
  {/if}
</div>

{#if scrollViewport && selected}
  <CollectionCardDetail card={selected} trigger={opened?.trigger} allowLinkCopy={!catalogOnly}
    local={localImages[selected.id]} gameEffects={localEffects[selected.id]}
    quantity={catalogOnly && !onReview ? undefined : quantityLabel(selected)} {scan} {onReview} {onFindDecks}
    initialPrintingId={view.printingId} onPrintingChange={(id) => view.printingId = id}
    navigation={{ previous: previousCard, next: nextCard, select: selectAdjacentCard }}
    {prepareMorphTarget} {dropRates} onClose={closeGalleryDetail} />
{/if}

<style>
  .collection-explorer {
    --inset: var(--workspace-toolbar-inset);
    container: collection / inline-size;
    min-width: 0;
  }
  .collection-tools {
    margin: var(--workspace-toolbar-top) var(--inset) 0;
    transition: opacity 140ms ease, transform 180ms cubic-bezier(0.16, 1, 0.3, 1), visibility 180ms;
  }
  .collection-tools.docked { opacity: 0; transform: translateY(-4px); visibility: hidden; }
  .scope-note { margin: 9px var(--inset) 0; color: var(--muted); font-size: 12px; }
  .sticky-start { block-size: 0; }
  .explorer-controls {
    position: sticky; z-index: 5;
    /* Tall filters scroll with the cards until there is room below the toolbar. */
    inset-block-start: calc(var(--workspace-block-gap) + min(0px, var(--workspace-viewport-height) - 80px - var(--controls-height)));
    display: flex; flex-direction: column;
    border-bottom: 1px solid var(--section-divider); background: var(--paper);
  }
  .filter-controls {
    padding: 16px var(--inset) 12px;
  }
  .search-tools { display: flex; align-items: stretch; gap: 8px; margin-block-end: 12px; }
  .catalog-search { flex: 1; min-width: 0; }
  .catalog-search input { height: 38px; }
  .advanced-toggle.enabled { background: var(--wash); color: var(--accent); border-color: var(--accent-border); }
  .filter-count { display: inline-grid; place-items: center; min-width: 16px; padding: 1px 4px; background: var(--accent); color: var(--on-accent); border-radius: 4px; font-size: 10px; }
  .filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
  .color-filter, .facet-options, .filter-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .field-heading { margin-right: 4px; font-size: 12px; font-weight: 650; color: var(--muted); }
  .facet-choice {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px; color: var(--ink);
    border: 1px solid var(--panel-border); border-radius: 6px; background: var(--control-surface);
    padding: 4px 10px; min-height: 32px; min-width: 44px; max-width: 100%;
    font-size: 12px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere;
  }
  .facet-choice:hover:not(:disabled), .filter-tags button:hover { border-color: var(--control-hover-border); }
  .facet-choice:hover:not(:disabled, [aria-pressed="true"]) { background: light-dark(var(--paper), var(--hover-surface)); }
  .facet-choice[aria-pressed="true"] {
    color: var(--on-accent); background: var(--accent); border-color: var(--accent);
  }
  .facet-choice[aria-pressed="true"]:hover {
    background: var(--accent-hover); border-color: var(--accent-hover);
  }
  .facet-choice:disabled { color: var(--muted); opacity: .6; }
  .facet-choice .color-dot { flex: none; }
  .facet-choice[aria-pressed="true"] .color-dot { outline: 1px solid white; }
  .filter-collapse { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--collection-panel-motion); }
  .filter-collapse.expanded { grid-template-rows: 1fr; }
  .filter-collapse-content { min-block-size: 0; overflow: clip; overflow-clip-margin: 5px; }
  .advanced-filters, .filter-tags { margin-block-start: 12px; }
  .advanced-filters { border: 1px solid var(--panel-border); border-radius: 7px; background: light-dark(transparent, #333); }
  .extra-packs[hidden], .effect-groups[hidden] { display: none; }
  .facet-row { display: grid; grid-template-columns: 88px minmax(0, 1fr); }
  .facet-row + .facet-row { border-block-start: 1px solid var(--section-divider); }
  .facet-heading {
    display: flex; align-items: flex-start; padding: 16px 10px;
    background: var(--wash); color: var(--ink); font-size: 12px; font-weight: 650;
  }
  .facet-row:first-child .facet-heading { border-start-start-radius: 6px; }
  .facet-row:last-child .facet-heading { border-end-start-radius: 6px; }
  .facet-row > .facet-options { padding: 8px 10px; }
  .extra-packs, .effect-groups { flex-basis: 100%; }
  .effect-groups { display: grid; gap: 10px; min-width: 0; padding-block: 2px 4px; }
  .effect-group-label { display: block; margin-block-end: 5px; color: var(--muted); font-size: 11px; font-weight: 650; }
  .facet-disclosure {
    display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 4px 7px;
    border: 0; border-radius: 6px; background: transparent; color: var(--accent); font-size: 12px; font-weight: 650;
  }
  .facet-disclosure:hover { background: var(--wash); }
  .facet-disclosure[aria-expanded="true"] :global(svg) { transform: rotate(180deg); }
  .extra-selection { color: var(--muted); font-size: 11px; }
  .filter-tags button {
    display: inline-flex; align-items: center; gap: 5px; border-radius: 5px;
    padding: 3px 6px; min-height: 26px; border: 1px solid light-dark(#ccd4f2, transparent);
    background: var(--wash); color: var(--accent); font-size: 11px; font-weight: 600;
  }
  .view-toolbar {
    flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 9px;
    padding: 8px var(--inset); border-block-start: 1px solid var(--section-divider);
  }
  .result-count { color: var(--muted); white-space: nowrap; font-size: 12px; }
  .result-count b { color: var(--ink); font-size: 16px; font-weight: 700; margin-right: 2px; font-variant-numeric: tabular-nums; }
  .card-sort { margin-inline-start: auto; width: min(100%, 146px); --select-height: 32px; }

  .printing-toggle { margin-inline-start: auto; }
  .printing-toggle[aria-disabled="true"] { cursor: wait; }
  .gallery-region { position: relative; margin-block-start: 10px; }
  .gallery-loading {
    position: absolute; inset-inline: 0; translate: 0 -50%;
    display: grid; place-items: center; color: var(--accent);
  }
  .gallery-loading span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .card-gallery { display: grid; list-style: none; margin: 0; padding-block: 0 19px; overflow-anchor: none; }
  .card-gallery[aria-busy="true"] { visibility: hidden; }
  .card-gallery li { min-width: 0; min-height: 0; }
  .card-tile {
    display: flex; width: 100%; min-width: 0; height: 100%; flex-direction: column; padding: 0;
    border: 0; border-radius: 7px; background: transparent; color: var(--ink); text-align: left;
  }
  .card-face {
    position: relative; isolation: isolate; overflow: clip;
    flex: none; aspect-ratio: 5 / 7; width: 100%; border-radius: 7px;
    display: grid; place-items: center; background: var(--art-surface);
  }
  /* Offscreen art can skip painting while its tile keeps its measured size.
     Focus and shared-element targets must always be available for capture. */
  li:not(.pinned) .card-face { content-visibility: auto; }
  /* Paint the frame above the fading artwork so their edges don't overlap during the morph. */
  .card-face::after {
    content: ''; position: absolute; inset: 0; z-index: 1; pointer-events: none;
    border: 1px solid light-dark(#e0e5eb, transparent); border-radius: inherit; transition: border-color 140ms ease;
  }
  .card-tile.unowned .card-face { --card-thumbnail-opacity: .5; }
  .card-face > :global(.art-box) { overflow: visible; opacity: var(--card-detail-origin-opacity, var(--card-thumbnail-opacity, 1)); }
  .card-tile:hover .card-face::after { border-color: light-dark(#8f9ed5, #aaa); }
  .card-tile:hover .card-name { color: var(--accent); }
  .card-caption {
    flex: none; block-size: var(--caption-height); display: grid; align-content: start;
    grid-template: auto 14px / minmax(0, 1fr) fit-content(48%);
    width: 100%; gap: 4px 6px; padding: 7px 1px 0;
  }
  .card-caption.with-printing { grid-template-rows: auto 14px 14px; }
  .printing-name {
    grid-area: 2 / 1; color: var(--accent); font-size: 11px; font-weight: 700;
    line-height: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .with-printing .card-meta { grid-row: 3; }
  .with-printing .card-quantity { grid-row: 1 / span 3; }
  .card-name {
    grid-area: 1 / 1; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; align-self: start;
    font-size: 13px; font-weight: 660; line-height: 1.35; overflow: hidden; overflow-wrap: anywhere;
  }
  .card-meta {
    grid-area: 2 / 1; display: flex; align-items: center; gap: 6px; color: var(--muted);
    font-size: 11px; font-variant-numeric: tabular-nums; line-height: 14px; overflow: hidden; white-space: nowrap;
  }
  .card-quantity {
    grid-area: 1 / 2 / span 2; align-self: center; text-align: right; color: var(--accent);
    font-size: 1.75rem; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
  }
  .card-tile.unowned .card-quantity { color: var(--muted); }
  .card-quantity.unknown { color: var(--muted); font-size: 11px; }
  .meta-rule { flex: none; width: 1px; height: 9px; background: light-dark(#bec7d4, #666664); }

  @container collection (max-width: 540px) {
    .explorer-controls { --inset: 13px; }
    .facet-row { grid-template-columns: 76px minmax(0, 1fr); }
    .facet-heading, .facet-row > .facet-options { padding-inline: 8px; }
    .facet-row.effect-expanded { grid-template-columns: minmax(0, 1fr); }
    .effect-expanded .facet-heading { padding-block: 8px; border-start-end-radius: 6px; }
  }
  @media (pointer: coarse) {
    .facet-choice, .facet-disclosure { min-height: 44px; }
    .card-sort { --select-height: 44px; }
    .facet-heading { padding-block-start: 20px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .collection-tools.docked { transform: none; }
    .filter-collapse { transition: none; }
    .gallery-loading :global(.spin) { animation: none; }
  }
</style>
