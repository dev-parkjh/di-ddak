<script lang="ts">
  import { Layers2 } from '@lucide/svelte';
  import CollectionArt from './CollectionArt.svelte';
  import { cardArtCandidates } from './lib/card-details';
  import type { Art, DeckCard } from './model';

  let { card, local, measuring = false }: { card: DeckCard | undefined; local?: Art; measuring?: boolean } = $props();
</script>

<span class="card-art">
  {#if !measuring}
    <CollectionArt images={card ? cardArtCandidates(card.id, local, card.image) : []} alt={card?.name}>
      {#snippet empty()}<Layers2 size={20} aria-hidden="true" />{/snippet}
    </CollectionArt>
  {/if}
</span>
