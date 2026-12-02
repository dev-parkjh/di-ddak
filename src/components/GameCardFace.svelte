<script lang="ts">
  import GameCardSurface from './GameCardSurface.svelte';
  import GameCardFoil from './GameCardFoil.svelte';
  import GameCardEffect from './GameCardEffect.svelte';
  import { frameUnderlayRadius, platePaths, portraitCorners, securityRims, type GameFace } from '../lib/game-face-layout';
  import { cardLanguages, type CardLanguage } from '../lib/game-card-localization';
  import type { CardSurface } from '../lib/collection-printings';
  import type { FoilStatus } from '../lib/game-foil';

  let { face, assetUrl, title, language = 'ko', thumbnail = false, foilPrintingId, surface,
    foilEnabled = true, foilPlaying = true, onFoilStatus, onAssetError }: {
    face: GameFace;
    assetUrl: (path: string) => string;
    title?: string;
    language?: CardLanguage;
    thumbnail?: boolean;
    foilPrintingId?: string;
    surface?: CardSurface;
    foilEnabled?: boolean;
    foilPlaying?: boolean;
    onFoilStatus?: (status: FoilStatus) => void;
    onAssetError?: () => void;
  } = $props();

  const underlayId = $props.id();
  const underlayClip = `url(#${underlayId})`;
  const art = $derived(assetUrl(face.art));
  // Exported full-card artwork precedes the cost icons and other small symbols.
  const frameCount = $derived.by(() => {
    const firstIcon = face.symbols.findIndex(s => s.x !== 0 || s.y !== 0 || s.w !== 367 || s.h !== 512);
    return firstIcon < 0 ? face.symbols.length : firstIcon;
  });
  // A language switch only changes the text and small symbols, so the foil can keep drawing.
  const frameSources = $derived(face.symbols.slice(0, frameCount).map(layer => layer.src).join('\n'));
  const foilUrls = $derived([art, ...(frameSources ? frameSources.split('\n').map(assetUrl) : [])]);
  const name = $derived(title || face.labels.find(label => label.key === 'rolename')?.text);
  const frame = $derived(face.frame);
  const plates = $derived(platePaths(frame));
  const captionInk = $derived(face.color === 3 || face.color === 7 ? 'black' : 'white');
