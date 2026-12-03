import snapshot from '../data/decks.json';
import { CARD_ID, canonicalCardId } from '../shared/card-data.mjs';
import { collection, manualCardId } from '../shared/collection.mjs';
import { reviewedPrinting, validPrinting } from '../shared/card-printings.mjs';
import type { Card, Item, Scan, Scanner } from './model';

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function invalid(): never {
  throw new Error('디딱에서 내보낸 스캔 결과 JSON을 선택해 주세요.');
}

function readItem(value: unknown): Item {
  if (!object(value) || !nonnegative(value.index) || value.index === 0) return invalid();
  if (value.id != null && (typeof value.id !== 'string' || !CARD_ID.test(value.id))) return invalid();
  if (value.quantity != null && !nonnegative(value.quantity)) return invalid();
  const id = typeof value.id === 'string' ? value.id : undefined;
  const quantity = nonnegative(value.quantity) ? value.quantity : null;
  const reason = typeof value.reason === 'string' ? value.reason : '';
  const incomplete = !id || quantity === null;
  return {
    index: value.index, id, quantity,
    rarity: typeof value.rarity === 'string' ? value.rarity : undefined,
    reason: reason || (incomplete ? '카드 정보 확인 필요' : ''),
    analyzed: typeof value.analyzed === 'boolean' ? value.analyzed : !incomplete,
    excluded: value.excluded === true,
    ...(value.reviewed === true ? { reviewed: true } : {}),
    ...(value.printingId === null || (id && validPrinting(id, value.printingId))
      ? { printingId: value.printingId as string | null } : {}),
    ...(typeof value.detail === 'string' && /^detail\/\d+\.png$/.test(value.detail) ? { detail: value.detail } : {}),
    ...(typeof value.list === 'string' && /^list\/\d+\.png$/.test(value.list) ? { list: value.list } : {}),
    ...(typeof value.x === 'number' && value.x >= 0 && value.x <= 1 ? { x: value.x } : {}),
    ...(typeof value.y === 'number' && value.y >= 0 && value.y <= 1 ? { y: value.y } : {})
  };
}

function readCard(value: unknown): Card {
  if (!object(value) || typeof value.id !== 'string' || !CARD_ID.test(value.id)
      || !nonnegative(value.quantity) || !nonnegative(value.entries)) return invalid();
  return {
    id: value.id, name: typeof value.name === 'string' ? value.name : '',
    rarity: typeof value.rarity === 'string' ? value.rarity : '',
    pack: typeof value.pack === 'string' ? value.pack : '',
    quantity: value.quantity, entries: value.entries,
    source: value.source === 'official' || value.source === 'ocr' ? value.source : 'import'
  };
}

export function aggregate(scan: Pick<Scan, 'items' | 'manualQuantities'>, labels: Card[]) {
  // An export can include localized or supplemental cards absent from this site's snapshot.
  const catalog = { cards: [...snapshot.official.cards, ...labels] };
  return collection(scan, catalog) as Card[];
}

export function parseWebScan(value: unknown): Scan {
  if (!object(value) || typeof value.id !== 'string' || !value.id || typeof value.createdAt !== 'string'
      || !Number.isFinite(Date.parse(value.createdAt)) || !Array.isArray(value.items)
      || (value.mode !== 'device' && value.mode !== 'import' && value.mode !== 'manual') || !nonnegative(value.pages)
      || typeof value.captureComplete !== 'boolean') return invalid();
  if (value.cards !== undefined && !Array.isArray(value.cards)) return invalid();
  const items = value.items.map(readItem);
  if (new Set(items.map(item => item.index)).size !== items.length) return invalid();
  let manualQuantities: Scan['manualQuantities'];
  if (value.manualQuantities !== undefined) {
    if (!object(value.manualQuantities)) return invalid();
    manualQuantities = Object.fromEntries(Object.entries(value.manualQuantities).map(([id, quantity]) => {
      if (!CARD_ID.test(id) || !nonnegative(quantity) || quantity > 9999) return invalid();
      return [canonicalCardId(id), quantity];
    }));
  }
  const labels = Array.isArray(value.cards) ? value.cards.map(readCard) : [];
  const frames = Array.isArray(value.captureFrames) ? value.captureFrames.flatMap(frame => {
    if (!object(frame) || typeof frame.file !== 'string' || !/^list\/\d+\.png$/.test(frame.file)
        || typeof frame.offset !== 'number' || !Number.isFinite(frame.offset)) return [];
    return [{ file: frame.file, offset: frame.offset }];
  }) : [];
  return {
    id: value.id, createdAt: value.createdAt, mode: value.mode, pages: value.pages,
    captureComplete: value.captureComplete, items, cards: aggregate({ items, manualQuantities }, labels),
    ...(manualQuantities ? { manualQuantities } : {}),
    ...(frames.length > 0 ? { captureFrames: frames } : {}),
    ...(value.stitched === 'collection.png' ? { stitched: value.stitched } : {}),
    ...(typeof value.warning === 'string' && value.warning ? { warning: value.warning } : {})
  };
}

