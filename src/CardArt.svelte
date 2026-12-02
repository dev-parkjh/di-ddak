<script lang="ts">
  import { Layers2 } from '@lucide/svelte';
  import CollectionArt from './CollectionArt.svelte';
  import { cardArtCandidates } from './lib/card-details';
  import type { Art, DeckCard } from './model';

  let { card, local }: { card: DeckCard | undefined; local?: Art } = $props();
</script>

<span class="card-art">
  <CollectionArt images={card ? cardArtCandidates(card.id, local, card.image) : []} alt={card?.name}>
    {#snippet empty()}<Layers2 size={20} aria-hidden="true" />{/snippet}
  </CollectionArt>
</span>
