<script lang="ts">
  import { onDestroy, tick, untrack, type Snippet } from 'svelte';
  import { ArrowUpRight, ChevronDown, CircleAlert, Copy, Layers2, PackageOpen, Search } from '@lucide/svelte';
  import CodexAnalysisDialog from './components/CodexAnalysisDialog.svelte';
  import DeckDistributionChart from './components/DeckDistributionChart.svelte';
  import CodexIcon from './components/CodexIcon.svelte';
  import { GAME8_TIERS, META } from '../functions/tier-schema.mjs';
  import { workspaceViewportBounds } from './lib/workspace-viewport';
  import TierStandings from './TierStandings.svelte';
  import CardArt from './CardArt.svelte';
  import CollectionCardDetail from './CollectionCardDetail.svelte';
  import ProductArt from './ProductArt.svelte';
  import Select from './Select.svelte';
  import { openCardDetail } from './lib/card-detail-transition';
  import { collectionQuantityLabel, enrichDeckCard, type CollectionCard, type ScanCoverage } from './lib/collection-catalog';
  import { deckFilterCards, filterDecksByCard } from './lib/deck-card-filter';
  import { localCardArt } from './lib/personal-art';
  import type { Art, CodexAdviceStage, CodexChoice, CodexStatus, Color, DeckCard, DeckPlan, DeckView, PackDropRates, Scan, TierStandingsSnapshot } from './model';

  let { scan, coverage, codex, collection, dropRates, scrollViewport, dockedResults = $bindable(), catalogOnly = false, tierSnapshot = $bindable(), tierVersion, refreshingTiers, tierMessage, onRefresh, onScan, onConnect, onReview, onCopyDeck, copyingDeck }: {
    onCopyDeck: (deck: DeckPlan) => void; copyingDeck: boolean;
    collection: CollectionCard[];
    scan: Scan | null; coverage: ScanCoverage; codex: CodexStatus; catalogOnly?: boolean; onScan?: () => void; onConnect: () => void;
    tierSnapshot?: TierStandingsSnapshot; tierVersion: number; refreshingTiers: boolean; tierMessage: string; onRefresh: () => void;
    dropRates?: PackDropRates; scrollViewport?: HTMLDivElement; dockedResults?: Snippet<[boolean]>; onReview?: (id: string) => void;
  } = $props();

  const api = window.scanner;
  const canManageDecks = api.platform !== 'web' && api.platform !== 'local-web';
  const colors: { id: Color | ''; name: string }[] = [
    { id: '', name: '전체' }, { id: 'Red', name: '레드' }, { id: 'Blue', name: '블루' },
    { id: 'Yellow', name: '옐로' }, { id: 'Green', name: '그린' }, { id: 'Black', name: '블랙' },
    { id: 'Purple', name: '퍼플' }, { id: 'White', name: '화이트' }
  ];
  const sortOptions = [
    { value: 'tier', label: '티어 순' },
    { value: 'recommended', label: '추천순 (보유카드 기반)' }
  ] as const;
  const kinds = { booster: '팩', starter: '스타터', entry: '엔트리' };
  const format = new Intl.NumberFormat('ko-KR');
  let view = $state.raw<DeckView | null>(null);
  let color = $state<Color | ''>('');
  let cardQuery = $state('');
  let filterToolbar = $state<HTMLElement>();
  let revealCardFilter = $state(false);
  let sort = $state<(typeof sortOptions)[number]['value']>('recommended');
  let selectedId = $state('');
  let tab = $state<'missing' | 'all' | 'sources'>('missing');
  let error = $state('');
  let loading = $state(true);
  let loadedTierVersion = $state(untrack(() => tierSnapshot?.version));
  let activeAnalysis = $state.raw<{ id: string; key: string; decks: DeckPlan[] }>();
  let stage = $state<CodexAdviceStage>();
  let stopping = $state(false);
  let analysisKey = $state('');
  let preferredChoice = $state<CodexChoice>();
  let codexOnly = $state(false);
  let artwork = $state.raw<Record<string, Art>>({});
  let activeCard = $state.raw<{ card: DeckCard; trigger: HTMLButtonElement }>();
  let resultsAnchor = $state<HTMLDivElement>();
  let detailPanel = $state<HTMLElement>();
  const chartId = $props.id();
  const cardListId = chartId + '-cards';
  let chartMetric = $state<'level' | 'cost'>('cost');
  let chartExpanded = $state(false);
  let detailHeaderHeight = $state(0);
  let request = 0;

  const analyzing = $derived(!!activeAnalysis);
  const canAnalyze = $derived(Boolean(scan?.cards.length && view?.decks.length));
  const ordered = $derived.by(() => {
    // The planner returns decks in order of completion using owned cards and substitutes.
    const decks = view?.decks ?? [];
    return catalogOnly || sort === 'tier' ? [...decks].sort((a, b) =>
      (a.tier ?? Number.MAX_SAFE_INTEGER) - (b.tier ?? Number.MAX_SAFE_INTEGER) || (a.consensusScore ?? Infinity) - (b.consensusScore ?? Infinity)) : decks;
  });
  const advice = $derived(view?.codexAnalysis?.recommendations ?? []);
  const adviceNotes = $derived(new Map(advice.map(({ deckId, note }) => [deckId, note])));
  const filterCards = $derived(deckFilterCards(collection, view?.decks ?? []));
  const filterCardName = $derived(filterCards.get(cardQuery.trim().toUpperCase())?.name);
  const matchingDecks = $derived(filterDecksByCard(ordered, filterCards, cardQuery));
  const shownDecks = $derived(codexOnly && advice.length ? matchingDecks.filter((deck) => adviceNotes.has(deck.id)) : matchingDecks);
  const selected = $derived(shownDecks.find((deck) => deck.id === selectedId) ?? shownDecks[0]);
  const note = $derived(selected && adviceNotes.get(selected.id));
  const cardDetail = $derived(activeCard && enrichDeckCard(activeCard.card, scan?.cards ?? [], coverage, scan?.manualQuantities));
  const visibleTab = $derived(catalogOnly ? 'all' : tab);
  const lines = $derived(selected?.lines
    .filter((line) => visibleTab === 'all' || line.missing)
    .sort((a, b) => visibleTab === 'missing'
      ? Number(b.core) - Number(a.core) || b.missing - a.missing : Number(b.egg) - Number(a.egg)) ?? []);

  const requestedDetail = $derived(selected && { selected, tab: visibleTab, lines, note });
  type Detail = NonNullable<typeof requestedDetail>;
  let displayed = $state.raw<Detail>();
  let measuring = $state.raw<Detail>();
  let probe = $state<HTMLElement>();

  $effect(() => {
    if (revealCardFilter && scrollViewport && !loading && filterToolbar) {
      revealCardFilter = false;
      filterToolbar.focus({ preventScroll: true });
      filterToolbar.scrollIntoView({ block: 'start' });
    }
  });

  $effect.pre(() => {
    const next = requestedDetail;
    const viewport = scrollViewport;
    const busy = loading;
    return untrack(() => {
      let cancelled = false;
      let frame = 0;
      measuring = undefined;
      const panel = detailPanel;
      const previous = displayed;
      if (!next || !previous || !panel || !viewport || busy ||
          (next.selected.id === previous.selected.id && next.tab === previous.tab)) {
        displayed = next;
        return;
      }

      const start = viewport.scrollTop;
      if (start <= 1) {
        displayed = next;
        return;
      }

      // Measure at the live panel width while the previous result still holds the scroll range.
      const bounds = workspaceViewportBounds(viewport);
      const offset = panel.getBoundingClientRect().top - bounds.top;
      measuring = next;
      const panelTop = Math.max(0, start + offset);
      void tick().then(() => {
        if (cancelled) return;
        if (!probe) {
          displayed = next;
          return;
        }
        const height = probe.getBoundingClientRect().height;
        measuring = undefined;
        const fits = height <= bounds.height;
        const top = panelTop + height <= bounds.height ? 0 : Math.min(start, panelTop);
        if (!fits || start - top <= 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
          viewport.scrollTop = top;
          displayed = next;
          return;
        }

        const started = performance.now();
        let lastTop = viewport.scrollTop;
        const move = (now: number) => {
          if (Math.abs(viewport.scrollTop - lastTop) > 1) {
            displayed = next;
            return;
          }
          const progress = Math.min(1, (now - started) / 260);
          viewport.scrollTop = top + (start - top) * (1 - progress) ** 3;
          lastTop = viewport.scrollTop;
          if (progress < 1) frame = requestAnimationFrame(move);
          else displayed = next;
        };
        frame = requestAnimationFrame(move);
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(frame);
      };
    });
  });

  $effect(() => {
    const ids = view?.decks.flatMap(deck => deck.hero ? [deck.hero.id] : []) ?? [];
    if (visibleTab !== 'sources') {
      for (const line of lines) {
        ids.push(line.card.id);
        ids.push(...line.substitutes.map(sub => sub.card.id));
      }
    }
    let current = true;
    void localCardArt(ids).then(images => { if (current) artwork = images; });
    return () => { current = false; };
  });

  $effect(() => {
    const viewport = scrollViewport;
    const anchor = resultsAnchor;
    if (!viewport || !anchor) {
      dockedResults = undefined;
      return;
    }

    const { topInset, bottomInset } = workspaceViewportBounds(viewport);
    const observer = new IntersectionObserver(([entry]) => {
      if (resultsAnchor !== anchor || scrollViewport !== viewport || !entry.rootBounds) return;
      const docked = !entry.isIntersecting && entry.boundingClientRect.bottom <= entry.rootBounds.top;
      if (docked === Boolean(dockedResults)) return;

      const active = document.activeElement;
      dockedResults = docked ? analysisResultsButton : undefined;
      if (active?.id !== (docked ? 'deck-results-inline' : 'deck-results-header')) return;
      void tick().then(() => {
        if (docked !== Boolean(dockedResults)) return;
        if (document.activeElement === active || document.activeElement === document.body) {
          document.getElementById(docked ? 'deck-results-header' : 'deck-results-inline')?.focus({ preventScroll: true });
        }
      });
    }, { root: viewport, rootMargin: `-${topInset}px 0px -${bottomInset}px 0px` });
    observer.observe(anchor);
    return () => observer.disconnect();
  });

  function explain(value: unknown) {
    error = String(value instanceof Error ? value.message : value)
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }

  async function read(nextColor: Color | '', nextScan: Scan | null, nextTierVersion: number) {
    const sequence = ++request;
    loading = true;
    error = '';
    try {
      const next = await api.decks(nextColor);
      if (sequence !== request || nextScan !== scan) return;
      if (tierSnapshot?.version !== nextTierVersion && nextTierVersion === tierVersion) {
        const { standings, checkedSources, savedReportDates, fetchedAt, publicTierAt } = next;
        tierSnapshot = { version: nextTierVersion, standings, checkedSources, savedReportDates, fetchedAt, publicTierAt };
      }
      const previousAnalysis = view?.codexAnalysis;
      if (next.codexAnalysis?.key !== previousAnalysis?.key) codexOnly = false;
      if (!activeAnalysis && analysisKey && analysisKey !== next.codexAnalysis?.key) analysisKey = '';
      // A read started while analysis was saving can return just before the write finishes.
      view = previousAnalysis?.recommendations.length && next.codexAnalysis?.key === previousAnalysis.key
        && !next.codexAnalysis.recommendations.length ? { ...next, codexAnalysis: previousAnalysis } : next;
    } catch (value) {
      if (sequence === request) {
        view = null;
        if (!activeAnalysis) analysisKey = '';
        explain(value);
      }
    } finally {
      if (sequence === request) {
        loadedTierVersion = nextTierVersion;
        loading = false;
      }
    }
  }

  $effect(() => {
    // Observe corrected scans as well as newly created ones.
    void read(color, scan, tierVersion);
  });

  $effect(() => api.onCodexAdviceProgress?.((progress) => {
    if (progress.requestId === activeAnalysis?.id) stage = progress.stage;
  }));

  export function findCard(id: string) {
    if (!analyzing) color = '';
    codexOnly = false;
    cardQuery = id;
    selectedId = '';
    tab = 'all';
    revealCardFilter = true;
  }

  function selectColor(next: Color | '') {
    if (color === next) return;
    codexOnly = false;
    selectedId = '';
    tab = cardQuery.trim() ? 'all' : 'missing';
    color = next;
  }

  function selectDeck(id: string) {
    if (!matchingDecks.some(deck => deck.id === id)) cardQuery = '';
    selectedId = id;
    tab = cardQuery.trim() ? 'all' : 'missing';
  }

  function openAnalysis() {
    if (activeAnalysis) {
      analysisKey = activeAnalysis.key;
      return;
    }
    if (!canAnalyze || loading) return;
    if (!advice.length && codex.status !== 'connected') return onConnect();
    if (!api.codexModels || !view?.codexAnalysis) {
      error = 'Codex 분석 설정을 사용하려면 디딱 PC 앱을 업데이트해 주세요.';
      return;
    }
    error = '';
    analysisKey = view.codexAnalysis.key;
  }

  async function analyze(choice: CodexChoice, preference: string) {
    const key = analysisKey;
    if (!key || key !== view?.codexAnalysis?.key || activeAnalysis || loading) return;
    preferredChoice = choice;
    const id = crypto.randomUUID();
    activeAnalysis = { id, key, decks: view.decks };
    stage = api.onCodexAdviceProgress ? 'preparing' : undefined;
    error = '';
    try {
      const response = await api.codexAdvice(color, choice, key, preference, id);
      if (activeAnalysis?.id === id && view?.codexAnalysis?.key === key) {
        view = { ...view, codexAnalysis: { key, recommendations: response } };
        selectedId = response[0]?.deckId ?? '';
      }
    } catch (value) {
      if (activeAnalysis?.id === id && !stopping) explain(value);
    } finally {
      if (activeAnalysis?.id === id) {
        if (view?.codexAnalysis?.key !== key) analysisKey = '';
        activeAnalysis = undefined;
        stopping = false;
      }
    }
  }

  async function stop() {
    if (!activeAnalysis || stopping) return;
    const { id } = activeAnalysis;
    stopping = true;
    try { await api.codexStop(); } catch (value) {
      if (activeAnalysis?.id !== id) return;
      stopping = false;
      explain(value);
    }
  }

  async function open(url: string) {
    try { await api.openDeckSource(url); } catch (value) { explain(value); }
  }

  function showCard(card: DeckCard, button: HTMLButtonElement) {
    openCardDetail(button, trigger => activeCard = { card, trigger });
  }

  onDestroy(() => {
    request++;
    if (activeAnalysis) {
      activeAnalysis = undefined;
      void api.codexStop().catch(() => {});
    }
  });
</script>

{#snippet cardPreview(card: DeckCard | undefined, measuring = false)}
  {#if card}
    <button type="button" class="card-detail-trigger deck-card-preview" aria-haspopup="dialog"
      aria-label={`${card.name} ${card.id} 상세 보기`} onclick={(event) => showCard(card, event.currentTarget)}>
      <CardArt {card} local={artwork[card.id]} {measuring} />
    </button>
  {:else}
    <CardArt {card} {measuring} />
  {/if}
{/snippet}

{#snippet rankBadges(deck: DeckPlan)}
  {#if deck.tier !== null || deck.masterUrl}
    <span class="deck-rank-badges">
      {#if deck.tier !== null}<span class="deck-badge" data-tier={deck.tier}>Tier {deck.tier}</span>{/if}
      {#if deck.masterUrl}
        <span class="deck-badge deck-badge-master" title="마스터 도달 기록이 공개된 덱">Master</span>
      {/if}
    </span>
  {/if}
{/snippet}

{#snippet detailContents({ selected, tab: detailTab, lines, note }: Detail, preview = false)}
  <div class="deck-detail-header" bind:offsetHeight={null, height => { if (!preview && height != null) detailHeaderHeight = height; }}>
    <div class="deck-overview" class:catalog-only={catalogOnly}>
      {@render cardPreview(selected.hero, preview)}
      <h2>{selected.name}</h2>
      <button type="button" class="button outline copy-personal" disabled={copyingDeck || preview}
        onclick={() => onCopyDeck(selected)}><Copy size={13} /> 내 덱으로 복사</button>
      <div class="deck-overview-text">
        <div class="deck-meta">
          {@render rankBadges(selected)}
          {#if selected.style}<small>{selected.style}</small>{/if}
        </div>
        <div class="deck-breakdown">
          <div class="deck-card-count">
            {#if catalogOnly}
              <p>메인 {lines.reduce((count, line) => count + (line.egg ? 0 : line.need), 0)}장 · 디지타마 {selected.eggs}장</p>
            {:else}
              <p>메인 {50 - selected.mainMissing}/50장 · 디지타마 {selected.eggs - selected.missingEggs}/{selected.eggs}장</p>
            {/if}
            <button type="button" class="text-button deck-chart-toggle" aria-expanded={chartExpanded}
              aria-controls={chartId + (preview ? '-probe' : '-chart')} onclick={() => chartExpanded = !chartExpanded}>
              {chartMetric === 'level' ? 'Level' : 'Cost'} 분포 <ChevronDown size={12} />
            </button>
          </div>
          <div class="deck-chart" class:expanded={chartExpanded} id={chartId + (preview ? '-probe' : '-chart')}>
            <DeckDistributionChart deck={selected} bind:metric={chartMetric} />
          </div>
          <div class="deck-source-links">
            {#if selected.game8Tier !== undefined}
              <div class="tier-comparison">
                <button class="text-button" onclick={() => open(META)}>
                  Digimon Lines · {selected.linesTier === null ? '대응 티어 미확인' : `Tier ${selected.linesTier ?? selected.tier}`} <ArrowUpRight size={12} />
                </button>
                <button class="text-button" onclick={() => open(GAME8_TIERS)}>
                  Game8 · {selected.game8Tier ? `Tier ${selected.game8Tier}` : '대응 티어 미확인'} <ArrowUpRight size={12} />
                </button>
                {#if selected.linesTier !== null && selected.game8Tier && (selected.linesTier ?? selected.tier) !== selected.game8Tier}<small>티어 평가 다름</small>{/if}
              </div>
              {#if selected.tierUrl}<p>같은 계열의 덱을 기준으로 한 티어입니다.</p>{/if}
            {/if}
            <div class="deck-references">
              <button class="text-button" onclick={() => open(selected.url)}>
                {selected.masterUrl === selected.url ? '마스터 도달 기록' : 'Digimon Lines 구성표'} <ArrowUpRight size={13} />
              </button>
              {#if selected.masterSample}
                <button class="text-button" onclick={() => open(selected.masterSample!.url)}>
                  Card Nexus 마스터 덱 · 메인 {selected.masterSample.overlap}/50장 일치 <ArrowUpRight size={13} />
                </button>
              {/if}
              {#if selected.masterUrl && selected.masterUrl !== selected.url && !selected.masterSample}
                <button class="text-button" onclick={() => open(selected.masterUrl!)}>마스터 도달 기록 <ArrowUpRight size={13} /></button>
              {/if}
              {#if selected.guide}<button class="text-button" onclick={() => open(selected.guide!)}>Game8 구성표{selected.recipeCheck === 'match' ? ' · 매수 일치' : selected.recipeCheck === 'different' ? ' · 구성 차이' : ' · 대조 미확인'} <ArrowUpRight size={13} /></button>{/if}
            </div>
          </div>
        </div>
      </div>
      {#if !catalogOnly}
        <div class="deck-cost">
          <span>원본 합성 예상 CP</span>
          <strong>{format.format(selected.cost.cp)} CP</strong>
          {#if selected.cost.unknown}<small>{selected.cost.unknown}장 비용 미확인</small>{/if}
          <span class="adapted-cost">대체 반영 시 <b>{format.format(selected.adaptedCost.cp)} CP</b></span>
          {#if selected.adaptedCost.unknown}<small>{selected.adaptedCost.unknown}장 비용 미확인</small>{/if}
        </div>
      {/if}
    </div>

    {#if !catalogOnly && selected.replaceable}
      <details class="substitute-method">
        <summary>대체 적합도 계산 기준</summary>
        <p>색상·종류와 디지몬 레벨이 맞으면 40점, 원본 효과 역할 일치 비율에 최대 40점, 세부 특성 일치 비율에 최대 20점을 더합니다. 자료가 없는 항목은 0점입니다. 이 수치는 카드 유사도를 추정하며 실제 승률은 측정하지 않습니다.</p>
      </details>
    {/if}
    {#if note}<div class="deck-advice"><CodexIcon label="Codex 분석" /><p>{note}</p></div>{/if}
    {#if !catalogOnly}
      <div class="result-tabs deck-tabs" aria-label="덱 상세 보기">
        <button class:current={detailTab === 'missing'} aria-pressed={detailTab === 'missing'} onclick={() => tab = 'missing'}>
          부족 카드 <span>{selected.mainMissing + selected.missingEggs}장</span>
        </button>
        <button class:current={detailTab === 'all'} aria-pressed={detailTab === 'all'} onclick={() => tab = 'all'}>전체 덱</button>
        <button class:current={detailTab === 'sources'} aria-pressed={detailTab === 'sources'} onclick={() => tab = 'sources'}>획득처</button>
      </div>
    {/if}
  </div>

  {#if detailTab === 'sources'}
    <div class="deck-sources">
      {#each selected.sources as source (source.id)}
        <div class="acquisition">
          <ProductArt {source} measuring={preview} />
          <div>
            <strong>{source.id === 'SEC' ? source.name : `${source.id} · ${source.name}`}</strong>
            <p>{kinds[source.kind]} · {source.kind === 'booster'
              ? `부족 카드 ${source.missingCards}종 수록` : `부족 카드 최대 ${source.missingCopies}장 · ${source.gems} 디지젬 미션`}</p>
            <p>{source.remainingCopies ? `대체 후 남는 카드 ${source.remainingCopies}장 관련` : '대체 후보로 충당 가능'}</p>
            <button class="text-button" onclick={() => open(source.url)}>반다이 공식 안내 <ArrowUpRight size={13} /></button>
            {#if source.compositionUrl}<button class="text-button composition" onclick={() => open(source.compositionUrl!)}>수록 목록 <ArrowUpRight size={13} /></button>{/if}
          </div>
        </div>
      {:else}
        <div class="empty"><PackageOpen size={26} /><strong>확인된 획득처가 없습니다</strong></div>
      {/each}
    </div>
  {:else}
    <div class="deck-lines">
      {#each lines as line (line.card.id)}
        <div class="deck-line">
          <div class="deck-line-info">
            <button type="button" class="card-detail-trigger deck-line-preview" aria-haspopup="dialog"
              aria-label={`${line.card.name} ${line.card.id} 상세 보기`}
              onclick={(event) => showCard(line.card, event.currentTarget)}>
              <CardArt card={line.card} local={artwork[line.card.id]} measuring={preview} />
              <span>
                <span class="deck-line-name"><strong>{line.card.name}</strong>{#if line.core}<span>핵심</span>{/if}</span>
                <small>{line.card.id}{line.egg ? ' · 디지타마' : line.card.level ? ` · Lv.${line.card.level}` : ''}{line.card.rarity ? ` · ${line.card.rarity}` : ''}</small>
              </span>
            </button>
            {#if !catalogOnly && (line.missing || line.substitutes.length)}
              <div class="deck-line-extra">
                {#if line.missing}
                  <div class="line-sources">
                    {#each line.card.sources as source (source.id)}
                      <button class="text-button" title={source.name} onclick={() => open(source.compositionUrl ?? source.url)}>{source.id} <ArrowUpRight size={12} /></button>
                    {:else}
                      <small>획득처 확인 필요</small>
                    {/each}
                  </div>
                {/if}
                {#if line.substitutes.length}
                  <div class="substitutes">
                    <small>보유 대체 카드 · 추정 적합도</small>
                    {#each line.substitutes as alternative (alternative.card.id)}
                      <button type="button" class="card-detail-trigger substitute" aria-haspopup="dialog"
                        aria-label={`${alternative.card.name} ${alternative.card.id} 상세 보기`}
                        onclick={(event) => showCard(alternative.card, event.currentTarget)}>
                        <CardArt card={alternative.card} local={artwork[alternative.card.id]} measuring={preview} />
                        <span>
                          <strong>{alternative.card.name} {alternative.count}장{#if alternative.efficiency !== undefined}<b class="substitute-score"> {alternative.efficiency}%</b>{/if}</strong>
                          <small>{alternative.card.id} · {alternative.basis.join(' · ')}</small>
                        </span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
          <div class="deck-line-count">
            {#if catalogOnly}
              <b>{line.need}장</b>
            {:else}
              <b class:is-missing={line.missing > 0}>{line.missing ? `${line.missing}장 부족` : `${line.owned}/${line.need}장`}</b>
              {#if line.missing}<small>보유 {line.owned}/{line.need}장</small><small>{line.card.unitCP === null ? 'CP 미확인' : `${format.format(line.card.unitCP * line.missing)} CP`}</small>{/if}
            {/if}
          </div>
        </div>
      {:else}
        <div class="empty"><strong>원본 덱을 구성할 수 있습니다</strong></div>
      {/each}
    </div>
  {/if}
  {#if view}
    <div class="deck-footnote">
      {#if !catalogOnly}
        <button class="text-button" onclick={() => open(view!.sources.crafting)}>일반판 예상 CP 기준 <ArrowUpRight size={12} /></button>
        <span>·</span>
      {/if}
      <button class="text-button" onclick={() => open(view!.sources.cards)}>카드 자료 <ArrowUpRight size={12} /></button>
    </div>
  {/if}
{/snippet}

{#snippet analysisResultsButton(header: boolean)}
  <button type="button" id={header ? 'deck-results-header' : 'deck-results-inline'}
    class:workspace-link={header} class:button={!header} class:outline={!header} aria-haspopup="dialog" disabled={loading} onclick={openAnalysis}><CodexIcon size={16} /> 분석 결과 보기</button>
{/snippet}

<div class="deck-workspace">
  <TierStandings rows={tierSnapshot?.standings ?? []} checked={tierSnapshot?.checkedSources ?? []}
    savedReportDates={tierSnapshot?.savedReportDates ?? {}} openSource={open}
    fetchedAt={tierSnapshot?.fetchedAt} publicTierAt={tierSnapshot?.publicTierAt} {onRefresh}
    loading={refreshingTiers || loadedTierVersion !== tierVersion} refreshDisabled={analyzing} {tierMessage} />
  {#if view?.recipeFetchedAt && view.recipeFetchedAt !== view.fetchedAt}
    <p class="notice warning">덱 구성표는 {new Date(view.recipeFetchedAt).toLocaleDateString('ko-KR')}에 확인한 자료입니다.</p>
  {/if}
  <section class="panel deck-toolbar" aria-label="덱 추천 필터와 도구" tabindex="-1" bind:this={filterToolbar}>
    <div class="deck-card-filter">
      <label for={cardListId + '-input'}>포함 카드</label>
      <div class="search">
        <Search size={16} aria-hidden="true" />
        <input id={cardListId + '-input'} type="search" placeholder="카드 이름 또는 번호 검색"
          list={cardListId} bind:value={cardQuery} />
      </div>
      <datalist id={cardListId}>
        {#each filterCards.values() as card (card.id)}
          <option value={card.id}>{card.name}</option>
        {/each}
      </datalist>
      {#if cardQuery.trim()}
        {#if filterCardName}<span>{filterCardName}</span>{/if}
        <button type="button" class="text-button" onclick={() => cardQuery = ''}>카드 필터 해제</button>
      {/if}
    </div>
    <div class="deck-filter">
      <div class="color-options" role="group" aria-label="덱 색상">
        {#each colors as option (option.id)}
          <button class:chosen={option.id === color} aria-pressed={option.id === color}
            disabled={analyzing} onclick={() => selectColor(option.id)}>
            {#if option.id}<span class="color-dot" data-color={option.id}></span>{/if}
            {option.name}
          </button>
        {/each}
      </div>
      {#if !catalogOnly && (view || canManageDecks)}
        <div class="deck-tools">
          {#if view}
            <Select class="deck-sort" label="덱 정렬" options={sortOptions} bind:value={sort} />
          {/if}
          {#if canManageDecks}
            {#if !analyzing && advice.length}
              <div class="deck-results-anchor" bind:this={resultsAnchor} inert={Boolean(dockedResults)}>
                {@render analysisResultsButton(false)}
              </div>
            {:else}
              <button class="button" class:outline={analyzing} class:primary={!analyzing}
                aria-haspopup={analyzing || codex.status === 'connected' ? 'dialog' : undefined}
                onclick={openAnalysis} disabled={!analyzing && (!canAnalyze || loading)}>
                <CodexIcon /> {analyzing ? '상태 확인' : codex.status === 'connected' ? 'Codex로 분석' : 'Codex 연결'}
              </button>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
    {#if error && !analysisKey}
      <div class="notice warning" role="alert"><CircleAlert size={17} /><span>{error}</span></div>
    {/if}
    {#if view?.scanId && view.incomplete}
      <div class="notice warning" role="status"><CircleAlert size={17} />{scan?.mode === 'manual'
        ? '직접 입력한 수량으로 덱을 비교합니다. 보유 기록이 없는 카드는 부족 수량에 포함됩니다.'
        : '스캔이 중간에 끝났거나 검토할 카드가 남아 있어 부족 수량이 크게 표시될 수 있습니다.'}</div>
    {/if}
  </section>

  {#if !catalogOnly && !view?.scanId}
    <section class="panel deck-empty">
      <span class="empty-icon"><Layers2 size={23} aria-hidden="true" /></span>
      <h2>{loading ? '덱 자료를 불러오는 중' : '보유 수량을 등록해 주세요'}</h2>
      {#if !loading}<p>카드풀에서 수량을 직접 입력하거나 카드 목록을 스캔하세요.</p>{/if}
      {#if !loading && onScan}<button class="button primary" onclick={onScan}>카드 스캔으로 이동</button>{/if}
    </section>
  {:else if !selected}
    <section class="panel deck-empty">
      <span class="empty-icon"><Layers2 size={23} aria-hidden="true" /></span>
      <h2>{loading ? (catalogOnly ? '덱 자료를 불러오는 중' : '덱을 비교하는 중')
        : cardQuery.trim() ? '현재 조건에서 이 카드를 포함한 덱이 없습니다' : '이 색상의 덱 자료가 없습니다'}</h2>
      {#if !loading && codexOnly && advice.length}
        <button class="button outline" onclick={() => codexOnly = false}>Codex 추천 필터 해제</button>
      {/if}
    </section>
  {:else}
    <div class="deck-layout" aria-busy={loading} inert={loading}>
      <section class="panel deck-list" aria-label="추천 덱 목록">
        <div class="deck-list-title">
          <div class="deck-list-heading">
            <h2>추천 덱</h2>
            <span class="deck-list-count">{shownDecks.length}개</span>
          </div>
          {#if canManageDecks}
            <button type="button" class="button outline deck-advice-filter" aria-pressed={codexOnly}
              disabled={!advice.length} onclick={() => codexOnly = !codexOnly}>
              <CodexIcon size={13} /> Codex 추천 모아보기
            </button>
          {/if}
        </div>
        <div class="deck-list-scroll">
          {#each shownDecks as deck (deck.id)}
            <div class="deck-choice-row" class:chosen={selected.id === deck.id}>
              {@render cardPreview(deck.hero)}
              <button type="button" class="deck-choice" aria-pressed={selected.id === deck.id}
                onclick={() => selectDeck(deck.id)}>
                <span class="deck-choice-text">
                  <strong>{deck.name}</strong>
                  <span class="deck-meta">
                    {@render rankBadges(deck)}
                    {#if !catalogOnly}<small>메인 {50 - deck.mainMissing}/50장</small>{/if}
                  </span>
                </span>
                {#if adviceNotes.has(deck.id)}<CodexIcon size={16} label="Codex 추천" />{/if}
              </button>
            </div>
          {/each}
        </div>
      </section>

      <section class="panel deck-detail" aria-label="선택한 덱" bind:this={detailPanel}
        style:--deck-header-height={`${detailHeaderHeight}px`}>
        {#if displayed}{@render detailContents(displayed)}{/if}
      </section>
      {#if measuring && detailPanel}
        <section class="panel deck-detail deck-detail-probe" bind:this={probe} inert
          style:inline-size={`${detailPanel.offsetWidth}px`}>
          {@render detailContents(measuring, true)}
        </section>
      {/if}
    </div>
  {/if}
</div>

{#if scrollViewport && (analysisKey || activeAnalysis) && api.codexModels}
  <CodexAnalysisDialog loadModels={api.codexModels} visible={!!analysisKey} {preferredChoice} {analyzing} {stage} {stopping}
    scope={color ? colors.find(option => option.id === color)!.name : '전체 색상'} decks={activeAnalysis?.decks ?? view?.decks ?? []}
    recommendations={advice} {error} onConfirm={analyze} onStop={stop} onClose={() => analysisKey = ''}
    onSelect={selectDeck} />
{/if}

{#if scrollViewport && cardDetail}
  {@const local = artwork[cardDetail.id]}
  <CollectionCardDetail card={cardDetail} trigger={activeCard?.trigger}
    {local} {scan} {dropRates} {onReview}
    quantity={catalogOnly && !onReview ? undefined : collectionQuantityLabel(cardDetail.quantity, coverage)}
    onClose={() => activeCard = undefined} />
{/if}
