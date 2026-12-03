import { masterUrlFor } from '../functions/tier-schema.mjs';
import { canonicalCardId, cardImage, products } from '../shared/card-data.mjs';

const CP = { C: 40, U: 80, R: 200, SR: 800, SEC: 2400 };
const ROLES = {
  blocker: '블로커', jamming: '재밍', draw: '드로우', memory: '메모리 확보',
  recovery: '리커버리', removal: '제거', suspend: '레스트', search: '서치',
  piercing: '관통', security: '시큐리티 공격', rush: '속공', evolution: '진화 비용 감소'
};
const GENERAL_TRAITS = new Set(['Data', 'Vaccine', 'Virus', 'Free', 'Unknown', 'Rookie', 'Champion', 'Ultimate', 'Mega', 'Ultra', 'Lesser', 'In-Training']);
const intersect = (a, b) => a.filter((value) => b.includes(value));

export function cardDirectory(feed, catalog) {
  const known = new Map();
  const structures = new Map();
  for (const [product, structure] of Object.entries(feed.structures)) {
    for (const [rawId, copies] of Object.entries(structure.cards)) {
      const id = canonicalCardId(rawId);
      const sources = structures.get(id) ?? [];
      sources.push({ ...products[product], copies, compositionUrl: structure.url });
      structures.set(id, sources);
    }
  }
  const official = new Map(catalog.filter((card) => card.source === 'official').map((card) => [canonicalCardId(card.id), card]));
  const supplemental = new Map(catalog.map((card) => [canonicalCardId(card.id), card]));
  const metaEntries = feed.decks.flatMap((deck) => deck.cards);
  const fromDeck = new Map(metaEntries.map((card) => [canonicalCardId(card.id), card]));
  const ids = new Set([...Object.keys(feed.cards), ...fromDeck.keys(), ...supplemental.keys()]);
  for (const id of ids) {
    const data = feed.cards[id] ?? fromDeck.get(id);
    const bandai = official.get(id);
    const local = supplemental.get(id);
    const boosters = (bandai?.packs ?? (bandai?.pack ? [bandai.pack] : []))
      .map((pack) => products[pack]).filter((product) => product?.kind === 'booster');
    const sources = [...boosters, ...(structures.get(id) ?? [])];
    const rarity = bandai?.rarity || data?.rarity || local?.rarity || null;
    known.set(id, {
      id, name: local?.name ?? data?.name ?? id, colors: data?.colors ?? [], type: data?.type ?? '',
      level: data?.level ?? null, roles: data?.roles ?? [], traits: data?.traits ?? [],
      image: data?.image ?? cardImage(id), rarity, sources,
      unitCP: boosters.length && rarity ? CP[rarity] ?? null : null
    });
  }
  return known;
}

function similarity(original, alternative) {
  if (original.id === alternative.id || !original.type || original.type !== alternative.type
      || !original.colors.length || original.colors.length !== alternative.colors.length
      || !original.colors.every((color) => alternative.colors.includes(color))) return null;
  if (original.type === 'Digimon' && (!original.level || original.level !== alternative.level)) return null;
  if (!['Digimon', 'Digi-Egg', 'Tamer', 'Option'].includes(original.type)) return null;
  const roles = intersect(original.roles, alternative.roles);
  const traits = intersect(original.traits, alternative.traits).filter((trait) => !GENERAL_TRAITS.has(trait));
  // Different Tamers or Options only qualify when both have a shared effect role.
  if (['Tamer', 'Option'].includes(original.type) && !roles.length) return null;
  // A level slot alone is too weak for a higher stage.
  if (original.type === 'Digimon' && original.level >= 5 && !traits.length && !roles.length) return null;
  const basis = [
    original.level ? `같은 색상 · Lv.${original.level}` : '같은 색상과 카드 종류',
    ...roles.slice(0, 2).map((role) => ROLES[role]), ...traits.slice(0, 1)
  ];
  // Base slot compatibility, then coverage of the original card's recorded roles and specific traits.
  const originalTraits = original.traits.filter(trait => !GENERAL_TRAITS.has(trait));
  const efficiency = Math.round(40 + (original.roles.length ? 40 * roles.length / original.roles.length : 0)
    + (originalTraits.length ? 20 * traits.length / originalTraits.length : 0));
  return { efficiency, basis };
}

function totalCosts(lines, includeReplacements) {
  let cp = 0;
  let unknown = 0;
  for (const line of lines) {
    const replaced = includeReplacements ? line.substitutes.reduce((sum, sub) => sum + sub.count, 0) : 0;
    const left = line.missing - replaced;
    if (line.card.unitCP === null) unknown += left;
    else cp += left * line.card.unitCP;
  }
  return { cp, unknown };
}

