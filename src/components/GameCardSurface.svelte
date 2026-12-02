<svelte:options namespace="svg" />

<script lang="ts">
  import facets from '../assets/finish-facets.svg?url';
  import type { CardSurface } from '../lib/collection-printings';

  let { surface, playing }: { surface: CardSurface; playing: boolean } = $props();
  const id = $props.id();
  const paint = $derived(surface === 'gloss' ? '#bbc9df' : `url(#${id}-${surface})`);
</script>

<!-- One pass over the complete face, including cost symbols and rules. -->
<g class="surface" class:paused={!playing} aria-hidden="true" pointer-events="none">
  <defs>
    <linearGradient id={id + '-band'} gradientUnits="userSpaceOnUse" x1="-185" y1="-140" x2="185" y2="140">
      <stop stop-color="white" stop-opacity="0" />
      <stop offset=".2" stop-color="white" stop-opacity=".12" />
      <stop offset=".42" stop-color="white" stop-opacity=".86" />
      <stop offset=".51" stop-color="white" />
      <stop offset=".63" stop-color="white" stop-opacity=".79" />
      <stop offset=".82" stop-color="white" stop-opacity=".12" />
      <stop offset="1" stop-color="white" stop-opacity="0" />
    </linearGradient>
    <mask id={id + '-pass'} maskUnits="userSpaceOnUse" x="0" y="0" width="367" height="512">
      <rect class="band" x="-800" width="1400" height="512" fill={'url(#' + id + '-band)'} />
    </mask>
    {#if surface === 'spectrum'}
      <linearGradient id={id + '-spectrum'} x1="0" y1=".8" x2="1" y2=".2" gradientUnits="objectBoundingBox">
        <stop stop-color="#fd6acf" /><stop offset=".33" stop-color="#ffe8ae" />
        <stop offset=".62" stop-color="#b0f4ed" /><stop offset="1" stop-color="#f273f2" />
      </linearGradient>
    {/if}
    {#if surface === 'prism'}
      <pattern id={id + '-prism'} patternUnits="userSpaceOnUse" width="216" height="212">
        <image href={facets} width="216" height="212" />
      </pattern>
    {/if}
  </defs>
  {#if surface !== 'prism'}
    <rect class="highlight" width="367" height="512" rx="15" mask={`url(#${id}-pass)`} fill={paint} />
  {/if}
  <rect class="reflection" class:soft={surface !== 'prism'} width="367" height="512" rx="15"
    mask={`url(#${id}-pass)`} fill={paint} />
</g>

<style>
  .reflection { mix-blend-mode: plus-lighter; }
  .reflection.soft { opacity: .38; }
  .highlight { mix-blend-mode: color-dodge; opacity: .45; }
  .reflection, .highlight { animation: reveal-surface var(--game-card-effect-fade-duration) ease-in-out both; }
  /* A point on the card is lit briefly. Most of the 2.7 s cycle is at rest. */
  .band { animation: reflect 2700ms linear infinite; }
  .paused :is(.band, .reflection, .highlight) { animation-play-state: paused; }
  @keyframes reveal-surface { from { opacity: 0; } }
  @keyframes reflect {
    0% { transform: translateX(-310px); }
    51%, 100% { transform: translateX(1090px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .surface { display: none; }
    .band { animation: none; }
  }
</style>
