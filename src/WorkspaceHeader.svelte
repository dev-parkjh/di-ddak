<script lang="ts">
  let { title, description }: { title: string; description: string } = $props();
</script>

<header class="page-head">
  <h1>{title}</h1>
  <p>{description}</p>
</header>
