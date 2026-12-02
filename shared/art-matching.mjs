import { CARD_ID } from './card-data.mjs';
import { isInOrder } from './card-order.mjs';
import { columnBounds } from './grid-vision.mjs';

const COLUMNS = 16;
const ROWS = 18;
const LENGTH = COLUMNS * ROWS * 3;
const COARSE = Array.from({ length: 24 }, (_, i) =>
  (((Math.floor(i / 4) * 3 + 1) * COLUMNS + (i % 4) * 4 + 1) * 3 + i % 3));
const bandsX = 6;
const bandsY = 7;
const cosineX = Array.from({ length: bandsX }, (_, u) =>
  Array.from({ length: COLUMNS }, (_, x) => Math.cos(Math.PI * (x + 0.5) * u / COLUMNS)));
const cosineY = Array.from({ length: bandsY }, (_, v) =>
  Array.from({ length: ROWS }, (_, y) => Math.cos(Math.PI * (y + 0.5) * v / ROWS)));

function sampling(pixels, width, height, left, top, spanX, spanY) {
  const sampled = new Uint8Array(LENGTH);
  let at = 0;
  for (let row = 0; row < ROWS; row++) {
    const y = Math.round(top + (row + 0.5) * spanY / ROWS);
    if (y < 0 || y >= height) return null;
    for (let col = 0; col < COLUMNS; col++) {
      const x = Math.round(left + (col + 0.5) * spanX / COLUMNS);
      if (x < 0 || x >= width) return null;
      const i = (y * width + x) * 3;
      sampled[at++] = pixels[i];
      sampled[at++] = pixels[i + 1];
      sampled[at++] = pixels[i + 2];
    }
  }
  return sampled;
}

function normalized(pixels) {
  const ramp = new Float32Array(LENGTH / 3);
  let mean = 0;
  for (let k = 0; k < ramp.length; k++) {
    const at = k * 3;
    const gray = pixels[at] * 0.25 + pixels[at+1] * 0.55 + pixels[at+2] * 0.20;
    ramp[k] = gray;
    mean += gray;
  }
  mean /= ramp.length;
  let sum = 0;
  for (let k=0; k<ramp.length; k++) { ramp[k] -= mean; sum += ramp[k] ** 2; }
  const inv = sum ? 1 / Math.sqrt(sum) : 0;
  for (let k=0; k<ramp.length; k++) ramp[k] *= inv;
  return ramp;
}

function structural(a, b) {
  let sum = 0;
  for (let k=0; k<a.length; k++) sum += a[k] * b[k];
  return sum;
}

const distance = (left, right) => {
  let sum = 0;
  for (let i = 0; i < LENGTH; i++) sum += Math.min(75, Math.abs(left[i] - right[i]));
  return sum / LENGTH;
};

export function buildArtTemplates(index, metadata, decode) {
  if (index.width !== 48 || index.height !== 68 || !Array.isArray(index.cards)) return [];
  const entries = [];
  for (const row of index.cards) {
    if (!row || !CARD_ID.test(row.id) || typeof row.bytes !== 'string') continue;
    const source = decode(row.bytes);
    if (source.length !== index.width * index.height * 3) continue;
    const variants = [];
    for (const x of [-0.025, 0, 0.025]) {
      for (const y of [-0.05, -0.025, 0, 0.025, 0.05]) {
        for (const scale of [-0.055, 0, 0.055]) {
          variants.push(sampling(source, index.width, index.height,
            (0.12 + x - scale / 2) * index.width, (0.14 + y - scale / 2) * index.height,
            (0.70 + scale) * index.width, (0.52 + scale) * index.height));
        }
      }
    }
    const structures = variants.map(normalized);
    entries.push({ id: row.id, rarity: row.rarity, colors: metadata[row.id]?.colors ?? [],
      variants, structures, frequencies: structures.map(frequency) });
  }
  return entries;
}

