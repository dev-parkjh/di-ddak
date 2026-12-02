<svelte:options namespace="svg" />

<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import type { FoilFrame, FoilStatus } from '../lib/game-foil';

  let { printingId, urls, enabled, playing, onStatus, children }: {
    printingId: string; urls: string[]; enabled: boolean; playing: boolean;
    onStatus?: (status: FoilStatus) => void; children: Snippet;
  } = $props();
  const reduceMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  let canvas = $state<HTMLCanvasElement>();
  let frame = $state<FoilFrame>('unavailable');
  let revealed = $state(false);
  let status = $state<FoilStatus>('idle');
  let renderer = $state.raw<{ draw: typeof import('../lib/game-foil').drawFoil;
    layers: NonNullable<ReturnType<typeof import('../lib/game-foil').printingLayers>> }>();
  let setPlaying = $state.raw<(active: boolean) => void>();
  const hasMovie = $derived(Boolean(renderer?.layers[0]?.movie));
  const canvasVisible = $derived(hasMovie ? frame === 'animated' : frame === 'still');

  $effect(() => {
    const id = printingId, sources = urls;
    renderer = undefined;
    status = enabled && reduceMotion.current ? 'ready' : 'idle';
    if (!enabled || reduceMotion.current) return;
    let current = true;
    void import('../lib/game-foil').then(module => {
      if (!current) return;
      const layers = module.printingLayers(id, sources);
      status = layers ? 'loading' : 'ready';
      if (layers) renderer = { draw: module.drawFoil, layers };
    }).catch(() => { if (current) status = 'ready'; });
    return () => { current = false; };
  });
  $effect(() => {
    const target = canvas, current = renderer;
    if (!target || !current) return;
    const controller = new AbortController();
    void current.draw(target, current.layers, controller.signal, value => {
      if (controller.signal.aborted) return;
      frame = value;
      if (value === 'unavailable') revealed = false;
      status = 'ready';
    }).then(update => {
      if (!controller.signal.aborted) setPlaying = update;
    }).catch(() => { if (!controller.signal.aborted) status = 'ready'; });
    return () => { controller.abort(); frame = 'unavailable'; revealed = false; setPlaying = undefined; };
  });
  $effect(() => {
    setPlaying?.(playing);
    if (canvasVisible && playing) revealed = true;
  });
  $effect(() => {
    const report = onStatus;
    const value = status;
    untrack(() => report?.(value));
  });
</script>

{#if renderer}
  {#key renderer}
    <foreignObject width="367" height="512" pointer-events="none" aria-hidden="true" visibility={canvasVisible ? undefined : 'hidden'}>
      <canvas bind:this={canvas} width="734" height="1024"></canvas>
    </foreignObject>
  {/key}
{/if}
<g class:revealed>{@render children()}</g>

<style>
  canvas { display: block; width: 100%; height: 100%; }
  .revealed {
    opacity: 0; visibility: hidden;
    transition: opacity var(--game-card-effect-fade-duration) ease-in-out,
      visibility 0s linear var(--game-card-effect-fade-duration);
  }
</style>
