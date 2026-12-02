<svelte:options namespace="svg" />

<script lang="ts">
  import GameEffectBadgeArt from './GameEffectBadgeArt.svelte';
  import { layoutEffect, type GameFaceRule } from '../lib/game-effect-layout';
  import type { CardLanguage } from '../lib/game-card-localization';

  let { rule, language }: { rule: GameFaceRule; language: CardLanguage } = $props();
  const layout = $derived(layoutEffect(rule, language));
</script>

<GameEffectBadgeArt badges={layout.badges} />
<text font-size={layout.size} class="effect" stroke-linejoin="round" paint-order="stroke">
  {#each layout.lines as line}
    {line.hardBreak ? '\n' : ''}{#each line.spans as span}
      <tspan x={span.x} y={line.baseline} textLength={span.width} lengthAdjust="spacingAndGlyphs"
        fill={span.mark ? (span.mark === '000005' ? 'black' : 'white') : rule.fill}
        stroke={span.mark ? 'none' : rule.stroke ?? 'none'} stroke-width={layout.size * .24}
        font-style={span.mark === '000005' ? 'italic' : undefined}>{span.text}</tspan>
    {/each}
  {/each}
</text>

<style>
  .effect { white-space: pre; }
</style>