export function findCatalogArt(entries, frame, x, y) {
  if (!entries.length) return null;
  const p = frame.rect.width / 8;
  if (y - p * 0.46 < frame.rect.y || y + p * 0.27 > frame.rect.y + frame.rect.height) return null;
  const screen = sampling(frame.rgb, frame.width, frame.height, x - p * 0.32, y - p * 0.46, p * 0.65, p * 0.73);
  if (!screen) return null;
  const mono = normalized(screen);
  const shortlist = entries.map((entry) => {
    let nearest = Infinity;
    for (const variant of entry.variants) {
      let score = 0;
      for (const i of COARSE) score += Math.min(75, Math.abs(screen[i] - variant[i]));
      if (score < nearest) nearest = score;
    }
    return { entry, nearest };
  }).sort((a, b) => a.nearest - b.nearest).slice(0, 65);
  const distinct = new Map();
  for (const { entry } of shortlist) {
    const candidate = distinct.get(entry.id) ?? {
      id: entry.id, rarity: entry.rarity, raw: Infinity, score: Infinity, adjustedRaw: Infinity, correlation: 0
    };
    for (const [i, variant] of entry.variants.entries()) {
      const raw = distance(screen, variant);
      const correlation = structural(mono, entry.structures[i]);
      const score = raw * 0.55 + (1 - correlation) * 40;
      candidate.raw = Math.min(candidate.raw, raw);
      if (score < candidate.score) Object.assign(candidate, { score, adjustedRaw: raw, correlation });
    }
    distinct.set(entry.id, candidate);
  }
  const candidates = [...distinct.values()];
  const [best, second] = candidates.sort((a, b) => a.raw - b.raw);
  const [structured, runnerUp] = candidates.sort((a, b) => a.score - b.score);
  const exact = best && second && best.raw <= 26 && second.raw - best.raw >= 8 && second.raw >= best.raw * 1.28;
  const foil = structured && runnerUp && structured.adjustedRaw <= 38
    && structured.correlation >= 0.62 && runnerUp.score - structured.score >= 7;
  if (exact && foil && best.id !== structured.id) return null;
  return exact ? best : foil ? structured : null;
}

function frequency(mono) {
  const horizontal = new Float32Array(ROWS * bandsX);
  for (let y = 0; y < ROWS; y++) {
    for (let u = 0; u < bandsX; u++) {
      let sum = 0;
      for (let x = 0; x < COLUMNS; x++) sum += mono[y * COLUMNS + x] * cosineX[u][x];
      horizontal[y * bandsX + u] = sum;
    }
  }
  const coefficients = new Float32Array(bandsY * bandsX - 1);
  let energy = 0;
  let at = 0;
  for (let v = 0; v < bandsY; v++) {
    for (let u = 0; u < bandsX; u++) {
      if (!(v || u)) continue;
      let sum = 0;
      for (let y = 0; y < ROWS; y++) sum += horizontal[y * bandsX + u] * cosineY[v][y];
      const value = sum / (1 + (u + v) * 0.12);
      coefficients[at++] = value;
      energy += value * value;
    }
  }
  if (energy) {
    const inverse = 1 / Math.sqrt(energy);
    for (let i = 0; i < coefficients.length; i++) coefficients[i] *= inverse;
  }
  return coefficients;
}

export function frameColor(frame, x, y) {
  const pitch = frame.rect.width / 8;
  const votes = new Map();
  let colored = 0;
  for (const band of [0.347, 0.366, 0.385]) {
    const yy = Math.round(y + band * pitch);
    if (yy < frame.rect.y || yy >= frame.rect.y + frame.rect.height) continue;
    for (let step = -8; step <= 8; step++) {
      const xx = Math.round(x + step * 0.037 * pitch);
      if (xx < 0 || xx >= frame.width) continue;
      const i = (yy * frame.width + xx) * 3;
      const r = frame.rgb[i];
      const g = frame.rgb[i + 1];
      const b = frame.rgb[i + 2];
      const max = Math.max(r, g, b);
      const range = max - Math.min(r, g, b);
      if (max < 84 || range < 35 || range < max * 0.34) continue;
      const sector = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
      const hue = (sector * 60 + 360) % 360;
      const color = hue >= 342 || hue <= 22 ? 'Red' : hue >= 34 && hue <= 70 ? 'Yellow'
        : hue >= 82 && hue <= 158 ? 'Green' : hue >= 175 && hue <= 247 ? 'Blue'
        : hue >= 252 && hue <= 310 ? 'Purple' : null;
      if (!color) continue;
      colored++;
      votes.set(color, (votes.get(color) ?? 0) + 1);
    }
  }
  const best = [...votes].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 23 && best[1] >= colored * 0.82 ? best[0] : null;
}

