import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import sharp from 'sharp';
import { pagesURL, rendererURL } from './renderer-url.mjs';
import { googleDesktopLogin } from './google-login.mjs';
import { connect, devices } from './adb.mjs';
import { isCardSource } from '../shared/card-sources.mjs';
import { reviewedPrinting } from '../shared/card-printings.mjs';
import { manualCardId } from '../shared/collection.mjs';
import { parseScanSnapshot, readScanJson, sameScanContents } from '../shared/scan-snapshot.mjs';
import { CARD_ID, fetchCatalog, parseSupplement } from './catalog.mjs';
import { CARDS, COLORS, CRAFT, META, RELEASE, products } from './deck-feed.mjs';
import { metaSources } from '../functions/tier-consensus.mjs';
import { masterUrlFor, parseTierSnapshot } from '../functions/tier-schema.mjs';
import { makePlans } from './deck-plan.mjs';
import { deckAdviceInput, readDeckAdvice, saveDeckAdvice } from './deck-advice.mjs';
import { withMasterDecks } from '../shared/master-decks.mjs';
import { runDeviceScan } from './device-scan.mjs';
import { personalArt } from './personal-art.mjs';
import { catalogArt } from './catalog-art.mjs';
import { savedPrintings } from './card-printing-evidence.mjs';
import { analyzeSavedList, awaitingReview, listEvidence } from './recovery.mjs';
import { recoverPriorIdentities } from './prior-observations.mjs';
import { MOSAIC_LAYOUT_VERSION, stitchAndAnalyze } from './mosaic.mjs';
import { CodexConnection, askCodex, codexModels, resolveCodexChoice } from './codex.mjs';
import { reviewScanCards } from './codex-scan.mjs';
import { run as processRun, tesseractPath } from './process.mjs';
import { analyze, confirmSavedList, importDetails } from './scanner.mjs';
import { learnSavedRun, referenceIndex, saveReferences, thumbnailEvidence } from './thumbnails.mjs';
import { collection, csv, latestRun, newRun, readJson, resetRuns, writeJson } from './storage.mjs';

const page = rendererURL(app.isPackaged, process.env.DI_DDAK_DEV_SERVER_URL);
const isAppPage = url => url?.split(/[?#]/, 1)[0] === page;

app.setName('디딱');
const root = app.getPath('userData');
const pictures = personalArt(root);
const deviceScans = join(root, 'scans');
let scans = deviceScans;
let cloudKey = 'current';
let googleJob;
let cloudWriting = false;
const deckAdviceCache = join(root, 'codex-deck-advice.json');
const deckSnapshot = fileURLToPath(new URL('../data/decks.json', import.meta.url));
const thumbnailCache = join(root, 'thumbnails.json');
let window;
let active;
let finishing;
let resettingScan = false;
let writingReview = false;
let current;
let official;
let supplemental;
let catalogJob;
let deckFeed;
let publicTierAt;
let adviceJob;
let cardReviewJob;
const codex = new CodexConnection(root, (url) => shell.openExternal(url), (status) => {
  if (window && !window.isDestroyed()) window.webContents.send('codex-changed', status);
});

const catalog = () => ({
  updatedAt: official.updatedAt,
  officialCount: official.cards.length,
  cards: [...new Map([...supplemental, ...official.cards].map((card) => [card.id, card])).values()]
});
const catalogInfo = () => {
  const { cards, updatedAt, officialCount } = catalog();
  return { count: cards.length, updatedAt, officialCount, dropRates: official.dropRates };
};
const scanResult = (run) => {
  if (!run) return null;
  const { folder, storageId, backupId, cardLabels, ...data } = run;
  const warning = data.warning || (data.mode !== 'manual' && !data.captureComplete
    && '저장된 스캔이 중간에 끝났습니다. 일부 카드가 빠졌을 수 있습니다.') || null;
  return { ...data, warning, cards: collection(run, { cards: [...(cardLabels ?? []), ...catalog().cards] }) };
};
const result = () => scanResult(current);

function handle(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame || !isAppPage(event.senderFrame?.url)) {
      throw new Error('창을 확인할 수 없습니다.');
    }
    return callback(...args);
  });
}

function idle() {
  if (active) throw new Error('진행 중인 스캔을 먼저 완료해 주세요.');
  if (resettingScan) throw new Error('스캔 데이터를 초기화하고 있습니다.');
  if (writingReview) throw new Error('검토 내용을 저장하고 있습니다.');
}

