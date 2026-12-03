// Each family can contribute at most one vote for an archetype.
export const metaSources = [
  { id: 'lines', name: 'Digimon Lines', url: 'https://digimon-lines.com/alysion', family: 'guides', format: 'numeric' },
  { id: 'game8', name: 'Game8', url: 'https://game8.jp/digimonalysion/727884', family: 'guides', format: 'numeric' },
  { id: 'gachago', name: 'GachaGo', url: 'https://gachago.com/en/guides/digimon-alysion-tier-list', family: 'guides', format: 'letters' },
  { id: 'gamerch', name: 'Gamerch', url: 'https://gamerch.com/digimon-alysion/1036536', family: 'gamerch', format: 'zero' },
  { id: 'simbozz', name: 'Simbozz', url: 'https://simbozz.gg/news/digimon-alysion-tier-list-december-2026', family: 'simbozz', format: 'letters' },
  { id: 'stash', name: 'StashGG', url: 'https://stashgg.com/digimon-alysion/tier-list/', family: 'stash', format: 'letters' },
  { id: 'alysioncards', name: 'AlysionCards', url: 'https://alysioncards.com/guides/ldcc-1-top8', family: 'ldcc', format: 'place' },
  { id: 'hub', name: 'DigimonAlysion.com', url: 'https://digimonalysion.com/tier-list', family: 'ldcc', format: 'letters' },
  { id: 'simulation', name: 'DigimonAlysion.app', url: 'https://digimonalysion.app/tier-list', family: 'simulation', format: 'simulation' },
  { id: 'nexus', name: 'Card Nexus 한국어', url: 'https://cardnexus.app/ko/digimon/decks/', family: 'ranked', format: 'master' }
];
const letters = ['S', 'A', 'B', 'C', 'D'];

export function observationLabel(source, value) {
  switch (source.format) {
    case 'master': return `마스터 게시 덱 ${value}개`;
    case 'place': return `LDCC #1 (11/29) 최고 ${value}위`;
    case 'simulation': return `11/29 모의전 ${letters[value - 1]}`;
    case 'letters': return letters[value - 1];
    default: return source.id === 'lines' && value === 4 ? 'Rogue' : `Tier ${value}`;
  }
}

export function validateReports(reports) {
  if (reports === undefined) return undefined; // Snapshots from before the combined ranking.
  const invalid = () => { throw new Error('종합 티어 출처 자료의 형식이 바뀌었습니다.'); };
  if (!reports || Array.isArray(reports) || typeof reports !== 'object') invalid();
  /** @type {Record<string, Record<string, number>>} */
  const result = {};
  for (const [id, rows] of Object.entries(reports)) {
    const source = metaSources.find(s => s.id === id);
    if (!source || !rows || Array.isArray(rows) || typeof rows !== 'object') invalid();
    const entries = Object.entries(rows);
    if (!entries.length || entries.length > 300) invalid();
    const max = source.format === 'master' ? 10000 : source.format === 'place' ? 8 : 5;
    for (const [key, value] of entries) {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(key) || key.length > 90 || !Number.isInteger(value)
        || value < (source.format === 'zero' ? 0 : 1) || value > max) invalid();
    }
    result[id] = Object.fromEntries(entries);
  }
  return result;
}

export function combinedStandings(reports) {
  if (!reports) return [];
  const masterCounts = Object.values(reports.nexus ?? {});
  const ids = new Set(Object.values(reports).flatMap(rows => Object.keys(rows)));
  return [...ids].map(id => {
    const groups = new Map();
    const observations = [];
    let masters = 0;
    for (const source of metaSources) {
      const value = reports[source.id]?.[id];
      if (value === undefined) continue;
      observations.push({ source: source.id, value });
      let tier = Math.max(1, value);
      if (source.format === 'place') tier = value <= 4 ? 1 : 2;
      if (source.format === 'master') {
        masters = value;
        if (masterCounts.length < 4) continue;
        const ahead = masterCounts.filter(count => count > value).length / masterCounts.length;
        tier = ahead < 0.25 ? 1 : ahead < 0.5 ? 2 : 3;
      }
      const votes = groups.get(source.family) ?? [];
      votes.push(tier);
      groups.set(source.family, votes);
    }
    let sum = 0, weight = 0;
    for (const [family, votes] of groups) {
      const w = family === 'simulation' || family === 'ranked' ? 0.5 : 1;
      sum += w * votes.reduce((a, b) => a + b, 0) / votes.length;
      weight += w;
    }
    const score = weight ? sum / weight : null;
    const hasGuideOrEvent = [...groups.keys()].some(f => f !== 'ranked' && f !== 'simulation');
    return { id, score, groups: groups.size, tier: groups.size >= 2 && hasGuideOrEvent ? Math.round(score) : null, observations, masters };
  }).sort((a, b) => Number(a.tier === null) - Number(b.tier === null)
    || (a.score ?? Infinity) - (b.score ?? Infinity) || b.groups - a.groups || b.masters - a.masters || a.id.localeCompare(b.id));
}
