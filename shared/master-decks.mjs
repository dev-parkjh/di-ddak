import { combinedStandings } from '../functions/tier-consensus.mjs';
import { masterSlugs, masterUrlFor } from '../functions/tier-schema.mjs';
import { canonicalCardId } from './card-data.mjs';

// Card Nexus Hall of Masters recipes with a full list and a linked rank screenshot.
const recipes = [
  {
    tierDeckId: 'red-rubeusdramon',
    name: 'Red Rubeusdramon', color: 'Red', keyCard: 'BD1-006',
    counts: {
      'BD1-001': 2, 'BD1-002': 4, 'BD1-003': 2, 'BD1-005': 3, 'BD1-006': 3, 'BD1-010': 2,
      'BT1-019': 2, 'BT1-090': 1, 'BT3-097': 1, 'BT4-011': 2, 'BT4-017': 2,
      'SD1-01': 3, 'SD1-02': 4, 'SD1-03': 4, 'SD1-04': 4, 'SD1-05': 3, 'SD1-06': 3,
      'SD1-07': 2, 'ST1-03': 4, 'ST1-16': 4
    }
  },
  {
    tierDeckId: 'blue-yukinamon',
    name: 'Blue Yukinamon / Omnimon', color: 'Blue', keyCard: 'SD2-05',
    counts: {
      'BD2-001': 3, 'BD2-002': 4, 'BD2-004': 4, 'BD2-008': 2,
      'BT1-029': 2, 'BT1-037': 4, 'BT1-044': 2, 'BT1-084': 1, 'P-004': 4,
      'SD2-01': 2, 'SD2-02': 4, 'SD2-03': 3, 'SD2-04': 4, 'SD2-05': 4, 'SD2-06': 3,
      'ST2-07': 4, 'ST2-13': 3, 'ST2-16': 2
    }
  },
  {
    tierDeckId: 'yellow-wargreymon',
    name: 'Yellow WarGreymon / Valdur Arm', color: 'Yellow', keyCard: 'BT4-048',
    counts: {
      'BD4-002': 1, 'BT1-062': 2, 'BT1-087': 3, 'BT2-034': 2, 'BT2-098': 2,
      'BT3-003': 4, 'BT3-033': 2, 'BT3-037': 4, 'BT3-039': 4, 'BT4-003': 1, 'BT4-038': 4,
      'BT4-042': 4, 'BT4-046': 4, 'BT4-048': 4, 'BT4-091': 2, 'BT4-104': 3, 'BT4-115': 2,
      'ST3-04': 4, 'ST3-07': 3
    }
  },
  {
    tierDeckId: 'green-nidhoggmon',
    name: 'Green Nidhoggmon / Bancho', color: 'Green', keyCard: 'BT4-062',
    counts: {
      'BD4-006': 3, 'BT1-007': 4, 'BT1-067': 4, 'BT1-071': 4, 'BT1-074': 4, 'BT1-089': 4,
      'BT2-047': 1, 'BT3-004': 1, 'BT3-054': 4, 'BT3-058': 2, 'BT3-103': 1, 'BT4-051': 3,
      'BT4-052': 2, 'BT4-059': 3, 'BT4-062': 4, 'BT4-091': 3, 'ST4-03': 4, 'ST4-08': 4
    }
  },
  {
    tierDeckId: 'black-zephagamon',
    name: 'Black Zephagamon / Craniamon', color: 'Black', keyCard: 'BD3-007',
    counts: {
      'BD2-006': 3, 'BD3-001': 4, 'BD3-003': 4, 'BD3-004': 2, 'BD3-005': 3, 'BD3-007': 4, 'BD3-008': 3,
      'BT2-053': 2, 'BT2-054': 2, 'BT2-083': 2, 'BT2-089': 3, 'BT3-066': 2, 'BT3-067': 2, 'BT3-075': 3,
      'BT4-072': 3, 'BT4-109': 2, 'ST5-01': 1, 'ST5-03': 3, 'ST5-04': 3, 'ST5-08': 4
    }
  },
  {
    tierDeckId: 'purple-metalgarurumon-plutomon',
    name: 'Purple Plutomon', color: 'Purple', keyCard: 'BT4-089',
    counts: {
      'BD4-007': 4, 'BD4-010': 4, 'BT2-008': 4, 'BT2-069': 4, 'BT2-072': 2, 'BT2-074': 4,
      'BT2-090': 1, 'BT2-110': 2, 'BT3-006': 1, 'BT3-079': 3, 'BT3-081': 4, 'BT3-082': 2,
      'BT3-088': 4, 'BT3-091': 1, 'BT4-079': 4, 'BT4-089': 4, 'BT4-112': 3, 'P-027': 2, 'ST6-03': 2
    }
  }
];

function recipeKey(cards) {
  return cards.map(({ id, count }) => `${canonicalCardId(id)}:${count}`).sort().join(',');
}

/**
 * @param {{ reports?: Record<string, unknown>, savedReportDates?: Record<string, string>, recipeFetchedAt?: string, fetchedAt: string, publishedAt: string | null, cards: Record<string, { type: string }>, decks: {
 *   id: string, tier: number | null, url: string, guide: string | null, masterUrl?: string, game8Tier?: number | null, masterCounts?: Partial<Record<string, number>> | null, cards: { id: string, count: number }[]
 * }[] }} feed
 */
export function withMasterDecks(feed) {
  const cardIndex = new Map(Object.entries(feed.cards).map(([id, card]) => [canonicalCardId(id), card]));
  const byId = new Map(feed.decks.map(deck => [deck.id, deck]));
  const masterDecks = new Map();
  for (const { tierDeckId, name, color, keyCard, counts: savedCounts } of recipes) {
    const archetype = byId.get(tierDeckId);
    const slug = masterSlugs[tierDeckId];
    const counts = archetype?.masterCounts ?? savedCounts;
    const cards = Object.entries(counts).flatMap(([id, count]) => {
      const card = cardIndex.get(id);
      return card ? [{ ...card, id, count, egg: card.type === 'Digi-Egg' }] : [];
    });
    const mainCount = cards.reduce((total, card) => total + (card.egg ? 0 : card.count), 0);
    const eggCount = cards.reduce((total, card) => total + (card.egg ? card.count : 0), 0);
    if (cards.length !== Object.keys(counts).length || mainCount !== 50 || eggCount > 5) continue;
    const url = masterUrlFor(tierDeckId);
    masterDecks.set(recipeKey(cards), {
      id: `master-${slug.slice(2)}`, archetypeId: tierDeckId, name, colors: [color], tier: archetype?.tier ?? null, tierUrl: archetype?.url, game8Tier: archetype?.game8Tier, style: '',
      cards, core: [keyCard], url, guide: null, masterUrl: url
    });
  }

  const decks = feed.decks.map((deck) => {
    const key = recipeKey(deck.cards);
    const master = masterDecks.get(key);
    if (!master) return deck;
    masterDecks.delete(key);
    return { ...deck, masterUrl: master.masterUrl };
  });
  return { ...feed, standings: combinedStandings(feed.reports), decks: [...decks, ...masterDecks.values()] };
}
