<script lang="ts">
  import { flushSync, onMount, tick, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    Camera, Check, ChevronDown, ChevronRight, CircleAlert, CirclePlay, CircleQuestionMark, ClipboardCheck, GalleryHorizontalEnd,
    Layers2, LibraryBig, ListChecks, Maximize2, Minimize2, Moon, PanelLeft, Plug, RefreshCw, ScanLine, Smartphone, Sun, Trash2, TriangleAlert, X
  } from '@lucide/svelte';
  import CodexIcon from './components/CodexIcon.svelte';
  import CodexScanDialog from './components/CodexScanDialog.svelte';
  import CloudBackup from './CloudBackup.svelte';
  import CollectionExplorer from './CollectionExplorer.svelte';
  import CollectionScope from './CollectionScope.svelte';
  import DeckWorkspace from './DeckWorkspace.svelte';
  import PersonalDecks from './PersonalDecks.svelte';
  import { copyRecommendedDeck } from './lib/personal-decks';
  import DesktopDownload from './DesktopDownload.svelte';
  import Select from './Select.svelte';
  import WorkspaceHeader from './WorkspaceHeader.svelte';
  import { canonicalCardId } from '../shared/card-data.mjs';
  import { readCloudConfig } from '../shared/firebase-config.mjs';
  import { cardPrintings, validPrinting } from '../shared/card-printings.mjs';
  import { MOSAIC_LAYOUT_VERSION } from '../shared/grid-vision.mjs';
  import { enrichCollection, type ScanCoverage, type Scope } from './lib/collection-catalog';
  import { collectionViewUrl, emptyCollectionView, readCollectionView } from './lib/collection-url';
  import { fetchPublicTiers } from './lib/public-tiers';
  import { trackScrollbarActivity } from './lib/scrollbars';
  import { readTheme, setTheme } from './lib/theme';
  import type { BackupView, createCloudBackup } from './lib/cloud-backup';
  import type { Catalog, CodexChoice, CodexStatus, DeckPlan, Device, Evidence, Item, Progress, Scan, TierStandingsSnapshot } from './model';

  let { mobileBrowser }: { mobileBrowser: boolean } = $props();

  const api = window.scanner;
  const number = new Intl.NumberFormat('ko-KR');
  const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
  const localWeb = api.platform === 'local-web';
  const desktop = !localWeb && api.platform !== 'web';
  const usb = api.webUsb;
  const canUseDevice = desktop || localWeb || Boolean(usb?.supported);
  const sidebarPreference = 'di-ddak-collection-sidebar-collapsed';
  const scanSectionPreferences = {
    instructions: 'di-ddak-scan-instructions-collapsed',
    options: 'di-ddak-scan-options-collapsed'
  };

  type WorkspacePage = 'collection' | 'decks' | 'personal';
  let page = $state<WorkspacePage>('collection');
  let visitedPages = $state<WorkspacePage[]>(['collection']);
  const pageScrollTop: Record<WorkspacePage, number> = { collection: 0, decks: 0, personal: 0 };
  let deckWorkspace = $state<DeckWorkspace>();
  let copiedDeckId = $state('');
  let copyingDeck = $state(false);
  let workspaceExpanded = $state(false);
  let widthTooltipDismissed = $state(false);
  let theme = $state(readTheme());
  const systemDark = new MediaQuery('(prefers-color-scheme: dark)');
  const darkMode = $derived(theme === null ? systemDark.current : theme === 'dark');
  $effect(() => { void api.setTitleBarTheme?.(darkMode); });
  let sidebarCollapsed = $state(readCollapsed(sidebarPreference));
  let scanSectionCollapsed = $state({
    instructions: readCollapsed(scanSectionPreferences.instructions),
    options: readCollapsed(scanSectionPreferences.options)
  });
  const workspaceWidthHint = $derived(workspaceExpanded ? '축소' : '확대');
  let galleryLayoutWidth = $state(0);
  let headerHeight = $state(52);
  const splitWorkspace = new MediaQuery('(min-width: 720px)');
  let compactScrollViewport = $state<HTMLDivElement>();
  let contentScrollViewport = $state<HTMLDivElement>();
  const scrollViewport = $derived(splitWorkspace.current ? contentScrollViewport : compactScrollViewport);
  let collectionView = $state(readCollectionView(new URLSearchParams(window.location.search)));
  let collectionReady = $state(false);
  let scopeDocked = $state(false);
  let dockedDeckResults = $state<Snippet<[boolean]>>();
  const sidebarToggleLabel = $derived(sidebarCollapsed ? '왼쪽 패널 펼치기' : '왼쪽 패널 접기');
  let codex = $state<CodexStatus>({ status: 'unknown', message: '' });
  let accountOpen = $state(false);
  let accountBusy = $state(false);
  const cloudConfig = readCloudConfig(import.meta.env.VITE_FIREBASE_CONFIG);
  const cloudConfigured = Boolean(cloudConfig && window.isSecureContext);
  let cloud = $state<ReturnType<typeof createCloudBackup>>();
  let cloudView = $state<BackupView>({ phase: 'loading' });
  let cloudApplying = $state(false);
  let cloudSignedIn = $state(false);
  let refreshingTiers = $state(false);
  let tierVersion = $state(0);
  let tierSnapshot = $state.raw<TierStandingsSnapshot>();
  let tierMessage = $state('');
  let cloudDesktop = $state<boolean>();
  let devices: Device[] = $state([]);
  let serial = $state('');
  let result = $state.raw<Scan | null>(null);
  const catalogOnly = $derived(mobileBrowser && !result);
  let catalog = $state.raw<Catalog>({ count: 0, officialCount: 0, updatedAt: null });
  let progress: Progress | null = $state(null);
  let busy = $state(false);
  let initializing = $state(true);
  let resettingScan = $state(false);
  let confirmingReset = $state(false);
  let resetScanDialog = $state<HTMLDialogElement>();
  let importDialog: HTMLDialogElement;
  let resetScanError = $state('');
  let confirmDetails = $state(false);
  let useCodex = $state(false);
  let codexAction = $state<'device' | 'review'>();
  let preferredScanChoice = $state<CodexChoice>();
  const codexScanning = $derived(desktop && codex.status === 'connected' && !!api.codexModels && !!api.codexReviewScan);
  $effect(() => {
    if (!codexScanning) {
      useCodex = false;
      codexAction = undefined;
    }
  });
  let stopping = $state(false);
  let readingDevices = $state(false);
  let deviceRead = 0;
  let usbAttempt = 0;
  let connectingUsb = $state(false);
  let savedFrames = $state(false);
  let savedDraft = $state(false);
  let launching = $state(false);
  let readingCatalog = $state(false);
  type OperationToast = { message: string; kind?: 'warning' | 'instruction' };
  let toast = $state<OperationToast>();
  let summaryHeading = $state<HTMLHeadingElement>();
  let scanHeading = $state<HTMLHeadingElement>();
  let scanHelpDialog = $state<HTMLDialogElement>();
  let reviewDialog = $state<HTMLDialogElement>();
  let reviewClose = $state<HTMLButtonElement>();
  let reviewCardInput = $state<HTMLInputElement>();
  let manualQuantityInput = $state<HTMLInputElement>();
  let reviewOpen = $state(false);
  let selected: Item | null = $state(null);
  let evidence: Evidence | null = $state(null);
  let readingEvidence = $state(false);
  let evidenceRequest = 0;
  let reviewId = $state('');
  let reviewCardId = $state('');
  let reviewPrinting = $state('');
  let reviewQuantity: number | undefined = $state(undefined);
  let savingReview = $state(false);
  let allEvidence = $state(false);

  const usbEmpty = $derived(Boolean(usb?.supported) && devices.length === 0);
  const deviceOptions = $derived(devices.map(entry => ({
    value: entry.serial,
    label: entry.model + (entry.status === 'available' ? ' · 연결 가능' :
      entry.status === 'unauthorized' ? ' · 승인 대기' : entry.status === 'device' ? '' : ' · ' + entry.status)
  })));
  const device = $derived(devices.find((entry) => entry.serial === serial));
  const ready = $derived(device?.status === 'device');
  const reviewBusy = $derived(busy || savingReview || readingCatalog || resettingScan || cloudApplying);
  const backupBlocked = $derived(initializing || reviewBusy || reviewOpen || confirmingReset || !!codexAction);
  const hasScanData = $derived(Boolean(result || savedDraft));
  const collectionTitle = $derived(catalogOnly ? '전체 카드' : '카드풀');
  const decksTitle = $derived(catalogOnly ? '티어 덱 추천' : '덱 추천');
  const pageTitle = $derived(page === 'personal' ? '나의 덱' : page === 'collection' ? collectionTitle : decksTitle);
  const showScanSidebar = $derived(!catalogOnly);
  const cards = $derived(result?.cards ?? []);
  const total = $derived(cards.reduce((sum, card) => sum + card.quantity, 0));
  const pending = $derived((result?.items ?? []).filter((item) =>
    !item.excluded && (Boolean(item.reason) || !item.analyzed)));
  const codexPending = $derived(pending.filter(item => !item.reviewed && (item.detail
    || (item.list && Number.isFinite(item.x) && Number.isFinite(item.y)))).length);
  const hasPending = $derived(pending.length > 0);
  const coverage: ScanCoverage = $derived(!result ? 'none'
    : result.mode === 'device' && result.captureComplete && !hasPending && !result.warning ? 'complete' : 'partial');
  const collection = $derived(enrichCollection(cards, coverage, result?.manualQuantities));
  const galleryScanId = $derived(result?.mode === 'manual' ? null : result?.id ?? null);
  const scope = $derived(coverage === 'none' ? 'all' : collectionView.scope);
  const scopeCounts = $derived.by(() => {
    const owned = collection.filter(card => (card.quantity ?? 0) > 0).length;
    return { all: collection.length, owned, missing: collection.length - owned };
  });
  let previousScanId: string | null | undefined;
  $effect.pre(() => {
    if (!collectionReady) return;
    const scanId = galleryScanId;
    if (previousScanId !== undefined && scanId !== previousScanId) {
      collectionView = emptyCollectionView();
      pageScrollTop.collection = 0;
      scopeDocked = false;
    }
    previousScanId = scanId;
  });

  $effect.pre(() => {
    if (!collectionReady) return;
    if (coverage === 'none' && collectionView.scope !== 'all') collectionView.scope = 'all';
    const { cardId, printingId } = collectionView;
    if (cardId && !collection.some(card => card.id === cardId)) collectionView.cardId = '';
    if (printingId && (!collectionView.cardId || !validPrinting(cardId, printingId))) collectionView.printingId = '';
  });

  $effect(() => {
    if (!collectionReady) return;
    const href = window.location.href;
    const url = collectionViewUrl(href, page === 'collection' ? collectionView : emptyCollectionView());
    if (url.href !== href) window.history.replaceState(window.history.state, '', url);
  });

  $effect(() => {
    if (!toast || toast.kind) return;
    const timer = window.setTimeout(() => { toast = undefined; }, 3000);
    return () => window.clearTimeout(timer);
  });

  const reviewItems = $derived(reviewCardId
    ? (result?.items ?? []).filter(item => canonicalCardId(item.id ?? '') === reviewCardId)
    : allEvidence ? result?.items ?? [] : pending);
  const manualReview = $derived(Boolean(reviewCardId
    && (!reviewItems.length || result?.manualQuantities?.[reviewCardId] !== undefined)));
  const availablePrintings = $derived(cardPrintings(reviewId.trim().toUpperCase(), { gameLabels: true }));
  const printingOptions = $derived([
    { value: '', label: '가공 미확인' },
    ...availablePrintings.map(printing => ({ value: printing.id, label: [printing.label, printing.rarity].filter(Boolean).join(' · ') }))
  ]);
  const canRetry = $derived((desktop || (savedFrames && !savedDraft)) &&
    (Boolean(result?.captureFrames?.length && (!result.stitched || result.mosaicLayoutVersion !== MOSAIC_LAYOUT_VERSION))
      || pending.some((item) => (item.detail && !item.analyzed) || (item.list && !item.detail))));
  const canConfirm = $derived(result?.mode === 'device' && result.captureComplete
    && pending.some((item) => item.list && !item.detail));
  function message(value: unknown) {
    return String(value instanceof Error ? value.message : value)
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }

  function report(value: unknown) {
    toast = { message: message(value), kind: 'warning' };
  }

  function readCollapsed(preference: string) {
    try {
      return window.localStorage.getItem(preference) === 'true';
    } catch {
      return false;
    }
  }

  function saveCollapsed(preference: string, collapsed: boolean) {
    try {
      window.localStorage.setItem(preference, String(collapsed));
    } catch {
      // The panel remains usable when storage is unavailable.
    }
  }

  function setSidebarCollapsed(collapsed: boolean) {
    sidebarCollapsed = collapsed;
    saveCollapsed(sidebarPreference, collapsed);
  }

  function updateScanSection(section: keyof typeof scanSectionPreferences, open: boolean) {
    if (scanSectionCollapsed[section] === !open) return;
    scanSectionCollapsed[section] = !open;
    saveCollapsed(scanSectionPreferences[section], !open);
  }

  async function showScanControls() {
    if (sidebarCollapsed) setSidebarCollapsed(false);
    await tick();
    scanHeading?.focus({ preventScroll: true });
    scanHeading?.scrollIntoView({ block: 'nearest' });
  }

  async function refreshDevices() {
    const read = ++deviceRead;
    readingDevices = true;
    try {
      const seen = await api.devices();
      if (read !== deviceRead) return;
      devices = seen;
      if (!devices.some((entry) => entry.serial === serial)) {
        serial = (devices.find((entry) => entry.status === 'device') ?? devices[0])?.serial ?? '';
      }
    } catch (value) {
      if (read === deviceRead) report(value);
    } finally {
      if (read === deviceRead) readingDevices = false;
    }
  }

  async function usbConnection(action: 'request' | 'reconnect' | 'disconnect') {
    if (!usb || busy || (connectingUsb && action !== 'disconnect')) return;
    const attempt = ++usbAttempt;
    toast = undefined;
    connectingUsb = action !== 'disconnect';
    try {
      if (action === 'request') {
        const next = await usb.request();
        if (next && attempt === usbAttempt) serial = next.serial;
      } else if (action === 'reconnect') {
        await usb.reconnect(serial);
      } else {
        await usb.disconnect();
      }
    } catch (value) {
      if (attempt === usbAttempt && !(value instanceof DOMException && value.name === 'AbortError')) report(value);
    } finally {
      if (attempt === usbAttempt) {
        connectingUsb = false;
        await refreshDevices();
      }
    }
  }

  async function checkSavedFrames() {
    if (!usb) return;
    const id = result?.id;
    const [draft, frames] = await Promise.all([usb.hasDraft(), id ? usb.hasCapture(id) : false]);
    if (id === result?.id) { savedDraft = draft; savedFrames = frames; }
  }

  async function refreshCatalog() {
    if (readingCatalog || savingReview || resettingScan) return;
    readingCatalog = true;
    try {
      catalog = await api.refreshCatalog();
      result = (await api.initial()).result;
    } catch {
      // Keep startup usable when the official site is unavailable.
    } finally {
      readingCatalog = false;
    }
  }

  let tierRequest = 0;
  async function requestTiers(refresh: boolean) {
    if (refresh && refreshingTiers) return;
    const request = ++tierRequest;
    refreshingTiers = true;
    if (refresh) tierMessage = '';
    try {
      if (!api.usePublicTier) throw new Error('공용 티어덱을 사용하려면 PC 앱을 업데이트해 주세요.');
      const url = import.meta.env.VITE_TIER_API_URL;
      if (!url) throw new Error('이 배포에 공용 티어덱 서버가 설정되지 않았습니다.');
      const response = await fetchPublicTiers(url, refresh);
      if (request !== tierRequest) return;
      if (response.status === 204 || response.status === 503) throw new Error('티어 자료를 수집하지 못해 기존 자료를 표시합니다.');
      if (!response.ok) throw new Error('공용 서버에 연결할 수 없습니다.');
      const payload = await response.text();
      if (request !== tierRequest) return;
      if (await api.usePublicTier(payload)) tierVersion++;
      if (request !== tierRequest || !refresh) return;
      switch (response.headers.get('X-Tier-Cache')) {
        case 'stale': tierMessage = '출처를 갱신하지 못해 마지막 공용 자료를 표시합니다.'; break;
        case 'refreshed': tierMessage = '공용 티어덱을 갱신했습니다.'; break;
        default: tierMessage = '최근 1시간 안에 갱신된 공용 자료를 표시합니다.';
      }
    } catch (error) {
      if (request === tierRequest) tierMessage = message(error);
    } finally {
      if (request === tierRequest) refreshingTiers = false;
    }
  }

  onMount(() => { void requestTiers(false); });
  onMount(trackScrollbarActivity);
  onMount(() => {
    if (!cloudConfig || !cloudConfigured) return;
    const config = cloudConfig;
    let disposed = false;
    void (async () => {
      cloudDesktop = desktop && Boolean(await api.cloudAvailable?.());
      if (desktop && !cloudDesktop) return;
      const { createCloudBackup } = await import('./lib/cloud-backup');
      if (disposed) return;
      cloud = createCloudBackup(config, cloudDesktop ? api : undefined, {
        blocked: () => backupBlocked,
        lock: locked => { cloudApplying = locked; },
        show: view => { cloudView = view; },
        collection: (scan, signedIn) => {
          result = scan;
          cloudSignedIn = signedIn;
          if (usb) void checkSavedFrames().catch(report);
        }
      });
    })().catch(value => { cloudView = { phase: 'error', message: message(value) }; });
    return () => { disposed = true; cloud?.stop(); };
  });

  $effect(() => {
    result;
    if (!backupBlocked) cloud?.wake();
  });

  onMount(() => {
    const disconnect = api.onProgress((event) => { progress = event; });
    const stopAccount = api.onCodexChange((state) => { codex = state; });
    if (desktop) void accountAction('status');
    const stopUsb = usb?.onChange(() => { void refreshDevices(); });
    void (async () => {
      try {
        const initial = await api.initial();
        catalog = initial.catalog;
        result = initial.result;
        collectionReady = true;
        await checkSavedFrames();
        if (localWeb) {
          const { currentLocalJob, resumeLocalScan } = await import('./local-bridge');
          const running = await currentLocalJob();
          if (running) {
            busy = true;
            try { result = await resumeLocalScan(running); }
            finally { busy = false; progress = null; }
          }
        }
        if (desktop && !catalog.officialCount) void refreshCatalog();
      } catch (value) {
        report(value);
      } finally {
        collectionReady = true;
        initializing = false;
      }
      if (canUseDevice) void refreshDevices();
    })();
    const timer = setInterval(() => { if (canUseDevice && !busy && !connectingUsb) void refreshDevices(); }, 7500);
    return () => {
      disconnect();
      stopAccount();
      stopUsb?.();
      clearInterval(timer);
    };
  });

  function accountPanel() {
    accountOpen = !accountOpen;
    if (accountOpen && codex.status !== 'waiting') void accountAction('status');
  }

  async function copyToPersonal(plan: DeckPlan) {
    if (copyingDeck) return;
    copyingDeck = true;
    try {
      const id = await copyRecommendedDeck(plan);
      if (page === 'decks') {
        copiedDeckId = id;
        pageScrollTop.personal = 0;
        changePage('personal');
      }
    } catch (error) {
      report(error);
    } finally {
      copyingDeck = false;
    }
  }

  function changePage(next: WorkspacePage) {
    if (page !== next) {
      pageScrollTop[page] = scrollViewport?.scrollTop ?? 0;
      flushSync(() => {
        if (!visitedPages.includes(next)) visitedPages.push(next);
        page = next;
      });
      if (scrollViewport) scrollViewport.scrollTop = pageScrollTop[next];
    }
    if (next === 'decks' && desktop && codex.status === 'unknown') void accountAction('status');
  }

  function findDecksForCard(id: string) {
    pageScrollTop.decks = 0;
    changePage('decks');
    deckWorkspace?.findCard(id);
  }

  function changeScope(next: Scope) {
    collectionView.scope = next;
  }

  function dockScope(next: boolean) {
    if (scopeDocked === next) return;
    const active = document.activeElement;
    const value = active?.getAttribute('data-collection-scope');
    scopeDocked = next;
    if (!value) return;
    void tick().then(() => {
      if (page !== 'collection' || scopeDocked !== next) return;
      if (document.activeElement === active || document.activeElement === document.body) {
        document.getElementById(`collection-scope-${next ? 'header' : 'inline'}-${value}`)?.focus({ preventScroll: true });
      }
    });
  }

  async function accountAction(action: 'status' | 'login' | 'cancel' | 'logout') {
    if (accountBusy) return;
    accountBusy = true;
    try {
      codex = await ({
        status: api.codexStatus, login: api.codexLogin, cancel: api.codexCancelLogin, logout: api.codexLogout
      })[action]();
    } catch (value) {
      codex = { status: 'error', message: message(value) };
    } finally {
      accountBusy = false;
    }
  }

  async function launch() {
    if (!ready || busy || launching) return;
    launching = true;
    toast = undefined;
    try {
      await api.launch(serial);
      toast = { message: '알리시온을 열었습니다. 기기에서 카드 → 카드 목록을 열어 주세요.', kind: 'instruction' };
    } catch (value) {
      report(value);
    } finally {
      launching = false;
    }
  }

  function requestScan() {
    if (useCodex && codexScanning) codexAction = 'device';
    else void start('device');
  }

  function confirmCodex(choice: CodexChoice) {
    const action = codexAction;
    codexAction = undefined;
    if (!action || !codexScanning || (action === 'device' && !ready)) return;
    preferredScanChoice = choice;
    void start(action, choice);
  }

  async function start(nextMode: 'device' | 'retry' | 'confirm' | 'review', choice?: CodexChoice) {
    if (reviewBusy) return;
    toast = undefined;
    stopping = false;
    busy = true;
    progress = nextMode === 'device'
      ? { label: '스캔 중', detail: 'Android 화면 확인 중' }
      : null;
    try {
      if (nextMode === 'device') {
        const withDetails = confirmDetails;
        confirmDetails = false;
        useCodex = false;
        result = await api.scan(serial, withDetails);
      } else if (nextMode !== 'review') {
        const next = await (nextMode === 'confirm' ? api.confirmSavedList(serial) : api.retry());
        if (!next) return;
        result = next;
      }
      if (choice && codexScanning && result && codexPending && !stopping && api.codexReviewScan) {
        progress = { label: 'Codex로 미확인 카드 검토 중', detail: '모델 연결 중' };
        const before = pending.length;
        const review = await api.codexReviewScan(result.id, choice);
        result = review.scan;
        toast = review.error ? { message: review.error, kind: 'warning' }
          : { message: `Codex 검토 완료 · ${before - pending.length}건 추가 확인 · 미확인 ${pending.length}건` };
      }
      allEvidence = false;
      void selectReviewItem(reviewDialog?.open ? firstReviewItem() : undefined);
    } catch (value) {
      report(value);
    } finally {
      if (usb) await checkSavedFrames().catch(report);
      busy = false;
      stopping = false;
      progress = null;
    }
  }

  async function stop() {
    stopping = true;
    try { await api.cancel(); } catch (value) { report(value); stopping = false; }
  }

  function openResetScan() {
    if (initializing || reviewBusy || !hasScanData) return;
    resetScanError = '';
    resetScanDialog?.showModal();
    confirmingReset = Boolean(resetScanDialog?.open);
  }

  async function resetScan() {
    if (initializing || reviewBusy || !hasScanData) return;
    resettingScan = true;
    resetScanError = '';
    try {
      const manual = result?.mode === 'manual';
      await api.resetScan(result?.id ?? null);
      result = null;
      savedFrames = false;
      savedDraft = false;
      clearReviewSelection();
      allEvidence = false;
      resetScanDialog?.close();
      await tick();
      summaryHeading?.focus({ preventScroll: true });
      toast = { message: manual ? '카드풀을 초기화했습니다.' : '스캔 데이터를 초기화했습니다.' };
    } catch (value) {
      resetScanError = message(value);
    } finally {
      resettingScan = false;
    }
  }

  function openReview(cardId = '') {
    if (!reviewDialog || reviewDialog.open || reviewOpen || initializing || cloudApplying) return;
    reviewCardId = cardId;
    if (manualReview) {
      toast = undefined;
      reviewQuantity = result?.manualQuantities?.[cardId] ?? cards.find(card => card.id === cardId)?.quantity ?? 0;
    }
    reviewDialog.showModal();
    reviewDialog.scrollTop = 0;
    reviewOpen = true;
    if (manualReview) void tick().then(() => manualQuantityInput?.focus({ preventScroll: true }));
    else void selectReviewItem(firstReviewItem());
  }

  function firstReviewItem() {
    return reviewItems.find(item => !item.excluded) ?? reviewItems[0];
  }

  function changeReviewFilter(event: Event & { currentTarget: HTMLInputElement }) {
    allEvidence = event.currentTarget.checked;
    if (!reviewItems.some(item => item.index === selected?.index)) {
      void selectReviewItem(firstReviewItem());
    }
  }

  function clearReviewSelection() {
    evidenceRequest++;
    selected = null;
    evidence = null;
    readingEvidence = false;
  }

  function closeReview() {
    const scoped = Boolean(reviewCardId);
    reviewOpen = false;
    clearReviewSelection();
    allEvidence = false;
    reviewCardId = '';
    if (!scoped && !hasPending) summaryHeading?.focus({ preventScroll: true });
  }

  async function selectReviewItem(item: Item | undefined, moveFocus = false) {
    if (!item) {
      clearReviewSelection();
      if (moveFocus) reviewClose?.focus({ preventScroll: true });
      return;
    }
    const request = ++evidenceRequest;
    selected = item;
    evidence = null;
    readingEvidence = true;
    reviewId = item.id ?? '';
    reviewPrinting = item.printingId ?? '';
    reviewQuantity = item.quantity ?? undefined;
    await tick();
    if (request !== evidenceRequest || !reviewDialog?.open) return;
    if (moveFocus) reviewCardInput?.focus({ preventScroll: !reviewCardId });
    try {
      const image = await api.evidence(item.index);
      if (request === evidenceRequest) evidence = image;
    } catch (value) {
      if (request === evidenceRequest) report(value);
    } finally {
      if (request === evidenceRequest) readingEvidence = false;
    }
  }

  async function review(excluded: boolean) {
    if (!selected || reviewBusy) return;
    const item = selected;
    const request = evidenceRequest;
    savingReview = true;
    toast = undefined;
    try {
      if (!excluded && (reviewQuantity === undefined || !reviewId.trim())) {
        throw new Error('카드 번호와 보유 수량을 입력해 주세요.');
      }
      const printingId = availablePrintings.some(printing => printing.id === reviewPrinting)
        ? reviewPrinting : item.printingId === undefined ? undefined : null;
      result = await api.review(item.index, { id: reviewId, quantity: reviewQuantity ?? 0, excluded, printingId }, result?.id);
      if (reviewDialog?.open && request === evidenceRequest) {
        const updatedItem = reviewItems.find(entry => entry.index === item.index);
        void selectReviewItem(updatedItem ?? firstReviewItem(), true);
      }
      toast = {
        message: excluded ? '해당 항목을 보유 카드 집계에서 제외했습니다.' : '보유 카드 집계를 수정했습니다.'
      };
    } catch (value) {
      report(value);
    } finally {
      savingReview = false;
    }
  }

  async function saveManualQuantity() {
    if (!manualReview || reviewQuantity === undefined || reviewBusy) return;
    savingReview = true;
    toast = undefined;
    try {
      result = await api.setCardQuantity(result?.id ?? null, reviewCardId, reviewQuantity);
      toast = { message: '보유 카드 수량을 저장했습니다.' };
    } catch (value) {
      report(value);
    } finally {
      savingReview = false;
    }
  }

  async function exportCollectionFile() {
    try { await api.export('json', true); }
    catch (value) { throw new Error(message(value)); }
  }

  async function importCollectionFile(file: File) {
    if (backupBlocked || !api.importCollection) return;
    const previous = result;
    cloudApplying = true;
    try {
      if (previous) {
        importDialog.returnValue = '';
        importDialog.showModal();
        const approved = await new Promise<boolean>(resolve => {
          importDialog.addEventListener('close', () => resolve(importDialog.returnValue === 'import'), { once: true });
        });
        if (!approved) return;
      }
      result = await api.importCollection(await file.text(), previous);
      clearReviewSelection();
      allEvidence = false;
      toast = { message: 'JSON에서 카드풀을 불러왔습니다.' };
      if (usb) void checkSavedFrames().catch(report);
    } catch (value) {
      report(value);
    } finally {
      cloudApplying = false;
    }
  }
