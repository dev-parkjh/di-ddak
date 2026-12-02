import { load } from 'cheerio';
import { CARD_ID, RARITIES, canonicalCardId } from '../shared/card-data.mjs';

export { CARD_ID, RARITIES };

export const OFFICIAL = 'https://digimon-alysion.com/en/gacha-rates-kr/';
const PACK_PAGE = /^(?:[a-z0-9]+-\d+|guarantee)\/$/i;

async function html(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`공식 사이트 HTTP ${response.status}`);
  return load(await response.text());
}

function packRows($) {
  return $('table.hasCardNo tbody tr').map((_, row) => {
    const [id, name, rarity, , rate] = $(row).children('td').map((__, cell) => $(cell).text().trim()).get();
    return id && CARD_ID.test(id) && name ? { id, name, rarity, rate } : null;
  }).get();
}

function packCards(rows, pack) {
  return rows.map(({ id, name, rarity }) => ({
    id, name, rarity: RARITIES.includes(rarity) ? rarity : '', pack, source: 'official'
  }));
}

export function parsePack($, pack) {
  return packCards(packRows($), pack);
}

function percentage(value) {
  if (!/^\d+(?:\.\d+)?%$/.test(value ?? '')) return undefined;
  const rate = Number(value.slice(0, -1));
  return rate <= 100 ? rate : undefined;
}

const finishes = { '베이직 카드': 'base', '샤인 카드': 'shine', '샤인+ 카드': 'shinePlus' };

function packDropRates($, rows) {
  const cards = {};
  for (const { id, rarity, rate } of rows) {
    const value = percentage(rate);
    if (rarity && value !== undefined) (cards[canonicalCardId(id)] ??= {})[rarity] = value;
  }

  let standard = {};
  let withShinePlus = {};
  $('table.rateTable:not(.hasCardNo)').each((_, table) => {
    const rates = {};
    $(table).find('tbody tr').each((__, row) => {
      const [label, percent] = $(row).children('td').map((___, cell) => $(cell).text().trim()).get();
      const value = percentage(percent);
      if (Object.hasOwn(finishes, label) && value !== undefined) rates[finishes[label]] = value;
    });
    if (!Object.hasOwn(rates, 'base') || !Object.hasOwn(rates, 'shine')) return;
    if (Object.hasOwn(rates, 'shinePlus')) withShinePlus = rates;
    else standard = rates;
  });
  return { cards, standard, withShinePlus };
}

export async function fetchCatalog() {
  const root = await html(OFFICIAL);
  const packs = root('.btnListCol a').map((_, link) => {
    const href = root(link).attr('href') ?? '';
    const title = root(link).text().trim().match(/\[([A-Z]+-\d+)\]/)?.[1];
    return PACK_PAGE.test(href) ? { href, title: title || 'SEC' } : null;
  }).get();
  if (!packs.length) throw new Error('공식 페이지에서 팩 목록을 찾지 못했습니다.');
  const pages = await Promise.all(packs.map(async ({ href, title }) => {
    const $ = await html(new URL(href, OFFICIAL));
    const rows = packRows($);
    const cards = packCards(rows, title);
    if (!cards.length) throw new Error(`${title} 공식 페이지에서 카드 표를 찾지 못했습니다.`);
    return { title, cards, dropRates: packDropRates($, rows) };
  }));
  const unique = new Map();
  for (const card of pages.flatMap(page => page.cards)) {
    const previous = unique.get(card.id);
    if (!previous) {
      unique.set(card.id, { ...card, packs: [card.pack] });
      continue;
    }
    if (!previous.packs.includes(card.pack)) previous.packs.push(card.pack);
    if (!previous.rarity && card.rarity) previous.rarity = card.rarity;
    if (previous.pack === 'SEC' && card.pack !== 'SEC') previous.pack = card.pack;
  }
  const dropRates = Object.fromEntries(pages.map(page => [page.title, page.dropRates]));
  return { updatedAt: new Date().toISOString(), cards: [...unique.values()], dropRates };
}

export function parseSupplement(value) {
  const cards = Array.isArray(value) ? value : value?.cards;
  if (!Array.isArray(cards) || !cards.length || cards.length > 20_000) {
    throw new Error('카드 객체 배열 또는 cards 배열이 포함된 JSON을 선택해 주세요.');
  }
  const unique = new Map();
  for (const card of cards) {
    const id = typeof card?.id === 'string' ? card.id.trim().toUpperCase() : '';
    const name = typeof card?.name === 'string' ? card.name.trim() : '';
    if (!CARD_ID.test(id) || !name || name.length > 150) throw new Error(`카드 번호 또는 이름이 잘못되었습니다. (${id || '번호 없음'})`);
    unique.set(id, {
      id, name, rarity: RARITIES.includes(card.rarity) ? card.rarity : '',
      pack: typeof card.pack === 'string' ? card.pack.trim().slice(0, 40) : '',
      source: 'import'
    });
  }
  return [...unique.values()];
}
