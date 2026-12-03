<script lang="ts">
  import { ArrowUpRight, Cloud, CloudAlert, CloudCheck, X } from '@lucide/svelte';
  import GoogleSignInButton from './components/GoogleSignInButton.svelte';
  import type { BackupView, createCloudBackup } from './lib/cloud-backup';

  let { controller, view, configured, desktop, nativeLogin, disabled, exportDevice, importDevice, openWebsite }: {
    controller?: ReturnType<typeof createCloudBackup>;
    view: BackupView;
    configured: boolean;
    desktop: boolean;
    nativeLogin: boolean;
    disabled: boolean;
    exportDevice?: () => Promise<void>;
    importDevice?: (file: File) => Promise<void>;
    openWebsite?: () => Promise<void>;
  } = $props();
  let open = $state(false);
  let trigger: HTMLButtonElement;
  let working = $state(false);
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
</script>

<svelte:window onkeydown={(event) => { if (open && event.key === 'Escape' && !event.defaultPrevented) close(); }} />

<div class="account-control cloud-backup">
  <button type="button" class="account-button" aria-label="카드풀 백업" aria-expanded={open} aria-controls="cloud-backup"
    title="카드풀 백업" bind:this={trigger} onclick={() => open = !open}>
    {#if view.phase === 'ready' && view.updatedAt}<CloudCheck size={17} aria-hidden="true" />
    {:else if view.phase === 'conflict' || view.phase === 'error'}<CloudAlert size={17} aria-hidden="true" />
    {:else}<Cloud size={17} aria-hidden="true" />{/if}
    <span class="cloud-label">백업</span>
  </button>
  {#if open}
    <section class="account-panel" id="cloud-backup" aria-labelledby="cloud-backup-title">
      <div class="account-heading">
        <strong id="cloud-backup-title">카드풀 백업</strong>
        <button type="button" class="icon-button" aria-label="백업 패널 닫기" onclick={close}><X size={16} /></button>
      </div>

      {#if !configured}
        <p>이 사이트의 Google 백업을 사용하려면 Firebase 설정이 필요합니다.</p>
      {:else if desktop}
        <p>{openWebsite ? '웹 디딱에서 Google로 로그인하고 카드풀 JSON을 가져오세요.'
          : '브라우저에서 dev-parkjh.github.io/di-ddak/에 접속한 뒤 Google로 로그인하고 카드풀 JSON을 가져오세요.'}</p>
        {#if openWebsite}
          <button type="button" class="button outline" onclick={openWebsite}>
            웹 디딱 열기 <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        {/if}
      {:else if view.phase === 'loading'}
        <p role="status">Google 연결 확인 중…</p>
      {:else if !view.email}
        <p>Google로 로그인하면 같은 계정으로 다른 기기에서도 카드풀을 볼 수 있습니다.</p>
        {#if view.message}<p class="backup-error" role="alert">{view.message}</p>{/if}
        {#if nativeLogin && view.phase === 'signing-in'}
          <p role="status">시스템 브라우저에서 Google 로그인을 완료하세요.</p>
          <button type="button" class="button outline" disabled={working} onclick={() => controller && perform(controller.cancelLogin)}>로그인 취소</button>
        {:else}
          <GoogleSignInButton disabled={disabled || !controller} pending={view.phase === 'signing-in'} onclick={() => controller?.login()} />
        {/if}
      {:else}
        <p class="backup-email">{view.email}</p>
        {#if view.phase === 'conflict'}
          <p class="backup-error" role="alert">이 기기와 클라우드 양쪽에서 카드풀이 바뀌었습니다. 유지할 카드풀을 선택하세요.</p>
          <div class="backup-actions">
            <button type="button" class="button outline" disabled={disabled || working} onclick={() => controller && perform(controller.useCloud)}>클라우드 카드풀 사용</button>
            <button type="button" class="button outline" disabled={disabled || working} onclick={() => controller && perform(controller.useLocal)}>이 기기 카드풀 사용</button>
          </div>
        {:else if view.canCopyDevice}
          <p>이 기기에 저장한 카드풀로 Google 백업을 시작할 수 있습니다.</p>
          <button type="button" class="button primary" disabled={disabled || working} onclick={() => controller && perform(controller.copyDevice)}>이 기기 카드풀 백업</button>
        {:else}
          <p class:backup-error={view.phase === 'error'} role={view.phase === 'error' ? 'alert' : 'status'}>
            {#if view.phase === 'error'}{view.message}
            {:else if view.phase === 'syncing' || working}카드풀 동기화 중…
            {:else if view.updatedAt}마지막 동기화 {date.format(view.updatedAt)}
            {:else}카드풀을 만들면 자동으로 백업합니다.{/if}
          </p>
        {/if}
        <div class="backup-actions">
          {#if view.phase !== 'conflict'}
            <button type="button" class="button outline" disabled={disabled || working || view.phase === 'syncing'}
              onclick={() => controller && perform(controller.sync)}>지금 동기화</button>
          {/if}
          <button type="button" class="button outline" disabled={disabled || working}
            onclick={() => controller && perform(controller.logout)}>로그아웃</button>
        </div>
        {#if importDevice}
          <label class="backup-import">
            <span>카드풀 JSON 가져오기</span>
            <input type="file" accept=".json,application/json" disabled={disabled || working || view.phase !== 'ready'}
              onchange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void perform(() => importDevice(file));
              }} />
          </label>
        {/if}
      {/if}
      {#if exportDevice}
        <button type="button" class="button outline backup-export" disabled={disabled || working} onclick={() => perform(exportDevice)}>
          카드풀 JSON 내보내기
        </button>
      {/if}
    </section>
  {/if}
</div>

<style>
  .cloud-backup .account-panel {
    width: min(308px, calc(100vw - 28px));
    max-block-size: calc(100dvh - var(--workspace-header-height) - 20px);
    overflow: auto;
  }
  .account-panel p { overflow-wrap: anywhere; }
  .account-panel .backup-email { color: var(--ink); font-weight: 650; }
  .account-panel .backup-error { color: var(--danger); }
  .backup-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .backup-actions .button { min-height: 34px; }
  .account-panel > .button + .button, .account-panel > .button + .backup-actions { margin-top: 6px; }
  .backup-export { margin-top: 8px; }
  .backup-import { display: grid; gap: 4px; margin: 10px 3px 0; color: var(--muted); font-size: 12px; }
  .backup-import input { max-width: 100%; }
  @media (width < 720px) {
    .cloud-backup { position: static; }
    .cloud-backup .account-panel { inset-inline-end: var(--topbar-end-inset); }
    .cloud-backup > .account-button { padding-inline: 7px; }
    .cloud-label { display: none; }
  }
</style>
