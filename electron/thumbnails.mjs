import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { CARD_ID } from './catalog.mjs';
import { run } from './process.mjs';
import { compareWithoutGlare, findCatalogArt, findFoilArt } from './catalog-art.mjs';
import { isInOrder } from './card-order.mjs';
import { matchCardPrinting } from '../shared/card-printing-match.mjs';
import { CARD_CROP_BOTTOM, CARD_CROP_TOP, columnBounds, gridFrame, gridGeometry, measureColumns } from './vision.mjs';

const ART_BYTES = 18 * 22 * 3;
const SIGNATURE_BYTES = ART_BYTES + 24 * 8 * 3;
const CACHE_LIMIT = 1800;
const CACHE_VERSION = 1;
const ART_SAMPLES = [67, 150, 244, 337, 416, 512, 601, 684, 805, 936, 1024, 1130];

export async function listPixels(frame) {
  const rgb = await sharp(frame.png).removeAlpha().raw().toBuffer();
  return { ...frame, rgb, columns: measureColumns({ rgb, width: frame.width, rect: frame.rect }) };
}

function pixelBox(frame, x, y, ratios) {
  const p = frame.rect.width / 8;
  const [left, top, width, height] = ratios.map((value) => Math.round(value * p));
  const box = { left: Math.round(x) + left, top: Math.round(y) + top, width, height };
  if (box.left < 0 || box.left + width > frame.width || box.top < frame.rect.y
      || box.top + height > frame.rect.y + frame.rect.height) return null;
  return box;
}

function sample(frame, box, columns, rows, signature, offset) {
  for (let row = 0; row < rows; row++) {
    const y = box.top + (row + 0.5) * box.height / rows;
    for (let col = 0; col < columns; col++) {
      const x = box.left + (col + 0.5) * box.width / columns;
      const i = (Math.floor(y) * frame.width + Math.floor(x)) * 3;
      const next = i + frame.width * 3;
      for (let channel = 0; channel < 3; channel++) {
        signature[offset++] = (frame.rgb[i + channel] + frame.rgb[i + 3 + channel]
          + frame.rgb[next + channel] + frame.rgb[next + 3 + channel]) / 4;
      }
    }
  }
}

function fingerprint(frame, x, y) {
  const art = pixelBox(frame, x, y, [-0.32, -0.46, 0.65, 0.73]);
  const label = pixelBox(frame, x, y, [-0.31, 0.30, 0.72, 0.15]);
  if (!art || !label) return null;
  const bytes = Buffer.alloc(SIGNATURE_BYTES);
  sample(frame, art, 18, 22, bytes, 0);
  sample(frame, label, 24, 8, bytes, ART_BYTES);
  return bytes;
}

export function referenceIndex(saved) {
  if (saved?.version !== CACHE_VERSION || !Array.isArray(saved.entries)) return [];
  return saved.entries.slice(0, CACHE_LIMIT).flatMap((entry) => {
    if (!entry || !CARD_ID.test(entry.id) || typeof entry.signature !== 'string') return [];
    const bytes = Buffer.from(entry.signature, 'base64');
    return bytes.length === SIGNATURE_BYTES ? [{ id: entry.id, rarity: entry.rarity, bytes }] : [];
  });
}

export function saveReferences(references) {
  return {
    version: CACHE_VERSION,
    entries: references.map(({ id, rarity, bytes }) => ({ id, rarity, signature: bytes.toString('base64') }))
  };
}

function patchError(a, b, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += Math.abs(a[i] - b[i]);
  return sum / (to - from);
}

function matchingReference(references, signatures) {
  if (!signatures.length) return null;
  const scores = new Map();
  for (const entry of references) {
    for (const { bytes, y } of signatures) {
      // The artwork and printed label must both agree. Related art alone is ambiguous.
      let coarse = 0;
      for (const sample of ART_SAMPLES) coarse += Math.abs(bytes[sample] - entry.bytes[sample]);
      if (coarse > 265) continue;
      const art = patchError(bytes, entry.bytes, 0, ART_BYTES);
      if (art > 18) continue;
      const label = patchError(bytes, entry.bytes, ART_BYTES, SIGNATURE_BYTES);
      const score = art + label * 0.55;
      if (score >= (scores.get(entry.id)?.score ?? Infinity)) continue;
      scores.set(entry.id, { id: entry.id, rarity: entry.rarity, art, label, score, y });
    }
  }
  const [first, second] = [...scores.values()].sort((a, b) => a.score - b.score);
  if (!first || first.art > 9 || first.label > 11 || (second && second.score - first.score < 4)) return null;
  return first;
}

