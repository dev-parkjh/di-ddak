import snapshot from '../../data/decks.json';
import { cardDirectory } from '../../electron/deck-plan.mjs';
import { canonicalCardId, products, RARITIES } from '../../shared/card-data.mjs';
import { CARD_FINISHES, cardFinish, cardPrintings } from '../../shared/card-printings.mjs';
import { cardDetail, cardDisplayStats } from './card-details';
import { collectionEffectValues } from './collection-effects';
import { collectionGamePrintings, type CollectionPrinting } from './collection-printings';
import { gameCardSearchTexts, gameCardUi, gameRuleSections, visibleRuleText } from './game-card-localization';
import type { Art, Card, CardEffectSection, Color, DeckCard, PackDropRates } from '../model';

export const COLOR_LABELS: Record<Color, string> = {
  Red: '레드', Blue: '블루', Yellow: '옐로', Green: '그린',
  Black: '블랙', Purple: '퍼플', White: '화이트'
};

const CARD_COLOR_NAMES: Record<Color, string> = {
  Red: '적색', Blue: '청색', Yellow: '황색', Green: '녹색',
  Black: '흑색', Purple: '자색', White: '백색'
};

export const TYPE_LABELS: Record<string, string> = {
  'Digi-Egg': '디지타마', Digimon: '디지몬', Tamer: '테이머', Option: '옵션'
};

export type ScanCoverage = 'none' | 'partial' | 'complete';
export type Scope = 'owned' | 'missing' | 'all';
export type CollectionCard = Pick<Card, 'id' | 'name' | 'rarity'> & {
  quantity: number | null;
  englishName: string;
  colors: Color[];
  type: string;
  typeLabel: string;
  level: number | null;
  image: Art | null;
  packs: string[];
  traits: string[];
};

export type CollectionFacetField = 'type' | 'rarity' | 'finish' | 'pack' | 'level' | 'effect' | 'quantity';

export type CollectionFilters = {
  query: string;
  colors: Color[];
} & Record<CollectionFacetField, string[]>;

export type CollectionSort = 'relevance' | 'id' | 'name' | 'quantity-desc' | 'quantity-asc' | 'level';

export function emptyCollectionFilters(): CollectionFilters {
  return { query: '', colors: [], type: [], rarity: [], finish: [], pack: [], level: [], effect: [], quantity: [] };
}

// Match longer labels first so a specific finish stays together.
const finishQueryLabels = [...CARD_FINISHES].sort((a, b) => b.length - a.length)
  .map(label => label.replaceAll(' ', ' ?').replace('패러렐', '[패페]러렐').replace('+', '\\+')).join('|');
const finishQueryPattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${finishQueryLabels})(?![\\p{L}\\p{N}+])`, 'gu');
const finishBySearchLabel = new Map(CARD_FINISHES.map(label => [label.replaceAll(' ', ''), label]));

export function collectionSearchFilters(filters: CollectionFilters) {
  const searchedFinishes = new Set<string>();
  const query = filters.query.normalize('NFKC').replace(/\s+/gu, ' ').replace(finishQueryPattern, label => {
    const finish = finishBySearchLabel.get(label.replaceAll(' ', '').replace('페러렐', '패러렐'));
    if (!finish) return label;
    searchedFinishes.add(finish);
    return ' ';
  }).trim();
  const selectedFinishes = filters.finish.length ? filters.finish : undefined;
  const finishes = searchedFinishes.size
    ? (selectedFinishes ?? [...searchedFinishes]).filter(finish => searchedFinishes.has(finish))
    : selectedFinishes;
  return { query, finishes };
}

const directory: ReadonlyMap<string, DeckCard & { traits: string[] }> = cardDirectory(snapshot, snapshot.official.cards);
const metadata: Readonly<Record<string, { name: string }>> = snapshot.cards;
const idOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const nameOrder = new Intl.Collator('ko', { numeric: true });
const quantityFormat = new Intl.NumberFormat('ko-KR');

export function collectionQuantityLabel(quantity: number | null, coverage: ScanCoverage): string {
  if (quantity === null) return coverage === 'none' ? '보유 여부 미확인' : '보유 미확인';
  return quantityFormat.format(quantity) + '장';
}

export function productLabel(id: string): string {
  const product = Object.hasOwn(products, id) ? products[id] : undefined;
  if (!product) return id;
  return product.name.startsWith(id) ? product.name : `${id} · ${product.name}`;
}

export function productDropRate(cardId: string, pack: string, printing?: CollectionPrinting,
  rates: PackDropRates = snapshot.official.dropRates): number | null | undefined {
  if (!Object.hasOwn(rates, pack)) return undefined;
  const table = rates[pack];
  const id = canonicalCardId(cardId);
  if (!Object.hasOwn(table.cards, id)) return null;
  const cardRates = table.cards[id];
  if (!printing) return Object.values(cardRates).reduce((total, rate) => total + rate, 0);
  if (printing.kind === 'alternate') return printing.finish ? cardRates[printing.finish] ?? null : null;

  const basicRate = cardRates[printing.rarity];
  if (basicRate === undefined) return null;
  const shinePlus = cardPrintings(id).filter(entry => entry.finish === '샤인+' && entry.finishPack === pack);
  // The pack table gives one combined rate when several illustrations share a finish.
  if (printing.kind === 'promo' && (shinePlus.length !== 1 || shinePlus[0].id !== printing.id)) return null;
  const finishes = shinePlus.length ? table.withShinePlus : table.standard;
  const multiplier = printing.kind === 'base' ? finishes.base
    : printing.finish === '샤인' ? finishes.shine : printing.finish === '샤인+' ? finishes.shinePlus : undefined;
  return multiplier === undefined ? null : basicRate * multiplier / 100;
}

const catalogIds = new Set([...directory.keys()].map(canonicalCardId));

function holdingsById(cards: Card[]): Map<string, Card> {
  const holdings = new Map<string, Card>();
  for (const card of cards) {
    const id = canonicalCardId(card.id);
    const previous = holdings.get(id);
    holdings.set(id, previous ? { ...previous, quantity: previous.quantity + card.quantity } : card);
  }
  return holdings;
}

function collectionCard(id: string, card: Card | undefined, coverage: ScanCoverage,
  manualQuantity: number | undefined, deckCard?: DeckCard): CollectionCard {
  const catalog = directory.get(id);
  const ref = deckCard ?? catalog;
  const englishName = Object.hasOwn(metadata, id) ? metadata[id].name : '';
  const packs = new Set(ref?.sources.map((source) => source.id) ?? []);
  if (card?.pack) packs.add(card.pack);
  const knownName = card?.name && card.name !== '카탈로그 미등록' && card.name !== card.id ? card.name : ref?.name;
  const name = knownName && knownName !== englishName && knownName !== id ? knownName : cardDetail(id)?.name || knownName || id;
  const quantity = manualQuantity ?? (card && card.quantity > 0 ? card.quantity : coverage === 'complete' ? 0 : null);
  return {
    id, name, quantity, englishName, rarity: card?.rarity || ref?.rarity || '',
    colors: ref?.colors ?? [], type: ref?.type ?? '', typeLabel: TYPE_LABELS[ref?.type ?? ''] ?? '',
    level: ref?.level ?? null, image: ref?.image ?? null, packs: [...packs], traits: deckCard?.traits ?? catalog?.traits ?? []
  };
}

export function enrichCollection(cards: Card[], coverage: ScanCoverage, manualQuantities?: Readonly<Record<string, number>>): CollectionCard[] {
  const holdings = holdingsById(cards);
  const ids = new Set([...catalogIds, ...holdings.keys(), ...Object.keys(manualQuantities ?? {})]);
  return [...ids].map(id => collectionCard(id, holdings.get(id), coverage, manualQuantities?.[id]));
}

export function enrichDeckCard(card: DeckCard, cards: Card[], coverage: ScanCoverage,
  manualQuantities?: Readonly<Record<string, number>>): CollectionCard {
  const id = canonicalCardId(card.id);
  return collectionCard(id, holdingsById(cards).get(id), coverage, manualQuantities?.[id], card);
}

export function collectionFacets(cards: CollectionCard[]) {
  const colors = new Set(cards.flatMap((card) => card.colors));
  const types = new Set(cards.map((card) => card.type));
  const rarities = [...new Set(cards.map((card) => card.rarity).filter(Boolean))];
  return {
    colors: (Object.keys(COLOR_LABELS) as Color[]).filter((color) => colors.has(color)),
    types: Object.keys(TYPE_LABELS).filter((type) => types.has(type)),
    rarities: [...RARITIES.filter((rarity) => rarities.includes(rarity)),
      ...rarities.filter((rarity) => !RARITIES.includes(rarity)).sort(idOrder.compare)],
    packs: [...new Set(cards.flatMap((card) => card.packs))].sort(idOrder.compare),
    levels: [...new Set(cards.flatMap((card) => card.level === null ? [] : [card.level]))].sort((a, b) => a - b)
  };
}

type SearchEntry = { identity: string[]; attributes: string; rules: string; effects: string[] };
type CollectionSearch = ReadonlyMap<string, SearchEntry>;

function normalizeCardText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function searchText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(
    /(?<![\p{L}\p{N}])([+−-])\s*(?=\d)|[^\p{L}\p{N}]/gu,
    (_, sign) => sign === '−' ? '-' : sign ?? ''
  );
}

export function buildCollectionSearch(cards: CollectionCard[],
  localEffects: Readonly<Record<string, CardEffectSection[]>> = {}): CollectionSearch {
  const index = new Map<string, SearchEntry>();
  // Rarities, traits, product names and localized labels recur across the catalog.
  const normalizedAttributes = new Map<string, string>();
  function normalizeAttribute(value: string) {
    let text = normalizedAttributes.get(value);
    if (text === undefined) {
      text = searchText(value);
      normalizedAttributes.set(value, text);
    }
    return text;
  }

  for (const card of cards) {
    const detail = cardDetail(card.id);
    const stats = cardDisplayStats(card.id);
    const printings = cardPrintings(card.id);
    const localSections = localEffects[card.id];
    const effects = [...(localSections ?? detail?.effects?.sections ?? []), ...(detail?.effects?.originalSections ?? [])];
    const localized = gameCardSearchTexts(card.id, printings.map(printing => printing.id));
    const gameRules = localized.flatMap(({ text, language }) => gameRuleSections(text, language));
    const level = stats?.level ?? card.level;
    const type = stats?.type || card.type;
    const colors = [...new Set([...card.colors, ...(stats?.colors ?? [])])];
    const identity = [card.id, card.name, card.englishName, stats?.name, detail?.name,
      ...localized.map(({ text }) => text.name), ...printings.map(printing => printing.id)];
    const attributes = [card.rarity, stats?.rarity, card.type, card.typeLabel, type, TYPE_LABELS[type],
      ...colors.flatMap(color => [color, COLOR_LABELS[color], CARD_COLOR_NAMES[color],
        ...Object.values(gameCardUi).map(ui => ui.colors[color])]), ...card.traits,
      ...card.packs.map(productLabel), ...printings.flatMap(printing => [printing.label, printing.finish, printing.rarity]),
      ...localized.flatMap(({ text }) => [text.typeLabel, ...text.traits.split(/[|/]/u)]),
      ...effects.map(section => section.label), ...gameRules.map(section => section.label),
      detail?.effects?.sourceLabel, detail?.image?.credit, card.image?.credit];

    if (level !== null) attributes.push(`Lv.${level}`, `Level ${level}`, `레벨 ${level}`);
    if (stats?.dp != null) attributes.push(`DP ${stats.dp}`, `${stats.dp} DP`);
    if (stats?.cost != null) {
      const action = type === 'Option' ? '사용' : '등장';
      attributes.push(`${action} 비용 ${stats.cost}`, `${action} 코스트 ${stats.cost}`);
    }
    for (const evolution of stats?.evolution ?? []) {
      attributes.push(`진화 비용 ${evolution.cost}`, `진화 코스트 ${evolution.cost}`,
        `진화 ${COLOR_LABELS[evolution.color]} Lv.${evolution.level}`,
        `진화 ${CARD_COLOR_NAMES[evolution.color]} 레벨 ${evolution.level}`);
    }
    if (card.quantity === null) attributes.push('보유 미확인', '보유 여부 미확인');
    else {
      attributes.push(card.quantity === 0 ? '미보유' : '보유 중',
        `${card.quantity}장`, `보유 ${card.quantity}장`, `보유 수량 ${card.quantity}장`);
    }
    if (localSections) attributes.push('알리시온 게임 파일 · 한국어');

    index.set(card.id, {
      identity: [...new Set(identity.filter((value): value is string => Boolean(value)).map(normalizeCardText))],
      // A NUL cannot occur in a normalized query. Preserve field and numeric boundaries in one scan.
      attributes: [...new Set(attributes.filter((value): value is string => Boolean(value)).map(normalizeAttribute))].join('\0'),
      rules: [...new Set([
        ...effects.map(section => searchText(section.text)),
        ...gameRules.map(section => searchText(visibleRuleText(section.runs.map(run => run.text).join(''))))
      ])].join('\0'),
      effects: collectionEffectValues(gameRules.flatMap(section => section.runs), effects)
    });
  }
  return index;
}

function queryTerms(query: string) {
  // Keep numbers attached to their labels, even when the query includes spaces.
  const joined = query.normalize('NFKC')
    .replace(/\b(?:dp|lv\.?|level)\s*\d[\d,]*|\b\d[\d,]*\s*dp\b/giu, searchText)
    .replace(/(?:레벨|(?:(?:등장|사용|진화)\s*)?(?:비용|코스트)|보유(?:\s*수량)?|일반판|포일판|일러스트판|특별판)\s*\d[\d,]*(?:\s*장)?/gu, searchText)
    .replace(/보유\s+(?:중|(?:여부\s+)?미확인)/gu, searchText)
    .replace(/([+−-])\s+(?=\d)/gu, '$1');
  return joined.split(/\s+/u).map(searchText).filter(Boolean).map(text => {
    const before = /^\d/u.test(text) ? '(?<!\\d)' : '';
    const after = /\d$/u.test(text) ? '(?!\\d)' : '';
    return { text, pattern: new RegExp(before + text.replace(/\+/gu, '\\+') + after, 'u') };
  });
}

function matchRank(entry: SearchEntry, terms: ReturnType<typeof queryTerms>): number | null {
  let rank = 0;
  for (const { text, pattern } of terms) {
    if (entry.identity.some(field => field.includes(text))) continue;
    if (pattern.test(entry.attributes)) rank = Math.max(rank, 1);
    else if (pattern.test(entry.rules)) rank = 2;
    else return null;
  }
  return rank;
}

export function filterCollection(cards: CollectionCard[], filters: CollectionFilters, sort: CollectionSort = 'id',
  search?: CollectionSearch, { query, finishes } = collectionSearchFilters(filters)): CollectionCard[] {
  const terms = queryTerms(query);
  const selectedEffects = filters.effect;
  const index = terms.length || selectedEffects.length ? search ?? buildCollectionSearch(cards) : undefined;
  const normalizedQuery = normalizeCardText(query);
  const ranks = new Map<string, number>();
  const filtered = cards.filter((card) =>
    (!filters.colors.length || filters.colors.some((color) => card.colors.includes(color))) &&
    (!filters.type.length || filters.type.includes(card.type)) &&
    (!filters.rarity.length || filters.rarity.includes(card.rarity)) &&
    (!finishes || collectionGamePrintings(card.id).some(printing => finishes.includes(cardFinish(printing)))) &&
    (!filters.pack.length || filters.pack.some((pack) => card.packs.includes(pack))) &&
    (!filters.level.length || (card.level !== null && filters.level.includes(String(card.level)))) &&
    (!filters.quantity.length || (card.quantity !== null &&
      filters.quantity.includes(card.quantity >= 4 ? '4+' : String(card.quantity))))
  ).filter(card => {
    if (!index) return true;
    const entry = index.get(card.id);
    if (!entry || (selectedEffects.length && !selectedEffects.some(effect => entry.effects.includes(effect)))) return false;
    if (!terms.length) return true;
    const rank = matchRank(entry, terms);
    if (rank === null) return false;
    ranks.set(card.id, entry.identity.includes(normalizedQuery) ? -1 : rank);
    return true;
  });
  const compare = (a: CollectionCard, b: CollectionCard) => {
    switch (sort) {
      case 'relevance': return (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0);
      case 'name': return nameOrder.compare(a.name, b.name);
      case 'quantity-asc': return (a.quantity ?? Infinity) - (b.quantity ?? Infinity);
      case 'quantity-desc': return (b.quantity ?? -1) - (a.quantity ?? -1);
      case 'level': return (a.level ?? Number.MAX_SAFE_INTEGER) - (b.level ?? Number.MAX_SAFE_INTEGER);
      default: return 0;
    }
  };
  return filtered.sort((a, b) => compare(a, b) || idOrder.compare(a.id, b.id));
}
