<script lang="ts">
  import { cardDisplayStats } from '../lib/card-details';
  import { COLOR_LABELS, TYPE_LABELS } from '../lib/collection-catalog';
  import type { Color, DeckCard } from '../model';

  type ChartLine = { card: Pick<DeckCard, 'id' | 'type' | 'level' | 'colors'>; need: number; egg: boolean };
  let { deck, metric = $bindable('cost'), showEmptyAxis = false }: {
    deck: { id: string; lines: ChartLine[] }; metric?: 'level' | 'cost'; showEmptyAxis?: boolean;
  } = $props();
  const controlId = $props.id();
  const highestCost = 10;
  const metrics = [{ value: 'cost', label: 'Cost' }, { value: 'level', label: 'Level' }] as const;
  type Bucket = number | 'Tamer' | 'Option';
  const colorOrder = Object.keys(COLOR_LABELS) as Color[];

  const distribution = $derived.by(() => {
    const byLevel = metric === 'level';
    const values = new Set(byLevel ? [3, 4, 5, 6, 7] : Array.from({ length: highestCost + 1 }, (_, i) => i));
    const groups = new Map<string, { colors: Color[]; label: string; counts: Map<Bucket, number> }>();
    let unknown = 0;
    for (const { card, need, egg } of deck.lines) {
      if (egg || !need) continue;
      const stats = cardDisplayStats(card.id);
      const type = stats?.type ?? card.type;
      let bucket: Bucket;
      if (byLevel && (type === 'Tamer' || type === 'Option')) {
        bucket = type;
      } else {
        const value = byLevel ? stats?.level ?? card.level : stats?.cost;
        if (value == null) {
          unknown += need;
          continue;
        }
        bucket = byLevel ? value : Math.min(value, highestCost);
        values.add(bucket);
      }
      const colors = colorOrder.filter(color => (stats?.colors ?? card.colors).includes(color));
      const label = colors.map(color => COLOR_LABELS[color]).join('·') || '색상 미확인';
      let group = groups.get(label);
      if (!group) {
        group = { colors, label, counts: new Map() };
        groups.set(label, group);
      }
      group.counts.set(bucket, (group.counts.get(bucket) ?? 0) + need);
    }

    const axis: Bucket[] = [...values].sort((a, b) => a - b);
    if (byLevel) axis.push('Tamer', 'Option');
    const buckets = axis.map(value => {
      const segments = [...groups.values()].flatMap(({ colors, label, counts }) => {
        const count = counts.get(value);
        return count ? [{ colors, label, count }] : [];
      });
      const total = segments.reduce((sum, segment) => sum + segment.count, 0);
      if (typeof value === 'string') {
        return { segments, total, tick: TYPE_LABELS[value], label: TYPE_LABELS[value], showZero: true };
      }
      const tick = byLevel ? `Lv.${value}` : value === highestCost ? '10+' : String(value);
      const label = byLevel ? `Level ${value}` : `Cost ${tick}`;
      return { segments, total, tick, label, showZero: false };
    });
    const mixed = groups.size > 1 || [...groups.values()].some(group => group.colors.length > 1);
    return { buckets, mixed, unknown, peak: Math.max(...buckets.map(bucket => bucket.total)) };
  });

  let hover = $state<{ deckId: string; metric: typeof metric; index: number; x: number; y: number }>();
  let tipWidth = $state(0);
  let tipHeight = $state(0);
  const active = $derived(hover && hover.deckId === deck.id && hover.metric === metric && distribution.mixed
    ? distribution.buckets[hover.index] : undefined);

  function showAt(index: number, x: number, y: number) {
    hover = { deckId: deck.id, metric, index, x, y };
  }

  function showAtColumn(index: number, button: HTMLElement) {
    const rect = button.getBoundingClientRect();
    showAt(index, rect.left + rect.width / 2, rect.top);
  }

  function tooltipPosition(point: number, size: number, limit: number, side: 'right' | 'above') {
    const before = point - size - 12;
    const after = point + 12;
    const max = limit - size - 4;
    const position = side === 'above'
      ? (before >= 4 ? before : after)
      : (after <= max ? after : before);
    return Math.max(4, Math.min(position, max));
  }
</script>

