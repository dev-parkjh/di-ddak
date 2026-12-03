import { orderHints } from '../shared/card-order.mjs';
import { connectUsbDevice, type WebAdbDevice } from './web-adb';
import { aggregate, commitDeviceScan, readWebCollection, readWebScan, resetWebScan, webCollectionAccount } from './web-collection';
import type { Evidence, Item, Progress, Scan } from './model';
import {
  cardExposure, cropCardEvidence, displacement, readGridFrame, type GridFrame, type GridSample
} from './lib/browser-vision';
import {
  captureSession, captureZip, frameBlob, keepCaptures, newestDraft, storeFrame, storeSession, type CaptureSession
} from './lib/web-captures';

const listeners = new Set<(event: Progress) => void>();
let active: AbortController | undefined;
const progress = (label: string, detail: string) => {
  for (const callback of listeners) callback({ label, detail });
};

export function onPublicScanProgress(callback: (progress: Progress) => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export async function cancelPublicScan() {
  active?.abort(new Error('USB 스캔을 중지했습니다.'));
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function exclusive<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (active) throw new Error('이미 USB 촬영 또는 분석을 진행하고 있습니다.');
  const controller = new AbortController();
  active = controller;
  try {
    if (!navigator.locks) return await task(controller.signal);
    return await navigator.locks.request('di-ddak-usb-scan', { ifAvailable: true }, async lock => {
      if (!lock) throw new Error('다른 탭에서 USB 촬영 또는 분석을 진행하고 있습니다.');
      controller.signal.throwIfAborted();
      return task(controller.signal);
    });
  } finally { active = undefined; }
}

async function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type Shot = { frame: GridSample; png: Blob };
type Geometry = { width: number; height: number };

async function captureGrid(device: WebAdbDevice, signal: AbortSignal, expected?: Geometry): Promise<Shot> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const bytes = await device.capture(signal);
    const png = new Blob([bytes], { type: 'image/png' });
    try {
      const frame = await readGridFrame(png, expected, 'scroll');
      return { png, frame };
    } catch (error) {
      if (!expected || attempt >= 2 || !/카드 목록|그리드/.test(message(error))) throw error;
      await pause(250, signal);
    }
  }
}

async function seekTop(device: WebAdbDevice, signal: AbortSignal) {
  let shot = await captureGrid(device, signal);
  let stationary = 0;
  for (let i = 0; i < 180; i++) {
    if (shot.frame.empty) return shot;
    await device.foreground(signal);
    await device.swipe(shot.frame.rect, -1, signal, 0.62);
    const next = await captureGrid(device, signal, shot.frame);
    try {
      stationary = displacement(shot.frame, next.frame, -1) === 0 ? stationary + 1 : 0;
    } catch { stationary = 0; } // A fast upward swipe can deliberately skip several rows.
    if (stationary >= 2) return next;
    shot = next;
  }
  throw new Error('보유 카드 목록의 맨 위를 확인하지 못했습니다.');
}

function planScroll(frame: GridSample) {
  const pitch = frame.rect.width / 8;
  const full = frame.rows.filter(row => row.full && !row.clippedTop && !row.clippedBottom);
  const rowHeight = full.length > 1 ? (full[full.length - 1].y - full[0].y) / (full.length - 1) : pitch * 1.42;
  const limit = Math.min(frame.rect.height * 0.61, frame.rect.height - pitch * 1.31);
  return { limit, target: Math.min(limit * 0.85, rowHeight * (full.length > 1 ? full.length - 1 : 0.62)), gain: 1.9 };
}

