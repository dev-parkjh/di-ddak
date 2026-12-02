import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findCatalogArt, findFoilArt } from './catalog-art.mjs';
import { isInOrder, orderHints } from './card-order.mjs';
import { listEvidence } from './recovery.mjs';
import { listPixels, sameCapturedTile } from './thumbnails.mjs';
import { columnBounds, gridFrame } from './vision.mjs';

function frameReader(folder) {
  let file;
  let frame;
  return (item) => {
    if (item.list !== file) {
      file = item.list;
      frame = readFile(join(folder, file)).then((png) => gridFrame(png)).then(listPixels).catch(() => null);
    }
    return frame;
  };
}

function agreesNearby(anchors, at, step) {
  for (let i = at + step; Math.abs(i - at) <= 8 && i >= 0 && i < anchors.length; i += step) {
    if (anchors[i] !== null) return anchors[i];
  }
  return false;
}

// Foil glare changes brightness across the card. Spatial differences preserve
// the edges of printed letters and artwork where those details are still visible.
function samplePrint(frame, x, y, area, edgesOnly) {
  const pitch = frame.rect.width / 8;
  const [left, top, right, bottom, columns, rows] = area;
  const values = new Float32Array(columns * rows);
  if (y + top * pitch < frame.rect.y + 2 || y + bottom * pitch >= frame.rect.y + frame.rect.height - 2
      || x + left * pitch < 2 || x + right * pitch >= frame.width - 2) return null;
  for (let row = 0; row < rows; row++) {
    const yy = Math.round(y + (top + (row + 0.5) / rows * (bottom - top)) * pitch);
    for (let col = 0; col < columns; col++) {
      const xx = Math.round(x + (left + (col + 0.5) / columns * (right - left)) * pitch);
      let sum = 0;
      for (let j = yy - 1; j <= yy + 1; j++) {
        for (let i = (j * frame.width + xx - 1) * 3; i <= (j * frame.width + xx + 1) * 3; i += 3) {
          sum += frame.rgb[i] + 2 * frame.rgb[i + 1] + frame.rgb[i + 2];
        }
      }
      values[row * columns + col] = sum / 36;
    }
  }
  if (!edgesOnly) return values;
  const edges = new Float32Array(2 * (columns - 1) * (rows - 1));
  let at = 0;
  for (let row = 1; row < rows; row++) {
    for (let col = 1; col < columns; col++) {
      const i = row * columns + col;
      edges[at++] = values[i] - values[i - columns];
      edges[at++] = values[i] - values[i - 1];
    }
  }
  return edges;
}

function correlation(a, b) {
  if (!a || !b) return 0;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < a.length; i++) {
    x += a[i];
    y += b[i];
    xx += a[i] ** 2;
    yy += b[i] ** 2;
    xy += a[i] * b[i];
  }
  const varianceA = xx - x * x / a.length;
  const varianceB = yy - y * y / a.length;
  if (Math.min(varianceA, varianceB) < a.length * 55) return 0;
  return (xy - x * y / a.length) / Math.sqrt(varianceA * varianceB);
}

function matchesPrint(before, bx, by, after, ax, ay) {
  if (sameCapturedTile(before, bx, by, after, ax, ay)) return true;
  const art = [-0.41, -0.57, 0.41, -0.06, 30, 22];
  const name = [-0.32, 0.309, 0.36, 0.412, 65, 13];
  const lowerPrint = [-0.34, 0.455, 0.06, 0.585, 45, 16];
  const oldX = columnBounds(before, bx)?.center ?? bx;
  const newX = columnBounds(after, ax)?.center ?? ax;
  const picture = samplePrint(before, oldX, by, art, true);
  const label = samplePrint(before, oldX, by, name, true);
  const lower = samplePrint(before, oldX, by, lowerPrint, true);
  for (const delta of [0, -0.008, 0.008, -0.016, 0.016, -0.024, 0.024, -0.032, 0.032]) {
    const y = ay + delta * after.rect.width / 8;
    if (correlation(picture, samplePrint(after, newX, y, art, true)) < 0.90) continue;
    if (correlation(label, samplePrint(after, newX, y, name, true)) >= 0.85
        || correlation(lower, samplePrint(after, newX, y, lowerPrint, true)) >= 0.85) return true;
  }
  // Soft artwork can lack high-frequency edges. Compare its wider illustration
  // and name band together after subtracting their respective mean brightnesses.
  const wideArt = [-0.37, -0.45, 0.37, 0.27, 24, 23];
  const wideName = [-0.30, 0.308, 0.29, 0.425, 52, 13];
  const referenceArt = samplePrint(before, oldX, by, wideArt, false);
  const referenceName = samplePrint(before, oldX, by, wideName, false);
  for (const delta of [0, -0.01, 0.01, -0.022, 0.022, -0.034, 0.034]) {
    const y = ay + delta * after.rect.width / 8;
    if (correlation(referenceArt, samplePrint(after, newX, y, wideArt, false)) >= 0.78
        && correlation(referenceName, samplePrint(after, newX, y, wideName, false)) >= 0.70) return true;
  }
  return false;
}

export async function recoverPriorIdentities(run, previous, signal, { art = [] } = {}) {
  if (!previous || !art.length || previous.id === run.id || previous.mode !== 'device' || run.mode !== 'device'
      || !previous.captureComplete || !run.captureComplete || previous.items.length !== run.items.length) return 0;
  const hints = orderHints(run.items);
  const anchors = run.items.map((item, i) => {
    const prior = previous.items[i];
    if (!item.analyzed || !prior.analyzed || item.reason || prior.reason || item.excluded || prior.excluded
        || !item.id || !prior.id) return null;
    return item.id === prior.id;
  });
  const oldFrame = frameReader(previous.folder);
  const newFrame = frameReader(run.folder);
  let recovered = 0;
  for (const [i, item] of run.items.entries()) {
    signal.throwIfAborted();
    const prior = previous.items[i];
    if (item.id || item.reviewed || item.excluded || item.detail || !item.reason || !listEvidence(item)
        || prior.index !== item.index || !prior.id || !prior.analyzed || prior.reason || prior.excluded || !listEvidence(prior)
        || (hints.has(item.index) && !isInOrder(prior.id, hints.get(item.index)))) continue;
    if (!agreesNearby(anchors, i, -1) || !agreesNearby(anchors, i, 1)) continue;
    const [before, after] = await Promise.all([oldFrame(prior), newFrame(item)]);
    if (!before || !after) continue;
    const oldPose = [before, prior.x * before.width, prior.y * before.height];
    const newPose = [after, item.x * after.width, item.y * after.height];
    if (!matchesPrint(...oldPose, ...newPose)) continue;
    const lookup = (pose) => findCatalogArt(art, ...pose) ?? findFoilArt(art, ...pose);
    if (!prior.reviewed && !prior.detail && lookup(oldPose)?.id !== prior.id) continue;
    const conflicting = lookup(newPose);
    if (conflicting && conflicting.id !== prior.id) continue;
    Object.assign(item, { id: prior.id, rarity: prior.rarity, analyzed: true,
      reason: Number.isInteger(item.quantity) ? '' : '보유 수량 확인 필요' });
    recovered++;
  }
  return recovered;
}
