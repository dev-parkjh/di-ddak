import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { displacement, gridFrame } from './vision.mjs';
import { isInOrder, orderHints } from './card-order.mjs';
import { listPixels, readThumbnail, sameCapturedTile } from './thumbnails.mjs';
import { observePrinting, resolveCardPrinting } from '../shared/card-printing-match.mjs';

export const listEvidence = (item) => /^list\/\d{4,}\.png$/.test(item.list ?? '')
  && Number.isFinite(item.x) && Number.isFinite(item.y);
export const awaitingReview = (item) => !item.excluded && (!item.analyzed || Boolean(item.reason));

function supportedNeighbor(center, nearby, direction) {
  try {
    if (center.width !== nearby?.width || center.height !== nearby.height) return null;
    return direction > 0 ? displacement(center, nearby, 1) : -displacement(nearby, center, 1);
  } catch {
    return null;
  }
}

export async function analyzeSavedList(run, tesseract, signal, progress, { references = [], cards = new Map(), art = [] } = {}) {
  const hints = orderHints(run.items);
  const suspect = new Set(run.items.filter((item) => !item.reviewed && !item.detail && !item.excluded && item.id
    && hints.has(item.index) && !isInOrder(item.id, hints.get(item.index))).map((item) => item.index));
  const pending = run.items.filter((item) => (awaitingReview(item) || suspect.has(item.index))
    && listEvidence(item) && !item.detail);
  if (!pending.length) return;
  const byPage = Object.groupBy(pending, (item) => item.list);
  const frames = new Map();
  async function frame(number) {
    if (number < 1 || !Number.isInteger(number)) return null;
    if (!frames.has(number)) {
      const file = join(run.folder, 'list', String(number).padStart(4, '0') + '.png');
      frames.set(number, readFile(file).then((png) => gridFrame(png)).then(listPixels).catch(() => null));
    }
    return frames.get(number);
  }
  let done = 0;
  let recovered = 0;
  for (const [file, items] of Object.entries(byPage)) {
    signal.throwIfAborted();
    const number = Number(file.match(/\d+/)?.[0]);
    const [previous, center, next] = await Promise.all([frame(number - 1), frame(number), frame(number + 1)]);
    for (const key of frames.keys()) if (key < number - 1 || key > number + 1) frames.delete(key);
    if (!center) {
      done += items.length;
      continue;
    }
    const neighbors = [previous, next].flatMap((other, i) => {
      const delta = supportedNeighbor(center, other, i === 0 ? -1 : 1);
      return delta === null ? [] : [{ other, delta }];
    });
    for (let i = 0; i < items.length; i += 5) {
      signal.throwIfAborted();
      await Promise.all(items.slice(i, i + 5).map(async (item) => {
        const x = item.x * center.width;
        const y = item.y * center.height;
        const options = [{ frame: center, x, y }];
        for (const { other, delta } of neighbors) {
          const row = other.rows.find((entry) => entry.full && Math.abs(entry.y - (y - delta)) < other.rect.width / 8 * 0.24);
          const cell = row?.cells.find((entry) => Math.abs(entry.x - x) < other.rect.width / 8 * 0.28);
          if (cell && sameCapturedTile(center, x, y, other, cell.x, row.y)) options.push({ frame: other, x: cell.x, y: row.y });
        }
        const ids = new Map();
        const quantities = new Set();
        const views = [];
        // Original scan values take priority for fields that were already confirmed.
        const recheck = suspect.has(item.index);
        const known = { id: recheck ? undefined : item.id, rarity: recheck ? undefined : item.rarity,
          quantity: item.quantity, extraBadge: true, range: hints.get(item.index), enhanced: true };
        for (const candidate of options) {
          const view = observePrinting(candidate.frame, candidate.x, candidate.y);
          views.push(view);
          const result = await readThumbnail(candidate.frame, candidate.x, candidate.y,
            references, cards, tesseract, signal, art, { ...known, view });
          if (result.id) ids.set(result.id, result.rarity);
          if (result.quantity !== null) quantities.add(result.quantity);
        }
        const [id, rarity] = ids.size === 1 ? ids.entries().next().value : [];
        const quantity = quantities.size === 1 ? quantities.values().next().value : null;
        const printingId = id === item.id && item.printingId !== undefined ? item.printingId
          : id ? resolveCardPrinting(id, views) ?? undefined : undefined;
        const reason = id ? (quantity === null ? '보유 수량 확인 필요' : '')
          : (recheck ? '카드 번호 재확인 필요' : '목록에서 카드 번호 확인 필요');
        Object.assign(item, { id, rarity, quantity, printingId, reason, analyzed: true });
        if (!reason) recovered++;
        done++;
      }));
      progress('저장된 캡처 분석 중', `${done} / ${pending.length}건 · ${recovered}건 추가 확인`);
    }
  }
}
