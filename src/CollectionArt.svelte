<script lang="ts">
  import { ImageOff } from '@lucide/svelte';
  import { untrack, type Snippet } from 'svelte';
  import GameCardFace from './components/GameCardFace.svelte';
  import type { CardArtwork } from './lib/card-details';
  import { gameFaceAsset, loadPrintingFace, localizeGameFace, type PrintingFace } from './lib/game-faces';
  import type { CardLanguage, GameCardText } from './lib/game-card-localization';

  let { images, alt = '', emptyLabel = '이미지 없음', detail = false, language = 'ko', gameText, foilEnabled = true, onFoilPrepared, empty }: {
    images: CardArtwork[]; alt?: string; emptyLabel?: string; detail?: boolean; foilEnabled?: boolean;
    language?: CardLanguage; gameText?: GameCardText;
    onFoilPrepared?: (prepared: boolean) => void; empty?: Snippet;
  } = $props();

  let failed = $state<string[]>([]);
  function key(art: CardArtwork) {
    return 'printingId' in art ? art.printingId : art.url;
  }
  function reject(art: CardArtwork) {
    const id = key(art);
    if (!failed.includes(id)) failed = [...failed, id];
  }
  function load(art: PrintingFace) {
    const face = loadPrintingFace(art);
    return face instanceof Promise ? face.catch(() => { reject(art); }) : face;
  }
  const current = $derived(images.find(art => !failed.includes(key(art))));
  const pending = $derived(current && 'printingId' in current ? load(current) : undefined);

  $effect(() => {
    const report = onFoilPrepared;
    if (report && !current) untrack(() => report(true));
  });
</script>

<span class="art-box" class:detail data-card-detail-art>
  {#if current}
    {@const art = current}
    {#if 'printingId' in art}
      {#await pending then face}
        {#if face}
          <GameCardFace face={gameText ? localizeGameFace(face, gameText, language) : face}
            language={gameText ? language : 'ko'} assetUrl={gameFaceAsset} title={alt} thumbnail={!detail}
            foilPrintingId={detail ? art.printingId : undefined} {foilEnabled} {onFoilPrepared} onAssetError={() => reject(art)} />
        {/if}
      {/await}
    {:else}
      <img class="artwork" src={art.url} {alt} title={alt ? art.credit : undefined} loading={detail ? 'eager' : 'lazy'}
        decoding="async" referrerpolicy="no-referrer" onerror={() => reject(art)} />
    {/if}
  {:else if empty}
    {@render empty()}
  {:else}
    <span class="art-unavailable"><ImageOff size={23} strokeWidth={1.5} aria-hidden="true" />{emptyLabel}</span>
  {/if}
</span>

<style>
  .art-box { display: grid; place-items: center; width: 100%; aspect-ratio: 5 / 7; border-radius: inherit; background: var(--art-surface); overflow: hidden; }
  .detail { aspect-ratio: 367 / 512; border-radius: 0; background: transparent; }
  .artwork { display: block; width: 100%; height: 100%; object-fit: contain; }
  .art-unavailable { display: inline-grid; justify-items: center; align-content: center; gap: 7px; color: var(--muted); font-size: 11px; }
</style>
