<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { ArrowUpRight, ChevronDown, LoaderCircle, RefreshCw } from '@lucide/svelte';
  import { metaSources, observationLabel } from '../functions/tier-consensus.mjs';
  import type { MetaStanding } from './model';

  let { rows, checked, savedReportDates, openSource, fetchedAt, publicTierAt, onRefresh, loading,
    refreshDisabled, tierMessage }: {
    rows: MetaStanding[]; checked: string[]; savedReportDates: Record<string, string>; openSource: (url: string) => void;
    fetchedAt?: string; publicTierAt?: string; onRefresh: () => void; loading: boolean;
    refreshDisabled: boolean; tierMessage: string;
  } = $props();
  const date = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Asia/Seoul'
  });
  let expanded = $state(false);
  const minimumLoadingMs = 800;
  let minimumElapsed = $state(untrack(() => !loading));
  let minimumTimer: ReturnType<typeof setTimeout>;
  const busy = $derived(loading || !minimumElapsed);
  const initialLoading = $derived(busy && !rows.length && !fetchedAt);

  function startIndicator() {
    clearTimeout(minimumTimer);
    minimumElapsed = false;
    minimumTimer = setTimeout(() => { minimumElapsed = true; }, minimumLoadingMs);
  }

  function refresh() {
    startIndicator();
    onRefresh();
  }

  onMount(() => {
    if (!minimumElapsed) startIndicator();
  });
  onDestroy(() => clearTimeout(minimumTimer));

  const sourceById = new Map(metaSources.map(s => [s.id, s]));
  const names: Record<string, string> = {
    'yellow-wargreymon': '황색 워그레이몬', 'black-zephagamon': '흑색 제퍼가몬', 'blue-green-aggro': '청록 어그로',
    'green-nidhoggmon': '녹색 니즈헤그몬', 'blue-green-imperialdramon': '청록 황제드라몬',
    'blue-yukinamon': '청색 설녀몬', 'red-rubeusdramon': '적색 루베우스드라몬', 'yellow-shinegreymon': '황색 샤인그레이몬',
    'red-wargreymon': '적색 워그레이몬', 'blue-omnimon': '청색 오메가몬', 'red-omnimon': '적색 오메가몬',
    'green-grankuwagamon': '녹색 그랜쿠가몬', 'green-ceresmon': '녹색 케레스몬', 'mega-control': '궁극체 컨트롤',
    'black-diaboromon': '흑색 디아블로몬', 'green-bancholeomon': '녹색 반쵸레오몬', 'blue-ulforceveedramon': '청색 알포스브이드라몬',
    'purple-metalgarurumon': '자색 메탈가루몬', 'purple-metalgarurumon-plutomon': '메탈가루몬 · 플루토몬',
    'purple-anubismon': '자색 아누비스몬', 'purple-lilithmon': '자색 리리스몬', 'yellow-security-control': '황색 시큐리티 컨트롤',
    'black-d-brigade': '흑색 D-브리가드', 'red-ancientgreymon': '적색 에이션트그레이몬', 'red-gallantmon': '적색 듀크몬',
    'red-ragnaloardmon-control': '적색 라그나로드몬 컨트롤', 'yellow-red-magnaangemon': '황적 홀리엔젤몬',
    'black-red-ragnaloardmon': '흑적 라그나로드몬', 'purple-devimon': '자색 데블몬',
    'purple-lilithmon-plutomon': '리리스몬 · 플루토몬', 'black-greymon-wargreymon': '흑색 그레이몬 · 워그레이몬',
    'green-herculeskabuterimon': '녹색 헤라클레스캅테리몬', 'green-leomon': '녹색 레오몬', 'green-megagargomon': '녹색 세인트가르고몬',
    'imperialdramon-rookie-rush': '황제드라몬 루키 러시', 'mastemon-purple-yellow': '자황 마스테몬',
    'purple-anubismon-mastemon': '아누비스몬 · 마스테몬', 'ragnaloardmon-mega-zoo': '라그나로드몬 메가 주',
    'red-ragnaloardmon': '적색 라그나로드몬', 'white-omnimon-alter-s': '백색 오메가몬 Alter-S',
    'black-darkdramon': '흑색 다크드라몬', 'blue-ancientgarurumon': '청색 에이션트가루몬',
    'purple-myotismon': '자색 묘티스몬', 'red-shinegreymon': '적색 샤인그레이몬', 'purple-beelzemon': '자색 베르제브몬',
    'purple-plutomon': '자색 플루토몬', 'yellow-red-magnadramon-security-control': '황적 홀리드라몬 시큐리티 컨트롤'
  };
  const ranked = $derived(rows.filter(row => row.tier !== null).length);