</script>

{#snippet scanProgress()}
  <div class="job" aria-live="polite">
    <strong>{stopping ? '중지 중' : progress?.label ?? '준비 중'}</strong>
    <p>{progress?.detail ?? '이미지를 준비하고 있습니다.'}</p>
  </div>
  <button class="button outline full" onclick={stop} disabled={stopping}>중지</button>
{/snippet}

{#snippet toastNotice(notice: OperationToast)}
  {#key notice}
    <div class="notice" class:warning={notice.kind === 'warning'}>
      {#if notice.kind === 'warning'}
        <CircleAlert size={17} aria-hidden="true" />
      {:else}
        <Check size={17} aria-hidden="true" />
      {/if}
      <span>{notice.message}</span>
      {#if notice.kind}
        <button type="button" class="icon-button" aria-label="알림 닫기" onclick={() => toast = undefined}>
          <X size={16} aria-hidden="true" />
        </button>
      {/if}
    </div>
  {/key}
{/snippet}

{#snippet operationToast(visible: boolean)}
  <div class="operation-toast">
    <div role="alert">
      {#if visible && toast?.kind === 'warning'}{@render toastNotice(toast)}{/if}
    </div>
    <div role="status">
      {#if visible && toast && toast.kind !== 'warning'}{@render toastNotice(toast)}{/if}
    </div>
  </div>
{/snippet}

<svelte:window onkeydown={(event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    widthTooltipDismissed = true;
    accountOpen = false;
  }
}} />

<div class="workspace-shell" class:collection-panel-open={showScanSidebar && !sidebarCollapsed}
  style:--workspace-header-height={`${headerHeight}px`}>
<header class="topbar" class:mac-titlebar={api.platform === 'darwin'} class:overlay-titlebar={desktop && api.platform !== 'darwin'}
  bind:offsetHeight={headerHeight}>
  <div class="topbar-inner">
    <div class="topbar-start">
      {#if showScanSidebar}
        <button type="button" class="icon-button sidebar-toggle" aria-label={sidebarToggleLabel} title={sidebarToggleLabel}
          aria-expanded={!sidebarCollapsed} aria-controls="scan-summary scan-sidebar"
          onclick={() => setSidebarCollapsed(!sidebarCollapsed)}>
          <PanelLeft size={18} aria-hidden="true" />
        </button>
      {/if}
      <div class="brand"><span class="brand-icon"><Layers2 size={17} strokeWidth={2.2} /></span><span class="brand-name">디딱</span></div>
    </div>
    <nav class="workspace-links" aria-label="작업 공간">
      <button type="button" class="workspace-link" aria-current={page === 'collection' ? 'page' : undefined} onclick={() => changePage('collection')}>
        <GalleryHorizontalEnd size={15} aria-hidden="true" />
        {collectionTitle}
      </button>
      <button type="button" class="workspace-link" aria-current={page === 'decks' ? 'page' : undefined} onclick={() => changePage('decks')}>
        <ListChecks size={15} aria-hidden="true" />
        {decksTitle}
      </button>
      <button type="button" class="workspace-link" aria-current={page === 'personal' ? 'page' : undefined} onclick={() => changePage('personal')}>
        <LibraryBig size={15} aria-hidden="true" /> 나의 덱
      </button>
      {#if page === 'collection' && !catalogOnly}
        <div class="header-dock" class:docked={scopeDocked} inert={!scopeDocked}>
          <span class="header-scope-divider" aria-hidden="true">|</span>
          <CollectionScope {scope} counts={scopeCounts} hasHoldings={coverage !== 'none'} onChange={changeScope} header />
        </div>
      {:else if page === 'decks' && dockedDeckResults}
        <div class="header-dock docked">
          <span class="header-scope-divider" aria-hidden="true">|</span>
          {@render dockedDeckResults(true)}
        </div>
      {/if}
    </nav>
    <div class="topbar-end">
      <CloudBackup controller={cloud} view={cloudView} configured={cloudConfigured} desktop={desktop && cloudDesktop === false} nativeLogin={cloudDesktop === true}
        disabled={backupBlocked} exportDevice={exportCollectionFile}
        openWebsite={api.openBackupWebsite} importDevice={api.importCollection ? importCollectionFile : undefined} />
      <button type="button" class="theme-toggle" aria-label="다크 모드" aria-pressed={darkMode}
        title={darkMode ? '라이트 모드로 전환' : '다크 모드로 전환'}
        onclick={() => { theme = darkMode ? 'light' : 'dark'; setTheme(theme); }}>
        {#if darkMode}<Sun size={17} aria-hidden="true" />
        {:else}<Moon size={17} aria-hidden="true" />{/if}
      </button>
      {#if !catalogOnly}
        <div class="workspace-width-control" class:tooltip-dismissed={widthTooltipDismissed}>
          <button type="button" class="workspace-width-toggle" aria-label="본문 전체 너비"
            aria-pressed={workspaceExpanded} aria-controls="workspace-content" aria-describedby="workspace-width-tooltip"
            onpointerenter={() => widthTooltipDismissed = false} onfocus={() => widthTooltipDismissed = false}
            onclick={() => workspaceExpanded = !workspaceExpanded}>
            {#if workspaceExpanded}<Minimize2 size={17} aria-hidden="true" />
            {:else}<Maximize2 size={17} aria-hidden="true" />{/if}
          </button>
          <div class="workspace-width-tooltip" id="workspace-width-tooltip" role="tooltip">
            <span>{workspaceWidthHint}</span>
          </div>
        </div>
        {#if api.platform === 'web' && !mobileBrowser}<DesktopDownload />{/if}
      {/if}
      {#if desktop}
      <div class="account-control">
        <button class="account-button" aria-expanded={accountOpen} aria-controls="codex-account"
          aria-label={codex.status === 'connected' ? 'Codex 연결됨' : undefined} onclick={accountPanel}>
          {#if codex.status === 'connected'}<span class="account-status-dot" aria-hidden="true"></span>{/if}
          <CodexIcon />
          Codex
        </button>
        {#if accountOpen}
          <section class="account-panel" id="codex-account" aria-label="Codex 연결">
            <div class="account-heading">
              <strong><CodexIcon /> Codex</strong>
              <button class="icon-button" aria-label="Codex 패널 닫기" onclick={() => accountOpen = false}><X size={16} /></button>
            </div>
            {#if codex.status === 'connected'}
              <p>ChatGPT 계정이 연결되어 있습니다.</p>
              <button class="button outline" onclick={() => accountAction('logout')} disabled={accountBusy}>로그아웃</button>
            {:else if codex.status === 'waiting'}
              <p>브라우저에서 ChatGPT 로그인을 완료하세요.</p>
              <button class="button outline" onclick={() => accountAction('cancel')} disabled={accountBusy}>로그인 취소</button>
            {:else}
              <p>{codex.message || 'ChatGPT 계정으로 로그인할 수 있습니다.'}</p>
              <button class="button primary" onclick={() => accountAction('login')} disabled={accountBusy}>
                <CodexIcon />
                {accountBusy ? '연결 확인 중' : 'Codex 로그인'}
              </button>
            {/if}
          </section>
        {/if}
      </div>
      {/if}
    </div>
  </div>
</header>

<div class="workspace-scroll workspace-compact-scroll" bind:this={compactScrollViewport}>
<main class="workspace-body" aria-label={pageTitle}>
  <div class="layout" class:workspace-expanded={workspaceExpanded}>
    <div class="gallery-width-reference" aria-hidden="true" bind:clientWidth={galleryLayoutWidth}></div>
    {#if showScanSidebar}
    <div class="collection-sidebar-column" class:sidebar-collapsed={sidebarCollapsed}>
      <div class="collection-sidebar-scroll">
        <div class="collection-panel-slot scan-summary-slot" inert={sidebarCollapsed}>
          <div class="collection-panel-content">
            <section class="panel scan-summary" id="scan-summary" aria-labelledby="results-title">
              <div class="scan-summary-header">
                <div>
                  <h2 id="results-title" tabindex="-1" bind:this={summaryHeading}>{result?.mode === 'manual' ? '보유 카드' : '스캔 결과'}</h2>
                  <p>{result?.mode === 'manual' ? '수동 입력'
                    : result ? `${date.format(new Date(result.createdAt))} · ${result.mode === 'device' ? 'Android 캡처' : '가져온 이미지'}` : '최근 스캔 기록이 없습니다.'}</p>
                </div>
                {#if hasScanData}
                  <button type="button" class="icon-button reset-scan-trigger" aria-label="카드풀 초기화"
                    title="카드풀 초기화" aria-haspopup="dialog" aria-controls="reset-scan"
                    disabled={initializing || reviewBusy} onclick={openResetScan}>
                    <Trash2 size={17} aria-hidden="true" />
                  </button>
                {/if}
              </div>
              <dl class="stats">
                <div><dt>카드 종류</dt><dd>{result ? number.format(cards.length) : '—'}{#if result}<small>종</small>{/if}</dd></div>
                <div><dt>총 보유 수량</dt><dd>{result ? number.format(total) : '—'}{#if result}<small>장</small>{/if}</dd></div>
                {#if hasPending}
                  <div><dt>확인 필요</dt><dd>{number.format(pending.length)}<small>건</small></dd></div>
                {/if}
              </dl>

              {#if result?.warning}
                <div class="notice warning result-notice"><CircleAlert size={16} /><span>{result.warning}</span></div>
              {/if}

              {#if hasPending}
                <button class="button outline full" aria-haspopup="dialog" aria-controls="scan-review" onclick={() => openReview()}>
                  <ClipboardCheck size={16} aria-hidden="true" /> 검토 대기
                </button>
                {#if codexScanning && codexPending}
                  <button class="button outline full" aria-haspopup="dialog" disabled={reviewBusy}
                    onclick={() => codexAction = 'review'}><CodexIcon size={16} /> Codex로 검토</button>
                {/if}
              {:else if canRetry}
                <button class="button outline full" disabled={reviewBusy} onclick={() => start('retry')}>
                  <RefreshCw size={15} aria-hidden="true" /> 저장된 이미지 다시 분석
                </button>
              {/if}
            </section>
          </div>
        </div>

        {#if !mobileBrowser}
        <div class="collection-panel-slot scan-controls-slot" inert={sidebarCollapsed}>
          <div class="collection-panel-content">
            <aside class="sidebar" id="scan-sidebar" aria-label="스캔 설정">
              <section class="panel controls" aria-labelledby="scan-title">
                <div class="section-title">
                  <div class="section-icon"><ScanLine size={19} /></div>
                  <h2 id="scan-title" tabindex="-1" bind:this={scanHeading}>카드 스캔</h2>
                  <button type="button" class="icon-button scan-help-trigger" aria-label="카드 스캔 방법"
                    title="카드 스캔 방법" aria-haspopup="dialog" aria-controls="scan-help" onclick={() => scanHelpDialog?.showModal()}>
                    <CircleQuestionMark size={18} aria-hidden="true" />
                  </button>
                </div>

                {#if usb && !usb.supported}
                  <p class="scan-support">{window.isSecureContext ? '이 브라우저에서는 USB 기기를 연결할 수 없습니다. PC의 Chrome 또는 Edge에서 이 페이지를 열어 스캔하세요.' : 'USB 스캔을 사용하려면 이 페이지를 HTTPS 또는 localhost로 여세요.'}</p>
                {:else}
                  {#if !usbEmpty}
                    <label class="scan-group-label" for="device">Android 기기</label>
                    <div class="device-picker">
                      <Select id="device" class="device-select" label="Android 기기" options={deviceOptions}
                        bind:value={serial} disabled={busy || connectingUsb} placeholder="연결된 기기 없음">
                        {#snippet icon()}<Smartphone size={16} aria-hidden="true" />{/snippet}
                      </Select>
                      <button class="button outline icon-button" aria-label="기기 새로고침" title="기기 새로고침" onclick={refreshDevices} disabled={busy || readingDevices}>
                        <RefreshCw size={16} class={readingDevices ? 'spin' : ''} />
                      </button>
                    </div>
                  {/if}
                  {#if usb}
                    {#if connectingUsb}
                      <p class="device-hint" role="status">휴대폰에 USB 디버깅 허용 창이 뜨면 승인하세요.</p>
                      <button class="button outline full" onclick={() => usbConnection('disconnect')}>연결 취소</button>
                    {:else if ready}
                      <button class="text-button" disabled={busy} onclick={() => usbConnection('disconnect')}>USB 연결 해제</button>
                    {:else if device?.status === 'available'}
                      <button class="button primary full launch" disabled={busy} onclick={() => usbConnection('reconnect')}>
                        <Plug size={16} /> USB 다시 연결
                      </button>
                      <button class="text-button" disabled={busy} onclick={() => usbConnection('request')}>USB 기기 추가</button>
                      <p class="device-hint">휴대폰에서 USB 디버깅을 켜고 데이터 케이블로 연결하세요.</p>
                    {:else}
                      <button class="button primary full" class:launch={!usbEmpty} disabled={busy} onclick={() => usbConnection('request')}>
                        <Plug size={16} /> USB 기기 추가
                      </button>
                      {#if !usbEmpty}<p class="device-hint">휴대폰에서 USB 디버깅을 켜고 데이터 케이블로 연결하세요.</p>{/if}
                    {/if}
                  {:else if !ready}
                    <p class="device-hint"><Plug size={14} /> {device?.status === 'unauthorized' ? '기기에서 USB 디버깅을 허용하세요.' : 'USB 디버깅이 켜진 기기를 연결하세요.'}</p>
                  {/if}
                  {#if !usbEmpty}
                    <details class="scan-section instructions" open={!scanSectionCollapsed.instructions}
                      ontoggle={(event) => updateScanSection('instructions', event.currentTarget.open)}>
                      <summary class="scan-group-label scan-section-toggle">
                        사용 방법 <ChevronDown size={12} aria-hidden="true" />
                      </summary>
                      <div class="scan-section-body">
                        <ol role="list">
                          <li>
                            <div class="launch-step">
                              {launching ? '앱 실행 중' : '앱 실행'}
                              <button type="button" class="step-play" aria-label="알리시온 실행" title="알리시온 실행"
                                onclick={launch} disabled={!ready || busy || launching}>
                                <CirclePlay size={16} aria-hidden="true" />
                              </button>
                            </div>
                          </li>
                          <li>
                            카드 목록으로 이동
                            <div class="scan-menu-path">
                              <span>카드</span>
                              <ChevronRight size={12} aria-hidden="true" />
                              <span>카드 목록</span>
                            </div>
                          </li>
                          <li>스캔 시작</li>
                        </ol>
                        <p class="notice warning scan-caution">
                          <TriangleAlert size={13} aria-hidden="true" />
                          <span>끝날 때까지 스마트폰 조작을 잠시 멈춰주세요.</span>
                        </p>
                      </div>
                    </details>
                  {/if}

                  {#if !busy && !usbEmpty}
                    {#if !usb || codexScanning}
                      <details class="scan-section scan-options" open={!scanSectionCollapsed.options}
                        ontoggle={(event) => updateScanSection('options', event.currentTarget.open)}>
                        <summary class="scan-group-label scan-section-toggle">
                          분석 옵션 <ChevronDown size={12} aria-hidden="true" />
                        </summary>
                        <div class="scan-section-body">
                          {#if !usb}
                            <label class="scan-option">
                              <ScanLine size={15} aria-hidden="true" />
                              카드 상세 화면 활용
                              <input type="checkbox" role="switch" bind:checked={confirmDetails} />
                            </label>
                          {/if}
                          {#if codexScanning}
                            <label class="scan-option">
                              <CodexIcon size={15} />
                              Codex 사용
                              <input type="checkbox" role="switch" bind:checked={useCodex} />
                            </label>
                          {/if}
                        </div>
                      </details>
                    {/if}
                    <button class="button primary full" onclick={requestScan} disabled={!ready || launching || reviewBusy}>
                      <Camera size={17} /> 스캔 시작
                    </button>
                  {/if}
                {/if}
                {#if busy}{@render scanProgress()}{/if}
                {#if savedDraft && !busy}
                  <button class="text-button" disabled={reviewBusy} onclick={() => start('retry')}><RefreshCw size={14} /> 중단된 촬영 분석하기</button>
                {/if}
              </section>
            </aside>
          </div>
        </div>
        {/if}
      </div>
    </div>
    {/if}

    <div class="workspace-scroll workspace-content-scroll" bind:this={contentScrollViewport}>
      <div class="workspace-status">
        {#if (sidebarCollapsed || !showScanSidebar) && busy && !reviewOpen}
          <div class="panel scan-progress-inline collapsed-scan-progress">
            {@render scanProgress()}
          </div>
        {/if}
      </div>
      <div class="workspace-content" id="workspace-content">
        <WorkspaceHeader title={pageTitle}
          description={page === 'personal' ? '나만의 덱을 구성하세요.'
            : catalogOnly ? '카드 상세에서 보유 수량을 입력하면 덱 추천에 반영됩니다.'
            : page === 'collection' ? '전체 카드 목록과 카드별 보유 수량을 확인하세요.'
            : '보유 카드로 구성하기 쉬운 티어 덱과 부족한 카드의 획득처를 확인하세요.'} />
        {#each visitedPages as workspace (workspace)}
          {@const active = workspace === page}
          {@const viewport = active ? scrollViewport : undefined}
          <div hidden={!active} class:workspace-card-panel={workspace === 'collection'}>
            {#if workspace === 'personal'}
              {#key copiedDeckId}
                <PersonalDecks {collection} scrollViewport={viewport} initialDeckId={copiedDeckId} {coverage} scan={result} dropRates={catalog.dropRates} />
              {/key}
            {:else if workspace === 'decks'}
              <DeckWorkspace bind:this={deckWorkspace} scan={result} {coverage} {codex} scrollViewport={viewport} {collection} dropRates={catalog.dropRates}
                onCopyDeck={copyToPersonal} {copyingDeck}
                catalogOnly={catalogOnly || !result} bind:tierSnapshot {tierVersion} {refreshingTiers} {tierMessage} onRefresh={() => requestTiers(true)} onScan={!mobileBrowser && sidebarCollapsed ? showScanControls : undefined}
                bind:dockedResults={dockedDeckResults} onConnect={() => { if (!accountOpen) accountPanel(); }} onReview={openReview} />
            {:else}
              <section class="panel" aria-label="카드 갤러리">
                {#key galleryScanId}
                  <CollectionExplorer {collection} scan={result} {coverage} dropRates={catalog.dropRates} onReview={openReview} layoutWidth={galleryLayoutWidth}
                    bind:view={collectionView} ready={collectionReady} {scope} {scopeCounts} {scopeDocked} scrollViewport={viewport}
                    onScopeChange={changeScope} onDockChange={dockScope} onFindDecks={findDecksForCard}
                    {catalogOnly} {hasPending} />
                {/key}
              </section>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
</main>
</div>

  {@render operationToast(!reviewOpen)}

  {#if codexAction && codexScanning && api.codexModels}
    <CodexScanDialog scanning={codexAction === 'device'} count={codexPending} loadModels={api.codexModels}
      preferredChoice={preferredScanChoice} onConfirm={confirmCodex} onClose={() => codexAction = undefined} />
  {/if}

  <dialog class="review-dialog reset-scan-dialog" bind:this={importDialog} role="alertdialog"
    aria-labelledby="import-collection-title" aria-describedby="import-collection-detail">
    <header class="review-dialog-header">
      <h2 id="import-collection-title">카드풀을 바꿀까요?</h2>
    </header>
    <div class="reset-scan-content">
      <p id="import-collection-detail">
        현재 카드풀을 선택한 JSON 파일의 내용으로 바꿉니다.
        {#if cloudSignedIn}변경 사항은 같은 Google 계정의 다른 기기에도 동기화됩니다.{/if}
      </p>
      <form class="reset-scan-actions" method="dialog">
        <button class="button outline" value="cancel">취소</button>
        <button class="button primary" value="import">불러오기</button>
      </form>
    </div>
  </dialog>

  <dialog class="review-dialog reset-scan-dialog" id="reset-scan" bind:this={resetScanDialog} role="alertdialog"
    aria-labelledby="reset-scan-title" aria-describedby="reset-scan-warning"
    onclose={() => { confirmingReset = false; }}
    oncancel={(event) => { if (resettingScan) event.preventDefault(); }}>
    <header class="review-dialog-header">
      <h2 id="reset-scan-title">{result?.mode === 'manual' ? '카드풀을 초기화할까요?' : '스캔 데이터를 초기화할까요?'}</h2>
    </header>
    <div class="reset-scan-content">
      <p id="reset-scan-warning">{result?.mode === 'manual'
        ? '직접 입력한 보유 수량이 삭제됩니다. 초기화한 기록은 앱에서 복구할 수 없습니다.'
        : '저장된 스캔 결과와 보유 카드 수량, 검토 내역이 초기화됩니다. 초기화한 기록은 앱에서 복구할 수 없습니다.'}
        {#if cloudSignedIn} 초기화가 같은 Google 계정의 다른 기기에도 적용됩니다.{/if}
      </p>
      {#if resetScanError}
        <div class="notice warning" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{resetScanError}</span></div>
      {/if}
      <form class="reset-scan-actions" method="dialog">
        <button class="button outline" disabled={resettingScan}>취소</button>
        <button type="button" class="button destructive" onclick={resetScan} disabled={reviewBusy}>
          {resettingScan ? '초기화 중…' : '초기화'}
        </button>
      </form>
    </div>
  </dialog>

  <dialog class="review-dialog scan-help-dialog" id="scan-help" bind:this={scanHelpDialog}
    aria-labelledby="scan-help-title" aria-describedby="scan-help-warning">
    <header class="review-dialog-top review-dialog-header">
      <h2 id="scan-help-title">카드 스캔 방법</h2>
      <form method="dialog">
        <button class="button outline icon-button" aria-label="스캔 도움말 닫기"><X size={17} aria-hidden="true" /></button>
      </form>
    </header>
    <div class="scan-help-content">
      <div class="notice warning" id="scan-help-warning">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>보유 카드 조회용 공식 API가 공개되어 있지 않아 게임 화면을 캡처해 분석합니다. 스캔 기능 이용에 따른 책임은 사용자에게 있습니다.</span>
      </div>
      {#if usb}
        <p>PC의 <strong>Chrome 또는 Edge</strong>에서 열어 주세요.</p>
      {:else}
        <p>PC에 <strong>Android Platform-Tools(ADB)</strong>와 <strong>Tesseract 5(영어 인식 데이터 포함)</strong>를 설치하세요.</p>
      {/if}

      <ol class="scan-help-steps">
        <li>
          <strong>USB 디버깅 켜기</strong>
          <p>휴대폰의 <b>설정 → 휴대전화 정보 → 빌드 번호</b>를 7번 누르세요. 갤럭시는 <b>소프트웨어 정보</b>에서 빌드 번호를 찾으세요. 설정의 <b>개발자 옵션 → USB 디버깅</b>을 켜세요.</p>
        </li>
        <li>
          <strong>휴대폰 연결</strong>
          <p>휴대폰 잠금을 풀고 USB 데이터 케이블로 PC에 연결하세요.
            {#if usb}
              <b>USB 기기 추가</b>에서 휴대폰을 선택하세요.
            {/if}
            휴대폰에 <b>USB 디버깅 허용</b> 창이 뜨면 승인하세요.
            {#if !usb}
              <b>Android 기기</b> 목록에서 휴대폰을 선택하세요.
            {/if}
          </p>
        </li>
        <li>
          <strong>보유 카드만 표시</strong>
          <p><b>앱 실행</b> 옆의 재생 버튼을 누르세요. 게임에서 <b>카드 → 카드 목록</b>을 열고 <b>보유 중인 것만</b>을 선택하세요. 검색어와 다른 필터는 초기화하세요.</p>
        </li>
        <li><strong>스캔 시작</strong>을 누르세요.</li>
      </ol>
    </div>
  </dialog>

  <dialog class="review-dialog" class:pending-review-dialog={!reviewCardId}
    class:manual-quantity-dialog={manualReview} id="scan-review" bind:this={reviewDialog}
    aria-labelledby="review-title" onclose={closeReview}
    oncancel={(event) => { if (manualReview && savingReview) event.preventDefault(); }}>
    {@render operationToast(reviewOpen)}
    <div class="review-dialog-top">
      <header class="review-dialog-header">
        <div>
          <h2 id="review-title">{reviewCardId ? '보유 수량 수정' : '인식 결과 검토'}</h2>
          {#if reviewCardId}<p>{reviewCardId}</p>
          {:else if hasPending}<p>확인 필요 {number.format(pending.length)}건</p>{/if}
        </div>
        <form method="dialog">
          <button class="button outline icon-button" aria-label={manualReview ? '수량 수정 창 닫기' : '검토 창 닫기'}
            disabled={manualReview && savingReview} bind:this={reviewClose}><X size={17} /></button>
        </form>
      </header>
      {#if reviewOpen && busy}
        <div class="review-status">
          <div class="scan-progress-inline">{@render scanProgress()}</div>
        </div>
      {/if}
    </div>
    {#if reviewOpen && manualReview}
      <form class="review manual-quantity-form" onsubmit={(event) => { event.preventDefault(); void saveManualQuantity(); }}>
        <div class="review-fields">
          <label>보유 수량<input type="number" bind:this={manualQuantityInput} bind:value={reviewQuantity}
            min="0" max="9999" readonly={savingReview} disabled={reviewBusy && !savingReview} required /></label>
        </div>
        <button type="submit" class="button primary review-save" disabled={reviewBusy}>{savingReview ? '저장 중…' : '저장'}</button>
      </form>
    {:else if reviewOpen}
      <div class="review" class:review-with-list={reviewItems.length > 1}>
        {#if !reviewCardId && result && (result.items.length || canRetry)}
          <div class="review-tools">
            <label><input type="checkbox" checked={allEvidence} onchange={changeReviewFilter} disabled={reviewBusy} /> 모든 카드 항목 보기</label>
            {#if canRetry || (desktop && canConfirm) || (codexScanning && codexPending)}
              <div class="review-tool-actions">
                {#if codexScanning && codexPending}
                  <button type="button" class="button outline" aria-haspopup="dialog" disabled={reviewBusy}
                    onclick={() => codexAction = 'review'}><CodexIcon size={15} /> Codex로 검토</button>
                {/if}
                {#if canRetry}
                  <button type="button" class="button outline" onclick={() => start('retry')} disabled={reviewBusy}>
                    <RefreshCw size={15} aria-hidden="true" /> 저장된 이미지 다시 분석
                  </button>
                {/if}
                {#if desktop && canConfirm}
                  <button type="button" class="button outline" onclick={() => start('confirm')} disabled={reviewBusy || !ready}>
                    <ScanLine size={15} aria-hidden="true" /> 미확인 카드만 상세 확인
                  </button>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
        {#if selected}
          <form class="review-editor" onsubmit={(event) => { event.preventDefault(); void review(false); }}>
            <div class="review-preview">
              {#if evidence}
                <div class="evidence">
                  <img src={evidence.url} alt="인식 근거가 된 알리시온 캡처" />
                  {#if evidence.x !== null && evidence.y !== null}
                    <span style:left={`${evidence.x * 100}%`} style:top={`${evidence.y * 100}%`} class="pin"></span>
                  {/if}
                </div>
              {:else}
                <p role="status">{readingEvidence ? '캡처 불러오는 중' : '저장된 캡처가 없습니다.'}</p>
              {/if}
            </div>
            <div class="review-fields">
              <label>카드 번호<input type="text" bind:this={reviewCardInput} bind:value={reviewId} oninput={() => reviewPrinting = ''} placeholder="예시 BT4-001" disabled={reviewBusy} required /></label>
              {#if availablePrintings.length > 1}
                <Select label="가공" labelPlacement="above" options={printingOptions} bind:value={reviewPrinting} disabled={reviewBusy} />
              {/if}
              <div class="review-quantity">
                <label>보유 수량<input type="number" bind:value={reviewQuantity} min="0" max="9999" disabled={reviewBusy} required /></label>
                <button type="button" class="button outline icon-button review-exclude" aria-label="집계 제외" title="집계 제외"
                  onclick={() => review(true)} disabled={reviewBusy || selected.excluded}>
                  <Trash2 size={17} aria-hidden="true" />
                </button>
              </div>
              {#if selected.excluded || selected.reason || !selected.analyzed}
                <p>{selected.excluded ? '집계 제외됨' : selected.reason || '분석 대기'}</p>
              {/if}
            </div>
            <button type="submit" class="button primary review-save" disabled={reviewBusy}>저장</button>
          </form>
        {/if}
        {#if !reviewItems.length}
          <div class="empty"><span class="empty-icon"><Check size={26} /></span><strong>검토할 항목이 없습니다</strong></div>
        {/if}
      </div>
      {#if reviewItems.length > 1}
        <div class="review-list" role="group" aria-label="검토 항목">
          {#each reviewItems as item (item.index)}
            {@const active = selected?.index === item.index}
            {@const printing = item.printingId ? cardPrintings(item.id ?? '', { gameLabels: true }).find(entry => entry.id === item.printingId) : undefined}
            <button class="review-row" class:selected={active} aria-current={active ? 'true' : undefined}
              onclick={() => selectReviewItem(item, true)} disabled={reviewBusy || active}>
              <span><b>{!reviewCardId && item.id ? item.id : `항목 ${item.index}`}</b><small>{item.excluded ? '집계 제외됨' : item.reason || (item.analyzed ? `보유 ${item.quantity ?? '—'}장` : '분석 대기')}{printing ? ' · ' + printing.label : ''}</small></span>
              <span>{active ? '편집 중' : '항목 수정'}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/if}
  </dialog>
</div>
