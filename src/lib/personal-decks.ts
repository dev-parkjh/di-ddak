import type { DeckPlan } from '../model';

export type DeckEntry = { id: string; egg: boolean; count: number };
export type PersonalDeck = {
  id: string; name: string; updatedAt: number; cards: DeckEntry[]; coverId?: string; candidates?: string[];
};
export type DeckEdit =
  | { type: 'candidate'; cardId: string; keep: boolean }
  | { type: 'cover'; cardId?: string }
  | { type: 'quantity'; cardId: string; egg: boolean; delta: 1 | -1 };
export type DeckChange =
  | { type: 'create'; id: string; name: string; cards?: DeckEntry[]; coverId?: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'duplicate'; id: string; newId: string; name: string }
  | { type: 'delete'; id: string }
  | (DeckEdit & { id: string });

export const newDeckId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

export async function copyRecommendedDeck(plan: DeckPlan) {
  const id = newDeckId();
  const cards = plan.lines.map(({ card, egg, need }) => ({ id: card.id, egg, count: need }));
  await personalDeckLibrary({ type: 'create', id, name: plan.name.slice(0, 80), cards, coverId: plan.hero?.id });
  return id;
}

export function deckCounts(cards: DeckEntry[]) {
  let main = 0, eggs = 0;
  for (const card of cards) {
    if (card.egg) eggs += card.count;
    else main += card.count;
  }
  return { main, eggs };
}

export function changeDecks(decks: PersonalDeck[], change: DeckChange): PersonalDeck[] {
  const updatedAt = Date.now();
  const name = 'name' in change ? change.name.trim() : '';
  if ('name' in change && (!name || name.length > 80)) throw new Error('덱 이름을 1~80자로 입력해 주세요.');
  if (change.type === 'create') {
    const cards = change.cards ?? [];
    const coverId = cards.find(card => card.id === change.coverId)?.id;
    return [{ id: change.id, name, updatedAt, cards, coverId }, ...decks];
  }

  const deck = decks.find(item => item.id === change.id);
  if (!deck) throw new Error('이 덱이 삭제되었습니다. 덱 목록을 확인해 주세요.');
  const others = decks.filter(item => item.id !== deck.id);
  switch (change.type) {
    case 'delete': return others;
    case 'rename': return [{ ...deck, name, updatedAt }, ...others];
    case 'duplicate': return [{ ...deck, id: change.newId, name, updatedAt }, ...decks];
    case 'candidate': {
      const candidates = new Set(deck.candidates);
      if (change.keep) candidates.add(change.cardId);
      else candidates.delete(change.cardId);
      return [{ ...deck, candidates: [...candidates], updatedAt }, ...others];
    }
    case 'cover': {
      if (change.cardId && !deck.cards.some(card => card.id === change.cardId)) {
        throw new Error('덱에 편성된 카드에서 대표 카드를 선택해 주세요.');
      }
      return [{ ...deck, coverId: change.cardId, updatedAt }, ...others];
    }
    case 'quantity': {
      const entry = deck.cards.find(card => card.id === change.cardId);
      const egg = entry?.egg ?? change.egg;
      const { main, eggs } = deckCounts(deck.cards);
      if (change.delta > 0 && (egg ? eggs >= 5 : main >= 50)) {
        throw new Error(egg ? '디지타마는 최대 5장까지 담을 수 있습니다.' : '메인 덱은 최대 50장까지 담을 수 있습니다.');
      }
      if (!entry && change.delta < 0) return decks;
      const count = (entry?.count ?? 0) + change.delta;
      const cards = entry
        ? deck.cards.flatMap(card => card.id !== entry.id ? [card] : count ? [{ ...card, count }] : [])
        : [...deck.cards, { id: change.cardId, egg, count }];
      const coverId = !count && deck.coverId === change.cardId ? undefined : deck.coverId;
      return [{ ...deck, cards, coverId, updatedAt }, ...others];
    }
  }
}

// Apply each edit to the latest library in one transaction, including edits made in another tab.
export function personalDeckLibrary(change?: DeckChange): Promise<PersonalDeck[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('di-ddak-personal-decks', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('library');
    open.onerror = () => reject(new Error('덱 저장소를 열 수 없습니다. 저장 공간과 권한을 확인해 주세요.'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('library', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('library');
      const read = store.get('decks');
      let result: PersonalDeck[];
      let error: unknown;
      read.onsuccess = () => {
        try {
          result = read.result ?? [];
          if (change) {
            result = changeDecks(result, change);
            store.put(result, 'decks');
          }
        } catch (cause) {
          error = cause;
          tx.abort();
        }
      };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onabort = () => {
        db.close();
        reject(error ?? new Error('덱 저장소에 접근하지 못했습니다. 저장 공간과 권한을 확인한 뒤 다시 시도해 주세요.'));
      };
    };
  });
}
