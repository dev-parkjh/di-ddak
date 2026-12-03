import { metaSources } from './tier-consensus.mjs';

// Exact aliases only. Color-specific WarGreymon lists and the two purple MetalGarurumon builds stay separate.
const aliases = {
  'yellow-wargreymon': ['黄ウォーグレイモン', '黄色ウォーグレイモン'],
  'green-nidhoggmon': ['緑ニーズヘッグモン', 'Green Nidhoggmon Midrange'],
  'black-zephagamon': ['黒ゼファーガモン', 'Black Zephagamon Blocker Control'],
  'blue-green-aggro': ['青緑アグロ', '青緑ブイモンアグロ', 'Blue-Green Rookie Rush', 'Blue/Green Veemon Aggro'],
  'blue-green-imperialdramon': ['Blue Imperialdramon', '青緑インペリアルドラモン', '青インペリアルドラモンDM', 'Blue Imperialdramon Jamming Tempo'],
  'red-rubeusdramon': ['赤ルビウスドラモン', 'Red Rubiusdramon', 'Rubeusdramon', 'Rubeusdramon Red Aggro', 'Red Alysion Rubeusdramon'],
  'blue-yukinamon': ['青ユキナモン', 'Blue Yukinamon & Omnimon', 'Yukinamon Blue Control (SD-02 Upgrade)'],
  'yellow-shinegreymon': ['黄シャイングレイモン', '黄色シャイングレイモン', 'Yellow ShineGreymon Tamer Control'],
  'mega-control': ['究極体コントロール', 'Black/Red Mega Control', 'Red/Black Mega Control', '5-color Ultimate Control'],
  'green-leomon': ['緑レオモン'],
  'green-bancholeomon': ['BanchoLeomon Green Aggro'],
  'purple-metalgarurumon-plutomon': ['MetalGarurumon & Plutomon', '紫メタガル＆プルート'],
  'purple-plutomon': [], 'purple-lilithmon-plutomon': ['Purple Plutomon & Lilithmon', 'Purple Lilithmon / Plutomon'],
  'purple-metalgarurumon': ['紫メタルガルルモン'],
  'green-herculeskabuterimon': ['緑ヘラクルカブテリモン', 'Green HerakleKabuterimon'],
  'red-wargreymon': ['赤ウォーグレイモン'],
  'red-ragnaloardmon-control': ['赤ラグナロードモンコントロール'],
  'white-omnimon-alter-s': ['白オメガモンAS'],
  'green-megagargomon': ['緑セントガルゴモン'],
  'blue-omnimon': ['Blue Omnimon Ladder'],
  'green-ceresmon': ['Green Ceresmon Digisorption'],
  'black-d-brigade': ['D-Brigade Commandramon Rush'],
  'blue-ulforceveedramon': ['UlforceVeedramon Blue Aggro'],
  'purple-anubismon': ['Purple Anubismon Trash'],
  'purple-lilithmon': ['Option-Heavy Purple Lilithmon'],
  'purple-devimon': ['Devimon'], 'black-red-ragnaloardmon': ['RagnaLoardmon']
};
const slug = value => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const alias = new Map(Object.entries(aliases).flatMap(([id, names]) => [id, ...names].map(n => [n.toLowerCase(), id])));
function deckKey(name) {
  const label = name.trim().replace(/デッキ(?:相性)?$/, '');
  const known = alias.get(label.toLowerCase());
  if (known) return known;
  const key = slug(label);
  return /^[A-Za-z0-9 /&()+:.-]+$/.test(label) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(key) && key.length <= 90 ? key : null;
}
const letters = value => ({ S: 1, A: 2, B: 3, C: 4, D: 5 })[value];