const dbName = 'di-ddak-cardpool';
const storeName = 'collections';

type WebCollection = { scan: Scan | null; resetAt: string };

function storedCollection(change?: (previous: WebCollection) => WebCollection): Promise<WebCollection> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onerror = () => reject(new Error('브라우저의 카드풀 저장소를 열 수 없습니다.'));
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction(storeName, change ? 'readwrite' : 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get('current');
      let result: WebCollection = { scan: null, resetAt: '' };
      let failure: unknown;
      request.onsuccess = () => {
        try {
          const stored = request.result as Scan | WebCollection | undefined;
          // Older versions stored the scan directly under the same key.
          result = stored && 'resetAt' in stored ? stored : { scan: stored ?? null, resetAt: '' };
          if (change) {
            const next = change(result);
            if (next !== result) store.put(next, 'current');
            result = next;
          }
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => {
        database.close();
        resolve(result);
      };
      transaction.onabort = () => {
        database.close();
        reject(failure ?? new Error('카드풀을 저장하지 못했습니다. 브라우저 저장 공간과 권한을 확인해 주세요.'));
      };
    };
  });
}

export const readWebCollection = () => storedCollection();
export const readWebScan = async () => (await readWebCollection()).scan;

export async function resetWebScan(id: string | null) {
  await storedCollection(({ scan }) => {
    if ((scan?.id ?? null) !== id) throw new Error('다른 탭에서 카드풀이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.');
    return { scan: null, resetAt: new Date().toISOString() };
  });
}

export async function saveWebScan(scan: Scan): Promise<Scan> {
  await storedCollection(previous => ({ ...previous, scan }));
  return scan;
}

export async function restoreLocalWebScan(scan: Scan): Promise<Scan | null> {
  const saved = await storedCollection(previous => scan.createdAt > previous.resetAt && scan.id !== previous.scan?.id
    ? { ...previous, scan } : previous);
  return saved.scan?.id === scan.id ? saved.scan : null;
}

export async function commitDeviceScan(scan: Scan, previous: Scan | null): Promise<Scan> {
  await storedCollection(saved => {
    const current = saved.scan;
    if (scan.createdAt <= saved.resetAt || current?.id !== previous?.id
        || JSON.stringify(current?.items) !== JSON.stringify(previous?.items)
        || JSON.stringify(current?.manualQuantities) !== JSON.stringify(previous?.manualQuantities)) {
      throw new Error('다른 탭에서 카드풀이 변경되었습니다. 저장된 USB 촬영을 다시 분석해 주세요.');
    }
    return { ...saved, scan };
  });
  return scan;
}

export async function importWebScan(file: File): Promise<Scan> {
  const text = await file.text();
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 형식을 읽을 수 없습니다. 디딱에서 내보낸 JSON 파일을 확인해 주세요.');
  }
  return saveWebScan(parseWebScan(value));
}

export const reviewWebItem: Scanner['review'] = async (index, patch) => {
  const id = patch.id.trim().toUpperCase();
  if (!patch.excluded && (!CARD_ID.test(id) || !nonnegative(patch.quantity) || patch.quantity > 9999)) {
    throw new Error('카드 번호와 0~9,999 사이의 보유 수량을 입력해 주세요.');
  }
  const saved = await storedCollection(previous => {
    const current = previous.scan;
    if (!current?.items.some(item => item.index === index)) throw new Error('저장된 카드 항목을 찾지 못했습니다.');
    const items = current.items.map(item => item.index === index ? {
      ...item, ...(patch.excluded ? {} : { id, quantity: patch.quantity, reason: '', reviewed: true,
        printingId: reviewedPrinting(item, id, patch.printingId) }),
      excluded: patch.excluded, analyzed: true
    } : item);
    const scan = { ...current, items };
    return { ...previous, scan: { ...scan, cards: aggregate(scan, current.cards) } };
  });
  return saved.scan!;
};

export const setWebCardQuantity: Scanner['setCardQuantity'] = async (scanId, cardId, quantity) => {
  const id = manualCardId(cardId, quantity);
  const saved = await storedCollection(previous => {
    if ((previous.scan?.id ?? null) !== scanId) {
      throw new Error('다른 탭에서 카드풀이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.');
    }
    const current = previous.scan ?? {
      id: 'manual-' + crypto.getRandomValues(new Uint32Array(4)).join('-'),
      createdAt: new Date().toISOString(), mode: 'manual' as const, pages: 0,
      captureComplete: false, items: [], cards: [], manualQuantities: {}
    };
    const scan = { ...current, manualQuantities: { ...current.manualQuantities, [id]: quantity } };
    return { ...previous, scan: { ...scan, cards: aggregate(scan, current.cards) } };
  });
  return saved.scan!;
};
