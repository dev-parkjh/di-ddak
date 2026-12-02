import { canonicalCardId } from './card-data.mjs';
import printingCatalog from '../data/game-card-display/printings.json' with { type: 'json' };

const labels = { base: '일반판', foil: '포일판', alternate: '일러스트판', promo: '특별판' };
/** @typedef {{ id: string, kind: keyof typeof labels, rarity: string, finish?: string, finishPack?: string, surface?: 'gloss' | 'spectrum' | 'prism', image?: string, faceReference?: string }} Printing */
const printings = /** @type {Record<string, Printing[]>} */ (printingCatalog);

/** @param {string} id */
export function cardPrintings(id, { gameLabels = false } = {}) {
  const key = canonicalCardId(id);
  if (!Object.hasOwn(printings, key)) return [];
  const entries = printings[key];
  const labelOf = entry => gameLabels && entry.finish
    ? entry.finish
    : labels[entry.kind];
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
