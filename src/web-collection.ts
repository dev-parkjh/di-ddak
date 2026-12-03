import snapshot from '../data/decks.json';
import { CARD_ID } from '../shared/card-data.mjs';
import { collection, manualCardId } from '../shared/collection.mjs';
import { reviewedPrinting } from '../shared/card-printings.mjs';
import { parseScanSnapshot } from '../shared/scan-snapshot.mjs';
import type { Card, CollectionState, Scan, Scanner } from './model';

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function aggregate(scan: Pick<Scan, 'items' | 'manualQuantities'>, labels: Card[]) {
  // An export can include localized or supplemental cards absent from this site's snapshot.
  const catalog = { cards: [...snapshot.official.cards, ...labels] };
  return collection(scan, catalog) as Card[];
}

export function parseWebScan(value: unknown): Scan {
  return parseScanSnapshot(value, snapshot.official.cards) as Scan;
}

const dbName = 'di-ddak-cardpool';
const storeName = 'collections';

type WebCollection = CollectionState;
let accountKey: string | undefined;
export const isAccountCollection = () => Boolean(accountKey);
export const webCollectionAccount = () => accountKey;

export function useWebCollection(account?: string) {
  accountKey = account;
}

function storedCollection(change?: (previous: WebCollection) => WebCollection, key = accountKey ?? 'current'): Promise<WebCollection> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onerror = () => reject(new Error('브라우저의 카드풀 저장소를 열 수 없습니다.'));
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction(storeName, change ? 'readwrite' : 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);
      let result: WebCollection = { scan: null, resetAt: '' };
      let failure: unknown;
      request.onsuccess = () => {
        try {
          const stored = request.result as Scan | WebCollection | undefined;
          // Older versions stored the scan directly under the same key.
          result = stored && 'resetAt' in stored ? stored : { scan: stored ?? null, resetAt: '' };
          if (change) {
            const next = change(result);
            if (next !== result) {
              if (next.scan !== result.scan || next.resetAt !== result.resetAt) {
                next.version = crypto.getRandomValues(new Uint32Array(4)).join('-');
              }
              store.put(next, key);
            }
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
export const readDeviceCollection = () => storedCollection(undefined, 'current');
export const readAccountCollection = (key: string) => storedCollection(undefined, key);

export async function updateAccountCollection(key: string, expected: WebCollection, update: Partial<WebCollection>) {
  let applied = false;
  const saved = await storedCollection(current => {
    if (current.cloudBase !== expected.cloudBase || (Object.hasOwn(update, 'scan') && current.version !== expected.version)) return current;
    applied = true;
    return { ...current, ...update };
  }, key);
  return applied ? saved : null;
}

export async function resetWebScan(id: string | null) {
  await storedCollection(previous => {
    if ((previous.scan?.id ?? null) !== id) throw new Error('다른 탭에서 카드풀이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.');
    return { ...previous, scan: null, resetAt: new Date().toISOString() };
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

export const reviewWebItem: Scanner['review'] = async (index, patch, scanId) => {
  const id = patch.id.trim().toUpperCase();
  if (!patch.excluded && (!CARD_ID.test(id) || !nonnegative(patch.quantity) || patch.quantity > 9999)) {
    throw new Error('카드 번호와 0~9,999 사이의 보유 수량을 입력해 주세요.');
  }
  const saved = await storedCollection(previous => {
    const current = previous.scan;
    if (scanId !== undefined && current?.id !== scanId) throw new Error('스캔 결과가 변경되었습니다. 현재 결과를 확인해 주세요.');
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