async function moveDown(device: WebAdbDevice, before: GridSample, scroll: ReturnType<typeof planScroll>, signal: AbortSignal) {
  const fraction = Math.max(0.09, Math.min(0.44, scroll.target / (before.rect.height * scroll.gain)));
  await device.foreground(signal);
  await device.swipe(before.rect, 1, signal, fraction);
  for (let attempt = 0; ; attempt++) {
    const shot = await captureGrid(device, signal, before);
    try {
      const distance = displacement(before, shot.frame, 1);
      if (distance > scroll.limit) throw new Error('스크롤이 너무 멀리 이동해 겹치는 카드 줄을 확인할 수 없습니다.');
      if (distance >= scroll.target * 0.72 && distance <= scroll.target * 1.28) {
        scroll.gain = scroll.gain * 0.75 + 0.25 * distance / (before.rect.height * fraction);
      }
      return { shot, distance };
    } catch (error) {
      if (attempt >= 3) throw error;
      if (attempt === 1) {
        await device.foreground(signal);
        await device.swipe(before.rect, -1, signal, 0.12);
      } else await pause(260, signal);
    }
  }
}

async function captureList(session: CaptureSession, device: WebAdbDevice, previousId: string | undefined, signal: AbortSignal) {
  await device.foreground(signal);
  progress('목록 촬영 중', '보유 카드 목록의 맨 위를 찾고 있습니다.');
  let shot = await seekTop(device, signal);
  const scroll = planScroll(shot.frame);
  let offset = 0;
  for (let page = 1; page <= 600; page++) {
    signal.throwIfAborted();
    const file = 'list/' + String(page).padStart(4, '0') + '.png';
    const frames = [...session.frames, { file, offset }];
    await storeFrame({ ...session, frames }, file, shot.png);
    session.frames = frames;
    if (page === 1) await keepCaptures([session.id, previousId], session.account);
    progress('목록 촬영 중', page + '화면 저장');
    if (!shot.frame.empty) {
      let next = await moveDown(device, shot.frame, scroll, signal);
      if (!next.distance) next = await moveDown(device, next.shot.frame, scroll, signal);
      if (next.distance) {
        offset += next.distance;
        shot = next.shot;
        continue;
      }
    }
    session.complete = true;
    await storeSession(session);
    return;
  }
  throw new Error('목록 끝을 확인하기 전에 촬영 한도에 도달했습니다.');
}

type Pose = { file: string; x: number; y: number; width: number; height: number; quality: number; full: boolean };
type CardRow = { coordinate: number; cells: Map<number, Pose[]>; hasFull: boolean };

function addFrameRows(rows: CardRow[], frame: GridFrame, file: string, offset: number) {
  const pitch = frame.rect.width / 8;
  for (const row of frame.rows) {
    const coordinate = offset + row.y;
    let group = rows.find(g => Math.abs(g.coordinate - coordinate) < pitch * 0.43);
    if (!group) {
      group = { coordinate, cells: new Map(), hasFull: false };
      rows.push(group);
    }
    if (!group.hasFull && row.full) group.coordinate = coordinate;
    group.hasFull ||= row.full;
    for (const cell of row.cells) {
      const poses = group.cells.get(cell.col) ?? [];
      poses.push({ file, x: cell.x, y: row.y, width: frame.width, height: frame.height,
        full: row.full, quality: cardExposure(frame, cell.x, row.y, row) });
      group.cells.set(cell.col, poses);
    }
  }
}

