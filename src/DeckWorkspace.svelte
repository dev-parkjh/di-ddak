<script lang="ts">
  import { onDestroy } from 'svelte';
  import { ArrowUpRight, CircleAlert, Layers2, PackageOpen, RefreshCw } from '@lucide/svelte';
  import CodexIcon from './components/CodexIcon.svelte';
  import CardArt from './CardArt.svelte';
  import CollectionCardDetail from './CollectionCardDetail.svelte';
  import ProductArt from './ProductArt.svelte';
  import Select from './Select.svelte';
  import { openCardDetail } from './lib/card-detail-transition';
  import { collectionQuantityLabel, enrichDeckCard, type ScanCoverage } from './lib/collection-catalog';
  import { localCardArt } from './lib/personal-art';
  import type { Advice, Art, CodexStatus, Color, DeckCard, DeckPlan, DeckView, PackDropRates, Scan } from './model';

  let { scan, coverage, codex, dropRates, onScan, onConnect, onReview }: {
    scan: Scan | null; coverage: ScanCoverage; codex: CodexStatus; onScan?: () => void; onConnect: () => void;
    dropRates?: PackDropRates; onReview?: (id: string) => void;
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
  let view = $state<DeckView | null>(null);
  let color = $state<Color | ''>('');
  let sort = $state<(typeof sortOptions)[number]['value']>('recommended');
  let selectedId = $state('');
  let tab = $state<'missing' | 'all' | 'sources'>('missing');
  let error = $state('');
  let loading = $state(true);
  let refreshing = $state(false);
  let analyzing = $state(false);
  let advice = $state<Advice[]>([]);
  let artwork = $state<Record<string, Art>>({});
  let activeCard = $state.raw<{ card: DeckCard; trigger: HTMLButtonElement }>();
  let request = 0;
  let adviceRequest = 0;
  let shownScanId: string | null = null;

  const canAnalyze = $derived(Boolean(scan?.cards.length && view?.decks.length));
  const ordered = $derived.by(() => {
    // The planner returns decks in order of completion using owned cards and substitutes.
    const decks = view?.decks ?? [];
    return sort === 'tier' ? [...decks].sort((a, b) =>
      (a.tier ?? Number.MAX_SAFE_INTEGER) - (b.tier ?? Number.MAX_SAFE_INTEGER)) : decks;
  });
  const selected = $derived(ordered.find((deck) => deck.id === selectedId) ?? ordered[0]);
  const note = $derived(advice.find((pick) => pick.deckId === selected?.id)?.note);
  const cardDetail = $derived(activeCard && enrichDeckCard(activeCard.card, scan?.cards ?? [], coverage));
  const lines = $derived(selected?.lines
    .filter((line) => tab === 'all' || line.missing)
    .sort((a, b) => tab === 'missing'
      ? Number(b.core) - Number(a.core) || b.missing - a.missing : Number(b.egg) - Number(a.egg)) ?? []);

  $effect(() => {
    const ids = view?.decks.flatMap(deck => deck.hero ? [deck.hero.id] : []) ?? [];
    if (tab !== 'sources') {
      for (const line of lines) {
        ids.push(line.card.id);
        ids.push(...line.substitutes.map(sub => sub.card.id));
      }
    }
    let current = true;
    void localCardArt(ids).then(images => { if (current) artwork = images; });
    return () => { current = false; };
  });

  function explain(value: unknown) {
    error = String(value instanceof Error ? value.message : value)
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }

  async function read(nextColor: Color | '', nextScan: string | null) {
    const sequence = ++request;
    if (shownScanId !== nextScan) {
      advice = [];
      shownScanId = nextScan;
    }
    loading = true;
    error = '';
    try {
      const next = await api.decks(nextColor);
      if (sequence === request) view = next;
    } catch (value) {
      if (sequence === request) explain(value);
    } finally {
      if (sequence === request) loading = false;
    }
  }

  $effect(() => {
    // Observe corrected scans as well as newly created ones.
    const currentScan = scan;
    void read(color, currentScan?.id ?? null);
  });

  function selectColor(next: Color | '') {
    if (color === next) return;
    advice = [];
    selectedId = '';
    tab = 'missing';
    color = next;
  }

  async function refresh() {
    refreshing = true;
    error = '';
    try {
      await api.refreshDecks();
      advice = [];
      await read(color, scan?.id ?? null);
    } catch (value) {
      explain(value);
    } finally {
      refreshing = false;
    }
  }

  async function analyze() {
    if (!canAnalyze || analyzing) return;
    if (codex.status !== 'connected') return onConnect();
    const sequence = ++adviceRequest;
    analyzing = true;
    error = '';
    try {
      const response = await api.codexAdvice(color);
      if (sequence === adviceRequest) {
        advice = response;
        selectedId = response[0]?.deckId ?? '';
      }
    } catch (value) {
      if (sequence === adviceRequest) explain(value);
    } finally {
      if (sequence === adviceRequest) analyzing = false;
    }
  }

  async function stop() {
    ++adviceRequest;
    analyzing = false;
    await api.codexStop().catch(explain);
  }

  async function open(url: string) {
    try { await api.openDeckSource(url); } catch (value) { explain(value); }
  }

  function showCard(card: DeckCard, button: HTMLButtonElement) {
    openCardDetail(button, trigger => activeCard = { card, trigger });
  }

  onDestroy(() => {
    request++;
    adviceRequest++;
    if (analyzing) void api.codexStop().catch(() => {});
  });
</script>

{#snippet cardPreview(card: DeckCard | undefined)}
  {#if card}
    <button type="button" class="card-detail-trigger deck-card-preview" aria-haspopup="dialog"
      aria-label={`${card.name} ${card.id} 상세 보기`} onclick={(event) => showCard(card, event.currentTarget)}>
      <CardArt {card} local={artwork[card.id]} />
    </button>
  {:else}
    <CardArt {card} />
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

<div class="deck-workspace">
  <section class="panel deck-toolbar" aria-label="덱 추천 필터와 도구">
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
      {#if view || canManageDecks}
        <div class="deck-tools">
          {#if view}
            <Select class="deck-sort" label="덱 정렬" options={sortOptions} bind:value={sort} />
          {/if}
          {#if canManageDecks}
            <button class="button outline icon-button" aria-label="덱 자료 새로고침" title="덱 자료 새로고침"
              onclick={refresh} disabled={refreshing || loading || analyzing}>
              <RefreshCw size={17} class={refreshing ? 'spin' : ''} />
            </button>
            {#if import.meta.env.MODE !== 'public'}
              {#if analyzing}
                <button class="button outline" onclick={stop}><CodexIcon /> Codex 분석 중지</button>
              {:else}
                <button class="button primary" onclick={analyze} disabled={!canAnalyze || loading || refreshing}>
                  <CodexIcon /> {codex.status === 'connected' ? 'Codex로 분석' : 'Codex 연결'}
                </button>
              {/if}
            {/if}
          {/if}
        </div>
      {/if}
    </div>
    {#if error}
      <div class="notice warning" role="alert"><CircleAlert size={17} /><span>{error}</span></div>
    {/if}
    {#if view?.scanId && view.incomplete}
      <div class="notice warning" role="status"><CircleAlert size={17} />스캔이 중간에 끝났거나 검토할 카드가 남아 있어 부족 수량이 크게 표시될 수 있습니다.</div>
    {/if}
    {#if canAnalyze && codex.status === 'connected'}
      <p class="deck-transmission">Codex 분석에는 덱별 부족 수량과 대체 후보가 전송됩니다.</p>
    {/if}
  </section>

  {#if !view?.scanId}
    <section class="panel deck-empty">
      <span class="empty-icon"><Layers2 size={23} aria-hidden="true" /></span>
      <h2>{loading ? '덱 자료를 불러오는 중' : '보유 카드 스캔이 필요합니다'}</h2>
      {#if !loading && onScan}<button class="button primary" onclick={onScan}>카드 스캔으로 이동</button>{/if}
    </section>
  {:else if !selected || loading}
    <section class="panel deck-empty">
      <span class="empty-icon"><Layers2 size={23} aria-hidden="true" /></span>
      <h2>{loading ? '덱을 비교하는 중' : '이 색상의 덱 자료가 없습니다'}</h2>
    </section>
  {:else}
    <div class="deck-layout">
      <section class="panel deck-list" aria-label="추천 덱 목록">
        <div class="deck-list-title"><h2>추천 덱</h2><span>{ordered.length}개</span></div>
        {#each ordered as deck (deck.id)}
          <div class="deck-choice-row" class:chosen={selected.id === deck.id}>
            {@render cardPreview(deck.hero)}
            <button type="button" class="deck-choice" aria-pressed={selected.id === deck.id}
              onclick={() => { selectedId = deck.id; tab = 'missing'; }}>
              <span class="deck-choice-text">
                <strong>{deck.name}</strong>
                <span class="deck-meta">
                  {@render rankBadges(deck)}
                  <small>메인 {50 - deck.mainMissing}/50장</small>
                </span>
              </span>
              {#if advice.some((pick) => pick.deckId === deck.id)}<CodexIcon size={16} label="Codex 추천" />{/if}
            </button>
          </div>
        {/each}
      </section>

      <section class="panel deck-detail" aria-label="선택한 덱">
        <div class="deck-overview">
          {@render cardPreview(selected.hero)}
          <div class="deck-overview-text">
            <h2>{selected.name}</h2>
            <div class="deck-meta">
              {@render rankBadges(selected)}
              {#if selected.style}<small>{selected.style}</small>{/if}
            </div>
            <p>메인 {50 - selected.mainMissing}/50장 · 디지타마 {selected.eggs - selected.missingEggs}/{selected.eggs}장</p>
            <div class="deck-references">
              <button class="text-button" onclick={() => open(selected.url)}>
                {selected.masterUrl === selected.url ? '마스터 도달 기록' : '덱 출처'} <ArrowUpRight size={13} />
              </button>
              {#if selected.masterUrl && selected.masterUrl !== selected.url}
                <button class="text-button" onclick={() => open(selected.masterUrl!)}>마스터 도달 기록 <ArrowUpRight size={13} /></button>
              {/if}
              {#if selected.guide}<button class="text-button" onclick={() => open(selected.guide!)}>원본 가이드 <ArrowUpRight size={13} /></button>{/if}
            </div>
          </div>
          <div class="deck-cost">
            <span>원본 합성 예상 CP</span>
            <strong>{format.format(selected.cost.cp)} CP</strong>
            {#if selected.cost.unknown}<small>{selected.cost.unknown}장 비용 미확인</small>{/if}
            <span class="adapted-cost">대체 반영 시 <b>{format.format(selected.adaptedCost.cp)} CP</b></span>
            {#if selected.adaptedCost.unknown}<small>{selected.adaptedCost.unknown}장 비용 미확인</small>{/if}
          </div>
        </div>

        {#if note}<div class="deck-advice"><CodexIcon label="Codex 분석" /><p>{note}</p></div>{/if}
        <div class="result-tabs deck-tabs" aria-label="덱 상세 보기">
          <button class:current={tab === 'missing'} aria-pressed={tab === 'missing'} onclick={() => tab = 'missing'}>
            부족 카드 <span>{selected.mainMissing + selected.missingEggs}장</span>
          </button>
          <button class:current={tab === 'all'} aria-pressed={tab === 'all'} onclick={() => tab = 'all'}>전체 덱</button>
          <button class:current={tab === 'sources'} aria-pressed={tab === 'sources'} onclick={() => tab = 'sources'}>획득처</button>
        </div>

        {#if tab === 'sources'}
          <div class="deck-sources">
            {#each selected.sources as source (source.id)}
              <div class="acquisition">
                <ProductArt {source} />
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
                    <CardArt card={line.card} local={artwork[line.card.id]} />
                    <span>
                      <span class="deck-line-name"><strong>{line.card.name}</strong>{#if line.core}<span>핵심</span>{/if}</span>
                      <small>{line.card.id}{line.egg ? ' · 디지타마' : line.card.level ? ` · Lv.${line.card.level}` : ''}{line.card.rarity ? ` · ${line.card.rarity}` : ''}</small>
                    </span>
                  </button>
                  {#if line.missing || line.substitutes.length}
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
                          <small>보유 대체 카드</small>
                          {#each line.substitutes as alternative (alternative.card.id)}
                            <button type="button" class="card-detail-trigger substitute" aria-haspopup="dialog"
                              aria-label={`${alternative.card.name} ${alternative.card.id} 상세 보기`}
                              onclick={(event) => showCard(alternative.card, event.currentTarget)}>
                              <CardArt card={alternative.card} local={artwork[alternative.card.id]} />
                              <span>
                                <strong>{alternative.card.name} {alternative.count}장</strong>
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
                  <b class:is-missing={line.missing > 0}>{line.missing ? `${line.missing}장 부족` : `${line.owned}/${line.need}장`}</b>
                  {#if line.missing}<small>보유 {line.owned}/{line.need}장</small><small>{line.card.unitCP === null ? 'CP 미확인' : `${format.format(line.card.unitCP * line.missing)} CP`}</small>{/if}
                </div>
              </div>
            {:else}
              <div class="empty"><strong>원본 덱을 구성할 수 있습니다</strong></div>
            {/each}
          </div>
        {/if}
        {#if view}
          <div class="deck-footnote">
            <button class="text-button" onclick={() => open(view!.sources.crafting)}>일반판 예상 CP 기준 <ArrowUpRight size={12} /></button>
            <span>·</span><button class="text-button" onclick={() => open(view!.sources.cards)}>카드 자료 <ArrowUpRight size={12} /></button>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

{#if cardDetail}
  {@const local = artwork[cardDetail.id]}
  <CollectionCardDetail card={cardDetail} trigger={activeCard?.trigger}
    {local} {scan} {coverage} {dropRates} {onReview} quantity={collectionQuantityLabel(cardDetail.quantity, coverage)}
    onClose={() => activeCard = undefined} />
{/if}