function matchingFoilReference(references, signatures, range) {
  if (!range || !signatures.length) return null;
  const scores = new Map();
  for (const entry of references) {
    if (!isInOrder(entry.id, range)) continue;
    for (const { bytes, y } of signatures) {
      const art = compareWithoutGlare(bytes, entry.bytes, 18, 22, { minCoverage: 0.53, minQuadrant: 0.025 });
      const label = patchError(bytes, entry.bytes, ART_BYTES, SIGNATURE_BYTES);
      if (!art || art.raw > 36 || art.correlation < 0.91 || label > 26) continue;
      const score = art.score + label * 0.3;
      if (score < (scores.get(entry.id)?.score ?? Infinity)) scores.set(entry.id, { id: entry.id, rarity: entry.rarity, score, y });
    }
  }
  const [best, next] = [...scores.values()].sort((a, b) => a.score - b.score);
  return best && (!next || next.score - best.score >= 5) ? best : null;
}

export function learnThumbnail(references, bytes, item) {
  if (!bytes || !item.id || item.reason || item.excluded) return;
  const existing = references.find((ref) => ref.bytes.equals(bytes));
  if (existing) {
    if (existing.id !== item.id) references.splice(references.indexOf(existing), 1);
    return;
  }
  if (references.some((ref) => ref.id === item.id
      && patchError(bytes, ref.bytes, 0, ART_BYTES) <= 4
      && patchError(bytes, ref.bytes, ART_BYTES, SIGNATURE_BYTES) <= 5)) return;
  references.unshift({ id: item.id, rarity: item.rarity, bytes });
  if (references.length > CACHE_LIMIT) references.pop();
}

export async function learnSavedRun(references, previous, signal) {
  if (!previous) return;
  const pages = new Map();
  for (const item of previous.items) {
    if ((item.detail || item.reviewed) && item.analyzed && !item.reason && !item.excluded
        && CARD_ID.test(item.id) && /^list\/\d{4,}\.png$/.test(item.list)
        && Number.isFinite(item.x) && Number.isFinite(item.y)) {
      const group = pages.get(item.list) ?? [];
      group.push(item);
      pages.set(item.list, group);
    }
  }
  for (const [file, items] of pages) {
    signal.throwIfAborted();
    try {
      const frame = await listPixels(await gridFrame(await readFile(join(previous.folder, file))));
      for (const item of items) {
        learnThumbnail(references, fingerprint(frame, item.x * frame.width, item.y * frame.height), item);
      }
    } catch {
      // A deleted or unsupported old screenshot can be relearned from the current scan.
    }
  }
}

function lightMask(frame, box, threshold, anchored, singleDigit) {
  const { width, height, left, top } = box;
  const mask = Buffer.alloc(width * height, 255);
  let xMin = width;
  let yMin = height;
  let xMax = -1;
  let yMax = -1;
  for (let y = 0; y < height; y++) {
    let rowInk = 0;
    for (let x = 0; x < width; x++) {
      const i = ((top + y) * frame.width + left + x) * 3;
      if (Math.min(frame.rgb[i], frame.rgb[i + 1], frame.rgb[i + 2]) < threshold) continue;
      mask[y * width + x] = 0;
      rowInk++;
    }
    if (rowInk > width * 0.72) mask.fill(255, y * width, (y + 1) * width);
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) continue;
      xMin = Math.min(xMin, x);
      xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y);
      yMax = Math.max(yMax, y);
    }
  }
  if (yMax - yMin < (anchored ? 7 : 2) || yMax - yMin > height * 0.91 || xMax <= xMin) return null;
  if (singleDigit && (xMin === 0 || xMax === width - 1 || yMin === 0 || yMax === height - 1
      || xMax - xMin > yMax - yMin)) return null;
  return sharp(mask, { raw: { width, height, channels: 1 } })
    .extract({ left: xMin, top: yMin, width: xMax - xMin + 1, height: yMax - yMin + 1 });
}

