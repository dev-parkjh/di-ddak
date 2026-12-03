import { load } from 'cheerio/slim';
import { metaSources } from './tier-consensus.mjs';
import { readObservations } from './tier-sources.mjs';
import { CARD_ID, canonicalCardId, GAME8_TIERS, guideUrl, masterUrlFor, META, parseTierSnapshot } from './tier-schema.mjs';

const types = { D: 'Digimon', E: 'Digi-Egg', T: 'Tamer', O: 'Option' };
async function html(url, signal, budget) {
  const timeout = AbortSignal.timeout(15000);
  const options = { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'manual' };
  let response;
  for (;;) {
    // Redirects count as subrequests too. Leave headroom under the Workers Free limit.
    if (--budget.remaining < 0) throw new Error('크롤링 요청 한도를 초과했습니다.');
    response = await fetch(url, options);
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const target = new URL(response.headers.get('location') ?? '', url);
    await response.body?.cancel();
    if (target.origin !== new URL(url).origin || target.href === url) throw new Error('덱 출처 주소를 확인할 수 없습니다.');
    url = target.href;
  }
  if (!response.ok || response.headers.get('x-amzn-waf-action') === 'challenge') {
    await response.body?.cancel();
    throw new Error(`${new URL(url).hostname} 응답 오류 (HTTP ${response.status})`);
  }
  const body = await response.text();
  if (body.length > 3000000) throw new Error('덱 자료가 너무 큽니다.');
  return load(body);
}

export function readGame8Tiers($) {
  const ranks = new Map();
  $('h3').each((_, h) => {
    const tier = Number($(h).text().trim().match(/^Tier\s*([1-3])(?:\D|$)/i)?.[1]);
    if (!tier) return;
    $(h).next('table').find('a[href]').each((_, link) => {
      const url = new URL($(link).attr('href'), GAME8_TIERS).href;
      if (guideUrl.test(url)) ranks.set(url, tier);
    });
  });
  if (!ranks.size) throw new Error('Game8 티어표를 확인할 수 없습니다.');
  return ranks;
}

export function compareRecipe($, cards) {
  const table = $('h3').filter((_, h) => $(h).text().trim() === 'デッキレシピ').first().next('table');
  const counts = new Map();
  for (const img of table.find('img').toArray()) {
    const id = canonicalCardId($(img).attr('alt')?.trim().split(/\s+/)[0] ?? '');
    const count = Number($(img).closest('td').text().trim().match(/×\s*([1-4])$/)?.[1]);
    if (!CARD_ID.test(id) || !count || counts.has(id)) return null;
    counts.set(id, count);
  }
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  if (total < 50 || total > 55) return null;
  return counts.size === cards.length && cards.every(c => counts.get(canonicalCardId(c.id)) === c.count) ? 'match' : 'different';
}

export function readMasterCounts($) {
  // Unlinked promos appear in the visible list but are omitted from Card Nexus's JSON-LD.
  const list = $('[data-view="lista"]');
  const size = list.find('.cn-muted').toArray().map(n => $(n).text().trim())
    .find(text => /^50 \+ [0-5] eggs?$/i.test(text));
  if (!size) return null;
  const expected = 50 + Number(size.match(/\+ (\d)/)[1]);
  const counts = {};
  for (const tile of list.find('.cn-dl-tile').toArray()) {
    const card = $(tile);
    const raw = card.attr('href')?.match(/^\/digimon\/cards\/([A-Z0-9-]+)$/)?.[1]
      ?? card.find('.cn-dl-cap').text().trim().split(/\s+/).at(-1);
    const id = canonicalCardId(raw);
    const count = Number(card.find('.cn-dl-badge').text().trim());
    if (!CARD_ID.test(id) || !Number.isInteger(count) || count < 1 || count > 4 || Object.hasOwn(counts, id)) return null;
    counts[id] = count;
  }
  return Object.values(counts).reduce((sum, n) => sum + n, 0) === expected ? counts : null;
}