async function refreshCatalog() {
  if (!catalogJob) {
    catalogJob = fetchCatalog().then(async (fetched) => {
      await writeJson(join(root, 'official.json'), fetched);
      official = fetched;
    }).finally(() => { catalogJob = null; });
  }
  await catalogJob;
  return catalogInfo();
}

async function withScanJob(action) {
  idle();
  const controller = new AbortController();
  active = controller;
  let finish;
  finishing = new Promise(resolve => { finish = resolve; });
  const progress = (label, detail) => {
    if (!window?.isDestroyed()) window?.webContents.send('progress', { label, detail });
  };
  try {
    return await action(controller.signal, progress);
  } finally {
    active = null;
    finish();
  }
}

function job(mode, action, retry = false) {
  return withScanJob(async (signal, progress) => {
    let session;
    try {
      const ocr = await tesseractPath();
      await processRun(ocr, ['--version']);
      const languages = await processRun(ocr, ['--list-langs']);
      if (!languages.stdout.toString().split(/\r?\n/).includes('eng')) {
        throw new Error('Tesseract의 영어 인식 데이터(eng)를 설치해 주세요.');
      }
      session = retry ? current : await newRun(scans, mode);
      await action(session, ocr, signal, progress);
    } catch (error) {
      if (!session?.items.length && !session?.captureFrames?.length) throw error;
      session.warning = signal.aborted ? '작업을 중지했습니다. 저장된 이미지는 다시 분석할 수 있습니다.' : error.message;
    } finally {
      if (session) {
        await writeJson(join(session.folder, 'manifest.json'), session);
        if (session.items.length || session.captureComplete || session.captureFrames?.length) current = session;
      }
    }
    return result();
  });
}

async function reviewWithCodex(session, choice, signal, progress) {
  if (!choice?.model || !choice.effort) throw new Error('Codex 모델과 추론 수준을 선택해 주세요.');
  const controller = new AbortController();
  cardReviewJob = controller;
  try {
    const selected = await resolveCodexChoice(codex, choice);
    return await reviewScanCards(codex, session, catalog().cards, selected,
      AbortSignal.any([signal, controller.signal]), progress);
  } finally {
    cardReviewJob = null;
  }
}

function windowsTitleBar(dark) {
  return { color: dark ? '#1c1c1c' : '#192137', symbolColor: dark ? '#b9b9b9' : '#c0c9dd', height: 52 };
}

function createWindow() {
  window = new BrowserWindow({
    title: '디딱', width: 1320, height: 880, minWidth: 800, minHeight: 630,
    show: false,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 19 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: process.platform === 'win32'
        ? windowsTitleBar(nativeTheme.shouldUseDarkColors)
        : { color: '#00000000', symbolColor: '#ebeff9', height: 52 } }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1c' : '#f4f5f8',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  if (process.platform === 'win32') {
    window.setAutoHideMenuBar(true);
    window.setMenuBarVisibility(false);
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => { if (!isAppPage(event.url)) event.preventDefault(); });
  window.webContents.on('will-redirect', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => { googleJob?.abort(); window = undefined; });
  return window.loadURL(page);
}

handle('initial', () => ({ catalog: catalogInfo(), result: result() }));
handle('windows-title-bar-theme', dark => {
  if (process.platform === 'win32' && typeof dark === 'boolean') window.setTitleBarOverlay(windowsTitleBar(dark));
});
handle('open-backup-website', () => shell.openExternal(pagesURL));
handle('cloud-available', () => true);
handle('cloud-login', async () => {
  if (googleJob) throw new Error('브라우저에서 진행 중인 Google 로그인을 완료해 주세요.');
  googleJob = new AbortController();
  try {
    const credential = await googleDesktopLogin(page, url => shell.openExternal(url), googleJob.signal);
    window?.focus();
    return credential;
  }
  finally { googleJob = undefined; }
});
handle('cloud-cancel-login', () => { googleJob?.abort(); });

function accountScans(key) {
  if (key === 'current') return deviceScans;
  if (typeof key !== 'string' || !/^account:[a-z0-9-]{1,63}:[\w-]{1,128}$/.test(key)) throw new Error('카드풀 계정이 올바르지 않습니다.');
  return join(root, 'account-scans', createHash('sha256').update(key).digest('hex'));
}

