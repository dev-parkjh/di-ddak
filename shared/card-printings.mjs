import { canonicalCardId } from './card-data.mjs';
import printingCatalog from '../data/game-card-display/printings.json' with { type: 'json' };

const labels = { base: '일반판', foil: '포일판', alternate: '일러스트판', promo: '특별판' };
export const CARD_FINISHES = Object.freeze(['패러렐', '샤인', '샤인+', '디럭스 패러렐', '프리미엄 패러렐']);
const finishOrder = new Map([labels.base, ...CARD_FINISHES].map((finish, index) => [finish, index]));
/** @typedef {{ id: string, kind: keyof typeof labels, rarity: string, finish?: string, finishPack?: string, surface?: 'gloss' | 'spectrum' | 'prism', image?: string, faceReference?: string }} Printing */
const printings = /** @type {Record<string, Printing[]>} */ (printingCatalog);

/** @param {Printing} printing */
export function cardFinish(printing) {
  return printing.finish || labels[printing.kind];
}

/** @param {string} id */
export function cardPrintings(id, { gameLabels = false } = {}) {
  const key = canonicalCardId(id);
  if (!Object.hasOwn(printings, key)) return [];
  const entries = gameLabels ? [...printings[key]].sort((a, b) =>
    (finishOrder.get(cardFinish(a)) ?? finishOrder.size) -
    (finishOrder.get(cardFinish(b)) ?? finishOrder.size)) : printings[key];
  const labelOf = gameLabels ? cardFinish : entry => labels[entry.kind];
  const sequence = new Map();
  return entries.map(entry => {
    const label = labelOf(entry);
    const count = (sequence.get(label) ?? 0) + 1;
    sequence.set(label, count);
    const multiple = entries.some(other => other.id !== entry.id && labelOf(other) === label);
    return { ...entry, label: label + (multiple ? ' ' + count : '') };
  });
}

export function validPrinting(id, printId) {
  return typeof printId === 'string' && cardPrintings(id).some(entry => entry.id === printId);
}

export function reviewedPrinting(item, id, printingId) {
  if (printingId === null) return null;
  if (printingId !== undefined) {
    if (!validPrinting(id, printingId)) throw new Error('선택한 가공을 카드 번호와 다시 확인해 주세요.');
    return printingId;
  }
  return canonicalCardId(item.id || '') === canonicalCardId(id) ? item.printingId : undefined;
}
