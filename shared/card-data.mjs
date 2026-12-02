export const CARD_ID = /^(?=[A-Z0-9-]*[A-Z])[A-Z]{1,4}\d{0,3}-\d{2,4}$/;
// Community deck lists sometimes use BD01-08 and SD01-02 for BD1-008 and SD1-02.
export function canonicalCardId(id) {
  const match = /^(BD|SD)(\d{1,3})-(\d{2,3})$/.exec(id);
  return match ? match[1] + Number(match[2]) + '-' + String(Number(match[3])).padStart(match[1] === 'BD' ? 3 : 2, '0') : id;
}
export const RARITIES = ['C', 'U', 'R', 'SR', 'SEC', 'P'];

export const META = 'https://digimon-lines.com/alysion';
export const CARDS = 'https://alysion.gg/cards/';
export const RELEASE = 'https://digimon-alysion.com/en/news/011.php';
export const CRAFT = 'https://game8.jp/digimonalysion/833673';
export const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White'];
const GAME_ASSETS = 'https://digimon-alysion.com/en/images/news/011/';

const featured = {
  'BD1-006': 'BD1-06', 'BD1-002': 'BD1-02', 'BD2-005': 'BD2-05', 'BD2-002': 'BD2-02',
  'BD3-007': 'BD3-07', 'BD3-003': 'BD3-03', 'BD4-006': 'BD4-06', 'BD4-003': 'BD4-03',
  'BT1-084': 'BT1-084', 'BT1-115': 'BT1-115', 'BT2-112': 'BT2-112', 'BT2-020': 'BT2-020',
  'BT3-031': 'BT3-031', 'BT3-112': 'BT3-112', 'BT4-113': 'BT4-113', 'BT4-011': 'BT4-011'
};
const PACKS = ['NEW EVOLUTION', 'ULTIMATE POWER', 'UNION IMPACT', 'GREAT LEGEND'];
export const FIXED = [
  ['ST-01', 'GAIA RED', 'starter-deck-red-st-01'],
  ['ST-02', 'COCYTUS BLUE', 'starter-deck-blue-st-02'],
  ['ST-03', "HEAVEN’S YELLOW", 'starter-deck-yellow-st-03'],
  ['ST-04', 'GIGA GREEN', 'starter-deck-green-st-04'],
  ['ST-05', 'MACHINE BLACK', 'starter-deck-black-st-05'],
  ['ST-06', 'VENOMOUS VIOLET', 'starter-deck-purple-st-06'],
  ['EN-01', 'GALLANTMON', 'entry-deck-gallantmon-en-01'],
  ['EN-02', 'BIYOMON', 'entry-deck-biyomon-en-02'],
  ['EN-03', 'ULFORCEVEEDRAMON', 'entry-deck-ulforceveedramon-en-03'],
  ['EN-04', 'IMPERIALDRAMON', 'entry-deck-imperialdramon-en-04'],
  ['EN-05', 'GOMAMON', 'entry-deck-gomamon-en-05'],
  ['EN-06', 'SHINEGREYMON', 'entry-deck-shinegreymon-en-06'],
  ['EN-07', 'PALMON', 'entry-deck-palmon-en-07'],
  ['EN-08', 'DEVIMON & MYOTISMON', 'entry-deck-devimon-myotismon-en-08'],
  ['EN-09', 'DIABOROMON', 'entry-deck-diaboromon-en-09']
];

export function cardImage(id, fallback) {
  if (Object.hasOwn(featured, id)) return { url: `${GAME_ASSETS}${featured[id]}.webp`, credit: '알리시온 공식 이미지' };
  if (/^(?:BT[1-4]-\d{3}|ST\d{1,2}-\d{2}|P-\d{3})$/.test(id)) {
    return { url: `https://world.digimoncard.com/images/cardlist/card/${id}.png`, credit: '반다이 공식 실물 카드' };
  }
  if (typeof fallback === 'string' && /^\/(?:game|images\/reveals)\/[\w-]+\.webp$/i.test(fallback)) {
    return { url: `https://alysion.gg${fallback}`, credit: 'Alysion GG 이미지' };
  }
  return null;
}

/** @type {Record<string, { id: string, name: string, kind: string, url: string, image: string | null, segment?: number, gems?: number }>} */
export const products = Object.fromEntries([
  ...PACKS.map((name, index) => {
    const id = `BD-0${index + 1}`;
    return [id, { id, name, kind: 'booster', image: `${GAME_ASSETS}img_02.webp`, segment: index,
      url: `https://digimon-alysion.com/en/gacha-rates-kr/${id.toLowerCase()}/` }];
  }),
  ['SEC', { id: 'SEC', name: 'SEC 디크립션 팩', kind: 'booster', image: null,
    url: 'https://digimon-alysion.com/en/gacha-rates-kr/guarantee/' }],
  ...FIXED.map(([id, name]) => [id, {
    id, name, kind: id.startsWith('ST-') ? 'starter' : 'entry',
    image: `${GAME_ASSETS}img_03.webp`, url: RELEASE, gems: 250
  }])
]);