</script>

<section class="panel standings" aria-label="종합 티어">
  <div class="heading">
    <h2>종합 티어</h2>
    <button type="button" class="button outline" disabled={busy || refreshDisabled} onclick={refresh}>
      <RefreshCw size={15} class={busy ? 'spinner' : ''} aria-hidden="true" /> 티어덱 갱신
    </button>
  </div>
  <div class="results" aria-busy={busy}>
    {#if initialLoading}
      <div class="loading" role="status">
        <LoaderCircle class="spinner" size={18} aria-hidden="true" /> 티어 불러오는 중…
      </div>
    {:else}
      {#if rows.length || fetchedAt}
        <p class="summary-info">
          {#if rows.length}출처 {checked.length}곳 · 산정 {ranked}종{/if}
          {#if fetchedAt}
            {#if rows.length} · {/if}
            <span title={publicTierAt ? '마지막 서버 갱신 (한국 시간)' : '기본 자료 기준 (한국 시간)'}>
              <time datetime={fetchedAt}>{date.format(new Date(fetchedAt))}</time> 기준
            </span>
          {/if}
        </p>
      {/if}
      <small class="refresh-status" role="status">{tierMessage}</small>
      {#each (expanded ? rows : rows.slice(0, 5)) as row, i (row.id)}
        <details class="standing">
          <summary>
            <small class="place">{row.tier !== null ? i + 1 : '—'}</small>
            <span class="deck-badge" data-tier={row.tier}>{row.tier !== null ? `Tier ${row.tier}` : '근거 부족'}</span>
            <strong>{names[row.id] ?? row.id.replaceAll('-', ' ')}</strong>
            <small class="count">출처 · {row.observations.length}</small><ChevronDown size={14} />
          </summary>
          <div class="evidence">
            {#if row.tier !== null}<small>환산 평균 {row.score?.toFixed(2)} · 평가 자료군 {row.groups}개</small>
            {:else}<small>서로 다른 자료군의 평가가 더 필요합니다.</small>{/if}
            <div class="links">
              {#each row.observations as item (item.source)}
                {@const source = sourceById.get(item.source)}
                {#if source}<button class="text-button" onclick={() => openSource(source.url)}>{source.name} · {observationLabel(source, item.value)}{savedReportDates[source.id] ? ' · 이전 확인' : ''} <ArrowUpRight size={12} /></button>{/if}
              {/each}
            </div>
          </div>
        </details>
      {/each}
      {#if rows.length}
        <div class="foot">
          {#if rows.length > 5}<button class="text-button" aria-expanded={expanded} onclick={() => expanded = !expanded}>{expanded ? '상위 5종만 보기' : `전체 ${rows.length}종 보기`}</button>{/if}
          <details class="method">
            <summary>집계 기준과 출처</summary>
            <div class="method-body">
              <p>S·A·B·C·D는 1~5로, Gamerch의 Tier 0은 1로 환산합니다. LDCC 대회는 덱별 최고 성적을 사용해 4강 이내를 1, 8강을 2로 반영합니다.</p>
              <p>자료가 겹치는 Digimon Lines·Game8·GachaGo는 평균 한 표, 같은 LDCC 대회를 다룬 AlysionCards·DigimonAlysion.com도 평균 한 표입니다. 모의전과 Card Nexus 마스터 기록은 각각 반 표입니다.</p>
              <p>Card Nexus는 덱 계열을 식별한 한국어 목록의 마스터 게시 건수를 셉니다. 4개 이상 계열이 확인되면 건수 상위 25%를 1, 다음 25%를 2, 나머지를 3으로 환산하며 같은 건수에는 같은 점수를 줍니다. 가이드나 대회를 포함해 두 자료군 이상일 때 가중 평균을 반올림합니다. 빠진 출처는 계산에서 제외합니다.</p>
              <div class="links">{#each metaSources as source (source.id)}
                <button class="text-button" onclick={() => openSource(source.url)}>{source.name}{savedReportDates[source.id] ? ` · ${date.format(new Date(savedReportDates[source.id]))} 확인` : checked.includes(source.id) ? '' : ' · 조회 실패'} <ArrowUpRight size={12} /></button>
              {/each}</div>
            </div>
          </details>
        </div>
      {/if}
    {/if}
  </div>
</section>

<style>
  .standings { margin-block-end: var(--workspace-block-gap); padding: 14px var(--workspace-toolbar-inset); }
  .heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 12px; }
  .heading .button { min-height: 32px; }
  .results { --standing-row-height: 36px; display: flow-root; }
  .loading {
    /* Reserve the five collapsed rows plus their summary and footer. */
    min-block-size: calc(5 * (var(--standing-row-height) + 1px) + 62px);
    display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--muted); font-size: 13px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .standings :global(.spinner) { animation: spin 900ms linear infinite; }
  }
  @keyframes spin { to { transform: rotate(1turn); } }
  .summary-info { margin: 4px 0 8px; text-align: start; }
  .summary-info > span { white-space: nowrap; }
  .refresh-status:empty { display: none; }
  .refresh-status { display: block; margin-block: 4px 8px; }
  h2 { margin: 0; font-size: 15px; }
  small, .summary-info, .method { color: var(--muted); font-size: 12px; }
  .standing { border-block-start: 1px solid var(--section-divider); }
  summary { cursor: pointer; }
  .standing > summary { display: grid; grid-template-columns: 2ch max-content minmax(0, 1fr) auto 14px; gap: 10px; align-items: center; min-height: var(--standing-row-height); font-size: 13px; }
  .standing > summary::-webkit-details-marker { display: none; }
  .place, .count { font-variant-numeric: tabular-nums; }
  .standing[open] > summary :global(svg) { transform: rotate(180deg); }
  details::details-content { display: grid; grid-template-rows: 0fr; }
  details[open]::details-content { grid-template-rows: 1fr; }
  .evidence, .method-body { min-block-size: 0; overflow: hidden; }
  .evidence > small { display: block; padding-block-start: 3px; }
  .evidence > .links { padding-block-end: 12px; }
  @media (prefers-reduced-motion: no-preference) {
    details::details-content {
      transition: grid-template-rows 180ms ease-in-out, content-visibility 180ms allow-discrete;
    }
    .standing > summary :global(svg) { transition: transform 180ms ease-in-out; }
  }
  .links { display: flex; gap: 4px 14px; flex-wrap: wrap; }
  .text-button { margin: 0; min-height: 26px; }
  .foot { display: grid; align-items: start; border-block-start: 1px solid var(--section-divider); padding-block-start: 7px; }
  .foot > * { grid-area: 1 / 1; }
  .foot > button { justify-self: start; z-index: 1; }
  .method > summary { width: fit-content; min-height: 26px; align-content: center; }
  .foot > button + .method > summary { margin-inline-start: auto; }
  .method p { max-inline-size: 75ch; margin: 8px 0; line-height: 1.55; }
  @container deck-workspace (max-width: 410px) {
    .standing > summary { grid-template-columns: 2ch max-content minmax(0, 1fr) 14px; gap: 6px; }
    .count { display: none; }
  }
</style>
