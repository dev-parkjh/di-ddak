<script lang="ts">
  import { onMount } from 'svelte';
  import { ArrowDownToLine, ChevronDown, ExternalLink, RefreshCw } from '@lucide/svelte';
  import {
    detectComputer, loadInstallers, resolveDownloadSource, systems,
    type Computer, type DownloadSource, type Installer
  } from './lib/downloads';

  let computer = $state<Computer>({ system: null, arch: null });
  let source = $state<DownloadSource | null>(null);
  let installers = $state<Installer[]>([]);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let disclosure: HTMLDetailsElement;
  let trigger: HTMLElement;
  let control: HTMLDivElement;
  let controller: AbortController | undefined;
  const recommended = $derived(installers.find(item => item.system === computer.system && item.arch === computer.arch));
  const order = $derived(computer.system ? [computer.system, ...systems.filter(system => system !== computer.system)] : systems);

  async function reload() {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const timeout = setTimeout(() => current.abort(), 12000);
    status = 'loading';
    try {
      installers = source ? await loadInstallers(source, current.signal) : [];
      status = 'ready';
    } catch {
      if (controller === current) status = 'error';
    } finally { clearTimeout(timeout); }
  }

  onMount(() => {
    source = resolveDownloadSource(new URL(location.href), import.meta.env.VITE_RELEASE_REPOSITORY, import.meta.env.VITE_DOWNLOADS_BASE);
    void detectComputer(navigator).then(value => { computer = value; });
    void reload();
    return () => controller?.abort();
  });

  function dismiss(event: Event) {
    if (disclosure?.open && event.target instanceof Node && !control.contains(event.target)) disclosure.open = false;
  }
</script>

<svelte:window onpointerdown={dismiss} onfocusin={dismiss} onkeydown={(event) => {
  if (disclosure?.open && event.key === 'Escape') {
    disclosure.open = false;
    trigger.focus();
  }
}} />

<div class="download-control" bind:this={control}>
  {#if recommended}
    <a class="quick-download" href={recommended.url} download={recommended.name}
      aria-label={recommended.system + ' ' + recommended.chip + ' 앱 다운로드'}>
      <ArrowDownToLine size={15} aria-hidden="true" /><span><span class="platform">{recommended.system} </span>앱 다운로드</span>
    </a>
  {/if}
  <details bind:this={disclosure} class:split={!!recommended}>
    <summary bind:this={trigger} aria-label={recommended ? '다른 설치 파일 선택' : 'PC 앱 다운로드'}>
      {#if !recommended}<ArrowDownToLine size={15} aria-hidden="true" /><span>PC 앱 다운로드</span>{/if}
      <ChevronDown size={15} class="caret" aria-hidden="true" />
    </summary>
    <div class="download-panel">
      <h2>데스크톱 앱 다운로드</h2>
      {#if status === 'loading'}
        <p role="status">설치 파일을 불러오는 중입니다.</p>
      {:else if status === 'error'}
        <p role="status">설치 파일 목록을 불러오지 못했습니다.</p>
        <button type="button" class="retry" onclick={reload}><RefreshCw size={14} /> 다시 시도</button>
      {:else if !installers.length}
        <p role="status">아직 게시된 설치 파일이 없습니다.</p>
      {:else}
        {#if computer.system && computer.arch && !recommended}
          <p>현재 {computer.system} {computer.arch}용 설치 파일은 게시되지 않았습니다.</p>
        {:else if computer.system === 'macOS' && !computer.arch}
          <p>Apple 메뉴의 ‘이 Mac에 관하여’에서 칩을 확인한 뒤 설치 파일을 선택하세요.</p>
        {:else if !recommended}
          <p>설치할 컴퓨터의 운영체제와 프로세서를 선택하세요.</p>
        {/if}
        <div class="file-groups">
          {#each order as system (system)}
            {@const group = installers.filter(item => item.system === system)}
            {#if group.length}
              <section aria-label={system}>
                <h3>{system}</h3>
                <ul>
                  {#each group as item (item.name)}
                    {@const isRecommended = recommended?.name === item.name}
                    <li>
                      <a href={item.url} download={item.name} aria-label={`${system} ${item.chip}${isRecommended ? ' (추천)' : ''} 다운로드`}>
                        <span>{item.chip}</span>
                        {#if isRecommended}<span class="match">(추천)</span>{/if}
                        <small>{item.format}</small><ArrowDownToLine size={14} aria-hidden="true" />
                      </a>
                    </li>
                  {/each}
                </ul>
              </section>
            {/if}
          {/each}
        </div>
      {/if}
      {#if source?.repository}
        <a class="release" href={'https://github.com/' + source.repository + '/releases'} target="_blank" rel="noopener noreferrer">
          GitHub 릴리스 <ExternalLink size={12} aria-hidden="true" />
        </a>
      {/if}
    </div>
  </details>
</div>

<style>
  .download-control { position: relative; display: flex; align-items: stretch; color: var(--navy); font-size: 12px; -webkit-app-region: no-drag; }
  .quick-download, summary { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 0 10px; color: inherit; font-weight: 650; text-decoration: none; white-space: nowrap; background: var(--signal); }
  .quick-download { border-radius: 6px 0 0 6px; }
  summary { border-radius: 6px; list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  .split summary { padding: 0 6px; border-left: 1px solid #91a956; border-radius: 0 6px 6px 0; }
  .quick-download:hover, summary:hover, details[open] summary { background: #e3f6b8; }
  details[open] :global(.caret) { transform: rotate(180deg); }
  .download-panel { position: absolute; z-index: 2; top: calc(100% + 10px); right: 0; width: min(326px, calc(100vw - 24px)); max-height: calc(100dvh - 72px); overflow: auto; padding: 17px; color: var(--ink); background: var(--paper); border-radius: 12px; box-shadow: 0 7px 27px rgb(23 34 53 / .22); }
  h2 { font-size: 16px; line-height: 1.45; }
  p { margin-top: 7px; color: var(--muted); font-size: 12px; line-height: 1.6; }
  .file-groups { margin-top: 11px; }
  .file-groups section + section { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }
  h3 { margin: 0 0 2px; font-size: 12px; font-weight: 700; line-height: 1.5; }
  ul { margin: 0; padding: 0; list-style: none; }
  li a { display: flex; align-items: center; gap: 7px; min-height: 34px; margin-inline: -5px; padding-inline: 5px; color: var(--ink); border-radius: 4px; text-decoration: none; }
  li a:hover,
  :global(:root[data-keyboard-navigation]) li a:focus-visible { color: var(--accent); background: var(--wash); }
  li small { margin-left: auto; color: var(--muted); font-size: 11px; }
  .match, .release, .retry { color: var(--accent); font-weight: 600; }
  .match { font-size: 11px; }
  .release, .retry { display: inline-flex; align-items: center; gap: 5px; margin-top: 12px; }
  .release { text-underline-offset: 3px; }
  .retry { margin-right: 12px; padding: 0; border: 0; background: none; }
  :is(summary, a, button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .quick-download:focus-visible, summary:focus-visible { outline-color: white; }
  @media (max-width: 500px) {
    .platform { display: none; }
    summary { gap: 3px; padding-inline: 7px; }
  }
</style>
