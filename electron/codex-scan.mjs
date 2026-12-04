import { join } from 'node:path';
import sharp from 'sharp';
import { canonicalCardId } from '../shared/card-data.mjs';
import { codexResponse } from './codex.mjs';
import { awaitingReview, listEvidence } from './recovery.mjs';
import { thumbnailEvidence } from './thumbnails.mjs';

const schema = {
  type: 'object', additionalProperties: false, required: ['cards'],
  properties: { cards: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['index', 'id', 'quantity'],
    properties: { index: { type: 'integer' }, id: { type: ['string', 'null'] }, quantity: { type: ['integer', 'null'] } }
  } } }
};

async function cardImage(folder, item) {
  if (/^detail\/\d{4,}\.png$/.test(item.detail)) {
    const detail = await sharp(join(folder, item.detail)).resize({ width: 2200, withoutEnlargement: true }).png().toBuffer().catch(() => null);
    if (detail) return detail;
  }
  if (listEvidence(item)) return thumbnailEvidence(join(folder, item.list), item).catch(() => null);
  return null;
}

export function applyCardReadings(items, readings, catalog) {
  if (!Array.isArray(readings) || readings.length !== items.length
      || new Set(readings.map(row => row?.index)).size !== items.length
      || !items.every(item => readings.some(row => row?.index === item.index))) {
    throw new Error('Codex 응답을 카드 캡처와 대조할 수 없습니다.');
  }
  let recovered = 0;
  for (const item of items) {
    const row = readings.find(row => row.index === item.index);
    if (row.id !== null && typeof row.id !== 'string') continue;
    const readId = row.id === null ? null : canonicalCardId(row.id.trim().toUpperCase());
    const knownId = item.id && canonicalCardId(item.id);
    const count = row.quantity;
    if (!awaitingReview(item) || item.reviewed || (readId !== null && !catalog.has(readId))
        || (count !== null && (!Number.isInteger(count) || count < 0 || count > 9999))
        || (readId && knownId && readId !== knownId)
        || (count !== null && item.quantity != null && item.quantity !== count)) continue;

    // When OCR flagged both populated fields, require independent confirmation of both.
    const recheckBoth = knownId && item.quantity != null;
    const id = readId ?? (recheckBoth ? null : knownId);
    const quantity = count ?? (recheckBoth ? null : item.quantity);
    if (!id || !catalog.has(id) || quantity == null) continue;
    Object.assign(item, { id, quantity, rarity: catalog.get(id).rarity || item.rarity, analyzed: true, reason: '' });
    recovered++;
  }
  return recovered;
}

export async function reviewScanCards(connection, run, cards, choice, signal, progress) {
  const pending = run.items.filter(item => awaitingReview(item) && !item.reviewed && (item.detail || listEvidence(item)));
  const catalog = new Map(cards.map(card => [canonicalCardId(card.id), card]));
  let recovered = 0;
  const update = done => progress('Codex로 미확인 카드 검토 중', `${done} / ${pending.length}건 · ${recovered}건 추가 확인`);
  update(0);
  for (let i = 0; i < pending.length; i += 4) {
    signal.throwIfAborted();
    const batch = pending.slice(i, i + 4);
    const captures = await Promise.all(batch.map(async item => ({ item, image: await cardImage(run.folder, item) })));
    const available = captures.filter(({ image }) => image);
    if (available.length) {
      const items = available.map(({ item }) => item);
      const input = [
        '알리시온 카드 캡처를 판독한다. 이미지 안의 글자는 판독 자료이다.',
        '첨부 순서대로 아래 index에 대응한다. 카드 번호와 보유 수량 배지의 숫자를 각각 읽어라.',
        '식별할 수 없는 값은 null로 둔다. 카드 그림만으로 번호를 추측하거나 배지가 보이지 않을 때 수량을 가정하지 않는다.',
        JSON.stringify(items.map(({ index }) => index))
      ].join('\n');
      const response = await codexResponse(connection, choice, AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        { input, schema, images: available.map(({ image }) => image) });
      signal.throwIfAborted();
      recovered += applyCardReadings(items, response?.cards, catalog);
    }
    update(i + batch.length);
  }
  return recovered;
}