async function analyse(session: CaptureSession, previous: Scan | null, signal: AbortSignal): Promise<Scan> {
  let dimensions: Geometry | undefined;
  let pitch = 0;
  const rows: CardRow[] = [];
  // Keep only positions and exposure scores between passes. Actual device PNGs can be several MB each.
  for (const [i, { file, offset }] of session.frames.entries()) {
    signal.throwIfAborted();
    const frame = await readGridFrame(await frameBlob(session.id, file), dimensions);
    dimensions ??= { width: frame.width, height: frame.height };
    pitch = frame.rect.width / 8;
    addFrameRows(rows, frame, file, offset);
    progress('스크롤 화면 정렬 중', (i + 1) + ' / ' + session.frames.length + '화면');
    if (i % 4 === 0) await pause(0, signal);
  }
  rows.sort((a, b) => a.coordinate - b.coordinate);
  const gap = rows.some((row, i) => i > 0 && row.coordinate - rows[i - 1].coordinate > pitch * 1.76);
  let warning = !session.complete ? (session.warning || '중간에 종료된 USB 촬영입니다.') : undefined;
  if (gap) warning = '연속된 화면 사이에서 빠진 카드 줄이 있습니다. 전체 목록을 다시 스캔해 주세요.';
  const items: Item[] = [];
  if (rows.length) {
    progress('카드 인식 중', '카드 이미지 비교 자료를 불러오고 있습니다.');
    const [{ createBrowserRecognizer }, { resolveCardPrinting }] = await Promise.all([
      import('./lib/browser-recognizer'), import('../shared/card-printing-match.mjs')
    ]);
    signal.throwIfAborted();
    const recognizer = await createBrowserRecognizer(signal);
    const cache = new Map<string, GridFrame>();
    const read = async (file: string) => {
      let frame = cache.get(file);
      if (!frame) {
        frame = await readGridFrame(await frameBlob(session.id, file), dimensions);
        if (cache.size >= 3) cache.delete(cache.keys().next().value!);
        cache.set(file, frame);
      }
      return frame;
    };
    const reviewed = new Map((previous?.id === session.id ? previous.items : [])
      .filter(item => item.reviewed || item.excluded).map(item => [item.index, item]));
    const unidentified = new Map<Item, Pose[]>();
    for (const [i, row] of rows.entries()) {
      for (const [, poses] of [...row.cells].sort(([a], [b]) => a - b)) {
        signal.throwIfAborted();
        const index = items.length + 1;
        const corrected = reviewed.get(index);
        if (corrected) { items.push(corrected); continue; }
        poses.sort((a, b) => Number(b.full) - Number(a.full) || a.quality - b.quality);
        const best = poses[0];
        const identities = new Map<string, string | undefined>();
        const views: ReturnType<typeof recognizer.read>['view'][] = [];
        let quantity: number | null = null;
        let evidence = best;
        for (const pose of poses.slice(0, 3)) {
          if (!pose.full) continue;
          const found = await recognizer.read(await read(pose.file), pose.x, pose.y);
          if (found.id) {
            if (!identities.size) evidence = pose;
            identities.set(found.id, found.rarity);
          }
          views.push(found.view);
          if (quantity === null && found.quantity !== null) { quantity = found.quantity; evidence = pose; }
        }
        const [id, rarity] = identities.size === 1 ? identities.entries().next().value! : [];
        const reason = !row.hasFull ? '카드 가장자리가 잘려 확인 필요' : !id ? '목록에서 카드 번호 확인 필요'
          : quantity === null ? '보유 수량 확인 필요' : '';
        const printingId = id ? resolveCardPrinting(id, views) ?? undefined : undefined;
        const item = { index, id, rarity, printingId, quantity, analyzed: true, reason, list: evidence.file,
          x: evidence.x / evidence.width, y: evidence.y / evidence.height };
        items.push(item);
        if (!id && row.hasFull) unidentified.set(item, poses.filter(p => p.full).slice(0, 3));
      }
      progress('카드 인식 중', (i + 1) + ' / ' + rows.length + '줄 · ' + items.length + '칸');
      await pause(0, signal);
    }
    const ranges = orderHints(items);
    for (const [item, poses] of unidentified) {
      const range = ranges.get(item.index);
      if (!range) continue;
      await pause(0, signal);
      const views = [];
      const identities = new Map<string, string | undefined>();
      for (const pose of poses) {
        const match = await recognizer.read(await read(pose.file), pose.x, pose.y, range);
        views.push(match.view);
        if (match.id) identities.set(match.id, match.rarity);
        item.quantity ??= match.quantity;
      }
      if (identities.size === 1) {
        const [id, rarity] = identities.entries().next().value!;
        item.id = id;
        item.rarity = rarity;
        item.printingId = resolveCardPrinting(id, views) ?? undefined;
        item.reason = item.quantity === null ? '보유 수량 확인 필요' : '';
      }
    }
  }
  const scan = {
    id: session.id, createdAt: session.createdAt, mode: 'device', pages: session.frames.length,
    captureFrames: session.frames, captureComplete: session.complete && !gap,
    warning, items, manualQuantities: previous?.id === session.id ? previous.manualQuantities : undefined
  } satisfies Omit<Scan, 'cards'>;
  return { ...scan, cards: aggregate(scan, []) };
}

