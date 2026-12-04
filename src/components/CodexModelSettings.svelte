<script lang="ts">
  import { onMount } from 'svelte';
  import { LoaderCircle } from '@lucide/svelte';
  import Select from '../Select.svelte';
  import type { CodexChoice, CodexModel } from '../model';

  let { loadModels, preferredChoice, choice = $bindable() }: {
    loadModels: () => Promise<CodexModel[]>;
    preferredChoice?: CodexChoice;
    choice?: CodexChoice;
  } = $props();
  let mounted = false;
  const effortLabels = new Map(Object.entries({
    none: '없음', minimal: '최소', low: '낮음', medium: '보통', high: '높음',
    xhigh: '매우 높음', max: '최대', ultra: '울트라', persistent: '지속'
  }));
  let models = $state<CodexModel[]>([]);
  let modelId = $state('');
  let effort = $state('');
  let loading = $state(false);
  let modelError = $state('');
  const selected = $derived(models.find(({ id }) => id === modelId));
  const modelOptions = $derived(models.map(({ id, name }) => ({ value: id, label: name })));
  const effortOptions = $derived((selected?.efforts ?? []).map(value => ({ value, label: effortLabels.get(value) ?? value })));

  $effect(() => {
    choice = !loading && selected?.efforts.includes(effort) ? { model: selected.id, effort } : undefined;
  });

  async function load() {
    loading = true;
    modelError = '';
    try {
      const available = await loadModels();
      if (!mounted) return;
      const model = available.find(({ id }) => id === preferredChoice?.model)
        ?? available.find(({ isDefault }) => isDefault) ?? available[0];
      if (!model) throw new Error('사용 가능한 Codex 모델을 확인하지 못했습니다.');
      models = available;
      modelId = model.id;
      const preferred = preferredChoice?.effort;
      effort = preferred && model.efforts.includes(preferred) ? preferred : model.defaultEffort;
    } catch (value) {
      if (mounted) modelError = String(value instanceof Error ? value.message : value)
        .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    } finally {
      loading = false;
    }
  }

  function changeModel(id: string) {
    const model = models.find(option => option.id === id);
    if (!model) return;
    modelId = id;
    if (!model.efforts.includes(effort)) effort = model.defaultEffort;
  }

  onMount(() => {
    mounted = true;
    void load();
    return () => { mounted = false; };
  });
</script>

{#if loading}
  <span class="status" role="status"><LoaderCircle class="spin" size={15} /> 모델 불러오는 중…</span>
{:else if modelError}
  <div class="failure" role="alert">
    <span>{modelError}</span>
    <button type="button" class="text-button" onclick={load}>다시 시도</button>
  </div>
{:else if selected}
  <div class="settings">
    <Select label="모델" options={modelOptions} bind:value={() => modelId, changeModel} />
    <Select label="추론 수준" options={effortOptions} bind:value={effort} />
  </div>
{/if}

<style>
  .settings, .status, .failure { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .settings { flex: 1; min-width: 0; gap: 4px; }
  .settings :global(.trigger) { border-color: transparent; background: transparent; }
  .settings :global(.trigger:hover), .settings :global(.trigger[aria-expanded="true"]) { background: var(--wash); }
  .status, .failure { font-size: 12px; padding-inline: 6px; color: var(--muted); }
  .failure { color: var(--danger); }
  .failure button { color: inherit; }
  @media (prefers-reduced-motion: reduce) { .status :global(.spin) { animation: none; } }
</style>
