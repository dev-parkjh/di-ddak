<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { ArrowRight, ArrowUp, Check, Circle, Layers2, LoaderCircle, Square, X } from '@lucide/svelte';
  import Select from '../Select.svelte';
  import CodexIcon from './CodexIcon.svelte';
  import type { Advice, CodexAdviceStage, CodexChoice, CodexModel, DeckPlan } from '../model';

  let { loadModels, visible, preferredChoice, scope, decks, recommendations, analyzing, stage, stopping, error,
    onConfirm, onStop, onSelect, onClose }: {
    loadModels: () => Promise<CodexModel[]>;
    visible: boolean;
    preferredChoice?: CodexChoice;
    scope: string;
    decks: DeckPlan[];
    recommendations: Advice[];
    analyzing: boolean;
    stage?: CodexAdviceStage;
    stopping: boolean;
    error: string;
    onConfirm: (choice: CodexChoice, preference: string) => void;
    onStop: () => void;
    onSelect: (deckId: string) => void;
    onClose: () => void;
  } = $props();

  const uid = $props.id();
  const effortLabels = new Map(Object.entries({
    none: '없음', minimal: '최소', low: '낮음', medium: '보통', high: '높음',
    xhigh: '매우 높음', max: '최대', ultra: '울트라', persistent: '지속'
  }));
  const steps: { id: CodexAdviceStage; label: string }[] = [
    { id: 'preparing', label: '후보 덱 준비' },
    { id: 'connecting', label: 'Codex 연결 및 모델 확인' },
    { id: 'comparing', label: '보유 카드와 후보 덱 비교' },
    { id: 'saving', label: '추천 결과 저장' }
  ];
  let dialog: HTMLDialogElement;
  let editor = $state<HTMLTextAreaElement>();
  let models = $state<CodexModel[]>([]);
  let modelId = $state('');
  let effort = $state('');
  let preference = $state('');
  let loading = $state(false);
  let modelError = $state('');
  const selected = $derived(models.find(({ id }) => id === modelId));
  const modelOptions = $derived(models.map(({ id, name }) => ({ value: id, label: name })));
  const effortOptions = $derived((selected?.efforts ?? []).map(value => ({ value, label: effortLabels.get(value) ?? value })));
  const ready = $derived(!loading && !analyzing && !!selected?.efforts.includes(effort));
  const deckNames = $derived(new Map(decks.map(deck => [deck.id, deck.name])));
  const activeStep = $derived(steps.findIndex(step => step.id === stage));

  async function load() {
    loading = true;
    modelError = '';
    try {
      const available = await loadModels();
      if (!dialog?.open) return;
      const model = available.find(({ id }) => id === preferredChoice?.model)
        ?? available.find(({ isDefault }) => isDefault) ?? available[0];
      if (!model) throw new Error('사용 가능한 Codex 모델을 확인하지 못했습니다.');
      models = available;
      modelId = model.id;
      const preferred = preferredChoice?.effort;
      effort = preferred && model.efforts.includes(preferred) ? preferred : model.defaultEffort;
    } catch (value) {
      if (dialog?.open) modelError = String(value instanceof Error ? value.message : value)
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

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (ready && dialog.open) onConfirm({ model: modelId, effort }, preference.trim());
  }

  function composeKey(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && ready) editor?.form?.requestSubmit();
  }

  onMount(() => {
    if (!recommendations.length) void load();
  });

  $effect(() => {
    if (visible && !dialog.open) {
      dialog.showModal();
      editor?.focus();
    }
  });

  $effect(() => {
    if (visible && !analyzing && recommendations.length) {
      void tick().then(() => dialog?.querySelector<HTMLButtonElement>('.recommendation')?.focus());
    }
  });
</script>