{#snippet swatch(colors: Color[])}
  {#each colors as color}
    <span class="stripe color-dot" data-color={color}></span>
  {/each}
{/snippet}

<figure>
  <figcaption>
    <fieldset class="metric-control" aria-label="덱 분포 기준">
      {#each metrics as option}
        <label>
          <input type="radio" name={controlId} value={option.value} bind:group={metric} />
          <span>{option.label}</span>
        </label>
      {/each}
    </fieldset>
  </figcaption>
  {#if distribution.peak || showEmptyAxis}
    <div class="plot" class:level-plot={metric === 'level'} style:--columns={distribution.buckets.length}>
      {#each distribution.buckets as bucket, index}
        <button type="button" class="column" disabled={!distribution.mixed || !bucket.total}
          aria-label={`${bucket.label} ${bucket.total}장. ${bucket.segments.map(s => `${s.label} ${s.count}장`).join(', ')}`}
          onpointerenter={e => { if (e.pointerType !== 'touch') showAt(index, e.clientX, e.clientY); }}
          onpointermove={e => { if (e.pointerType !== 'touch') showAt(index, e.clientX, e.clientY); }}
          onpointerleave={() => hover = undefined}
          onfocus={e => { if (e.currentTarget.matches(':root[data-keyboard-navigation] :focus-visible')) showAtColumn(index, e.currentTarget); }}
          onclick={e => { if (e.detail === 0 || !hover) showAtColumn(index, e.currentTarget); }}
          onblur={() => hover = undefined} onkeydown={e => { if (e.key === 'Escape') hover = undefined; }}>
          <span class="track" aria-hidden="true">
            {#if bucket.total || bucket.showZero}<span class="count">{bucket.total}</span>{/if}
            {#if bucket.total}
              <span class="bar" style:height={`${bucket.total / distribution.peak * 100}%`}>
                {#each bucket.segments as segment}
                  <span class="segment" style:flex-grow={segment.count}>{@render swatch(segment.colors)}</span>
                {/each}
              </span>
            {/if}
          </span>
          <span class="tick" aria-hidden="true">{bucket.tick}</span>
        </button>
      {/each}
    </div>
  {:else if metric === 'level' && !distribution.unknown}
    <small>메인 덱에 카드가 없습니다.</small>
  {/if}
  {#if distribution.unknown}<small>{metric === 'level' ? 'Level' : 'Cost'} 미확인 {distribution.unknown}장</small>{/if}
  {#if active?.total && hover}
    <div class="chart-tooltip" role="tooltip" popover="manual" {@attach node => { node.showPopover?.(); }}
      bind:offsetWidth={tipWidth} bind:offsetHeight={tipHeight}
      style:left={`${tooltipPosition(hover.x, tipWidth, window.innerWidth, 'right')}px`}
      style:top={`${tooltipPosition(hover.y, tipHeight, window.innerHeight, 'above')}px`}>
      {#each active.segments as segment}
        <div class="tooltip-row">
          <span class="swatch" role="img" aria-label={segment.label}>{@render swatch(segment.colors)}</span>
          <strong>{segment.count}장</strong>
        </div>
      {/each}
    </div>
  {/if}
</figure>

<style>
  figure { margin: 0; }
  figcaption { margin-block-end: 12px; }
  .metric-control {
    display: inline-flex; margin: 0; padding: 2px; border: 1px solid var(--panel-border); border-radius: 6px;
    background: var(--control-surface); font-size: 11px; font-weight: 650;
  }
  .metric-control label { position: relative; cursor: pointer; }
  .metric-control input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
  .metric-control span { display: block; padding: 2px 8px; border-radius: 4px; color: var(--muted); }
  .metric-control input:checked + span { background: var(--wash); color: var(--accent); }
  :global(:root[data-keyboard-navigation]) .metric-control input:focus-visible + span { outline: 2px solid var(--accent); }
  .plot { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); font-variant-numeric: tabular-nums; }
  .level-plot { grid-template-columns: repeat(calc(var(--columns) - 2), minmax(0, 1fr)) minmax(31px, 1fr) minmax(23px, 1fr); }
  .column {
    min-width: 0; border: 0; padding: 0; background: transparent; text-align: center; color: inherit;
    font: inherit; opacity: 1; cursor: default;
  }
  .column:enabled { cursor: help; }
  .track {
    height: 44px; padding-top: 12px; border-bottom: 1px solid var(--section-divider);
    display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
  }
  .bar { width: min(65%, 12px); flex: none; display: flex; flex-direction: column-reverse; border-radius: 2px 2px 0 0; overflow: hidden; }
  .segment, .swatch { display: flex; background: #72839b; }
  .segment { flex-basis: 0; }
  .stripe.color-dot { flex: 1; width: auto; height: auto; border: 0; border-radius: 0; box-shadow: none; }
  .stripe.color-dot[data-color="White"] { background: light-dark(#e3e5e8, #fff); }
  .count, .tick { font-size: 10px; line-height: 12px; }
  .tick { display: block; margin-top: 3px; color: var(--muted); }
  .chart-tooltip {
    position: fixed; inset: auto; margin: 0; padding: 6px 8px; pointer-events: none;
    background: var(--floating-surface); color: var(--ink); border: 1px solid var(--section-divider);
    border-radius: 7px; box-shadow: 0 3px 12px #0003; font-size: 11px; font-variant-numeric: tabular-nums;
  }
  .tooltip-row { display: flex; align-items: center; gap: 6px; }
  .tooltip-row + .tooltip-row { margin-top: 3px; }
  .tooltip-row strong { margin-inline-start: auto; }
  .swatch { width: 10px; height: 10px; overflow: hidden; border-radius: 3px; }
</style>