async function publish(session: CaptureSession, previous: Scan | null, signal: AbortSignal, acceptPartial: boolean) {
  const result = await analyse(session, previous, signal);
  signal.throwIfAborted();
  if (!result.captureComplete && !acceptPartial) throw new Error(result.warning || '목록 전체를 확인하지 못했습니다.');
  await commitDeviceScan(result, previous);
  // The collection is already committed if a tab closes between these transactions.
  session.published = true;
  await storeSession(session);
  await keepCaptures([session.id], webCollectionAccount());
  return result;
}

export function scanPublicDevice(serial: string, confirmDetails = false): Promise<Scan> {
  return exclusive(async signal => {
    if (confirmDetails) throw new Error('웹 USB 스캔은 카드 목록의 이미지를 비교합니다. 미확인 카드는 촬영 후 검토할 수 있습니다.');
    const previous = await readWebScan();
    const device = await connectUsbDevice(serial, signal);
    const session: CaptureSession = { id: crypto.randomUUID(), createdAt: new Date().toISOString(),
      frames: [], complete: false, published: false, account: webCollectionAccount() };
    try {
      await captureList(session, device, previous?.id, signal);
      return await publish(session, previous, signal, false);
    } catch (error) {
      if (!session.frames.length || session.published) throw error;
      session.warning = message(error);
      await storeSession(session).catch(() => {});
      throw new Error(session.warning + ' 이 브라우저에 저장된 ' + session.frames.length + '화면은 다시 분석할 수 있습니다.');
    }
  });
}

export async function hasPublicCapture(id: string) { return Boolean(id && await captureSession(id)); }

export async function hasPublicDraft() {
  const { scan, resetAt } = await readWebCollection();
  const draft = await newestDraft(resetAt, webCollectionAccount());
  return Boolean(draft?.frames.length && draft.id !== scan?.id);
}

export const resetPublicScan = (id: string | null) => exclusive(() => resetWebScan(id));

export function retryPublicScan(): Promise<Scan | null> {
  return exclusive(async signal => {
    const { scan: previous, resetAt } = await readWebCollection();
    const draft = await newestDraft(resetAt, webCollectionAccount());
    const session = draft ?? (previous && await captureSession(previous.id));
    if (!session?.frames.length) throw new Error('이 브라우저에서 저장한 USB 촬영을 찾지 못했습니다.');
    return publish(session, previous, signal, true);
  });
}

function asDataUrl(image: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('캡처 이미지를 읽을 수 없습니다.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(image);
  });
}

export async function publicEvidence(index: number): Promise<Evidence | null> {
  const scan = await readWebScan();
  const item = scan?.items.find(item => item.index === index);
  if (!scan || !item?.list || !await hasPublicCapture(scan.id)) return null;
  const png = await frameBlob(scan.id, item.list);
  if (item.x !== undefined && item.y !== undefined) {
    const frame = await readGridFrame(png);
    const crop = await cropCardEvidence(frame, item.x * frame.width, item.y * frame.height);
    return { url: await asDataUrl(crop), x: null, y: null };
  }
  return { url: await asDataUrl(png), x: item.x ?? null, y: item.y ?? null };
}

export async function publicPrintings(scanId: string, cardId: string): Promise<Record<number, string>> {
  const scan = await readWebScan();
  if (scan?.id !== scanId || !await hasPublicCapture(scanId)) return {};
  const { identifySavedPrintings } = await import('../shared/card-printing-match.mjs');
  return identifySavedPrintings(scan.items, cardId, async (file: string) => readGridFrame(await frameBlob(scanId, file)), scan.captureFrames);
}

export async function downloadPublicFrames() {
  const scan = await readWebScan();
  const session = scan && await captureSession(scan.id);
  if (!scan || !session) throw new Error('이 브라우저에서 저장한 USB 촬영을 찾을 수 없습니다.');
  const blob = await captureZip(session, scan);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'alysion-usb-' + session.createdAt.slice(0, 10) + '.zip';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
