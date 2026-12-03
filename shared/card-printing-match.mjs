import { canonicalCardId } from './card-data.mjs';
import { gameArtDistance, listArtHashes, unpackGameArtHash } from './game-art-hash.mjs';
import printings from '../data/game-card-display/printings.json' with { type: 'json' };
import hashes from '../data/game-card-display/printing-hashes.json' with { type: 'json' };
import features from '../data/game-card-display/printing-features.json' with { type: 'json' };
import { cardFaceBox } from './grid-vision.mjs';
import { ART_COLUMNS, ART_ROWS, printingFeatures } from './printing-features.mjs';
import { compareWithoutGlare } from './art-matching.mjs';

const artBytes = ART_COLUMNS * ART_ROWS * 3;
const catalog = new Map(Object.entries(printings).map(([id, entries]) => [id, entries.map(entry => {
  const bytes = features[entry.id] && Uint8Array.from(atob(features[entry.id]), c => c.charCodeAt(0));
  return { ...entry, cardId: id, hash: hashes[entry.id] && unpackGameArtHash(hashes[entry.id]),
    art: bytes?.subarray(0, artBytes), border: bytes?.subarray(artBytes) };
})]));
const allPrints = [...catalog.values()].flat().filter(entry => entry.hash);

export function observePrinting(frame, x, y) {
  const box = cardFaceBox(frame, x, y);
  const art = listArtHashes(frame, x, y, box);
  const samples = box && printingFeatures(frame.rgb, frame.width, box, frame.rect.y, frame.rect.y + frame.rect.height);
  return { art, samples };
}

function rankedPrints(entries, view) {
  return entries.map(entry => ({ entry,
    distance: Math.min(...view.art.map(hash => gameArtDistance(hash, entry.hash))) }))
    .sort((a, b) => a.distance - b.distance);
}

function matchesIlluminatedArt(view, candidate) {
  if (!view.samples || !candidate.entry.art || candidate.distance > 112) return false;
  const fit = compareWithoutGlare(view.samples.art, candidate.entry.art, ART_COLUMNS, ART_ROWS);
  return fit && fit.raw <= 36 && fit.correlation >= .78;
}

// Compare different card numbers for identity. Equal art on base and shine
// contributes a single identity and must not suppress it as its own runner-up.
export function matchGameArt(view) {
  if (!view.art.length) return null;
  const ranked = rankedPrints(allPrints, view);
  const first = ranked[0], other = ranked.find(row => row.entry.cardId !== first.entry.cardId);
  if (!other || other.distance - first.distance < 22) return null;
  if (first.distance > 77 && !matchesIlluminatedArt(view, first)) return null;
  return { id: first.entry.cardId, rarity: first.entry.rarity };
}

function borderDistance(a, b) {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += Math.abs(a[k] - b[k]);
  return sum / a.length;
}

function inspectPrinting(entries, view) {
  const ranked = rankedPrints(entries, view);
  const first = ranked[0];
  if (first.distance > 65 && !matchesIlluminatedArt(view, first)) return null;
  const similar = ranked.filter(row => row.distance - first.distance < 24
    || gameArtDistance(first.entry.hash, row.entry.hash) < 40).map(row => row.entry);
  if (similar.length === 1) return { printing: first.entry.id, similar, view };
  let printing = null;
  if (view.samples && similar.every(entry => entry.border)) {
    const borders = similar.map(entry => ({ id: entry.id, score: borderDistance(view.samples.border, entry.border) }))
      .sort((a, b) => a.score - b.score);
    if (borders[0].score <= 32 && borders[1].score - borders[0].score >= 18) printing = borders[0].id;
  }
  return { printing, similar, view };
}

// The side samples are registered to the same face in each original exposure.
// Require movement on both sides to reject a single badge, corner or stray edge.
function movingBorder(a, b) {
  const sideBytes = a.length / 2;
  for (const start of [0, sideBytes]) {
    let changed = 0;
    for (let k = start; k < start + sideBytes; k += 3) {
      if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 105) changed++;
    }
    if (changed < 5) return false;
  }
  return true;
}

export function resolveCardPrinting(id, views) {
  const entries = catalog.get(canonicalCardId(id));
  if (!entries || entries.some(entry => !entry.hash)) return null;
  const results = views.filter(view => view.art.length).map(view => inspectPrinting(entries, view)).filter(Boolean);
  const decisions = new Set(results.map(result => result.printing).filter(Boolean));
  if (decisions.size > 1) return null;
  if (decisions.size) return [...decisions][0];
  // Motion alone cannot distinguish several animated finishes or prove a base print.
  for (const [i, a] of results.entries()) {
    if (!a.view.samples || a.similar.length !== 2 || !a.similar.some(entry => entry.kind === 'base')) continue;
    const animated = a.similar.filter(entry => entry.surface);
    if (animated.length !== 1) continue;
    for (const b of results.slice(i + 1)) {
      if (b.view.samples && b.similar.length === a.similar.length
          && a.similar.every(entry => b.similar.includes(entry))
          && movingBorder(a.view.samples.border, b.view.samples.border)) return animated[0].id;
    }
  }
  return null;
}

/** @param {{file: string, offset: number}[]} captureFrames */
export async function identifySavedPrintings(items, id, readFrame, captureFrames = []) {
  const key = canonicalCardId(id);
  if (!Object.hasOwn(printings, key)) return {};
  const frames = new Map();
  const positions = new Map(captureFrames.map((pose, i) => [pose.file, i]));
  async function load(file) {
    if (!/^list\/\d{4,}\.png$/.test(file)) return null;
    if (!frames.has(file)) {
      if (frames.size >= 4) frames.delete(frames.keys().next().value);
      frames.set(file, await readFrame(file).catch(() => null));
    }
    return frames.get(file);
  }
  const found = {};
  for (const item of items) {
    if (item.printingId !== undefined || item.excluded || item.reason || canonicalCardId(item.id || '') !== key
        || !Number.isInteger(item.quantity) || item.quantity <= 0 || !/^list\/\d{4,}\.png$/.test(item.list || '')
        || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    const frame = await load(item.list);
    if (!frame) continue;
    const x = item.x * frame.width, y = item.y * frame.height;
    const views = [observePrinting(frame, x, y)];
    const i = positions.get(item.list);
    if (i !== undefined) {
      for (const pose of [captureFrames[i - 1], captureFrames[i + 1]]) {
        if (!pose) continue;
        const yy = y + captureFrames[i].offset - pose.offset;
        if (!(yy >= frame.rect.y && yy < frame.rect.y + frame.rect.height)) continue;
        const next = await load(pose.file);
        if (next?.width !== frame.width || next.height !== frame.height) continue;
        const view = observePrinting(next, x, yy);
        if (matchGameArt(view)?.id === key) views.push(view);
      }
    }
    const printingId = resolveCardPrinting(key, views);
    if (printingId) found[item.index] = printingId;
  }
  return found;
}
