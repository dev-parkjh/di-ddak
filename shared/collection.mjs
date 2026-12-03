import { CARD_ID, canonicalCardId } from './card-data.mjs';

export function manualCardId(value, quantity) {
  const id = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!CARD_ID.test(id) || !Number.isInteger(quantity) || quantity < 0 || quantity > 9999) {
    throw new Error('카드 번호와 0~9,999 사이의 보유 수량을 입력해 주세요.');
  }
  return canonicalCardId(id);
}

export function collection(run, catalog) {
  const lookup = new Map(catalog.cards.map((card) => [canonicalCardId(card.id), card]));
  const groups = new Map();
  const emptyCard = (id, rarity = '') => {
    const card = lookup.get(id);
    return {
      id, name: card?.name || '카탈로그 미등록', rarity: card?.rarity || rarity,
      pack: card?.pack || '', quantity: 0, entries: 0, source: card?.source || 'ocr'
    };
  };
  for (const item of run.items) {
    if (item.excluded || item.reason || !item.id || !Number.isInteger(item.quantity) || !item.quantity) continue;
    const id = canonicalCardId(item.id);
    const existing = groups.get(id) ?? emptyCard(id, item.rarity);
    existing.quantity += item.quantity;
    existing.entries++;
    groups.set(id, existing);
  }
  for (const [id, quantity] of Object.entries(run.manualQuantities ?? {})) {
    if (quantity === 0) groups.delete(id);
    else groups.set(id, { ...(groups.get(id) ?? emptyCard(id)), quantity });
  }
  return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

export function csv(cards) {
  const cell = (value) => {
    const string = String(value);
    return `"${(/^[=+\-@\t\r\n]/.test(string) ? "'" + string : string).replaceAll('"', '""')}"`;
  };
  return '\uFEFF' + [
    ['카드 번호', '이름', '레어리티', '팩', '보유 수량', '화면 표시 칸', '출처'],
    ...cards.map((card) => [card.id, card.name, card.rarity, card.pack, card.quantity, card.entries, card.source])
  ].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
