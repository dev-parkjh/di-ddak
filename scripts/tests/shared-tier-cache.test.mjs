import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SharedTierCache } from '../../functions/shared-cache.mjs';
import { parseTierSnapshot } from '../../functions/tier-schema.mjs';

const feed = parseTierSnapshot(await readFile(new URL('../../data/decks.json', import.meta.url), 'utf8'));
const hour = 3_600_000;
const backoff = 300_000;

function fixture() {
  const rows = new Map();
  const storage = {
    async get(key) {
      return Array.isArray(key) ? new Map(key.map(k => [k, rows.get(k)])) : rows.get(key);
    },
    async put(key, value) {
      if (typeof key === 'string') rows.set(key, value);
      else for (const [k, v] of Object.entries(key)) rows.set(k, v);
    }
  };
  const state = { now: Date.UTC(2026, 0, 1), calls: 0, collect: () => feed };
  state.open = (bundled = null) => new SharedTierCache(storage, async () => {
    state.calls++;
    return state.collect();
  }, () => state.now, bundled);
  return state;
}

test('concurrent refreshes publish one snapshot, using the server completion time for the one-hour boundary', async () => {
  const s = fixture();
  const cache = s.open();
  assert.deepEqual(await cache.read(), { status: 'empty' });
  const { promise, resolve } = Promise.withResolvers();
  const started = Promise.withResolvers();
  s.collect = () => { started.resolve(); return promise; };
  const clients = Array.from({ length: 100 }, () => cache.refresh());
  await started.promise;
  assert.equal(s.calls, 1);
  assert.deepEqual(await cache.read(), { status: 'empty' });
  s.now += 2000;
  resolve(feed);
  const [first, ...rest] = await Promise.all(clients);
  assert.ok(rest.every(r => r.payload === first.payload));
  assert.equal(first.status, 'refreshed');
  assert.equal(JSON.parse(first.payload).fetchedAt, new Date(s.now).toISOString());
  s.now += hour - 1;
  const restarted = s.open();
  assert.deepEqual(await restarted.refresh(), { status: 'hit', payload: first.payload });
  assert.equal(s.calls, 1);
  s.now++;
  const next = Promise.withResolvers();
  s.collect = () => next.promise;
  const updating = restarted.refresh();
  assert.equal((await restarted.read()).payload, first.payload);
  next.resolve(feed);
  assert.equal((await updating).status, 'refreshed');
  assert.equal(s.calls, 2);
});

test('failed first crawl creates a persistent cooldown, then a healthy request can seed the cache', async () => {
  const s = fixture();
  s.collect = () => { throw new Error('source offline'); };
  const first = await s.open().refresh();
  assert.equal(first.retryAt, s.now + backoff);
  assert.equal(first.payload, undefined);
  s.now += backoff - 1;
  s.collect = () => feed;
  const restarted = s.open();
  assert.deepEqual(await restarted.refresh(), first);
  assert.equal(s.calls, 1);
  s.now++;
  assert.equal((await restarted.refresh()).status, 'refreshed');
});

test('refresh failure, malformed data, and loss of a previously checked source retain the last successful payload', async () => {
  const s = fixture();
  const cache = s.open();
  const first = await cache.refresh();
  s.now += hour;
  const partialReports = { ...feed.reports };
  delete partialReports.lines;
  for (const collect of [
    () => { throw new Error('network unavailable'); },
    () => ({ ...feed, decks: [] }),
    () => ({ ...feed, decks: [{}] }),
    () => ({ ...feed, reports: partialReports })
  ]) {
    s.collect = collect;
    const calls = s.calls;
    const result = await cache.refresh();
    assert.equal(result.status, 'stale');
    assert.equal(result.payload, first.payload);
    assert.equal(result.retryAt, s.now + backoff);
    assert.deepEqual(await s.open().refresh(), result);
    assert.deepEqual(await cache.read(), { status: 'hit', payload: first.payload });
    assert.equal(s.calls, calls + 1);
    s.now += backoff;
  }
  s.collect = () => feed;
  const next = await cache.refresh();
  assert.equal(next.status, 'refreshed');
  assert.notEqual(next.payload, first.payload);
});

test('enriches a deployed eight-source cache and keeps the actual check dates until each site recovers', async () => {
  const s = fixture();
  const { gamerch, stash, ...other } = feed.reports;
  const seed = { fetchedAt: new Date(s.now - hour).toISOString(), reports: { gamerch, stash } };
  s.collect = () => ({ ...feed, reports: other });
  const original = JSON.parse((await s.open().refresh()).payload);
  delete original.savedReportDates;
  const data = { last: { updatedAt: s.now, payload: JSON.stringify(original) } };
  const cache = new SharedTierCache({
    get: async key => Array.isArray(key) ? new Map(key.map(k => [k, data[k]])) : data[key],
    put: async (key, value) => typeof key === 'string' ? data[key] = value : Object.assign(data, key)
  }, () => { s.calls++; return s.collect(); }, () => s.now, seed);

  await cache.upgrade();
  const migrated = JSON.parse((await cache.read()).payload);
  assert.deepEqual(migrated.reports, feed.reports);
  assert.deepEqual(migrated.savedReportDates, { gamerch: seed.fetchedAt, stash: seed.fetchedAt });
  assert.equal(migrated.fetchedAt, original.fetchedAt);
  assert.equal((await cache.refresh()).status, 'hit');
  assert.equal(s.calls, 1);

  s.now += hour;
  const changed = { ...gamerch, 'yellow-wargreymon': 2 };
  s.collect = () => ({ ...feed, reports: { ...other, gamerch: changed } });
  const recovered = JSON.parse((await cache.refresh()).payload);
  assert.deepEqual(recovered.savedReportDates, { stash: seed.fetchedAt });
  s.now += hour;
  s.collect = () => ({ ...feed, reports: other });
  const blocked = parseTierSnapshot((await cache.refresh()).payload);
  assert.deepEqual(blocked.reports.gamerch, changed);
  assert.deepEqual(blocked.savedReportDates, { gamerch: recovered.fetchedAt, stash: seed.fetchedAt });
});