export function compareWithoutGlare(screen, source, columns = COLUMNS, rows = ROWS,
  { minCoverage = 0.69, minQuadrant = 0.115 } = {}) {
  let weight = 0;
  let raw = 0;
  let sumA = 0;
  let sumB = 0;
  let squaredA = 0;
  let squaredB = 0;
  let product = 0;
  const quadrants = [0, 0, 0, 0];
  const samples = columns * rows;
  for (let at = 0; at < samples * 3; at += 3) {
    const [r, g, b] = [screen[at], screen[at + 1], screen[at + 2]];
    const a = (r * 2 + g * 5 + b) / 8;
    const c = (source[at] * 2 + source[at + 1] * 5 + source[at + 2]) / 8;
    const least = Math.min(r, g, b);
    if (a - c >= 42 && Math.max(r, g, b) >= 228 && (least >= 145 || (g >= 207 && least >= 99))) continue;
    const pixel = at / 3;
    quadrants[Number(pixel % columns >= columns / 2) + Number(pixel >= samples / 2) * 2]++;
    weight++;
    raw += Math.min(75, Math.abs(r - source[at])) + Math.min(75, Math.abs(g - source[at + 1]))
      + Math.min(75, Math.abs(b - source[at + 2]));
    sumA += a;
    sumB += c;
    squaredA += a * a;
    squaredB += c * c;
    product += a * c;
  }
  const coverage = weight / samples;
  if (coverage < minCoverage || quadrants.some((count) => count < samples * minQuadrant)) return null;
  const varianceA = squaredA - sumA * sumA / weight;
  const varianceB = squaredB - sumB * sumB / weight;
  if (Math.min(varianceA, varianceB) < weight * 100) return null;
  const correlation = (product - sumA * sumB / weight) / Math.sqrt(varianceA * varianceB);
  const colorDistance = raw / (weight * 3);
  return { coverage, correlation, raw: colorDistance,
    score: colorDistance * 0.56 + (1 - correlation) * 40 + (1 - coverage) * 18 };
}

export function foilCandidates(entries, frame, x, y, range, artRows = ROWS) {
  if (!entries.length) return [];
  const pitch = frame.rect.width / 8;
  if (y - pitch * 0.46 < frame.rect.y || y + pitch * 0.27 > frame.rect.y + frame.rect.height) return [];
  const screen = sampling(frame.rgb, frame.width, frame.height, x - pitch * 0.32, y - pitch * 0.46, pitch * 0.65, pitch * 0.73);
  if (!screen) return [];
  const descriptor = frequency(normalized(screen));
  const color = frameColor(frame, x, y);
  const candidates = entries.map((entry) => {
    let best = -Infinity;
    let coarse = Infinity;
    for (const [i, stored] of entry.frequencies.entries()) {
      best = Math.max(best, structural(descriptor, stored));
      let score = 0;
      for (const sample of COARSE) score += Math.min(75, Math.abs(screen[sample] - entry.variants[i][sample]));
      coarse = Math.min(score, coarse);
    }
    const colorMatch = !color || !entry.colors.length || entry.colors.includes(color);
    return { entry, nearest: 1 - best + (colorMatch ? 0 : 0.11), coarse, colorMatch,
      ordered: isInOrder(entry.id, range) };
  });
  const lexical = candidates.sort((a, b) => a.nearest - b.nearest).slice(0, range ? 22 : 40);
  const original = candidates.sort((a, b) => a.coarse - b.coarse).slice(0, range ? 14 : 24);
  const selected = new Set([...lexical, ...original, ...candidates.filter((candidate) => candidate.ordered)]);
  const scores = new Map();
  for (const { entry, ordered, colorMatch } of selected) {
    for (const candidate of entry.variants) {
      const similarity = compareWithoutGlare(screen, candidate, COLUMNS, artRows);
      if (!similarity) continue;
      if (similarity.score >= (scores.get(entry.id)?.score ?? Infinity)) continue;
      scores.set(entry.id, { ...similarity, ordered, color, colorMatch, id: entry.id, rarity: entry.rarity });
    }
  }
  return [...scores.values()].sort((a, b) => a.score - b.score);
}

function qualifyingFoil(scores, range) {
  const compatible = scores.filter((candidate) => candidate.colorMatch);
  const [winner, other] = compatible;
  if (range) {
    const [inRange, next] = compatible.filter((candidate) => candidate.ordered);
    // A narrow interval sets the search priority. It still needs visible artwork and a runner-up margin.
    if (inRange && inRange.raw <= 46 && inRange.correlation >= 0.41
        && (!next || next.score - inRange.score >= 2.5) && winner.score + 4 >= inRange.score) return inRange;
    return null;
  }
  if (winner && other && winner.raw <= 38 && winner.correlation >= 0.61
      && other.score - winner.score >= 7) return winner;
  return null;
}

export function findFoilArt(entries, frame, x, y, range) {
  let scores = foilCandidates(entries, frame, x, y, range);
  const initial = qualifyingFoil(scores, range);
  if (initial) return initial;
  const center = columnBounds(frame, x)?.center ?? x;
  if (Math.abs(center - x) >= 1) {
    scores = foilCandidates(entries, frame, center, y, range);
    const aligned = qualifyingFoil(scores, range);
    if (aligned) return aligned;
  }
  // Some option cards share a large text box. Check whether the upper illustration
  // independently separates the same candidate from every competing card number.
  const best = scores[0];
  if (!best?.colorMatch || (range && !best.ordered) || best.raw > 34 || best.correlation < 0.38) return null;
  const [art, next] = foilCandidates(entries, frame, center, y, range, 12);
  return art?.id === best.id && next && art.raw <= 33 && art.correlation >= 0.60
    && next.score - art.score >= 8 ? best : null;
}

