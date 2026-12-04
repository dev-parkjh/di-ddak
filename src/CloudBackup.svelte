<script lang="ts">
  import { ArrowUpRight, Cloud, CloudAlert, CloudCheck, Download, FolderOpen, LogIn, X } from '@lucide/svelte';
  import type { BackupView, createCloudBackup } from './lib/cloud-backup';

  let { controller, view, configured, desktop, nativeLogin, disabled, exportDevice, importDevice, openWebsite }: {
    controller?: ReturnType<typeof createCloudBackup>;
    view: BackupView;
    configured: boolean;
    desktop: boolean;
    nativeLogin: boolean;
    disabled: boolean;
    exportDevice: () => Promise<void>;
    importDevice?: (file: File) => Promise<void>;
    openWebsite?: () => Promise<void>;
  } = $props();
  let open = $state(false);
  let trigger: HTMLButtonElement;
  let working = $state(false);
  let exportError = $state('');
  const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

  function close() {
    open = false;
    trigger.focus({ preventScroll: true });
  }

  async function perform(action: () => Promise<void>) {
    working = true;
    try { await action(); }
    finally { working = false; }
  }

  async function exportFile() {
    exportError = '';
    try { await exportDevice(); }
    catch (error) { exportError = error instanceof Error ? error.message : String(error); }
  }
</script>

