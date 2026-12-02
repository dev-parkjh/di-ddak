import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { load } from 'cheerio';

const feed = JSON.parse(await readFile(new URL('../data/decks.json', import.meta.url), 'utf8'));
const ids = new Set(Object.keys(feed.cards));
const gameSite = 'https://alysion.gg';
const paperSite = 'https://digimoncard.co.kr';
const output = new URL('../data/card-details.json', import.meta.url);
const noEffect = /^(?:[-–—]|No card effects\.)$/i;

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok || new URL(response.url).origin !== new URL(url).origin) throw new Error(`카드 자료를 가져오지 못했습니다 (${response.status}) ${url}`);
  return response;
}

function gameSections(tip) {
  const main = [], security = [], inherited = [];
  for (const [field, target] of [['text', main], ['inherited', inherited]]) {
    if (typeof tip[field] !== 'string') throw new Error('게임 효과 데이터 형식을 확인해 주세요.');
    const $ = load(tip[field], null, false);
    $('strong').each((_, el) => {
      const mark = $(el).text().trim().replace(/^\[(.+)\]$/, '$1');
      $(el).empty().text('【' + mark + '】');
    });
    $('br').replaceWith('\n');
    // Some tooltip rows repeat the security clause both after the main sentence
    // and in its own paragraph. Mentions within a sentence are genuine rules.
    for (const line of $.text().replace(/\.\s*【Security】/g, '.\n【Security】').split('\n').map(s => s.trim()).filter(Boolean)) {
      if (noEffect.test(line)) continue;
      if (field === 'text' && /^【Security】/.test(line)) {
        const effect = line.replace(/^【Security】\s*/, '');
        if (!security.includes(effect)) security.push(effect);
      }
      else target.push(line);
    }
  }
  // In-game card tips explicitly mark an empty rules box with a dash/No card effects.
  // Two absent/blank fields alone provide no evidence that a card is a vanilla card.
  const confirmed = tip.text.trim() || tip.inherited.trim();
  if (!confirmed) return null;
  return [['카드 효과', main], ['진화원 효과', inherited], ['시큐리티 효과', security]]
    .filter(([, lines]) => lines.length).map(([label, lines]) => ({ label, text: lines.join('\n') }));
}

async function gameCards() {
  const [listResponse, tipsResponse] = await Promise.all([get(gameSite + '/cards/'), get(gameSite + '/card-tips.json')]);
  const $ = load(await listResponse.text());
  const tips = await tipsResponse.json();
  const details = new Map();
  $('article.card-cell[data-availability="In the game"] [data-card-tip]').each((_, el) => {
    const id = $(el).attr('data-card-tip');
    const path = $(el).attr('href');
    if (!ids.has(id) || !/^\/cards\/[a-z0-9-]+\/[a-z0-9-]+\/$/.test(path || '') ||
        path.split('/')[2] !== id.toLowerCase() || tips[id]?.meta.split(' · ')[0] !== id) return;
    const sections = gameSections(tips[id]);
    details.set(id, sections ? { effects: { sections, sourceLabel: 'Alysion GG · 알리시온 게임판', sourceUrl: gameSite + path, language: 'en' } } : {});
  });
  if (details.size !== ids.size) throw new Error('게임 효과 목록과 앱 카탈로그의 카드 번호가 다릅니다. 기존 자료를 보존합니다.');
  return details;
}

