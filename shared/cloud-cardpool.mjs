import { parseScanSnapshot } from './scan-snapshot.mjs';

export const emptyRevision = 'empty';

export function deviceCollectionSummary(scan) {
  if (!scan) return undefined;
  const owned = (scan.cards ?? []).filter(card => card.quantity > 0).length;
  const scanned = scan.items?.length ?? 0;
  return owned || scanned ? { owned, scanned } : undefined;
}

export function backupPayload(scan) {
  if (!scan) return 'null';
  const { items, manualQuantities, cards, warning, captureFrames, stitched, ...collection } = parseScanSnapshot(scan, []);
  const entries = Object.entries(manualQuantities ?? {}).sort(([first], [second]) => first.localeCompare(second, 'en'));
  return JSON.stringify({ ...collection,
    items: items.map(({ detail, list, x, y, ...item }) => item),
    ...(entries.length ? { manualQuantities: Object.fromEntries(entries) } : {})
  });
}

export async function backupRevision(payload) {
  if (payload === 'null') return emptyRevision;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

export function restoreBackup(payload, local, parse) {
  const value = JSON.parse(payload);
  if (value === null) return null;
  const scan = parse(value);
  if (local?.id !== scan.id) return scan;
  const evidence = new Map(local.items.map(({ index, detail, list, x, y }) => [index, { detail, list, x, y }]));
  return { ...scan, stitched: local.stitched, captureFrames: local.captureFrames, mosaicLayoutVersion: local.mosaicLayoutVersion,
    items: scan.items.map(item => ({ ...item, ...evidence.get(item.index) })) };
}

export function syncDirection(local, remote, base) {
  if (local === remote) return 'acknowledge';
  if (local === (base ?? emptyRevision)) return 'download';
  if (remote === base || (base === undefined && remote === emptyRevision)) return 'upload';
  return 'conflict';
}
