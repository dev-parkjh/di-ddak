import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { compareRecipe, readGame8Tiers, readMasterCounts } from '../../functions/tier-feed.mjs';
import { parseTierSnapshot } from '../../functions/tier-schema.mjs';
import { makePlans } from '../../electron/deck-plan.mjs';
import { withMasterDecks } from '../../shared/master-decks.mjs';

const bundled = JSON.parse(await readFile(new URL('../../data/decks.json', import.meta.url)));
const cards = Array.from({ length: 13 }, (_, i) => ({
  id: 'BD1-' + String(i + 1).padStart(3, '0'), count: i === 12 ? 2 : 4
}));

test('Game8 compares guide identity, canonical card numbers and copy counts', () => {
  const ranks = readGame8Tiers(load('<h3>Tier2・環境上位デッキ</h3><table><tr><td><a href="/digimonalysion/1234">同名</a></td></tr></table>'));
  assert.equal(ranks.get('https://game8.jp/digimonalysion/1234'), 2);
  const recipe = load('<h3>デッキレシピ</h3><table><tr>' + cards.map(({ id, count }) =>
    `<td><img alt="${id.replace('BD1-0', 'BD01-')} Example">×${count}</td>`).join('') + '</tr></table>');
  assert.equal(compareRecipe(recipe, cards), 'match');
  assert.equal(compareRecipe(recipe, cards.map(c => c.id === 'BD1-013' ? { ...c, count: 3 } : c)), 'different');
  assert.equal(compareRecipe(load('<table></table>'), cards), null);
});

test('Card Nexus verifies displayed totals including unlinked promo cards', () => {
  const tiles = cards.map(({ id, count }, i) => i === 12
    ? `<span class="cn-dl-tile"><b class="cn-dl-badge">${count}</b><span class="cn-dl-cap">Promo P-004</span></span>`
    : `<a class="cn-dl-tile" href="/digimon/cards/${id}"><b class="cn-dl-badge">${count}</b></a>`).join('');
  const page = count => load(`<div data-view="lista"><span class="cn-muted">50 + ${count} eggs</span>${tiles}</div>`);
  assert.equal(readMasterCounts(page(0))['P-004'], 2);
  assert.equal(readMasterCounts(page(1)), null);
});

test('saved feed round-trips evidence and only restores valid complete recipes and known link fields', () => {
  const snapshot = parseTierSnapshot(JSON.stringify(bundled));
  assert.deepEqual(parseTierSnapshot(JSON.stringify(snapshot)), snapshot);
  const deck = { ...snapshot.decks[0], masterUrl: 'https://example.com' };
  const parse = d => parseTierSnapshot(JSON.stringify({ ...snapshot, decks: [d] }));
  assert.equal(parse(deck).decks[0].masterUrl, undefined);
  assert.throws(() => parse({ ...deck, guide: 'https://example.com' }));
  assert.throws(() => parse({ ...deck, cards: deck.cards.slice(0, 1) }));
  assert.throws(() => parse({ ...deck, cards: [...deck.cards, deck.cards[0]] }));
  const oldDecks = bundled.decks.map(({ masterCounts, recipeCheck, game8Tier, ...d }) => d);
  assert.ok(withMasterDecks({ ...bundled, decks: oldDecks }).decks.some(d => d.masterUrl));
});

test('substitutes score original role and trait coverage, preserve core slots and respect available copies', () => {
  const card = (id, roles, traits) => ({ id, name: id, type: 'Digimon', colors: ['Red'], level: 4, roles, traits });
  const entries = [card('BT1-001', ['draw', 'rush'], ['Virus', 'Dragon']), card('BT1-002', ['rush'], ['Dragon']),
    card('BT1-003', ['rush', 'draw'], ['Virus', 'Dragon']), card('BT1-004', [], []), card('BT1-005', [], [])];
  const deck = { id: 'red-rubeusdramon', colors: ['Red'], core: ['BT1-005'],
    cards: [ {id: entries[0].id, count: 4}, {id: entries[2].id, count: 2}, {id: entries[4].id, count: 2} ],
    masterCounts: { 'BT1-002': 3 } };
  const [plan] = makePlans({ structures: {}, cards: Object.fromEntries(entries.map(c => [c.id, c])), decks: [deck] },
    [], entries.slice(1, 4).map(c => ({ id: c.id, quantity: 8 })), '');
  assert.deepEqual(plan.lines[0].substitutes.map(s => [s.card.id, s.count, s.efficiency]), [
    ['BT1-003', 2, 100], ['BT1-002', 2, 80]
  ]);
  assert.match(plan.lines[0].substitutes[1].basis.join(' '), /마스터 덱에 3장/);
  assert.deepEqual(plan.lines[2].substitutes, []);
});

test('repeated guides and event coverage each contribute only one group', async () => {
  const { combinedStandings } = await import('../../functions/tier-consensus.mjs');
  const id = 'blue-green-aggro';
  const vote = n => ({ [id]: n });
  const [row] = combinedStandings({ lines: vote(1), game8: vote(1), gachago: vote(1),
    alysioncards: vote(4), hub: vote(1), stash: vote(4) });
  assert.equal(row.groups, 3);
  assert.equal(row.score, 2);
  assert.equal(row.tier, 2);
  assert.equal(combinedStandings({ lines: vote(1), game8: vote(1) })[0].tier, null);
  const board = combinedStandings({ gamerch: { 'green-ceresmon': 0 }, simbozz: { 'green-ceresmon': 2 } });
  assert.equal(board[0].tier, 2);
});

test('Korean Card Nexus counts unique Master URLs; simulations and master counts have limited weight', async () => {
  const { readObservations } = await import('../../functions/tier-sources.mjs');
  const { combinedStandings } = await import('../../functions/tier-consensus.mjs');
  const url = 'https://cardnexus.app/ko/digimon/decks/';
  const deck = { name: 'Master · Yellow WarGreymon by player', url: url + 'x-a' };
  const list = { '@type': 'ItemList', itemListElement: [deck, deck, { ...deck, name: 'Diamond · Yellow WarGreymon by b', url: url + 'x-b' },
    { ...deck, name: 'Master · Red WarGreymon by c', url: url + 'x-c' }] };
  const $ = load('<script type="application/ld+json">' + JSON.stringify(list) + '</script>');
  assert.deepEqual(readObservations('nexus', $), { 'yellow-wargreymon': 1, 'red-wargreymon': 1 });
  const nexus = { 'yellow-wargreymon': 12, 'red-wargreymon': 3, 'green-nidhoggmon': 3, 'blue-omnimon': 1 };
  const result = combinedStandings({ nexus, simulation: { 'yellow-wargreymon': 3 }, stash: { 'yellow-wargreymon': 4 } });
  const top = result.find(r => r.id === 'yellow-wargreymon');
  assert.equal(top.score, 3);
  assert.equal(top.groups, 3);
  assert.equal(result.find(r => r.id === 'blue-omnimon').tier, null);
});

test('rejects invalid reports and accepts the previous bundled format', () => {
  const before = parseTierSnapshot(JSON.stringify(bundled));
  assert.throws(() => parseTierSnapshot(JSON.stringify({ ...before, reports: { external: { 'blue-omnimon': 1 } } })));
  assert.throws(() => parseTierSnapshot(JSON.stringify({ ...before, reports: { lines: { 'blue-omnimon': -1 } } })));
  const legacy = parseTierSnapshot(JSON.stringify({ ...before, reports: undefined, recipeFetchedAt: undefined }));
  assert.equal(legacy.reports, undefined);
});