async function koreanPrints() {
  const list = load(await (await get(paperSite + '/cardlist')).text());
  const sets = new Set();
  // These are the physical sets whose IDs are in the ALYSION launch catalog.
  list('a[href*="category="]').each((_, el) => {
    const label = list(el).text().trim();
    if (!/【(?:BTK-(?:1\.0|1\.5|04)|STK-0[1-6])】|^프로모션 카드$/.test(label)) return;
    const url = new URL(list(el).attr('href'), paperSite);
    if (url.origin === paperSite) sets.add(url.searchParams.get('category'));
  });
  if (sets.size < 10) throw new Error('한국어 공식 카드 리스트의 제품 구성을 확인해 주세요.');
  const prints = new Map();
  const pending = [...sets];
  async function readSet() {
    while (pending.length) {
      const category = pending.shift();
      let page = 1;
      while (true) {
        const url = new URL('/index.php', paperSite);
        url.search = new URLSearchParams({ mid: 'cardlist', category, ...(page > 1 ? { page } : {}) });
        const $ = load(await (await get(url)).text());
        if (!$('.card_detail_inner .cardno').length) throw new Error('한국어 공식 카드 목록을 읽지 못했습니다. ' + url);
        $('.card_detail_inner').each((_, el) => {
          const node = $(el);
          const id = node.find('.cardno').text().trim();
          if (!ids.has(id)) return;
          const title = node.find('.card_name').text().trim();
          // Early Korean releases append the rarity directly to the number, e.g. BT1-001R.
          const match = /^([A-Z0-9]+-\d+)(?:SEC|SR|R|U|C|P)?\s+(.+)$/u.exec(title);
          if (!match || match[1] !== id) return;
          const image = node.find('.cardinfo_top .card_img img').first().attr('src');
          if (!image || !/^\/files\/attach\/images\/[\w/-]+\.(?:png|jpe?g|webp)$/i.test(image)) return;
          const parallel = node.closest('li.image_lists_item').find('> a.card_img img.parallel_icon').length > 0;
          const previous = prints.get(id);
          // Prefer the standard print in its own product. Tiebreaking is deterministic.
          const rank = Number(parallel) * 2 + Number(category === '488');
          if (previous && (previous.rank < rank || previous.rank === rank && previous.url <= image)) return;
          prints.set(id, { rank, url: image, name: match[2].trim(), source: url.href });
        });
        const next = $('a[href*="page="]').toArray().some(a => {
          const href = new URL($(a).attr('href'), paperSite);
          return href.searchParams.get('category') === category && Number(href.searchParams.get('page')) === page + 1;
        });
        if (!next) break;
        page++;
      }
    }
  }
  await Promise.all(Array.from({ length: 3 }, readSet));
  return prints;
}

async function refreshCards() {
  const [details, prints] = await Promise.all([gameCards(), koreanPrints()]);
  if (prints.size < 450) throw new Error(`한국어 공식 이미지의 수집 범위를 확인해 주세요 (${prints.size}종).`);
  for (const [id, print] of prints) {
    const card = details.get(id);
    card.name = print.name;
    card.image = { kind: 'paper-ko', url: paperSite + print.url, credit: '디지몬 카드 게임 공식 · 한국어 실물 카드', sourceUrl: print.source };
  }
  return Object.fromEntries([...details].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
}

async function applyTranslations(cards) {
  const folder = new URL('../data/translations/', import.meta.url);
  const translations = new Map();
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.json')).sort()) {
    const input = JSON.parse(await readFile(new URL(file, folder), 'utf8'));
    for (const [english, korean] of Object.entries(input)) {
      if (!english.trim() || typeof korean !== 'string' || !korean.trim() ||
          (translations.has(english) && translations.get(english) !== korean)) {
        throw new Error(`번역 자료를 확인해 주세요 (${file}, ${english}).`);
      }
      translations.set(english, korean);
    }
  }
  for (const card of Object.values(cards)) {
    if (!card.effects) continue;
    const original = card.effects.originalSections ?? card.effects.sections;
    // An exact whole-line match keeps numeric values, targets and conditions tied to
    // the reviewed source wording. Upstream edits fall back to the English card.
    const translated = original.length > 0 && original.every(section =>
      section.text.split('\n').every(line => translations.has(line)));
    const sourceUrl = card.effects.sourceUrl;
    card.effects = translated ? {
      sections: original.map(({ label, text }) => ({
        label, text: text.split('\n').map(line => translations.get(line)).join('\n'),
      })),
      sourceLabel: 'Alysion GG · 디딱 번역', sourceUrl, language: 'ko', originalSections: original,
    } : { sections: original, sourceLabel: 'Alysion GG · 알리시온 게임판', sourceUrl, language: 'en' };
  }
}

// Translations can be updated or audited offline using the last downloaded snapshot.
const offline = process.argv.includes('--translations-only');
const cards = offline ? JSON.parse(await readFile(output, 'utf8')).cards : await refreshCards();
if (Object.keys(cards).length !== ids.size || !Object.keys(cards).every(id => ids.has(id))) throw new Error('카탈로그의 카드 번호를 확인해 주세요.');
await applyTranslations(cards);
const temporary = new URL(output.href + '.tmp');
await writeFile(temporary, JSON.stringify({ cards }) + '\n');
await rename(temporary, output);
const effects = Object.values(cards).map(c => c.effects).filter(Boolean);
console.log(`카탈로그 ${ids.size}종, 알리시온 효과 확인 ${effects.length}종 (한국어 번역 ${effects.filter(e => e.language === 'ko').length}종, 효과 없음 ${effects.filter(e => !e.sections.length).length}종), 한국어 공식 실물 이미지 ${Object.values(cards).filter(card => card.image?.kind === 'paper-ko').length}종`);
