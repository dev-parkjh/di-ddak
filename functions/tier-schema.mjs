import { validateReports } from './tier-consensus.mjs';
export const CARD_ID = /^(?=[A-Z0-9-]*[A-Z])[A-Z]{1,4}\d{0,3}-\d{2,4}$/;
// Community deck lists sometimes use BD01-08 and SD01-02 for BD1-008 and SD1-02.
export function canonicalCardId(id) {
  const match = /^(BD|SD)(\d{1,3})-(\d{2,3})$/.exec(id);
  return match ? match[1] + Number(match[2]) + '-' + String(Number(match[3])).padStart(match[1] === 'BD' ? 3 : 2, '0') : id;
}
export const META = 'https://digimon-lines.com/alysion';
export const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White'];
export const GAME8_TIERS = 'https://game8.jp/digimonalysion/727884';
export const guideUrl = /^https:\/\/game8\.jp\/digimonalysion\/\d+$/;
export const masterSlugs = {
  'red-rubeusdramon': 'x-red-rubeusdramon-gigadrillblo',
  'blue-yukinamon': 'x-blue-yukinamon-jaggitcg',
  'yellow-wargreymon': 'x-yellow-wargreymon-kyrios99999',
  'green-nidhoggmon': 'x-green-nidhoggmon-bancho-wi5pv345xx13',
  'black-zephagamon': 'x-black-zephagamon-hiromunmhr',
  'purple-metalgarurumon-plutomon': 'x-purple-plutomon-nitochopa',
};
export const masterUrlFor = id => Object.hasOwn(masterSlugs, id) ? 'https://cardnexus.app/digimon/decks/' + masterSlugs[id] : null;
const types = ['Digimon', 'Digi-Egg', 'Tamer', 'Option'];
const isTier = value => Number.isInteger(value) && value >= 1 && value <= 3;
const short = (value, limit) => typeof value === 'string' && value.length <= limit;
const colorsValid = values => Array.isArray(values) && values.length <= COLORS.length && values.every(v => COLORS.includes(v));

export function validDeck(d) {
  if (!d || typeof d.id !== 'string' || !/^[a-z0-9-]{2,80}$/.test(d.id) || d.url !== META + '/decks/' + d.id
    || !isTier(d.tier) || !short(d.name, 100) || !d.name || !short(d.style, 32)
    || !colorsValid(d.colors) || !d.colors.length || (d.guide !== null && !(typeof d.guide === 'string' && guideUrl.test(d.guide)))
    || !Array.isArray(d.cards) || d.cards.length > 55 || !Array.isArray(d.core)
    || !(d.game8Tier === null || isTier(d.game8Tier))
    || ![null, 'match', 'different'].includes(d.recipeCheck)) return false;
  let main = 0, eggs = 0;
  const seen = new Set();
  for (const card of d.cards) {
    if (!card || typeof card.id !== 'string' || !CARD_ID.test(card.id) || !short(card.name, 100) || !types.includes(card.type)
      || !colorsValid(card.colors) || card.egg !== (card.type === 'Digi-Egg')
      || !(card.level === null || (Number.isInteger(card.level) && card.level > 0 && card.level <= 10))
      || !Number.isInteger(card.count) || card.count < 1 || card.count > 4) return false;
    const id = canonicalCardId(card.id);
    if (seen.has(id)) return false;
    seen.add(id);
    if (card.egg) eggs += card.count;
    else main += card.count;
  }
  if (d.masterCounts != null) {
    if (!masterUrlFor(d.id) || Array.isArray(d.masterCounts) || typeof d.masterCounts !== 'object') return false;
    const entries = Object.entries(d.masterCounts);
    const total = entries.reduce((sum, [, n]) => sum + Number(n), 0);
    if (total < 50 || total > 55 || !entries.every(([id, n]) => CARD_ID.test(id) && canonicalCardId(id) === id
      && Number.isInteger(n) && n >= 1 && n <= 4)) return false;
  }
  return main === 50 && eggs <= 5 && d.core.every(id => seen.has(canonicalCardId(id)));
}

// The public feed can eventually reach Electron's external-link handler.
// Reconstruct the allowlisted shape so extra fields (such as masterUrl or image URLs) never enter the planner.
export function parseTierSnapshot(payload) {
  const fail = () => { throw new Error('티어덱 자료 형식을 확인할 수 없습니다.'); };
  if (typeof payload !== 'string' || payload.length > 500000) fail();
  const s = JSON.parse(payload);
  const reports = validateReports(s?.reports);
  if (s?.schema !== 1 || typeof s.fetchedAt !== 'string' || !Number.isFinite(Date.parse(s.fetchedAt))
    || new Date(s.fetchedAt).toISOString() !== s.fetchedAt
    || !(s.publishedAt === null || /^\d{4}-\d\d-\d\d$/.test(s.publishedAt))
    || !Array.isArray(s.decks) || (!s.decks.length && !Object.keys(reports ?? {}).length) || s.decks.length > 60 || !s.decks.every(validDeck)
    || new Set(s.decks.map(d => d.id)).size !== s.decks.length) fail();
  const decks = s.decks.map(({ id, name, tier, colors, style, cards, core, url, guide, game8Tier, recipeCheck, masterCounts }) => ({
    id, name, tier, colors, style, core, url, guide, game8Tier, recipeCheck, masterCounts: masterCounts ?? null,
    cards: cards.map(({ id, count, egg, name, type, colors, level }) => ({ id, count, egg, name, type, colors, level }))
  }));
  const recipeFetchedAt = s.recipeFetchedAt ?? s.fetchedAt;
  if (!Number.isFinite(Date.parse(recipeFetchedAt)) || new Date(recipeFetchedAt).toISOString() !== recipeFetchedAt || recipeFetchedAt > s.fetchedAt) fail();
  /** @type {Record<string, string>} */
  const savedReportDates = {};
  if (s.savedReportDates !== undefined) {
    if (!s.savedReportDates || Array.isArray(s.savedReportDates) || typeof s.savedReportDates !== 'object') fail();
    for (const [id, date] of Object.entries(s.savedReportDates)) {
      if (!reports || !Object.hasOwn(reports, id) || typeof date !== 'string' || !Number.isFinite(Date.parse(date))
        || new Date(date).toISOString() !== date) fail();
      savedReportDates[id] = date;
    }
  }
  return { schema: 1, decks, reports, savedReportDates, recipeFetchedAt, fetchedAt: s.fetchedAt, publishedAt: s.publishedAt };
}
