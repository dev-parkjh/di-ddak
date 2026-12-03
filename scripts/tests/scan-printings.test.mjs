import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { gameArtHash } from '../../shared/game-art-hash.mjs';
import { cardEvidenceBox, measureColumns } from '../../shared/grid-vision.mjs';
import { printingFeatures } from '../../shared/printing-features.mjs';
import { matchGameArt, resolveCardPrinting } from '../../shared/card-printing-match.mjs';

async function reference(file) {
  const { data, info } = await sharp(fileURLToPath(new URL('../../data/' + file, import.meta.url)))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const art = [gameArtHash(data, width, height, 0, 0, width, height)];
  return { art, samples: printingFeatures(data, width, { left: 0, top: 0, width, height }) };
}

test('distinct illustration identifies Jemmon directly, shared art uses the printing frame', async () => {
  for (const [file, expected] of [
    ['game-card-art/BD1-002.webp', '151002'],
    ['game-card-display/BD1-002.webp', '15100201'],
    ['game-card-display/BD1-002_180102.webp', '180102']
  ]) {
    const view = await reference(file);
    assert.equal(matchGameArt(view)?.id, 'BD1-002');
    assert.equal(resolveCardPrinting('BD1-002', [view]), expected);
  }
});

test('unresolved shared art needs bilateral motion across exposures, conflicting prints stay unresolved', async () => {
  const base = await reference('game-card-art/BD1-002.webp');
  const shine = await reference('game-card-display/BD1-002.webp');
  const exposure = value => ({ art: base.art, samples: { ...base.samples, border: base.samples.border.map(() => value) } });
  const first = exposure(90), second = exposure(145);
  assert.equal(resolveCardPrinting('BD1-002', [first, first]), null);
  assert.equal(resolveCardPrinting('BD1-002', [first, second]), '15100201');
  second.samples.border.fill(90, second.samples.border.length / 2);
  assert.equal(resolveCardPrinting('BD1-002', [first, second]), null);
  assert.equal(resolveCardPrinting('BD1-002', [base, shine]), null);
});

test('wide blue surround does not shift card evidence into the neighboring column', () => {
  const width = 1100, height = 400;
  const frame = { width, height, rgb: Buffer.alloc(width * height * 3), rect: { x: 130, y: 65, width: 840, height: 300 } };
  const fill = (x, y, w, h, c) => {
    for (let row = y; row < y + h; row++) frame.rgb.fill(c, (row * width + x) * 3, (row * width + x + w) * 3);
  };
  fill(0, 0, width, height, Buffer.from([106, 191, 251]));
  fill(130, 65, 840, 300, 239);
  for (const y of [76, 220]) {
    for (let col = 0; col < 8; col++) {
      const x = 155 + col * 100;
      fill(x - 2, y - 2, 94, 139, 195);
      fill(x, y, 90, 135, 90);
    }
  }
  frame.columns = measureColumns(frame);
  assert.equal(frame.columns.pitch, 100);
  assert.deepEqual(cardEvidenceBox(frame, 130 + 3.47 * 105, 143), { left: 455, top: 76, width: 90, height: 135 });
});
