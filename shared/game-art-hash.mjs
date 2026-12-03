import { cardFaceBox, columnBounds } from './grid-vision.mjs';

// Independent comparisons of art patches are insensitive to a common brightness shift.
// The count badge and the frame text sit outside this sampled part of the card.
const cols = 8;
const rows = 7;
const features = 6;
const words = 12;
const comparisons = [];
let seed = 0x1187eca1;
function next() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed >>> 0;
}
for (let i = 0; i < words * 32; i++) {
  const a = next() % (cols * rows);
  let b = next() % (cols * rows - 1);
  if (b >= a) b++;
  const channel = i % 8 < 3 ? 0 : 1 + i % 5;
  comparisons.push([a * features + channel, b * features + channel]);
}

export function gameArtHash(rgb, imageWidth, imageHeight, left, top, width, height) {
  const values = new Int16Array(cols * rows * features);
  const radiusX = Math.max(1, Math.round(width * .012));
  const radiusY = Math.max(1, Math.round(height * .012));
  for (let row = 0; row < rows; row++) {
    const y = Math.round(top + height * (.115 + row * .084));
    for (let col = 0; col < cols; col++) {
      const x = Math.round(left + width * (.13 + col * .106));
      if (x - radiusX < 0 || y - radiusY < 0 || x + radiusX >= imageWidth || y + radiusY >= imageHeight) return null;
      let r = 0, g = 0, b = 0;
      for (const dy of [-radiusY, 0, radiusY]) {
        for (const dx of [-radiusX, 0, radiusX]) {
          const offset = ((y + dy) * imageWidth + x + dx) * 3;
          r += rgb[offset]; g += rgb[offset + 1]; b += rgb[offset + 2];
        }
      }
      const index = (row * cols + col) * features;
      values[index] = (2*r + 4*g + b) / 7;
      values[index + 1] = r; values[index + 2] = g; values[index + 3] = b;
      values[index + 4] = r - g; values[index + 5] = b - g;
    }
  }
  const bits = new Uint32Array(words);
  for (let i = 0; i < comparisons.length; i++) {
    const [a, b] = comparisons[i];
    if (values[a] > values[b]) bits[i >>> 5] |= 1 << (i & 31);
  }
  return bits;
}

export function unpackGameArtHash(encoded) {
  const raw = atob(encoded);
  const result = new Uint32Array(raw.length / 4);
  for (let i = 0; i < raw.length; i++) result[i >>> 2] |= raw.charCodeAt(i) << (8 * (i & 3));
  return result;
}

export function gameArtDistance(a, b) {
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    let v = a[i] ^ b[i];
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    distance += (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return distance;
}

export function listArtHashes(frame, x, y, box = cardFaceBox(frame, x, y)) {
  if (box && box.top + box.height * .10 >= frame.rect.y
      && box.top + box.height * .65 < frame.rect.y + frame.rect.height) {
    const hash = gameArtHash(frame.rgb, frame.width, frame.height, box.left, box.top, box.width, box.height);
    if (hash) return [hash];
  }
  const bound = columnBounds(frame, x);
  const pitch = frame.columns?.pitch ?? frame.rect.width / 8;
  const center = bound?.center ?? x;
  const width = pitch * .897;
  const height = pitch * 1.256;
  const hashes = [];
  // A row center drifts a few pixels between captures as foil and text highlights animate.
  for (const shift of [0, -.034, .034]) {
    const left = center - width / 2;
    const top = y + (shift - .625) * pitch;
    if (top + height * .115 < frame.rect.y || top + height * .64 > frame.rect.y + frame.rect.height) continue;
    const hash = gameArtHash(frame.rgb, frame.width, frame.height, left, top, width, height);
    if (hash) hashes.push(hash);
  }
  return hashes;
}
