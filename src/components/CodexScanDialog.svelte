<script lang="ts">
  import { onMount } from 'svelte';
  import { X } from '@lucide/svelte';
  import CodexModelSettings from './CodexModelSettings.svelte';
  import CodexIcon from './CodexIcon.svelte';
  import type { CodexChoice, CodexModel } from '../model';

  let { scanning, count, loadModels, preferredChoice, onConfirm, onClose }: {
    scanning: boolean;
    count: number;
    loadModels: () => Promise<CodexModel[]>;
    preferredChoice?: CodexChoice;
    onConfirm: (choice: CodexChoice) => void;
    onClose: () => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let choice = $state<CodexChoice>();
  onMount(() => {
    const modal = dialog;
    modal.showModal();
    return () => modal.close();
  });
</script>

<dialog class="review-dialog reset-scan-dialog" id="codex-scan-dialog" bind:this={dialog}
  aria-labelledby="codex-scan-title" aria-describedby="codex-scan-detail" onclose={onClose}>
  <header class="review-dialog-header">
    <h2 id="codex-scan-title"><CodexIcon size={19} /> {scanning ? 'Codex 스캔 설정' : 'Codex로 검토'}</h2>
    <button type="button" class="button outline icon-button" aria-label="닫기" onclick={() => dialog.close()}><X size={16} /></button>
  </header>
  <div class="reset-scan-content">
    <p id="codex-scan-detail">{scanning ? '스캔 후 미확인 카드의 캡처를 Codex에 보내 카드 번호와 보유 수량을 확인합니다.'
      : `미확인 카드 ${count}건의 캡처를 Codex에 보내 카드 번호와 보유 수량을 확인합니다.`}</p>
    <CodexModelSettings {loadModels} {preferredChoice} bind:choice />
    <div class="reset-scan-actions">
      <button type="button" class="button outline" onclick={() => dialog.close()}>취소</button>
      <button type="button" class="button primary" disabled={!choice}
        onclick={() => { if (choice) onConfirm(choice); }}>{scanning ? '스캔 시작' : '검토 시작'}</button>
    </div>
  </div>
</dialog>

<style>
  h2 { display: flex; align-items: center; gap: 8px; }
</style>
