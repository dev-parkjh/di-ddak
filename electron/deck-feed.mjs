import { load } from 'cheerio';
import { CARD_ID, RARITIES, fetchCatalog } from './catalog.mjs';

import { CARDS, COLORS, FIXED, META, cardImage } from '../shared/card-data.mjs';
export { CARDS, COLORS, CRAFT, META, RELEASE, cardImage, products } from '../shared/card-data.mjs';

const CARD_TYPES = { D: 'Digimon', E: 'Digi-Egg', T: 'Tamer', O: 'Option' };
const ROLES = [
  ['blocker', /\bblocker\b/], ['jamming', /\bjamming\b/], ['draw', /\bdraw\b/],
  ['memory', /gain [^.]{0,35}memory|memory to [0-9]/], ['recovery', /recovery|top card of your deck [^.]{0,24}security/],
  ['removal', /delete [^.]{0,65}opponent|to (?:the bottom of|the hand|its owner's hand)|dp for the turn/],
  ['suspend', /suspend [^.]{0,50}opponent/], ['search', /reveal the top/], ['piercing', /\bpiercing\b/],
  ['security', /security attack|security check/], ['rush', /\brush\b/], ['evolution', /reduce [^.]{0,70}digivolution cost/]
];
async function html(url, signal) {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`덱 자료 HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 3_000_000) throw new Error('덱 자료가 너무 큽니다.');
  return load(body);
}

function readCards($) {
  const cards = {};
  $('article.card-cell[data-availability="In the game"]').each((_, node) => {
    const element = $(node);
    const id = element.find('[data-card-tip]').first().attr('data-card-tip');
    const art = element.find('img').first();
    const name = art.attr('alt')?.split(' · ')[0]?.trim();
    const type = element.attr('data-type');
    const colors = (element.attr('data-colors') ?? '').split(',').filter((color) => COLORS.includes(color));
    const roles = ROLES.filter(([, pattern]) => pattern.test(element.attr('data-search') ?? '')).map(([role]) => role);
    const rarity = element.attr('data-rarity');
    if (id && CARD_ID.test(id) && name && type && colors.length) {
      cards[id] = {
        id, name, type, colors, level: Number(element.attr('data-level')) || null,
        rarity: RARITIES.includes(rarity) ? rarity : null, roles,
        traits: (element.attr('data-traits') ?? '').split('|').filter(Boolean),
        image: cardImage(id, art.attr('src'))
      };
    }
  });
  if (Object.keys(cards).length < 300) throw new Error('알리시온 카드 자료의 형식이 바뀌었습니다.');
  return cards;
}

function readDeck($, slug, tier) {
  const page = JSON.parse($('script#__NEXT_DATA__').text()).props?.pageProps?.deck;
  if (!page || page.slug !== slug || !Array.isArray(page.cards) || !Array.isArray(page.colors)) return null;
  const colors = page.colors.filter((color) => COLORS.includes(color));
  if (!colors.length || typeof page.name !== 'string') return null;
  const seen = new Set();
  const entries = [];
  for (const item of page.cards) {
    const type = CARD_TYPES[item.type];
    if (!CARD_ID.test(item.id) || seen.has(item.id) || !Number.isInteger(item.count)
        || item.count < 1 || item.count > 4 || !type) return null;
    seen.add(item.id);
    entries.push({ id: item.id, count: item.count, egg: item.type === 'E', name: String(item.name).slice(0, 100),
      type, colors: Array.isArray(item.colors) ? item.colors.filter((color) => COLORS.includes(color)) : [],
      level: Number(item.level) || null });
  }
  const total = (egg) => entries.filter((entry) => entry.egg === egg).reduce((sum, entry) => sum + entry.count, 0);
  if (total(false) !== 50 || total(true) > 5) return null;
  return {
    id: slug, name: page.name.slice(0, 100), colors, tier,
    style: String(page.style ?? '').slice(0, 32), cards: entries,
    core: Array.isArray(page.keyCards) ? page.keyCards.map((card) => card.id).filter((id) => seen.has(id)) : [],
    url: `${META}/decks/${slug}`,
    guide: /^https:\/\/game8\.jp\/digimonalysion\/\d+$/.test(page.source) ? page.source : null
  };
}

export async function fetchDeckFeed(signal) {
  const [index, metadata, official] = await Promise.all([html(META, signal), html(CARDS, signal), fetchCatalog()]);
  const cards = readCards(metadata);
  const candidates = index('section.alysion-tier').toArray().flatMap((section) => {
    const tier = Number(index(section).find('h2').text().match(/^Tier\s+(\d+)/i)?.[1]);
    if (![1, 2, 3].includes(tier)) return [];
    return index(section).find('a.alysion-deck-tile').toArray().flatMap((node) => {
      const slug = index(node).attr('href')?.match(/^\/alysion\/decks\/([a-z0-9-]{2,80})\/?$/)?.[1];
      return slug ? [{ slug, tier }] : [];
    });
  }).slice(0, 36);
  if (!candidates.length) throw new Error('검증할 수 있는 티어 덱 페이지가 없습니다.');
  const results = await Promise.allSettled(candidates.map(async ({ slug, tier }) =>
    readDeck(await html(`${META}/decks/${slug}`, signal), slug, tier)));
  signal?.throwIfAborted();
  const decks = results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
  if (decks.length < 6 || COLORS.slice(0, 6).some((color) => !decks.some((deck) => deck.colors.includes(color)))) {
    throw new Error('6개 색상을 모두 포함하는 완성 덱 목록을 확인하지 못했습니다.');
  }
  const structures = {};
  for (const [id, , slug] of FIXED) {
    structures[id] = { url: `https://alysion.gg/decks/lists/${slug}/`, cards: {} };
  }
  const composition = await Promise.allSettled(FIXED.map(async ([id]) => {
    const structure = structures[id];
    const $ = await html(structure.url, signal);
    $('.deck-rows li').each((_, node) => {
      const card = $(node).find('a[data-card-tip]').attr('data-card-tip');
      const count = Number($(node).find('b').first().text());
      if (CARD_ID.test(card) && Number.isInteger(count) && count >= 1 && count <= 4) structure.cards[card] = count;
    });
    const total = Object.values(structure.cards).reduce((sum, count) => sum + count, 0);
    if (total !== 54) structure.cards = {};
  }));
  signal?.throwIfAborted();
  if (composition.some((result) => result.status === 'rejected')
      || Object.values(structures).some((structure) => !Object.keys(structure.cards).length)) {
    throw new Error('스타터·엔트리 덱 구성표를 모두 확인하지 못했습니다.');
  }
  const match = index('main').text().match(/Last update:\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i);
  const published = Date.parse(match ? `${match[1]} UTC` : '');
  return { fetchedAt: new Date().toISOString(), publishedAt: Number.isNaN(published) ? null : new Date(published).toISOString().slice(0, 10),
    cards, decks, structures, official };
}
