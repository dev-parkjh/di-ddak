import { load } from 'cheerio';
import { fetchTierSnapshot } from '../functions/tier-feed.mjs';
import { CARD_ID, RARITIES, fetchCatalog } from './catalog.mjs';

import { CARDS, COLORS, FIXED, cardImage } from '../shared/card-data.mjs';
export { CARDS, COLORS, CRAFT, META, RELEASE, cardImage, products } from '../shared/card-data.mjs';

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

export async function fetchDeckFeed(signal) {
  const [tierData, metadata, official] = await Promise.all([fetchTierSnapshot(signal), html(CARDS, signal), fetchCatalog()]);
  if (!tierData.decks.length) throw new Error('티어덱 구성표를 갱신하지 못했습니다.');
  const cards = readCards(metadata);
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
  return { ...tierData, cards, structures, official };
}
