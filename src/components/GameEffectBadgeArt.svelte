<svelte:options namespace="svg" />

<script lang="ts">
  import type { EffectBadge } from '../lib/game-effect-layout';

  let { badges, flat = false }: { badges: EffectBadge[]; flat?: boolean } = $props();
  const id = $props.id();
  const marks = $derived(new Set(badges.map(badge => badge.mark)));
  const gradients = [
    { mark: '000000', stops: [[0, '#a23102'], [.30, '#ae3b05'], [.55, '#bd4e0a'], [1, '#cb6110']] },
    { mark: '000001', stops: [[0, '#0a050a'], [.23, '#0c0d1f'], [.5, '#1b214e'], [.72, '#243072'], [1, '#0a5ba2']] },
    { mark: '000002', stops: [[0, '#550047'], [.15, '#550047'], [.5, '#860455'], [.84, '#a91366'], [1, '#b72171']] },
    { mark: '000003', stops: [[0, '#8f8f8f'], [.13, '#d6d6d6'], [.87, '#d6d6d6'], [1, '#8f8f8f']] }
  ] as const;

  function outline(mark: string, w: number, h: number, inset = 0) {
    const l = inset, t = inset, r = w - inset, b = h - inset;
    if (mark === '000000') {
      const cut = Math.min((r - l) / 2, h * .38 - inset * .55);
      return `M${l + cut} ${t} H${r - cut} L${r} ${h * .51} L${r - cut} ${b} H${l + cut} L${l} ${h * .51} Z`;
    }
    if (mark === '000003') {
      const cut = Math.min((r - l) / 2, h * .26 - inset * .55);
      return `M${l + cut} ${t} H${r - cut} L${r} ${t + cut} V${b - cut} L${r - cut} ${b} H${l + cut} L${l} ${b - cut} V${t + cut} Z`;
    }
    const radius = Math.min((r - l) / 2, h * (mark === '000001' ? .36 : .5) - inset);
    return `M${l + radius} ${t} H${r - radius} Q${r} ${t} ${r} ${t + radius} V${b - radius} Q${r} ${b} ${r - radius} ${b} H${l + radius} Q${l} ${b} ${l} ${b - radius} V${t + radius} Q${l} ${t} ${l + radius} ${t} Z`;
  }
</script>

{#if !flat}
  <defs>
    {#each gradients as { mark, stops } (mark)}
      {#if marks.has(mark)}
        <linearGradient id={id + mark} x1="0" y1="0" x2={mark === '000003' ? '100%' : '0'} y2={mark === '000003' ? '0' : '100%'}>
          {#each stops as [offset, color] (offset)}
            <stop {offset} stop-color={color} />
          {/each}
        </linearGradient>
      {/if}
    {/each}
  </defs>
{/if}
<g aria-hidden="true" pointer-events="none">
  {#each badges as { mark, x, y, w, h }}
    <g transform={'translate(' + x + ' ' + y + ')'}>
      {#if mark === '000005'}
        <rect width={w} height={h} fill={flat ? 'var(--effect-chip-fill)' : 'white'} />
      {:else if mark === '000004'}
        {@const end = w - h * .25}
        {@const rim = h * .05}
        {@const edge = flat ? 'var(--effect-chip-rim)' : 'white'}
        {@const fill = flat ? 'var(--effect-chip-fill)' : 'black'}
        <rect width={end} height={h} rx={h * .1} fill={edge} />
        <rect x={end - rim} y={h * .25} width={w - end + rim} height={h * .5} fill={edge} />
        <rect x={rim} y={rim} width={end - 2 * rim} height={h - 2 * rim} rx={h * .06} {fill} />
        <path d={'M' + (end - rim * 1.2) + ' ' + h * .3 + ' L' + (w - rim) + ' ' + h * .51 + ' L' + (end - rim * 1.2) + ' ' + h * .76 + ' Z'} {fill} />
      {:else}
        {@const gradient = 'url(#' + id + mark + ')'}
        {@const edge = flat ? 'var(--effect-chip-rim)' : mark === '000003' ? gradient : mark === '000002' ? '#000' : '#171717'}
        {@const fill = flat ? 'var(--effect-chip-fill)' : mark === '000003' ? '#221815' : gradient}
        <path d={outline(mark, w, h)} fill={edge} />
        <path d={outline(mark, w, h, h * (mark === '000001' ? .075 : .09))} {fill} />
      {/if}
    </g>
  {/each}
</g>
