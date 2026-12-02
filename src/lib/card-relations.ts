import { cardDetail } from './card-details';
import type { CollectionCard } from './collection-catalog';
import { gameCardTexts } from './game-card-localization';

export type CardRelation = '진화 계열' | '효과 연계' | '공통 그룹';
export const relationPriority: readonly CardRelation[] = ['진화 계열', '효과 연계', '공통 그룹'];

// Partner forms in Toei Animation's Digimon Adventure character guide.
// https://www.toei-anim.co.jp/tv/digimon/character/
const evolutionLines = [
  ['Agumon', 'Greymon', 'MetalGreymon', 'WarGreymon', 'BlitzGreymon'],
  ['Gabumon', 'Garurumon', 'WereGarurumon', 'MetalGarurumon', 'CresGarurumon'],
  ['WarGreymon', 'MetalGarurumon', 'Omnimon'],
  ['Tentomon', 'Kabuterimon', 'MegaKabuterimon', 'HerculesKabuterimon'],
  ['Biyomon', 'Birdramon', 'Garudamon', 'Phoenixmon'],
  ['Gomamon', 'Ikkakumon', 'Zudomon', 'Vikemon'],
  ['Palmon', 'Togemon', 'Lillymon', 'Rosemon'],
  ['Patamon', 'Angemon', 'MagnaAngemon', 'Seraphimon', 'Goldramon'],
  ['Gatomon', 'Angewomon', 'Magnadramon', 'Ophanimon'],
  // https://www.toei-anim.co.jp/tv/dejimon/episode/summary/47/
  ['Leomon', 'SaberLeomon']
];

const groupTraits = [
  'ALYSION', 'Boss', 'D-Brigade', 'Four Great Dragons', 'Hybrid', 'Legend-Arms',
  'Olympos XII', 'Royal Knight', 'Seven Great Demon Lords', 'Ten Warriors', 'Three Great Angels', 'Vortex Warriors'
];

export function normalizeCardText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function cardNames(card: CollectionCard): string[] {
  const localized = Object.values(gameCardTexts(card.id)).map(text => text.name);
  return [card.name, card.englishName, cardDetail(card.id)?.name ?? '', ...localized].map(normalizeCardText).filter(Boolean);
}

export function buildCardRelations(cards: CollectionCard[]): ReadonlyMap<string, ReadonlyMap<string, CardRelation>> {
  const entries = cards.map(card => ({
    card,
    names: cardNames(card),
    english: normalizeCardText(card.englishName),
    traits: card.traits.map(normalizeCardText)
  }));
  const links = new Map<string, Map<string, CardRelation>>();

  function connect(from: string, to: string, reason: CardRelation) {
    if (from === to) return;
    const neighbors = links.get(from) ?? new Map<string, CardRelation>();
    if (!neighbors.has(to)) neighbors.set(to, reason);
    links.set(from, neighbors);
  }

  function connectGroup(ids: string[], reason: CardRelation) {
    for (const id of ids) for (const other of ids) connect(id, other, reason);
  }

  for (const line of evolutionLines) {
    const names = new Set(line.map(normalizeCardText));
    connectGroup(entries.filter(entry => names.has(entry.english)).map(entry => entry.card.id), '진화 계열');
  }

  for (const { card } of entries) {
    const effects = cardDetail(card.id)?.effects;
    for (const { text } of [...(effects?.sections ?? []), ...(effects?.originalSections ?? [])]) {
      for (const match of text.matchAll(/\[([^\[\]\n]{2,80})\]/gu)) {
        const term = normalizeCardText(match[1]);
        if (!term) continue;
        const before = text.slice(Math.max(0, match.index - 26), match.index);
        const after = text.slice(match.index + match[0].length, match.index + match[0].length + 34);
        const trait = /특성(?:에|이|으로|을)\s*$/u.test(before) || /^\s*(?:trait\b|in (?:its|their|the) traits\b)/iu.test(after);
        const partialName = /(?:명칭|이름)에\s*$/u.test(before) || /^\s*in (?:its|their|the) names?\b/iu.test(after);
        for (const entry of entries) {
          const matches = trait ? entry.traits.includes(term) : entry.names.some(name => partialName ? name.includes(term) : name === term);
          if (matches) {
            connect(card.id, entry.card.id, '효과 연계');
            connect(entry.card.id, card.id, '효과 연계');
          }
        }
      }
    }
  }

  for (const group of groupTraits.map(normalizeCardText)) {
    connectGroup(entries.filter(entry => entry.traits.includes(group)).map(entry => entry.card.id), '공통 그룹');
  }
  return links;
}
