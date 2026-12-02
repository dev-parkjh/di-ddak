<script lang="ts">
  import codexIcon from '../assets/codex-icon.png';

  let { size = 18, label = '' }: { size?: number; label?: string } = $props();
</script>

<img src={codexIcon} width={size} height={size} alt={label} />

<style>
  img { display: block; flex: none; }
</style>
