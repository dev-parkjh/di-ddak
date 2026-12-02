<svelte:options namespace="svg" />

<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte';
  import type { printingLayers } from '../lib/game-foil';

  let { printingId, urls, enabled, onPrepared, children }: {
    printingId: string; urls: string[]; enabled: boolean; onPrepared?: (prepared: boolean) => void; children: Snippet;
  } = $props();
  let canvas = $state<HTMLCanvasElement>();
  let motion = $state(false);
  let ready = $state(false);
  let prepared = $state(false);
  let layers = $state.raw<ReturnType<typeof printingLayers>>();
  onMount(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { motion = !preference.matches; };
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  });

  $effect(() => {
    const id = printingId, sources = urls;
    layers = undefined;
    prepared = false;
    if (!enabled || !motion) return;
    let current = true;
    void import('../lib/game-foil').then(module => {
      if (!current) return;
      const stack = module.printingLayers(id, sources);
      layers = stack;
      if (!stack) prepared = true;
    }).catch(() => { if (current) prepared = true; });
    return () => { current = false; };
  });
  $effect(() => {
    const target = canvas, stack = layers;
    if (!target || !stack) return;
    const controller = new AbortController();
    void import('../lib/game-foil').then(module =>
      module.drawFoil(target, stack, controller.signal, value => {
        if (controller.signal.aborted) return;
        ready = value;
        prepared = true;
      })
    ).catch(() => { if (!controller.signal.aborted) prepared = true; });
    return () => { controller.abort(); ready = false; };
  });
  $effect(() => {
    const report = onPrepared;
    const value = prepared;
    untrack(() => report?.(value));
  });
</script>

<g visibility={ready ? 'hidden' : undefined}>{@render children()}</g>
{#if layers}
  <foreignObject width="367" height="512" pointer-events="none" aria-hidden="true" visibility={ready ? undefined : 'hidden'}>
    <canvas bind:this={canvas} width="734" height="1024"></canvas>
  </foreignObject>
{/if}

<style>
  canvas { display: block; width: 100%; height: 100%; }
</style>