export function readObservations(id, $, knownKeys = []) {
  const rows = {};
  function add(name, value) {
    const key = deckKey(name);
    if (key && Number.isInteger(value)) rows[key] = Math.min(rows[key] ?? Infinity, value);
  }
  function readTable(header, visit) {
    $('table').each((_, table) => {
      if ($(table).find('tr').first().children().first().text().trim() !== header) return;
      $(table).find('tr').slice(1).each((_, tr) => {
        const cells = $(tr).children('td').map((_, td) => $(td).text().trim()).get();
        if (cells.length >= 2) visit(cells);
      });
    });
  }
  switch (id) {
    case 'lines':
      $('section.alysion-tier').each((_, section) => {
        const title = $(section).find('h2').text().trim();
        const tier = /^Tier ([1-3])$/.exec(title)?.[1] ?? (title === 'Rogue' ? 4 : null);
        if (tier) $(section).find('.alysion-deck-tile-name').each((_, n) => add($(n).text(), Number(tier)));
      });
      break;
    case 'game8':
      $('h3').each((_, h) => {
        const tier = $(h).text().trim().match(/^Tier\s*([1-3])(?:\D|$)/i)?.[1];
        if (tier) $(h).next('table').find('a').each((_, a) => add($(a).find('img').attr('alt') || $(a).text(), Number(tier)));
      });
      break;
    case 'gamerch':
      $('table').each((_, t) => {
        const tier = $(t).parent().prev().text().trim().match(/^Tier([0-3])（/)?.[1];
        if (tier !== undefined) $(t).find('tr:has(td)').each((_, tr) => add($(tr).children().first().text(), Number(tier)));
      });
      break;
    case 'simbozz':
      $('h4').each((_, h) => {
        const value = letters($(h).text().trim().match(/^TIER ([SABCD])$/)?.[1]);
        $(h).parent().find('a[href*="/digimon-alysion/decks/"]').each((_, a) => add($(a).children('span').first().text(), value));
      });
      break;
    case 'stash':
      $('a[data-tier] .axd-name').each((_, n) => add($(n).text(), letters($(n).closest('a').attr('data-tier'))));
      break;
    case 'gachago':
      $('.tier-list .tier').each((_, t) => {
        const value = letters($(t).find('.tier-label').text().trim().match(/^([SABCD]) Tier$/)?.[1]);
        $(t).find('.character-label').each((_, n) => add($(n).text(), value));
      });
      break;
    case 'hub':
      readTable('Tier', ([rank, name]) => {
        if (!/^(SD|EN|ST)-\d/.test(name)) add(name, letters(rank.match(/^Tier ([SABCD])$/)?.[1]));
      });
      break;
    case 'simulation':
      readTable('Tier', ([rank, name]) => add(name, letters(rank)));
      break;
    case 'alysioncards':
      $('h2,h3').each((_, n) => {
        const m = $(n).text().trim().match(/^([1-8])(?:st|nd|rd|th) Place:\s*(.+?) by /i);
        if (m) add(m[2], Number(m[1]));
      });
      break;
    case 'nexus': {
      const seen = new Set();
      const families = new Set([...Object.keys(aliases), ...knownKeys,
        ...$('a.cn-chip[href*="/deck-guide/"]').toArray().map(n => deckKey($(n).text()))]);
      for (const n of $('script[type="application/ld+json"]').toArray()) {
        const list = JSON.parse($(n).text());
        if (list['@type'] !== 'ItemList' || !Array.isArray(list.itemListElement)) continue;
        for (const item of list.itemListElement) {
          const name = item.name?.match(/^Master\s*·\s*(.+?) by /i)?.[1];
          if (!name || /partial list/i.test(name) || !/^https:\/\/cardnexus\.app\/ko\/digimon\/decks\/[\w-]+$/.test(item.url) || seen.has(item.url)) continue;
          seen.add(item.url);
          const key = deckKey(name.split(/\s["“(]/)[0]);
          // Count named archetypes; player-specific titles and multi-engine variants can be ambiguous.
          if (families.has(key)) rows[key] = (rows[key] ?? 0) + 1;
        }
      }
      break;
    }
  }
  if (!Object.keys(rows).length) throw new Error(`${metaSources.find(s => s.id === id)?.name} 자료 형식을 확인할 수 없습니다.`);
  return rows;
}