</script>

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 367 512" width="367" height="512"
  class="game-card-face" class:thumbnail role={thumbnail ? 'img' : 'group'} aria-label={name} lang={language}>
  {#if frameCount}
    <defs><clipPath id={underlayId}><rect width="367" height="512" rx={frameUnderlayRadius} /></clipPath></defs>
  {/if}
  {#snippet artwork()}
    <image href={art} width="367" height="512" preserveAspectRatio="none" aria-hidden="true"
      clip-path={frameCount ? underlayClip : undefined} onerror={onAssetError} />
    {#each face.symbols.slice(0, frameCount) as layer, index}
      <image href={assetUrl(layer.src)} width="367" height="512" preserveAspectRatio="none" aria-hidden="true"
        clip-path={index < frameCount - 1 ? underlayClip : undefined} onerror={onAssetError} />
    {/each}
  {/snippet}
  {#if foilPrintingId && !thumbnail}
    <GameCardFoil printingId={foilPrintingId} enabled={foilEnabled} playing={foilPlaying} onStatus={onFoilStatus}
      urls={foilUrls} children={artwork} />
  {:else}
    {@render artwork()}
  {/if}

  <g aria-hidden="true">
    {#each face.symbols.slice(frameCount) as symbol}
      <image href={assetUrl(symbol.src)} x={symbol.x} y={symbol.y} width={symbol.w} height={symbol.h} onerror={onAssetError}
        preserveAspectRatio="none" transform={symbol.angle ? `rotate(${symbol.angle} ${symbol.x + symbol.w / 2} ${symbol.y + symbol.h / 2})` : undefined} />
    {/each}
    <g transform={`translate(${frame.x} ${frame.y}) scale(${frame.sx} ${frame.sy})`} fill-rule="evenodd">
      {#each plates as plate}
        <path d={plate.d} fill={plate.fill} />
      {/each}
    </g>
  </g>

  {#each face.labels as label}
    <text x={label.x} y={label.y} font-size={label.size} fill={label.fill} text-anchor={label.align}
      class:level-font={label.font === 'level'} class:cost-font={label.font === 'cost'}
      stroke={label.stroke} stroke-width={label.strokeWidth ?? label.size * .18} stroke-linejoin="round"
      paint-order="stroke fill" textLength={label.width} lengthAdjust="spacingAndGlyphs">{label.text}</text>
  {/each}

  {#if face.portrait}
    {@const portrait = face.portrait}
    <image href={assetUrl(portrait.src)} x={portrait.x} y={portrait.y} width={portrait.w} height={portrait.h} onerror={onAssetError}
      preserveAspectRatio="none" aria-hidden="true" />
    <path d={portraitCorners(portrait)} fill="none" stroke={captionInk} stroke-width=".625" aria-hidden="true" />
    <text class="effect-caption" x={portrait.x + portrait.w / 2} y={portrait.y - 1.4 - 4 - .85}
      fill={captionInk} stroke={captionInk} textLength="46" lengthAdjust="spacingAndGlyphs">{language === 'ko' ? '진화원효과' : cardLanguages[language].inherited}</text>
  {:else if frame.seal}
    {@const ink = frame.seal}
    <g aria-hidden="true">
      <g transform="translate(52 455.55)">
        {#each securityRims as rim, i}
          <path d={rim} fill={ink[i]} />
        {/each}
      </g>
      {#each ink.slice(3, 8) as fill, inset}
        <rect x={35.1 + inset} y={438.55 + inset} width={33.8 - 2 * inset} height={34 - 2 * inset}
          rx={4.4 - inset * .75} {fill} />
      {/each}
      <path d="M43.2 450.3 C43.2 445.3 47.15 441.4 52 441.4 S60.8 445.3 60.8 450.3 H56.75
        C56.6 447.6 54.6 445.5 52 445.5 S47.4 447.6 47.25 450.3 Z
        M40.8 452.3 H63 V468.65 H40.8 Z
        M52 456.7 C49.8 453.9 46.4 455.5 46.55 458.65 C46.6 461.15 49.9 463.95 52 465.15
        C54.1 463.95 57.4 461.15 57.45 458.65 C57.6 455.5 54.2 453.9 52 456.7 Z"
        fill={ink[8]} fill-rule="evenodd" />
    </g>
    <text class="effect-caption security-caption" x="51.5" y="487.55" fill={captionInk} stroke={captionInk} lang={language === 'ko' ? 'en' : language}
      textLength="49" lengthAdjust="spacingAndGlyphs">{language === 'ko' ? 'Security Effect' : cardLanguages[language].security}</text>
  {/if}

  {#each face.rules as rule}
    <GameCardEffect {rule} {language} />
  {/each}
  {#if surface && foilEnabled}
    <GameCardSurface {surface} playing={foilPlaying} />
  {/if}
</svg>

<style>
  @font-face {
    font-family: 'GameFaceKo';
    src: url('../../data/game-card-web/fonts/ko.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceLevel';
    src: url('../../data/game-card-web/fonts/level.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceEn';
    src: url('../../data/game-card-web/fonts/en.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceJa';
    src: url('../../data/game-card-web/fonts/ja.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceHans';
    src: url('../../data/game-card-web/fonts/zh-Hans.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceHant';
    src: url('../../data/game-card-web/fonts/zh-Hant.woff2?no-inline') format('woff2');
    font-display: swap;
  }
  @font-face {
    font-family: 'GameFaceCost';
    src: url('../../data/game-card-web/fonts/cost.woff2?no-inline') format('woff2');
    font-display: swap;
  }

  .game-card-face {
    --game-card-effect-fade-duration: 600ms;
    display: block;
    width: 100%;
    height: auto;
    max-height: 100%;
    overflow: hidden;
    font-family: 'GameFaceKo', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif;
    font-weight: 400;
    font-kerning: none;
    font-variant-ligatures: none;
    letter-spacing: normal;
    user-select: text;
  }
  .thumbnail { user-select: none; pointer-events: none; }
  .game-card-face[lang="en"] { font-family: 'GameFaceEn', 'GameFaceKo', sans-serif; }
  .game-card-face[lang="ja"] { font-family: 'GameFaceJa', 'GameFaceKo', sans-serif; }
  .game-card-face[lang="zh-Hans"] { font-family: 'GameFaceHans', 'GameFaceKo', sans-serif; }
  .game-card-face[lang="zh-Hant"] { font-family: 'GameFaceHant', 'GameFaceKo', sans-serif; }
  .level-font { font-family: 'GameFaceLevel', 'GameFaceKo', sans-serif; }
  .cost-font { font-family: 'GameFaceCost', 'GameFaceKo', sans-serif; }
  .effect-caption { text-anchor: middle; font-size: 7.75px; stroke-width: .54px; paint-order: stroke fill; }
  .security-caption { font-size: 6.7px; }
</style>
