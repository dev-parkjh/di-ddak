<script lang="ts">
  import { untrack } from 'svelte';
  import { MediaQuery, SvelteSet } from 'svelte/reactivity';
  import CollectionArt from './CollectionArt.svelte';
  import { preloadPrintingFace, type PrintingFace } from './lib/game-faces';
  import type { CardLanguage, GameCardText } from './lib/game-card-localization';

  type Printing = { id: string; label: string; face?: PrintingFace; gameText?: GameCardText };
  let { printings, selectedId, name, language, settling = false }: {
    printings: Printing[]; selectedId?: string; name: string; language: CardLanguage; settling?: boolean;
  } = $props();

  const preparedFaces = new SvelteSet<PrintingFace>();
  const preparedFoils = new SvelteSet<string>();
  const reduceMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  let displayedId = $state(untrack(() => selectedId ?? ''));
  let previousId = $state('');
  const displayed = $derived(printings.find(printing => printing.id === (settling ? selectedId : displayedId)) ?? printings[0]);
  const previous = $derived(settling ? undefined : printings.find(printing => printing.id === previousId));
  const incoming = $derived(previous ? undefined : printings.find(printing => printing.id === selectedId));

  $effect(() => {
    if (printings.length < 2) return;
    let current = true;
    const faces = new Set(printings.map(printing => printing.face));
    for (const face of faces) {
      if (!face) continue;
      // The mounted artwork provides its own fallback if a resource fails.
      void preloadPrintingFace(face).catch(() => {}).then(() => {
        if (current) preparedFaces.add(face);
      });
    }
    return () => { current = false; };
  });

  $effect(() => {
    if (settling) return;
    const reduce = reduceMotion.current;
    if (previous) {
      if (reduce) previousId = '';
      return;
    }

    const next = incoming;
    if (!next || next.id === displayed?.id || (next.face && !preparedFaces.has(next.face))) return;
    if (!reduce && next.face && !preparedFoils.has(next.id)) return;

    if (!reduce && displayed) previousId = displayed.id;
    displayedId = next.id;
  });

  function setFoilPrepared(printingId: string, prepared: boolean) {
    if (prepared) preparedFoils.add(printingId);
    else preparedFoils.delete(printingId);
  }

  function finishReveal(event: AnimationEvent, printingId: string) {
    if (event.target === event.currentTarget && printingId === displayed?.id) previousId = '';
  }
</script>

<div class="art-column" data-card-detail-preview>
  {#each printings as printing (printing.id)}
    {@const current = printing.id === displayed?.id}
    {@const outgoing = printing.id === previous?.id}
    <div class="art-layer" class:current class:outgoing class:revealing={current && previous !== undefined} inert={!current}>
      <div class="reveal-mask" onanimationend={(event) => finishReveal(event, printing.id)}>
        <div class="reveal-art">
          <CollectionArt images={printing.face ? [printing.face] : []} detail {language} gameText={printing.gameText}
            foilEnabled={current || outgoing || printing.id === incoming?.id}
            onFoilPrepared={(prepared) => setFoilPrepared(printing.id, prepared)}
            emptyLabel="재구성 이미지 없음"
            alt={printings.length > 1 ? `${name} ${printing.label} 카드 이미지` : `${name} 카드 이미지`} />
        </div>
      </div>
    </div>
  {:else}
    <div class="art-layer current">
      <CollectionArt images={[]} detail emptyLabel="재구성 이미지 없음" />
    </div>
  {/each}
</div>

<style>
  .art-column {
    --reveal-span: 1.12;
    position: relative; width: 100%; min-width: 0; aspect-ratio: 367 / 512; overflow: clip; isolation: isolate;
  }
  .art-layer { position: absolute; inset: 0; visibility: hidden; }
  .art-layer.current, .art-layer.outgoing { visibility: visible; }
  .art-layer.outgoing { z-index: 1; }
  .art-layer.current { z-index: 2; }
  .reveal-mask { position: absolute; inset: 0 auto 0 0; width: calc(100% * var(--reveal-span)); overflow: clip; }
  .reveal-art { position: absolute; inset: 0 auto 0 0; width: calc(100% / var(--reveal-span)); }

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
