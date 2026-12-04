<script lang="ts">
  import { tick } from 'svelte';
  import { ArrowRight, ArrowUp, Check, Circle, Layers2, LoaderCircle, Square, X } from '@lucide/svelte';
  import CodexModelSettings from './CodexModelSettings.svelte';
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
  const steps: { id: CodexAdviceStage; label: string }[] = [
    { id: 'preparing', label: '후보 덱 준비' },
    { id: 'connecting', label: 'Codex 연결 및 모델 확인' },
    { id: 'comparing', label: '보유 카드와 후보 덱 비교' },
    { id: 'saving', label: '추천 결과 저장' }
  ];
  let dialog: HTMLDialogElement;
  let editor = $state<HTMLTextAreaElement>();
  let choice = $state<CodexChoice>();
  let preference = $state('');
  const deckNames = $derived(new Map(decks.map(deck => [deck.id, deck.name])));
  const activeStep = $derived(steps.findIndex(step => step.id === stage));

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (choice && !analyzing && dialog.open) onConfirm(choice, preference.trim());
  }

  function composeKey(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && choice && !analyzing) editor?.form?.requestSubmit();
  }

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
      {#if error}<div class="failure" role="alert">{error}</div>{/if}
      <footer>
        {#if analyzing}
          {#if stopping}
            <span class="status" role="status">분석을 중지하는 중…</span>
          {:else}
            <span class="status">창을 닫아도 분석은 계속됩니다.</span>
          {/if}
          <button type="button" class="action" disabled={stopping} aria-label="분석 중지" title="분석 중지" onclick={onStop}><Square size={14} fill="currentColor" /></button>
        {:else}
          <CodexModelSettings {loadModels} {preferredChoice} bind:choice />
          <button type="submit" class="action" disabled={!choice} aria-label="분석 시작" title="분석 시작 (Enter)"><ArrowUp size={19} /></button>
        {/if}
      </footer>
    </form>
  {/if}
</dialog>

<style>
  .analysis-dialog { width: min(520px, calc(100% - 24px)); padding: 20px; }
  header, .heading, .scope, footer, .status, .failure { display: flex; align-items: center; }
  header, footer, .failure { justify-content: space-between; gap: 12px; }
  .heading { gap: 9px; }
  .close, .action { display: grid; place-items: center; width: 34px; height: 34px; flex: none; padding: 0; border: 0; }
  .close { border-radius: 8px; background: transparent; color: var(--muted); }
  .close:hover { background: var(--wash); color: var(--ink); }
  .scope, .status { gap: 6px; color: var(--muted); font-size: 12px; }
  .scope { margin: 5px 0 17px; }
  form { border: 1px solid var(--panel-border); border-radius: 12px; background: light-dark(transparent, var(--control-surface)); }
  :global(:root[data-keyboard-navigation]) form:has(textarea:focus-visible) { border-color: var(--accent); }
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
  .action { margin-inline-start: auto; border-radius: 50%; color: var(--on-accent); background: var(--accent); }
  .action:hover:not(:disabled) { background: var(--accent-hover); }
  .action:disabled { background: var(--border); color: var(--muted); }
  .status { padding-inline: 6px; }
  .failure { flex-wrap: wrap; padding: 8px 14px; color: var(--danger); font-size: 13px; overflow-wrap: anywhere; }
  .reply h3 { font-size: 14px; }
  .reply h3 span { color: var(--accent); }
  .reply ul { padding: 0; margin: 8px 0 0; list-style: none; }
  .reply li { border-top: 1px solid var(--section-divider); }
  .recommendation { display: grid; width: 100%; grid-template-columns: 1fr auto; align-items: center; gap: 4px 12px;
    border: 0; padding: 12px 6px; background: transparent; text-align: start; overflow-wrap: anywhere; }
  .recommendation:hover,
  :global(:root[data-keyboard-navigation]) .recommendation:focus-visible { background: var(--wash); }
  .recommendation span { grid-column: 1 / -1; font-size: 13px; line-height: 1.6; color: var(--muted); }
  @media (prefers-reduced-motion: reduce) { .status :global(.spin), .progress-steps :global(.spin) { animation: none; } }
</style>
