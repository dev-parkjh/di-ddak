import { CARD_ID, canonicalCardId } from './card-data.mjs';
import { collection } from './collection.mjs';
import { validPrinting } from './card-printings.mjs';

const object = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const nonnegative = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function invalid() {
  throw new Error('디딱에서 내보낸 스캔 결과 JSON을 선택해 주세요.');
}

export function readScanJson(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 형식을 읽을 수 없습니다. 디딱에서 내보낸 JSON 파일을 확인해 주세요.');
  }
}

export function sameScanContents(current, previous) {
  return current?.id === previous?.id
    && JSON.stringify(current?.items) === JSON.stringify(previous?.items)
    && JSON.stringify(current?.manualQuantities) === JSON.stringify(previous?.manualQuantities);
}

function readItem(value) {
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
    ...(value.printingId === null || (id && validPrinting(id, value.printingId)) ? { printingId: value.printingId } : {}),
    ...(typeof value.detail === 'string' && /^detail\/\d+\.png$/.test(value.detail) ? { detail: value.detail } : {}),
    ...(typeof value.list === 'string' && /^list\/\d+\.png$/.test(value.list) ? { list: value.list } : {}),
    ...(typeof value.x === 'number' && value.x >= 0 && value.x <= 1 ? { x: value.x } : {}),
    ...(typeof value.y === 'number' && value.y >= 0 && value.y <= 1 ? { y: value.y } : {})
  };
}

function readCard(value) {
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

export function parseScanSnapshot(value, catalogCards) {
  if (!object(value) || typeof value.id !== 'string' || !value.id || typeof value.createdAt !== 'string'
      || !Number.isFinite(Date.parse(value.createdAt)) || !Array.isArray(value.items)
      || !['device', 'import', 'manual'].includes(value.mode) || !nonnegative(value.pages)
      || typeof value.captureComplete !== 'boolean') return invalid();
  if (value.cards !== undefined && !Array.isArray(value.cards)) return invalid();
  const items = value.items.map(readItem);
  if (new Set(items.map(item => item.index)).size !== items.length) return invalid();
  let manualQuantities;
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
    id: value.id, createdAt: value.createdAt, mode: value.mode, pages: value.pages, captureComplete: value.captureComplete,
    items, cards: collection({ items, manualQuantities }, { cards: [...catalogCards, ...labels] }),
    ...(manualQuantities ? { manualQuantities } : {}),
    ...(frames.length > 0 ? { captureFrames: frames } : {}),
    ...(value.stitched === 'collection.png' ? { stitched: value.stitched } : {}),
    ...(typeof value.warning === 'string' && value.warning ? { warning: value.warning } : {})
  };
}
