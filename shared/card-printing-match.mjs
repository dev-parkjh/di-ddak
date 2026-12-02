import { canonicalCardId } from './card-data.mjs';
import { gameArtDistance, listArtHashes, unpackGameArtHash } from './game-art-hash.mjs';
import printings from '../data/game-card-display/printings.json' with { type: 'json' };
import hashes from '../data/game-card-display/printing-hashes.json' with { type: 'json' };

const reference = new Map();
export function matchCardPrinting(id, frame, x, y, art = listArtHashes(frame, x, y)) {
  const key = canonicalCardId(id);
  if (!Object.hasOwn(printings, key) || !art.length) return null;
  if (!reference.has(key)) {
    reference.set(key, printings[key].map(entry => ({
      id: entry.id, hash: hashes[entry.id] && unpackGameArtHash(hashes[entry.id])
    })));
  }
  const entries = reference.get(key);
  if (entries.some(entry => !entry.hash)) return null;
  const [best, second] = entries.map(entry => ({
    ...entry, distance: Math.min(...art.map(hash => gameArtDistance(hash, entry.hash)))
  })).sort((a, b) => a.distance - b.distance);
  // A foil effect can change an image's score slightly. Require distinct reference
  // art as well as a visible margin to avoid guessing between near-identical prints.
  return best && best.distance <= 65 && (!second || (second.distance - best.distance >= 24
    && entries.every(other => other.id === best.id || gameArtDistance(other.hash, best.hash) >= 40))) ? best.id : null;
}

export async function identifySavedPrintings(items, id, readFrame) {
  const key = canonicalCardId(id);
  if (!Object.hasOwn(printings, key)) return {};
  const frames = new Map();
  const found = {};
  for (const item of items) {
    if (item.printingId !== undefined || item.excluded || item.reason || canonicalCardId(item.id || '') !== key
        || !Number.isInteger(item.quantity) || item.quantity <= 0 || !/^list\/\d{4,}\.png$/.test(item.list || '')
        || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    if (!frames.has(item.list)) frames.set(item.list, await readFrame(item.list).catch(() => null));
    const frame = frames.get(item.list);
    if (!frame) continue;
    const printingId = matchCardPrinting(key, frame, item.x * frame.width, item.y * frame.height);
    if (printingId) found[item.index] = printingId;
  }
  return found;
}