async function text(frame, box, tesseract, signal, count, threshold, mode = 7, singleDigit = false) {
  if (!box) return null;
  const mask = lightMask(frame, box, threshold, count, singleDigit);
  if (!mask) return null;
  const image = await mask.resize({ height: count ? 56 : 37 }).extend({
    top: 18, right: 18, bottom: 18, left: 18, background: 'white'
  }).png().toBuffer();
  const allowed = count ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-';
  const { stdout } = await run(tesseract, [
    'stdin', 'stdout', '-l', 'eng', '--psm', String(mode), '-c', `tessedit_char_whitelist=${allowed}`, 'tsv'
  ], { input: image, signal, timeout: 8_000 });
  const words = stdout.toString().split(/\r?\n/).slice(1).map((line) => line.split('\t')).filter((row) => row[11]?.trim());
  if (words.length !== 1) return null;
  return { value: words[0][11].trim(), confidence: Number(words[0][10]) };
}

async function readBadge(frame, box, tesseract, signal) {
  const valid = (word) => /^\d{1,3}$/.test(word?.value ?? '');
  const first = await text(frame, box, tesseract, signal, true, 180);
  if (valid(first) && first.confidence >= 82) return Number(first.value);

  const alternatives = await Promise.all([
    text(frame, box, tesseract, signal, true, 205),
    text(frame, box, tesseract, signal, true, 155),
    text(frame, box, tesseract, signal, true, 180, 8)
  ]);
  const strong = alternatives.slice(0, 2).filter((word) => valid(word) && word.confidence >= 82);
  if (strong.length && strong.every((word) => word.value === strong[0].value)) return Number(strong[0].value);

  const [,, isolated] = alternatives;
  if (!strong.length && valid(isolated) && isolated.confidence >= 82
      && [first, ...alternatives.slice(0, 2)].some((word) => word?.value === isolated.value && word.confidence >= 57)) {
    return Number(isolated.value);
  }
  // Line segmentation sometimes discards a lone glyph. Confirm the complete digit at two more contrasts.
  if (!/^\d$/.test(isolated?.value ?? '') || isolated.confidence < 82
      || [first, ...alternatives.slice(0, 2)].some((word) => word && word.confidence >= 57 && word.value !== isolated.value)) return null;
  const contrasts = await Promise.all([155, 205].map((threshold) =>
    text(frame, box, tesseract, signal, true, threshold, 8, true)));
  if (contrasts.every((word) => word?.value === isolated.value)
      && contrasts.some((word) => word.confidence >= 90)) return Number(isolated.value);
  return null;
}

export async function readThumbnail(frame, x, y, references, cards, tesseract, signal, art = [], known = {}) {
  signal.throwIfAborted();
  const p = frame.rect.width / 8;
  const bytes = fingerprint(frame, x, y);
  const options = !known.id && references.length ? [0, -0.018, 0.018, -0.036, 0.036, -0.054, 0.054].flatMap((shift) => {
    const aligned = y + p * shift;
    const signature = shift ? fingerprint(frame, x, aligned) : bytes;
    return signature ? [{ bytes: signature, y: aligned }] : [];
  }) : [];
  let match = known.id ? known : matchingReference(references, options);
  if (!match && cards.size && p >= 150) {
    const box = pixelBox(frame, x, y, [0.275, 0.327, 0.146, 0.052]);
    const code = await text(frame, box, tesseract, signal, false, 137);
    if (code?.confidence >= 86 && cards.has(code.value)) {
      const confirmed = await text(frame, box, tesseract, signal, false, 157);
      if (confirmed?.value === code.value && confirmed.confidence >= 72) match = cards.get(code.value);
    }
  }
  if (known.range && match && !known.id && !isInOrder(match.id, known.range)) match = null;
  if (!match && known.range) match = matchingFoilReference(references, options, known.range) ?? findFoilArt(art, frame, x, y, known.range);
  if (!match) {
    const catalog = findCatalogArt(art, frame, x, y);
    if (catalog && (!known.range || isInOrder(catalog.id, known.range))) match = catalog;
  }
  if (!match && known.enhanced && !known.range) match = findFoilArt(art, frame, x, y);
  const center = match?.y ?? y;
  const badgeX = known.badgeX ?? columnBounds(frame, x)?.center ?? x;
  const badge = (at) => readBadge(frame, pixelBox(frame, badgeX, at, [0.137, 0.48, 0.246, 0.135]), tesseract, signal);
  let quantity = known.quantity ?? await badge(center);
  if (quantity === null && known.extraBadge && match) {
    const [top, bottom] = await Promise.all([badge(center - p * 0.025), badge(center + p * 0.025)]);
    if (top !== null && top === bottom) quantity = top;
  }
  const printingId = match?.id ? matchCardPrinting(match.id, frame, x, y) ?? undefined : undefined;
  return { bytes, id: match?.id, rarity: match?.rarity, quantity, printingId };
}