<dialog id="codex-deck-analysis" class="review-dialog analysis-dialog" bind:this={dialog}
  aria-labelledby={uid + '-title'} onclose={onClose}>
  <header>
    <div class="heading">
      <CodexIcon size={22} />
      <h2 id={uid + '-title'}>Codex 덱 분석</h2>
    </div>
    <button type="button" class="close" aria-label="닫기" title="닫기" onclick={() => dialog.close()}><X size={17} /></button>
  </header>
  <div class="scope"><Layers2 size={15} aria-hidden="true" /> {scope}<span aria-hidden="true">·</span>후보 덱 {decks.length}개</div>

  {#if !analyzing && recommendations.length}
    <section class="reply" aria-label="분석 결과">
      <h3>추천 덱 <span>{recommendations.length}</span></h3>
      <ul>
        {#each recommendations as { deckId, note } (deckId)}
          <li><button class="recommendation" onclick={() => { onSelect(deckId); dialog.close(); }}>
            <strong>{deckNames.get(deckId) ?? deckId}</strong><ArrowRight size={16} aria-hidden="true" />
            <span>{note}</span>
          </button></li>
        {/each}
      </ul>
    </section>
  {:else}
    <form onsubmit={submit}>
      {#if analyzing}
        <p class="request">{preference.trim() || '보유 카드로 만들기 좋은 덱을 추천해 줘.'}</p>
        {#if activeStep < 0}
          <p class="status progress-fallback" role="status"><LoaderCircle class="spin" size={15} aria-hidden="true" /> Codex 분석 중…</p>
        {:else}
          <span class="progress-announcement" role="status">{steps[activeStep].label} 중</span>
          <ol class="progress-steps" aria-label="분석 진행 단계" role="list">
            {#each steps as step, index (step.id)}
              <li class:complete={index < activeStep} aria-current={index === activeStep ? 'step' : undefined}>
                {#if index < activeStep}
                  <Check size={15} aria-hidden="true" /><span class="progress-announcement">완료</span>
                {:else if index === activeStep}
                  <LoaderCircle class="spin" size={15} aria-hidden="true" />
                {:else}
                  <Circle size={15} aria-hidden="true" />
                {/if}
                {step.label}
              </li>
            {/each}
          </ol>
        {/if}
      {:else}
        <textarea bind:this={editor} bind:value={preference} maxlength={1000} rows={3}
          aria-label="덱 추천 기준 (선택)" placeholder="어떤 기준으로 덱을 추천할까요?"
          onkeydown={composeKey}></textarea>
      {/if}
      {#if modelError || error}
        <div class="failure" role="alert">
          <span>{modelError || error}</span>
          {#if modelError}<button type="button" class="text-button" onclick={load}>다시 시도</button>{/if}
        </div>
      {/if}
      <footer>
        {#if analyzing}
          {#if stopping}
            <span class="status" role="status">분석을 중지하는 중…</span>
          {:else}
            <span class="status">창을 닫아도 분석은 계속됩니다.</span>
          {/if}
          <button type="button" class="action" disabled={stopping} aria-label="분석 중지" title="분석 중지" onclick={onStop}><Square size={14} fill="currentColor" /></button>
        {:else}
          {#if loading}
            <span class="status" role="status"><LoaderCircle class="spin" size={15} /> 모델 불러오는 중…</span>
          {:else if selected}
            <div class="settings">
              <Select label="모델" options={modelOptions} bind:value={() => modelId, changeModel} />
              <Select label="추론 수준" options={effortOptions} bind:value={effort} />
            </div>
          {/if}
          <button type="submit" class="action" disabled={!ready} aria-label="분석 시작" title="분석 시작 (Enter)"><ArrowUp size={19} /></button>
        {/if}
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .analysis-dialog { width: min(520px, calc(100% - 24px)); padding: 20px; }
  header, .heading, .scope, footer, .settings, .status, .failure { display: flex; align-items: center; }
  header, footer, .failure { justify-content: space-between; gap: 12px; }
  .heading { gap: 9px; }
  .close, .action { display: grid; place-items: center; width: 34px; height: 34px; flex: none; padding: 0; border: 0; }
  .close { border-radius: 8px; background: transparent; color: var(--muted); }
  .close:hover { background: var(--wash); color: var(--ink); }
  .scope, .status { gap: 6px; color: var(--muted); font-size: 12px; }
  .scope { margin: 5px 0 17px; }
  form { border: 1px solid var(--panel-border); border-radius: 12px; background: light-dark(transparent, var(--control-surface)); }
  form:has(textarea:focus-visible) { border-color: var(--accent); }
  textarea { display: block; width: 100%; padding: 14px; resize: vertical; min-height: 80px; max-height: 32dvh;
    border: 0; border-radius: 12px 12px 0 0; outline: none; font: inherit; line-height: 1.55;
    color: var(--ink); background: light-dark(var(--paper), transparent); caret-color: var(--accent); }
  .request { margin: 0; padding: 14px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; }
  .progress-fallback, .progress-steps { margin: 0 14px 14px; }
  .progress-steps { display: grid; gap: 8px; padding: 4px 0 0; list-style: none; font-size: 13px; color: var(--muted); }
  .progress-steps li { display: flex; align-items: center; gap: 8px; }
  .progress-steps li :global(svg) { flex: none; }
  .progress-steps li[aria-current="step"] { color: var(--ink); font-weight: 650; }
  .progress-steps .complete :global(svg), .progress-steps li[aria-current="step"] :global(svg) { color: var(--accent); }
  .progress-announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  textarea::placeholder { color: var(--muted); }
  footer { padding: 8px; border-top: 1px solid var(--section-divider); }
  .settings { flex: 1; min-width: 0; flex-wrap: wrap; gap: 4px; }
  .settings :global(.trigger) { border-color: transparent; background: transparent; }
  .settings :global(.trigger:hover), .settings :global(.trigger[aria-expanded="true"]) { background: var(--wash); }
  .action { margin-inline-start: auto; border-radius: 50%; color: var(--on-accent); background: var(--accent); }
  .action:hover:not(:disabled) { background: var(--accent-hover); }
  .action:disabled { background: var(--border); color: var(--muted); }
  .status { padding-inline: 6px; }
  .failure { flex-wrap: wrap; padding: 8px 14px; color: var(--danger); font-size: 13px; overflow-wrap: anywhere; }
  .failure button { color: inherit; }
  .reply h3 { font-size: 14px; }
  .reply h3 span { color: var(--accent); }
  .reply ul { padding: 0; margin: 8px 0 0; list-style: none; }
  .reply li { border-top: 1px solid var(--section-divider); }
  .recommendation { display: grid; width: 100%; grid-template-columns: 1fr auto; align-items: center; gap: 4px 12px;
    border: 0; padding: 12px 6px; background: transparent; text-align: start; overflow-wrap: anywhere; }
  .recommendation:hover, .recommendation:focus-visible { background: var(--wash); }
  .recommendation span { grid-column: 1 / -1; font-size: 13px; line-height: 1.6; color: var(--muted); }
  @media (prefers-reduced-motion: reduce) { .status :global(.spin), .progress-steps :global(.spin) { animation: none; } }
</style>