async function readRecipes(index, game8, signal, budget) {
  const candidates = index('section.alysion-tier').toArray().flatMap(section => {
    const tier = Number(index(section).find('h2').text().match(/^Tier\s+([1-3])$/i)?.[1]);
    if (!tier) return [];
    return index(section).find('a.alysion-deck-tile').toArray().flatMap(link => {
      const slug = index(link).attr('href')?.match(/^\/alysion\/decks\/([a-z0-9-]{2,80})\/?$/)?.[1];
      return slug ? [{ slug, tier }] : [];
    });
  });
  if (!candidates.length || candidates.length > 60) throw new Error('Digimon Lines 티어 목록을 확인할 수 없습니다.');
  const decks = await Promise.all(candidates.map(async ({ slug, tier }) => {
    const url = META + '/decks/' + slug;
    const $ = await html(url, signal, budget);
    const d = JSON.parse($('script#__NEXT_DATA__').text()).props?.pageProps?.deck;
    if (d?.slug !== slug) throw new Error('Digimon Lines 덱 구성이 바뀌었습니다.');
    const guide = guideUrl.test(d.source) ? d.source : null;
    const cards = d.cards.map(c => ({ id: c.id, name: c.name, count: c.count, type: types[c.type],
      egg: c.type === 'E', level: Number(c.level) || null, colors: c.colors }));
    const masterUrl = masterUrlFor(slug);
    const [recipeCheck, masterCounts] = await Promise.all([
      guide ? html(guide, signal, budget).then(page => compareRecipe(page, cards)).catch(() => null) : null,
      masterUrl ? html(masterUrl, signal, budget).then(readMasterCounts).catch(() => null) : null
    ]);
    return { id: slug, name: d.name, tier, style: d.style ?? '', colors: d.colors,
      core: (d.keyCards ?? []).map(c => c.id), cards, url, guide, game8Tier: game8.get(guide) ?? null, recipeCheck, masterCounts };
  }));
  signal?.throwIfAborted();
  const date = index('main').text().match(/Last update:\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i);
  const published = Date.parse(date ? date[1] + ' UTC' : '');
  return { publishedAt: Number.isFinite(published) ? new Date(published).toISOString().slice(0, 10) : null, decks };
}

async function collect(signal) {
  const budget = { remaining: 48 };
  const lines = html(META, signal, budget);
  const game8 = html(GAME8_TIERS, signal, budget);
  const recipes = Promise.all([lines, game8.then(readGame8Tiers).catch(() => new Map())])
    .then(([index, ranks]) => readRecipes(index, ranks, signal, budget))
    .catch(() => ({ publishedAt: null, decks: [] }));
  const reports = {};
  await Promise.all(metaSources.map(async source => {
    try {
      const page = await (source.id === 'lines' ? lines : source.id === 'game8' ? game8 : html(source.url, signal, budget));
      reports[source.id] = readObservations(source.id, page);
    } catch (error) {
      console.warn(source.id, error instanceof Error ? error.message : '출처 조회 실패');
    }
  }));
  const recipeData = await recipes;
  signal?.throwIfAborted();
  if (budget.remaining < 0) throw new Error('크롤링 요청 한도를 초과했습니다.');
  const groups = new Set(metaSources.filter(s => reports[s.id] && s.format !== 'master').map(s => s.family));
  if (groups.size < 2) throw new Error('종합 티어를 계산할 만큼 출처를 확인할 수 없습니다. 마지막 자료를 유지합니다.');
  return parseTierSnapshot(JSON.stringify({ schema: 1, fetchedAt: new Date().toISOString(), reports, ...recipeData }));
}

let pending;
export function fetchTierSnapshot(signal) {
  if (signal) return collect(signal);
  pending ??= collect().finally(() => { pending = undefined; });
  return pending;
}
