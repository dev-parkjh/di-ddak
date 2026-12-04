import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCardReadings } from '../../electron/codex-scan.mjs';

const catalog = new Map([['BD1-008', { rarity: 'R' }]]);
const item = (index, fields = {}) => ({ index, quantity: null, analyzed: true, reason: '확인 필요', ...fields });
const read = (index, id = 'BD1-008', quantity = 3) => ({ index, id, quantity });

test('merge missing fields by capture index and preserve printing evidence', () => {
  const items = [item(2, { quantity: 2 }), item(5, { id: 'BD1-008', printingId: 'base' })];
  assert.equal(applyCardReadings(items, [read(5, null, 0), read(2, 'BD01-08', null)], catalog), 2);
  assert.deepEqual(items.map(({ id, quantity, reason }) => [id, quantity, reason]),
    [['BD1-008', 2, ''], ['BD1-008', 0, '']]);
  assert.equal(items[1].printingId, 'base');
});

test('keep unresolved, conflicting and manually handled cards intact', () => {
  for (const [entry, reading] of [
    [item(1), read(1, 'BT1-999')], [item(1), read(1, null)], [item(1), read(1, 'BD1-008', -1)],
    [item(1, { quantity: 2 }), read(1)], [item(1, { id: 'BD1-007' }), read(1)],
    [item(1, { id: 'BD1-008', quantity: 3 }), read(1, 'BD1-008', null)],
    [item(1, { reviewed: true }), read(1)], [item(1, { excluded: true }), read(1)],
    [item(1, { reason: '', id: 'BD1-008', quantity: 3 }), read(1)]
  ]) {
    const before = { ...entry };
    assert.equal(applyCardReadings([entry], [reading], catalog), 0);
    assert.deepEqual(entry, before);
  }
});

test('reject mismatched batch indexes before applying any readings', () => {
  const items = [item(1), item(2)];
  for (const rows of [[read(1), read(1)], [read(1), read(3)], [read(1)]]) {
    assert.throws(() => applyCardReadings(items, rows, catalog));
    assert.deepEqual(items, [item(1), item(2)]);
  }
});
