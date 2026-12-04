import { CARD_ID, canonicalCardId } from '../../shared/card-data.mjs';
import type { DeckPlan } from '../model';
import type { CollectionCard } from './collection-catalog';

type FilterCard = Pick<CollectionCard, 'id' | 'name'> & { englishName?: string };

export function deckFilterCards(collection: FilterCard[], decks: DeckPlan[]) {
  const cards = new Map(collection.map(card => [card.id, card]));
  for (const deck of decks) {
    for (const { card } of deck.lines) {
      if (!cards.has(card.id)) cards.set(card.id, card);
    }
  }
  return cards;
}

export function filterDecksByCard(decks: DeckPlan[], cards: Map<string, FilterCard>, query: string) {
  const term = query.normalize('NFKC').trim().toLowerCase();
  if (!term) return decks;
  const id = canonicalCardId(term.toUpperCase());
  if (CARD_ID.test(id)) return decks.filter(deck => deck.lines.some(line => line.card.id === id));

  const matches = new Set<string>();
  for (const card of cards.values()) {
    if ([card.id, card.name, card.englishName].some(value => value?.toLowerCase().includes(term))) matches.add(card.id);
  }
  return decks.filter(deck => deck.lines.some(line => matches.has(line.card.id)));
}