<svelte:window onkeydown={(event) => {
  if (open && event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog:modal')) close();
}} />

<div class="account-control cloud-backup">
  <button type="button" class="account-button" aria-label="카드풀 동기화" aria-expanded={open} aria-controls="cloud-backup"
    title="카드풀 동기화" bind:this={trigger} onclick={() => { exportError = ''; open = !open; }}>
    {#if view.phase === 'ready' && view.updatedAt}<CloudCheck size={17} aria-hidden="true" />
    {:else if view.phase === 'conflict' || view.phase === 'error'}<CloudAlert size={17} aria-hidden="true" />
    {:else}<Cloud size={17} aria-hidden="true" />{/if}
    <span class="cloud-label">동기화</span>
  </button>
  {#if open}
    <section class="account-panel" id="cloud-backup" aria-label="카드풀 동기화">
      <div class="account-heading sync-heading">
        {#if view.email}<p class="backup-email" title={view.email}>{view.email}</p>
        {:else if !configured}<p>Google 동기화 설정이 필요합니다.</p>
        {:else if desktop}<p>웹에서 Google로 동기화하세요.</p>
        {:else if view.phase === 'loading'}<p role="status">Google 연결 확인 중…</p>
        {:else if nativeLogin && view.phase === 'signing-in'}<p role="status">브라우저에서 로그인하세요.</p>
        {:else}<p>다른 기기에서도 이어 보세요.</p>{/if}
        <button type="button" class="icon-button" aria-label="동기화 패널 닫기" onclick={close}><X size={16} /></button>
      </div>

      {#if configured && desktop}
        {#if openWebsite}
          <button type="button" class="button outline" onclick={openWebsite}>
            웹 디딱 열기 <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        {:else}
          <p>dev-parkjh.github.io/di-ddak</p>
        {/if}
      {:else if configured && view.phase !== 'loading' && !view.email}
        {#if view.message}<p class="backup-error" role="alert">{view.message}</p>{/if}
        {#if nativeLogin && view.phase === 'signing-in'}
          <button type="button" class="button outline" disabled={working} onclick={() => controller && perform(controller.cancelLogin)}>로그인 취소</button>
        {:else}
          <button type="button" class="button primary" disabled={disabled || !controller || view.phase === 'signing-in'}
            onclick={() => controller?.login()}>
            <LogIn size={15} aria-hidden="true" /> {view.phase === 'signing-in' ? 'Google 연결 중…' : 'Google로 로그인'}
          </button>
        {/if}
      {:else if view.email}
        {#if view.phase === 'conflict'}
          <p class="backup-error" role="alert">유지할 카드풀을 선택하세요.</p>
        {:else if view.deviceCollection}
          <p>{view.deviceCollection.owned
            ? `로그인 전에 이 기기에 저장한 보유 카드 ${view.deviceCollection.owned}종을 계정으로 가져올 수 있어요.`
            : `로그인 전에 이 기기에 저장한 스캔 항목 ${view.deviceCollection.scanned}개를 계정으로 가져올 수 있어요.`}</p>
        {:else}
          <p class:backup-error={view.phase === 'error'} role={view.phase === 'error' ? 'alert' : 'status'}>
            {#if view.phase === 'error'}{view.message}
            {:else if view.phase === 'syncing'}카드풀 동기화 중…
            {:else if view.updatedAt}마지막 동기화 {date.format(view.updatedAt)}
            {:else}카드풀을 만들면 자동으로 동기화됩니다.{/if}
          </p>
        {/if}
        <div class="backup-actions">
          {#if view.phase === 'conflict'}
            <button type="button" class="button outline" aria-label="클라우드 카드풀 유지" disabled={disabled || working} onclick={() => controller && perform(controller.useCloud)}>클라우드</button>
            <button type="button" class="button outline" aria-label="이 기기 카드풀 유지" disabled={disabled || working} onclick={() => controller && perform(controller.useLocal)}>이 기기</button>
          {:else if view.deviceCollection}
            <button type="button" class="button primary" disabled={disabled || working} onclick={() => controller && perform(controller.copyDevice)}>이 기기 동기화</button>
          {:else}
            <button type="button" class="button outline" disabled={disabled || working || view.phase === 'syncing'}
              onclick={() => controller && perform(controller.sync)}>지금 동기화</button>
          {/if}
          <button type="button" class="button outline" disabled={disabled || working}
            onclick={() => controller && perform(controller.logout)}>로그아웃</button>
        </div>
      {/if}
      <div class="backup-files">
        <button type="button" class="backup-file" disabled={disabled || working} onclick={() => perform(exportFile)}>
          <Download size={14} aria-hidden="true" /> JSON 내보내기
        </button>
        {#if importDevice}
          <label class="backup-file backup-import">
            <FolderOpen size={14} aria-hidden="true" /> JSON 불러오기
            <input type="file" accept=".json,application/json" disabled={disabled || working}
              onchange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) {
                  exportError = '';
                  void perform(() => importDevice(file));
                }
              }} />
          </label>
        {/if}
      </div>
      {#if exportError}<p class="backup-error" role="alert">{exportError}</p>{/if}
    </section>
  {/if}
</div>

<style>
  .cloud-backup .account-panel {
    width: min(248px, calc(100vw - 28px));
    max-block-size: calc(100dvh - var(--workspace-header-height) - 20px);
    overflow: auto;
  }
  .account-panel p { word-break: keep-all; overflow-wrap: anywhere; }
  .sync-heading { gap: 6px; }
  .sync-heading p { margin: 0; }
  .account-panel .backup-email { color: var(--ink); font-weight: 650; }
  .sync-heading .backup-email { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .account-panel .backup-error { color: var(--danger); }
  .backup-actions { display: flex; gap: 6px; }
  .backup-actions .button { min-height: 34px; padding-inline: 7px; font-size: 12px; white-space: nowrap; }
  .backup-actions .button:first-child { flex: 1; }
  .sync-heading + .button { margin-top: 6px; }
  .backup-files { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 6px 3px 0; }
  .backup-file {
    display: inline-flex; align-items: center; gap: 6px; padding: 0; min-height: 28px;
    border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; white-space: nowrap;
  }
  .backup-file:not(:disabled, :has(:disabled)):hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
  .backup-file:disabled, .backup-file:has(:disabled) { opacity: .6; }
  .backup-import { cursor: pointer; position: relative; }
  .backup-import input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: inherit; }
  :global(:root[data-keyboard-navigation]) .backup-import:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
  @media (width < 720px) {
    .cloud-backup { position: static; }
    .cloud-backup .account-panel { inset-inline-end: var(--topbar-end-inset); }
    .cloud-backup > .account-button { padding-inline: 7px; }
    .cloud-label { display: none; }
  }
</style>
