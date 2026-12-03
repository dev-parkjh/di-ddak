import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { googleDesktopLogin } from '../../electron/google-login.mjs';
import { latestRun, newRun, resetRuns, writeJson } from '../../electron/storage.mjs';
import { backupPayload, backupRevision, deviceCollectionSummary, emptyRevision, restoreBackup, syncDirection } from '../../shared/cloud-cardpool.mjs';
import { createDesktopLogin, desktopLoginCallback, parseDesktopLogin, sealGoogleCredential } from '../../shared/google-desktop-link.mjs';
import { parseScanSnapshot } from '../../shared/scan-snapshot.mjs';

const scan = {
  id: 'remote-scan', createdAt: '2026-01-01T00:00:00.000Z', mode: 'device', pages: 2, captureComplete: true,
  items: [
    { index: 1, id: 'BT4-001', quantity: 3, printingId: null, reviewed: true, list: 'list/0001.png', x: 0.2, y: 0.3 },
    { index: 2, id: 'BT4-002', quantity: 1, excluded: true, detail: 'detail/0002.png' },
    { index: 3, quantity: null, analyzed: false, reason: '카드 번호 확인 필요' }
  ],
  manualQuantities: { 'BT4-003': 2, 'BT4-004': 0 },
  captureFrames: [{ file: 'list/0001.png', offset: 0 }], stitched: 'collection.png'
};
const parse = value => parseScanSnapshot(value, []);

test('backup restores reviewed items, quantities and exclusions without device capture paths', async () => {
  const payload = backupPayload(scan);
  const restored = restoreBackup(payload, null, parse);
  assert.deepEqual(restored.cards.map(({ id, quantity }) => [id, quantity]), [['BT4-001', 3], ['BT4-003', 2]]);
  assert.deepEqual(restored.manualQuantities, scan.manualQuantities);
  assert.equal(restored.items[0].printingId, null);
  assert.equal(restored.items[0].reviewed, true);
  assert.equal(restored.items[1].excluded, true);
  assert.equal(restored.items[2].reason, scan.items[2].reason);
  assert.equal(restored.captureFrames, undefined);
  assert.equal(restored.items[0].list, undefined);
  assert.equal(backupPayload(restored), payload);
  const sameScan = restoreBackup(payload, scan, parse);
  assert.equal(sameScan.items[0].list, scan.items[0].list);
  assert.equal(backupPayload(sameScan), payload);
  assert.match(await backupRevision(payload), /^[a-f0-9]{64}$/);
});

test('device copy is offered only for saved holdings or scan items', () => {
  const manual = quantities => parse({ ...scan, mode: 'manual', items: [], manualQuantities: quantities });
  assert.equal(deviceCollectionSummary(null), undefined);
  assert.equal(deviceCollectionSummary(manual({})), undefined);
  assert.equal(deviceCollectionSummary(manual({ 'BT4-001': 0 })), undefined);
  assert.deepEqual(deviceCollectionSummary(manual({ 'BT4-001': 2 })), { owned: 1, scanned: 0 });
  assert.deepEqual(deviceCollectionSummary(parse(scan)), { owned: 2, scanned: 3 });
  assert.deepEqual(deviceCollectionSummary(parse({ ...scan, items: [scan.items[2]], manualQuantities: {} })), { owned: 0, scanned: 1 });
});

test('sync uploads or restores one-sided changes and stops on competing changes', () => {
  assert.equal(syncDirection(emptyRevision, 'remote', undefined), 'download');
  assert.equal(syncDirection('existing-device', emptyRevision, undefined), 'upload');
  assert.equal(syncDirection('same', 'same', 'older'), 'acknowledge');
  assert.equal(syncDirection('edit', 'same', 'same'), 'upload');
  assert.equal(syncDirection('same', 'edit', 'same'), 'download');
  assert.equal(syncDirection('local-edit', 'remote-edit', 'same'), 'conflict');
  assert.equal(syncDirection(emptyRevision, 'same', 'same'), 'upload');
  assert.equal(syncDirection('same', emptyRevision, 'same'), 'download');
  assert.equal(syncDirection('local-edit', emptyRevision, 'same'), 'conflict');
  assert.equal(restoreBackup(backupPayload(null), scan, parse), null);
});

test('a desktop restore keeps its account snapshot ID across reload and reset', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'diddak-cloud-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const session = await newRun(directory, scan.mode);
  const backup = restoreBackup(backupPayload(scan), null, parse);
  await writeJson(join(session.folder, 'manifest.json'), { ...backup, backupId: scan.id });
  const restored = await latestRun(directory);
  assert.equal(restored.id, scan.id);
  assert.equal(restored.storageId, session.id);
  assert.equal(await latestRun(directory, { completeDevice: true }), null);
  await resetRuns(directory, restored.storageId);
  assert.equal(await latestRun(directory), null);
});

test('desktop login uses its web origin and accepts only the matching encrypted credential', async () => {
  const page = 'https://example.test/di-ddak/';
  const credential = { idToken: 'test-id-token' };
  const openBrowser = async url => {
    const request = new URL(url);
    const login = parseDesktopLogin(request.hash);
    request.hash = '';
    assert.equal(request.href, page);
    assert.ok(login);
    const callback = desktopLoginCallback(login);
    assert.equal(callback.hostname, '127.0.0.1');
    const other = createDesktopLogin(login.port);
    const unknown = await fetch(desktopLoginCallback(other));
    assert.equal(unknown.status, 404);
    const html = await fetch(callback);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    assert.match(await html.text(), /history\.replaceState/);

    const send = async (body, origin = callback.origin) => {
      const response = await fetch(callback, { method: 'POST', headers: { origin, 'content-type': 'application/octet-stream' }, body });
      await response.text();
      return response.status;
    };
    const sealed = await sealGoogleCredential(login, credential);
    assert.ok(!sealed.includes(credential.idToken));
    assert.equal(await send(sealed, page), 403);
    assert.equal(await send(await sealGoogleCredential(other, credential)), 400);
    assert.equal(await send(sealed), 200);
  };
  const cancellation = new AbortController();
  let callback;
  const result = await googleDesktopLogin(page, url => {
    callback = openBrowser(url);
    return callback;
  }, cancellation.signal);
  await callback;
  assert.deepEqual(result, credential);
});