async function cloudCollection(key) {
  const directory = accountScans(key);
  if (key !== 'current' && key !== cloudKey) throw new Error('카드풀 계정이 바뀌었습니다.');
  const scan = scanResult(key === cloudKey ? current : await latestRun(directory));
  const cloudBase = key === 'current' ? undefined : await readJson(join(directory, 'cloud-base.json'), undefined);
  return { scan, resetAt: '', cloudBase, version: createHash('sha256').update(JSON.stringify(scan)).digest('hex') };
}

handle('cloud-read-collection', cloudCollection);

async function restoreCollection(scan, cardLabels) {
  const { id, cards, captureFrames, stitched, items, ...snapshot } = scan;
  const matching = current?.id === id;
  const session = matching ? current : await newRun(scans, snapshot.mode);
  const evidence = new Map(matching ? current.items.map(({ index, list, detail, x, y }) => [index, { list, detail, x, y }]) : []);
  const revised = { ...session, ...snapshot, id, manualQuantities: snapshot.manualQuantities, warning: snapshot.warning,
    ...(matching ? {} : { backupId: id, storageId: session.id }),
    ...(cardLabels ? { cardLabels } : {}),
    items: items.map(({ list, detail, x, y, ...item }) => ({ ...item, ...evidence.get(item.index) })) };
  await writeJson(join(revised.folder, 'manifest.json'), revised);
  current = revised;
}

handle('cloud-use-collection', async key => {
  idle();
  if (cloudWriting) throw new Error('카드풀을 동기화하고 있습니다.');
  const directory = accountScans(key);
  writingReview = true;
  try {
    await mkdir(directory, { recursive: true });
    const run = await latestRun(directory);
    scans = directory;
    cloudKey = key;
    current = run;
    adviceJob?.abort();
    return await cloudCollection(key);
  } finally { writingReview = false; }
});

handle('cloud-change-collection', async (key, expected, update) => {
  if (key === 'current' || key !== cloudKey) throw new Error('카드풀 계정이 바뀌었습니다.');
  if (cloudWriting) return null;
  const restoring = Object.hasOwn(update, 'scan');
  if (restoring) { idle(); writingReview = true; }
  cloudWriting = true;
  try {
    const local = await cloudCollection(key);
    if (local.cloudBase !== expected.cloudBase || (restoring && local.version !== expected.version)) return null;
    if (restoring && update.scan) {
      await restoreCollection(parseScanSnapshot(update.scan, catalog().cards));
    } else if (restoring && current) {
      await resetRuns(scans, current.storageId ?? current.id);
      current = null;
    }
    if (restoring) adviceJob?.abort();
    if (typeof update.cloudBase === 'string' && /^(?:empty|[a-f0-9]{64})$/.test(update.cloudBase)) {
      await writeJson(join(scans, 'cloud-base.json'), update.cloudBase);
    }
    return await cloudCollection(key);
  } finally {
    cloudWriting = false;
    if (restoring) writingReview = false;
  }
});

handle('import-collection', async (text, previous) => {
  idle();
  if (!sameScanContents(current, previous)) throw new Error('카드풀이 변경되었습니다. 현재 카드풀을 확인해 주세요.');
  writingReview = true;
  try {
    const scan = parseScanSnapshot(readScanJson(text), catalog().cards);
    await restoreCollection(scan, scan.cards);
    adviceJob?.abort();
    return result();
  } finally {
    writingReview = false;
  }
});

handle('reset-scan', async (id) => {
  idle();
  if (!current || current.id !== id) throw new Error('스캔 결과가 변경되었습니다. 현재 결과를 확인해 주세요.');
  resettingScan = true;
  try {
    await resetRuns(scans, current.storageId ?? current.id);
    current = null;
    adviceJob?.abort();
  } finally {
    resettingScan = false;
  }
});

function getDecks(color) {
  if (color !== '' && !COLORS.includes(color)) throw new Error('카드 색상을 확인해 주세요.');
  const cardCatalog = catalog();
  const collectionSnapshot = current ? collection(current, cardCatalog) : [];
  const decks = makePlans(deckFeed, cardCatalog.cards, collectionSnapshot, color);
  return {
    view: {
      scanId: current?.id ?? null,
      incomplete: Boolean(current && (!current.captureComplete
        || current.items.some((item) => !item.excluded && (item.reason || !item.analyzed)))),
      savedReportDates: deckFeed.savedReportDates, standings: deckFeed.standings, checkedSources: Object.keys(deckFeed.reports ?? {}), recipeFetchedAt: deckFeed.recipeFetchedAt,
      publicTierAt, publishedAt: deckFeed.publishedAt, fetchedAt: deckFeed.fetchedAt,
      decks, sources: { meta: META, cards: CARDS, crafting: CRAFT, official: RELEASE }
    },
    input: deckAdviceInput(deckAdviceCache, color, collectionSnapshot, decks)
  };
}