export function sameCapturedTile(original, x, y, live, liveX, liveY) {
  const wanted = fingerprint(original, x, y);
  if (!wanted) return false;
  const pitch = live.rect.width / 8;
  for (const delta of [0, -0.025, 0.025, -0.05, 0.05]) {
    const current = fingerprint(live, liveX, liveY + pitch * delta);
    if (!current) continue;
    const art = patchError(wanted, current, 0, ART_BYTES);
    const label = patchError(wanted, current, ART_BYTES, SIGNATURE_BYTES);
    if (art <= 24 && label <= 30 && (art <= 17 || label <= 21)) return true;
  }
  return false;
}

async function listPortraitFrame(path) {
  const { data: rgb, info: { width, height } } = await sharp(path).removeAlpha().toColourspace('srgb')
    .raw().toBuffer({ resolveWithObject: true });
  const rect = gridGeometry(width, height);
  return { rgb, width, height, rect, columns: measureColumns({ rgb, width, rect }) };
}

function listPortraitBox(frame, item, completeOnly) {
  const { width, height, rect } = frame;
  if (!Number.isFinite(item.x) || !Number.isFinite(item.y) || item.x < 0 || item.x > 1 || item.y < 0 || item.y > 1) return null;
  const pitch = rect.width / 8;
  const centerX = item.x * width;
  const centerY = item.y * height;
  const bounds = columnBounds(frame, centerX);
  const left = bounds?.left ?? Math.max(0, Math.round(centerX - pitch * 0.49));
  const right = bounds?.right ?? Math.min(width, Math.round(centerX + pitch * 0.49));
  const idealTop = Math.round(centerY - pitch * CARD_CROP_TOP);
  const idealBottom = Math.round(centerY + pitch * CARD_CROP_BOTTOM);
  const top = Math.max(rect.y, idealTop);
  const bottom = Math.min(rect.y + rect.height, idealBottom);
  if (completeOnly && (top - idealTop > 2 || idealBottom - bottom > 2 || (right - left) < pitch * 0.93)) return null;
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function portrait(frame, box) {
  return sharp(frame.rgb, { raw: { width: frame.width, height: frame.height, channels: 3 } }).extract(box);
}

export async function thumbnailEvidence(path, item) {
  if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return null;
  const frame = await listPortraitFrame(path);
  const box = listPortraitBox(frame, item, false);
  if (!box) return null;
  return portrait(frame, box).resize({ width: Math.min(440, box.width * 2), kernel: 'nearest' }).png().toBuffer();
}

// Decode a list screenshot and measure its gutters once for all requested cards.
export async function listCardPortraits(path, items) {
  const frame = await listPortraitFrame(path);
  const photos = new Map();
  for (const item of items) {
    if (photos.has(item.id)) continue;
    const box = listPortraitBox(frame, item, true);
    if (box) photos.set(item.id, await portrait(frame, box).webp({ quality: 92, effort: 3 }).toBuffer());
  }
  return photos;
}
