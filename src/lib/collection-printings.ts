import { cardPrintings } from '../../shared/card-printings.mjs';
import type { Item } from '../model';

export type CollectionPrinting = ReturnType<typeof cardPrintings>[number];

const labeledPrintings = new Map<string, readonly CollectionPrinting[]>();

export function collectionGamePrintings(cardId: string): readonly CollectionPrinting[] {
  const cached = labeledPrintings.get(cardId);
  if (cached) return cached;
  const entries = cardPrintings(cardId, { gameLabels: true });
  if (entries.length) labeledPrintings.set(cardId, entries);
  return entries;
}

export type CardSurface = NonNullable<CollectionPrinting['surface']>;

export function isOwnedPrintingItem(item: Item) {
  return !item.excluded && !item.reason &&
    typeof item.quantity === 'number' && Number.isInteger(item.quantity) && item.quantity > 0;
}

export function collectionPrintingCounts(printings: readonly CollectionPrinting[], items: readonly Item[],
  total: number | null, identified: Readonly<Record<number, string>> = {}) {
  const validIds = new Set(printings.map(printing => printing.id));
  const counts = new Map<string, number>();
  let assigned = 0;
  for (const item of items) {
    const id = item.printingId === undefined ? identified[item.index] : item.printingId;
    if (!id || !validIds.has(id)) continue;
    const quantity = item.quantity ?? 0;
    counts.set(id, (counts.get(id) ?? 0) + quantity);
    assigned += quantity;
  }
  return { counts, unassigned: Math.max(0, (total ?? 0) - assigned) };
}

export function collectionPrintingQuantity(summary: ReturnType<typeof collectionPrintingCounts>, id: string) {
  return summary.counts.get(id) ?? (summary.unassigned === 0 ? 0 : null);
}