handle('decks', async (color) => {
  const { view, input } = getDecks(color);
  if (!input) return view;
  const recommendations = await readDeckAdvice(input).catch(() => []);
  return { ...view, codexAnalysis: { key: input.key, recommendations } };
});
handle('use-public-tier', (payload) => {
  const tier = parseTierSnapshot(payload);
  if (publicTierAt && tier.fetchedAt <= publicTierAt) return false;
  deckFeed = withMasterDecks({ ...deckFeed, ...tier });
  publicTierAt = tier.fetchedAt;
  return true;
});
handle('open-deck-source', async (url) => {
  const allowed = new Set([...metaSources.map(s => s.url), META, CARDS, CRAFT, RELEASE,
    ...deckFeed.decks.flatMap((deck) => [deck.url, deck.guide, deck.masterUrl, deck.masterCounts && masterUrlFor(deck.id)]),
    ...Object.values(products).map((product) => product.url),
    ...Object.values(deckFeed.structures).map((deck) => deck.url)
  ]);
  if (typeof url !== 'string' || (!allowed.has(url) && !isCardSource(url))) throw new Error('열 수 없는 자료입니다.');
  await shell.openExternal(url);
});
handle('codex-status', () => codex.status());
handle('codex-models', () => codexModels(codex));
handle('codex-login', () => codex.login());
handle('codex-cancel-login', () => codex.cancelLogin());
handle('codex-logout', async () => {
  cardReviewJob?.abort();
  adviceJob?.abort();
  return codex.logout();
});
handle('codex-stop', () => adviceJob?.abort());
handle('codex-advice', async (color, choice, key, preference = '', requestId) => {
  if (adviceJob) throw new Error('다른 Codex 분석이 진행 중입니다.');
  const { view, input } = getDecks(color);
  if (!view.decks.length) throw new Error('선택한 색상의 추천 후보가 없습니다.');
  if (!input) throw new Error('확인된 보유 카드가 필요합니다.');
  // The published renderer and installed Electron bridge can update separately.
  if (choice !== undefined || key !== undefined) {
    if (!choice || typeof choice.model !== 'string' || typeof choice.effort !== 'string') {
      throw new Error('Codex 모델과 추론 수준을 선택해 주세요.');
    }
    if (key !== input.key) throw new Error('덱 분석에 사용할 카드풀이 변경되었습니다.');
  }
  if (typeof preference !== 'string' || preference.length > 1000) {
    throw new Error('덱 추천 기준은 1,000자 이내로 입력해 주세요.');
  }
  const controller = new AbortController();
  adviceJob = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
  const contents = window.webContents;
  function publish(stage) {
    if (typeof requestId !== 'string' || requestId.length > 64 || signal.aborted || contents.isDestroyed()) return;
    try {
      contents.send('codex-advice-progress', { requestId, stage });
    } catch {
      // The renderer frame can disappear while analysis is running.
    }
  }
  function ensureCurrent() {
    if (signal.aborted || view.scanId !== current?.id || input.key !== getDecks(color).input?.key) {
      throw new Error('카드풀이 변경됐거나 분석이 중지되었습니다.');
    }
  }
  try {
    const saved = await readDeckAdvice(input);
    ensureCurrent();
    if (saved.length && !preference.trim()) return saved;
    publish('connecting');
    const selected = await resolveCodexChoice(codex, choice);
    ensureCurrent();
    const recommendations = await askCodex(codex, input.candidates, signal, selected, preference.trim(), () => publish('comparing'));
    ensureCurrent();
    publish('saving');
    await saveDeckAdvice(input, recommendations);
    ensureCurrent();
    return recommendations;
  } finally {
    adviceJob = null;
  }
});
handle('devices', devices);
handle('saved-card-art', ids => pictures.saved(ids));
handle('saved-card-effects', pictures.savedEffects);
handle('launch', async (serial) => {
  idle();
  await (await connect(serial)).launch();
});
handle('refresh-catalog', refreshCatalog);
handle('import-catalog', async () => {
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: '카드 카탈로그 JSON 가져오기', properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (!filePaths[0]) return null;
  const cards = parseSupplement(JSON.parse(await readFile(filePaths[0], 'utf8')));
  const next = [...new Map([...supplemental, ...cards].map((card) => [card.id, card])).values()];
  await writeJson(join(root, 'supplement.json'), next);
  supplemental = next;
  return catalogInfo();
});
handle('scan', (serial, confirmDetails) => job('device', async (session, ocr, signal, progress) => {
  const previous = await latestRun(scans, { before: session.id, completeDevice: true }).catch(() => null);
  await runDeviceScan({ session, serial, ocr, signal, progress, previous, catalog: catalog().cards, thumbnailCache, confirmDetails });
}));
handle('codex-review-scan', (scanId, choice) => withScanJob(async (signal, progress) => {
  if (!current || current.id !== scanId) throw new Error('스캔 결과가 변경되었습니다. 현재 결과를 확인해 주세요.');
  const session = { ...current, items: current.items.map(item => ({ ...item })) };
  let error;
  try {
    await reviewWithCodex(session, choice, signal, progress);
  } catch (value) {
    error = value.message;
  }
  await writeJson(join(session.folder, 'manifest.json'), session);
  current = session;
  return { scan: result(), error };
}));
handle('import-images', async () => {
  idle();
  const { filePaths } = await dialog.showOpenDialog(window, {
    title: '알리시온 카드 상세 PNG 선택', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PNG', extensions: ['png'] }]
  });
  if (!filePaths.length) return null;
  if (filePaths.length > 2000) throw new Error('한 번에 최대 2,000장을 선택할 수 있습니다.');
  return job('import', (session, ocr, signal, progress) => importDetails(session, filePaths, ocr, signal, progress));
});
handle('retry', async () => {
  if (!current || (!current.captureFrames?.length
      && !current.items.some((item) => awaitingReview(item) && (listEvidence(item) || item.detail)))) return result();
  return job(current.mode, async (session, ocr, signal, progress) => {
    await analyze(session, ocr, signal, progress);
    const references = referenceIndex(await readJson(thumbnailCache, null).catch(() => null));
    await learnSavedRun(references, session, signal);
    const options = { references, cards: new Map(catalog().cards.map((card) => [card.id, card])), art: await catalogArt() };
    if (session.mode === 'device' && session.pages) {
      if (!session.stitched || session.mosaicLayoutVersion !== MOSAIC_LAYOUT_VERSION
          || session.items.some((item) => !item.excluded && !item.analyzed && !item.detail)) {
        await stitchAndAnalyze(session, ocr, signal, progress, options);
      }
      await analyzeSavedList(session, ocr, signal, progress, options);
      const previous = await latestRun(scans, { before: session.storageId ?? session.id, completeDevice: true }).catch(() => null);
      await recoverPriorIdentities(session, previous, signal, options);
    }
    if (session.captureComplete) session.warning = null;
  }, true);
});
handle('confirm-saved-list', async (serial) => {
  if (!current?.captureComplete || current.mode !== 'device') {
    throw new Error('완료된 Android 목록을 먼저 스캔해 주세요.');
  }
  return job(current.mode, async (session, ocr, signal, progress) => {
    await confirmSavedList(session, await connect(serial), ocr, signal, progress);
    session.warning = null;
  }, true);
});
handle('cancel', () => active?.abort(new Error('작업을 중지했습니다.')));
handle('identify-printings', (scanId, cardId) => {
  if (!current || current.id !== scanId || typeof cardId !== 'string' || !CARD_ID.test(cardId)) return {};
  return savedPrintings(current, cardId);
});
handle('evidence', async (index) => {
  const item = current?.items.find((entry) => entry.index === index);
  const file = item?.detail || item?.list;
  if (!file || !/^(?:detail|list)\/\d{4,}\.png$/.test(file)) return null;
  const path = join(current.folder, file);
  const crop = item.detail ? null : await thumbnailEvidence(path, item).catch(() => null);
  const image = crop ?? await sharp(path).resize({ width: 1160, withoutEnlargement: true }).png().toBuffer();
  return { url: `data:image/png;base64,${image.toString('base64')}`,
    x: item.detail || crop ? null : item.x ?? null, y: item.detail || crop ? null : item.y ?? null };
});
handle('review', async (index, update, scanId) => {
  idle();
  if (scanId !== undefined && current?.id !== scanId) throw new Error('스캔 결과가 변경되었습니다. 현재 결과를 확인해 주세요.');
  const item = current?.items.find((entry) => entry.index === index);
  if (!item) throw new Error('저장된 카드 항목을 찾지 못했습니다.');
  const id = typeof update?.id === 'string' ? update.id.trim().toUpperCase() : '';
  const quantity = update?.quantity;
  const excluded = update?.excluded === true;
  if (!excluded && (!CARD_ID.test(id) || !Number.isInteger(quantity) || quantity < 0 || quantity > 9999)) {
    throw new Error('카드 번호와 0~9,999 사이의 보유 수량을 입력해 주세요.');
  }
  const items = current.items.map((entry) => entry === item
    ? { ...entry, ...(excluded ? {} : { id, quantity, reason: '', reviewed: true,
      printingId: reviewedPrinting(entry, id, update?.printingId) }), excluded, analyzed: true }
    : entry);
  const revised = { ...current, items };
  writingReview = true;
  try {
    await writeJson(join(revised.folder, 'manifest.json'), revised);
    current = revised;
  } finally {
    writingReview = false;
  }
  if (!excluded && item.id && item.id !== id) {
    try {
      const references = referenceIndex(await readJson(thumbnailCache, null));
      if (references.some((entry) => entry.id === item.id)) {
        await writeJson(thumbnailCache, saveReferences(references.filter((entry) => entry.id !== item.id)));
      }
    } catch (error) {
      console.warn('썸네일 갱신 실패:', error.message);
    }
  }
  return result();
});
handle('set-card-quantity', async (scanId, cardId, quantity) => {
  idle();
  if ((current?.id ?? null) !== scanId) throw new Error('카드풀이 변경되었습니다. 현재 수량을 확인해 주세요.');
  const id = manualCardId(cardId, quantity);
  writingReview = true;
  try {
    const run = current ?? await newRun(scans, 'manual');
    const revised = { ...run, manualQuantities: { ...run.manualQuantities, [id]: quantity } };
    await writeJson(join(revised.folder, 'manifest.json'), revised);
    current = revised;
    return result();
  } finally {
    writingReview = false;
  }
});
handle('open-stitched', async () => {
  if (current?.stitched !== 'collection.png') throw new Error('저장된 통 이미지가 없습니다.');
  const error = await shell.openPath(join(current.folder, 'collection.png'));
  if (error) throw new Error(error);
});
handle('open-captures', async () => {
  const error = await shell.openPath(current?.folder ?? scans);
  if (error) throw new Error(error);
});
handle('export', async (format, fallbackToDevice) => {
  if (!['csv', 'json'].includes(format)) return false;
  const deviceFallback = fallbackToDevice === true;
  const snapshot = result() ?? (deviceFallback && cloudKey !== 'current' ? scanResult(await latestRun(deviceScans)) : null);
  if (!snapshot) {
    if (deviceFallback) throw new Error('내보낼 카드풀이 없습니다.');
    return false;
  }
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: '보유 카드 내보내기',
    defaultPath: `alysion-${snapshot.createdAt.slice(0, 10)}.${format}`,
    filters: [{ name: format.toUpperCase(), extensions: [format] }]
  });
  if (canceled || !filePath) return false;
  await writeFile(filePath, format === 'csv' ? csv(snapshot.cards) : JSON.stringify(snapshot, null, 2));
  return true;
});

function showStartupError(error) {
  console.error('디딱 실행 실패:', error);
  dialog.showErrorBox('디딱 실행 실패', error.message);
  app.exit(1);
}

// Electron emits ready after the ESM entry point finishes evaluating.
app.whenReady().then(async () => {
  await mkdir(scans, { recursive: true });
  official = await readJson(join(root, 'official.json'), { updatedAt: null, cards: [] });
  supplemental = await readJson(join(root, 'supplement.json'), []);
  current = await latestRun(scans);
  deckFeed = withMasterDecks(await readJson(deckSnapshot, null));
  if (deckFeed.official && (!official.cards.length || !Array.isArray(official.cards[0].packs)
      || official.updatedAt < deckFeed.official.updatedAt)) official = deckFeed.official;
  await createWindow();
  app.on('activate', () => {
    if (!window) void createWindow().catch(showStartupError);
  });
}).catch(showStartupError);

app.on('before-quit', (event) => {
  googleJob?.abort();
  adviceJob?.abort();
  codex.stopServer();
  if (!active) return;
  event.preventDefault();
  active.abort(new Error('앱을 종료했습니다.'));
  void finishing.then(() => app.quit());
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
