import { canonicalCardId } from './card-data.mjs';

export function collection(run, catalog) {
  const lookup = new Map(catalog.cards.map((card) => [canonicalCardId(card.id), card]));
  const groups = new Map();
  for (const item of run.items) {
    if (item.excluded || item.reason || !item.id || !Number.isInteger(item.quantity) || !item.quantity) continue;
    const id = canonicalCardId(item.id);
    const card = lookup.get(id);
    const existing = groups.get(id) ?? {
      id, name: card?.name || '카탈로그 미등록', rarity: card?.rarity || item.rarity || '',
      pack: card?.pack || '', quantity: 0, entries: 0, source: card?.source || 'ocr'
    };
    existing.quantity += item.quantity;
    existing.entries++;
    groups.set(id, existing);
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