export function makePlans(feed, officialCatalog, collection, color) {
  const directory = cardDirectory(feed, officialCatalog);
  const owned = new Map();
  for (const card of collection) {
    const id = canonicalCardId(card.id);
    owned.set(id, (owned.get(id) ?? 0) + card.quantity);
  }
  const plans = [];
  const standings = new Map(feed.standings?.map(row => [row.id, row]));
  for (const deck of feed.decks) {
    if (color && !deck.colors.includes(color)) continue;
    const required = new Map();
    for (const entry of deck.cards) {
      const id = canonicalCardId(entry.id);
      required.set(id, { count: (required.get(id)?.count ?? 0) + entry.count, egg: entry.egg });
    }
    const core = new Set(deck.core.map(canonicalCardId));
    const lines = [...required].map(([id, { count, egg }]) => {
      const own = Math.min(count, owned.get(id) ?? 0);
      return {
        card: directory.get(id), need: count, owned: own, missing: count - own,
        egg, core: core.has(id), substitutes: []
      };
    });
    const available = new Map([...owned].flatMap(([id, quantity]) => {
      const count = Math.min(quantity, 4) - (required.get(id)?.count ?? 0);
      return count > 0 && directory.has(id) ? [[id, count]] : [];
    }));
    const order = lines.filter((line) => line.missing && !line.core)
      .sort((a, b) => (b.card.unitCP ?? 0) - (a.card.unitCP ?? 0));
    for (const line of order) {
      const candidates = [...available].flatMap(([id, count]) => {
        const card = directory.get(id);
        const match = count > 0 ? similarity(line.card, card) : null;
        return match ? [{ card, count, ...match }] : [];
      }).sort((a, b) => b.efficiency - a.efficiency || b.count - a.count || a.card.id.localeCompare(b.card.id));
      let left = line.missing;
      for (const candidate of candidates.slice(0, 2)) {
        const count = Math.min(left, candidate.count);
        if (!count) break;
        available.set(candidate.card.id, candidate.count - count);
        const adopted = deck.masterCounts?.[candidate.card.id];
        if (adopted) candidate.basis.push(`같은 계열 마스터 덱에 ${adopted}장 채용`);
        line.substitutes.push({ card: candidate.card, count, efficiency: candidate.efficiency, basis: candidate.basis });
        left -= count;
      }
    }
    const sum = (select) => lines.reduce((total, line) => total + select(line), 0);
    const mainMissing = sum((line) => line.egg ? 0 : line.missing);
    const eggs = sum((line) => line.egg ? line.need : 0);
    const missingEggs = sum((line) => line.egg ? line.missing : 0);
    const replaceable = sum((line) => line.substitutes.reduce((total, candidate) => total + candidate.count, 0));
    const coreMissing = sum((line) => line.core ? line.missing : 0);
    const cost = totalCosts(lines, false);
    const adaptedCost = totalCosts(lines, true);
    const hero = lines.find((line) => line.core && line.card.image)?.card ?? lines.find((line) => line.card.image)?.card;
    const acquisition = new Map();
    for (const line of lines) {
      if (!line.missing) continue;
      const remaining = line.missing - line.substitutes.reduce((sum, candidate) => sum + candidate.count, 0);
      for (const source of line.card.sources) {
        const current = acquisition.get(source.id) ?? { ...source, missingCards: 0, missingCopies: 0, remainingCopies: 0 };
        const supplied = source.kind === 'booster' ? line.missing : Math.min(source.copies, line.missing);
        current.missingCards++;
        current.missingCopies += supplied;
        current.remainingCopies += Math.min(supplied, remaining);
        acquisition.set(source.id, current);
      }
    }
    const sources = [...acquisition.values()].sort((a, b) => b.remainingCopies - a.remainingCopies || b.missingCopies - a.missingCopies);
    const masterSample = deck.masterCounts ? {
      url: masterUrlFor(deck.id),
      overlap: sum(line => line.egg ? 0 : Math.min(line.need, deck.masterCounts[line.card.id] ?? 0))
    } : null;
    const archetype = deck.archetypeId ?? deck.id;
    const consensus = standings.get(archetype);
    const linesTier = feed.reports ? feed.reports.lines?.[archetype] ?? null : deck.tier;
    const game8Tier = feed.reports ? feed.reports.game8?.[archetype] ?? null : deck.game8Tier;
    const tier = feed.reports ? consensus?.tier ?? null : deck.tier;
    plans.push({ linesTier, consensusScore: consensus?.score, combined: Boolean(feed.reports), masterSample, id: deck.id, name: deck.name, colors: deck.colors, tier, style: deck.style, masterUrl: deck.masterUrl,
      url: deck.url, guide: deck.guide, game8Tier, recipeCheck: deck.recipeCheck, tierUrl: deck.tierUrl, hero, lines, mainMissing, eggs, missingEggs, replaceable, coreMissing,
      cost, adaptedCost, sources });
  }
  return plans.sort((a, b) => (a.mainMissing + a.missingEggs - a.replaceable) - (b.mainMissing + b.missingEggs - b.replaceable)
    || a.coreMissing - b.coreMissing || (a.tier ?? Number.MAX_SAFE_INTEGER) - (b.tier ?? Number.MAX_SAFE_INTEGER)
    || a.adaptedCost.cp - b.adaptedCost.cp);
}

export function adviceCandidates(decks) {
  return decks.map((deck) => ({
    id: deck.id, name: deck.name, colors: deck.colors, tier: deck.tier, style: deck.style,
    missing: deck.mainMissing + deck.missingEggs, coreMissing: deck.coreMissing,
    replaceable: deck.replaceable, cp: deck.adaptedCost.cp, unknownCost: deck.adaptedCost.unknown,
    cards: deck.lines.filter((line) => line.missing && (line.core || line.substitutes.length)).slice(0, 14).map((line) => ({
      name: line.card.name, id: line.card.id, missing: line.missing, core: line.core,
      alternatives: line.substitutes.map((sub) => ({ name: sub.card.name, id: sub.card.id, count: sub.count, similarityPercent: sub.efficiency, overlap: sub.basis }))
    }))
  }));
}
