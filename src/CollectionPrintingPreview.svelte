<script module lang="ts">
  import type { CardSurface } from './lib/collection-printings';
  import type { PrintingFace } from './lib/game-faces';
  import type { CardLanguage, GameCardText } from './lib/game-card-localization';

  export type PreviewPrinting = { id: string; label: string; surface?: CardSurface; face?: PrintingFace; gameText?: GameCardText; language: CardLanguage };
</script>

<script lang="ts">
  import { LoaderCircle } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { MediaQuery, SvelteMap } from 'svelte/reactivity';
  import CollectionArt from './CollectionArt.svelte';
  import type { FoilStatus } from './lib/game-foil';

  let { cardId, printings, neighbors, selectedId, name, effectsReady, settling = false }: {
    cardId: string; printings: PreviewPrinting[]; neighbors: PreviewPrinting[];
    selectedId?: string; name: string; effectsReady: boolean; settling?: boolean;
  } = $props();

  const statuses = new SvelteMap<string, FoilStatus>();
  const reduceMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  let displayedCardId = $state(untrack(() => cardId));
  let displayedId = $state(untrack(() => selectedId ?? ''));
  let previousId = $state('');
  let requestedNeighbor = $state('');
  const snapping = $derived(settling || displayedCardId !== cardId);
  const displayed = $derived(printings.find(printing => printing.id === (snapping ? selectedId : displayedId)) ?? printings[0]);
  const previous = $derived(snapping ? undefined : printings.find(printing => printing.id === previousId));
  const entries = $derived.by(() => {
    const visible = printings.filter(p => p.id === displayed?.id || p.id === previous?.id || p.id === selectedId);
    const neighbor = requestedNeighbor ? neighbors.find(p => p.id === requestedNeighbor) : undefined;
    if (neighbor && !visible.some(p => p.id === neighbor.id)) visible.push(neighbor);
    return visible;
  });

  $effect.pre(() => {
    if (!snapping) return;
    displayedCardId = cardId;
    displayedId = selectedId ?? '';
    previousId = '';
    requestedNeighbor = '';
  });

  $effect(() => {
    const ids = new Set(entries.map(printing => printing.id));
    untrack(() => {
      for (const id of statuses.keys()) if (!ids.has(id)) statuses.delete(id);
    });
  });

  $effect(() => {
    if (snapping) return;
    const reduce = reduceMotion.current;
    if (previous) {
      if (reduce) previousId = '';
      return;
    }

    const next = printings.find(printing => printing.id === selectedId);
    if (!next || next.id === displayed?.id || !isPrepared(next)) return;

    if (!reduce && displayed) previousId = displayed.id;
    displayedId = next.id;
  });

  function isPrepared(printing: PreviewPrinting) {
    return !printing.face || statuses.get(printing.id) === 'ready';
  }

  export function waitForPrinting(id: string | undefined, signal: AbortSignal): Promise<boolean> {
    if (!id) return Promise.resolve(true);
    requestedNeighbor = id;
    return new Promise(resolve => {
      const cleanup = $effect.root(() => {
        $effect(() => {
          const printing = entries.find(entry => entry.id === id);
          if (!printing || isPrepared(printing)) finish(Boolean(printing));
        });
      });
      function finish(ready: boolean) {
        cleanup();
        signal.removeEventListener('abort', cancel);
        resolve(ready);
      }
      function cancel() { requestedNeighbor = ''; finish(false); }
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
    });
  }

  function finishReveal(event: AnimationEvent, printingId: string) {
    if (event.target === event.currentTarget && printingId === displayed?.id) previousId = '';
  }
</script>

<div class="art-column" data-card-detail-preview>
  {#each entries as printing (printing.id)}
    {@const current = printing.id === displayed?.id}
    {@const outgoing = printing.id === previous?.id}
    <div class="art-layer" class:current class:outgoing class:revealing={current && previous !== undefined} inert={!current}>
      <div class="reveal-mask" onanimationend={(event) => finishReveal(event, printing.id)}>
        <div class="reveal-art">
          <CollectionArt surface={printing.surface} images={printing.face ? [printing.face] : []} detail language={printing.language} gameText={printing.gameText}
            foilEnabled={effectsReady} foilPlaying={!settling && (current || outgoing)}
            onPreviewStatus={effectsReady ? (status) => statuses.set(printing.id, status) : undefined}
            emptyLabel="재구성 이미지 없음"
            alt={printings.length > 1 ? `${name} ${printing.label} 카드 이미지` : `${name} 카드 이미지`} />
        </div>
      </div>
    </div>
  {/each}
  {#if !displayed}
    <div class="art-layer current">
      <CollectionArt images={[]} detail emptyLabel="재구성 이미지 없음" />
    </div>
  {:else if !snapping && statuses.get(displayed.id) === 'loading'}
    <div class="art-loading" role="status">
      <LoaderCircle size={26} aria-hidden="true" />
      <span>카드 애니메이션을 불러오는 중</span>
    </div>
  {/if}
</div>

<style>
  .art-column {
    --reveal-span: 1.12;
    position: relative; width: 100%; min-width: 0; aspect-ratio: 367 / 512; overflow: clip; isolation: isolate;
    /* Match the 15-unit card corner radius at any preview size. */
    border-radius: 4.09% / 2.93%;
  }
  .art-layer { position: absolute; inset: 0; visibility: hidden; }
  .art-layer.current, .art-layer.outgoing { visibility: visible; }
  .art-layer.outgoing { z-index: 1; }
  .art-layer.current { z-index: 2; }
  .reveal-mask { position: absolute; inset: 0 auto 0 0; width: calc(100% * var(--reveal-span)); overflow: clip; }
  .reveal-art { position: absolute; inset: 0 auto 0 0; width: calc(100% / var(--reveal-span)); }
  .art-loading {
    position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; pointer-events: none;
    color: white; background: rgb(0 0 0 / 24%); visibility: hidden;
    animation: show-loading 120ms step-end forwards;
  }
  .art-loading :global(svg) { animation: spin-loading 800ms linear infinite; }
  .art-loading span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @keyframes show-loading { to { visibility: visible; } }
  @keyframes spin-loading { to { transform: rotate(360deg); } }

  @media (prefers-reduced-motion: no-preference) {
    .revealing { --reveal-timing: 260ms cubic-bezier(.35, 0, .3, 1) both; }
    .revealing .reveal-mask {
      mask-image: linear-gradient(to right, black calc(100% / var(--reveal-span)), transparent);
      animation: sweep-mask var(--reveal-timing);
    }
    /* Equal and opposite translations move the mask while keeping the card in place. */
    .revealing .reveal-art { background: var(--paper); animation: hold-art-position var(--reveal-timing); }
  }
  @keyframes sweep-mask {
    from { transform: translateX(-100%); }
    to { transform: translateX(0); }
  }
  @keyframes hold-art-position {
    from { transform: translateX(calc(100% * var(--reveal-span))); }
    to { transform: translateX(0); }
  }

  @media (max-width: 600px) {
    .art-column { width: min(100%, 300px); justify-self: center; }
  }
</style>
