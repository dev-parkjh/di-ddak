<script lang="ts">
  import { PackageOpen } from '@lucide/svelte';
  import type { ProductSource } from './model';
  let { source }: { source: ProductSource } = $props();
  let failed = $state('');
</script>

<span class="product-art" class:segmented={source.segment !== undefined}>
  {#if source.image && failed !== source.image}
    <img src={source.image} alt={source.kind === 'booster' ? source.name : '공식 덱 미션 안내 이미지'}
      loading="lazy" referrerpolicy="no-referrer" style:--segment={source.segment ?? 0}
      onerror={() => { failed = source.image ?? ''; }} />
  {:else}
    <PackageOpen size={20} aria-hidden="true" />
  {/if}
</span>
