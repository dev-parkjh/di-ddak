// Run after extract-game-art.py --card-display to index the published print textures.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import printings from '../data/game-card-display/printings.json' with { type: 'json' };
import { gameArtHash } from '../shared/game-art-hash.mjs';
import { printingFeatures } from '../shared/printing-features.mjs';

const hashes = {};
const features = {};
for (const entries of Object.values(printings)) {
  for (const { id, image } of entries) {
    if (!image) continue;
    if (Object.hasOwn(hashes, id)) throw new Error(`중복 가공 번호: ${id}`);
    const { data, info } = await sharp(fileURLToPath(new URL('../data/' + image, import.meta.url)))
      .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const words = gameArtHash(data, info.width, info.height, 0, 0, info.width, info.height);
    if (!words) throw new Error(`가공 이미지를 인식하지 못했습니다: ${image}`);
    const bytes = Buffer.alloc(words.length * 4);
    words.forEach((word, i) => bytes.writeUInt32LE(word, i * 4));
    const sample = printingFeatures(data, info.width, { left: 0, top: 0, width: info.width, height: info.height });
    features[id] = Buffer.concat([sample.art, sample.border]).toString('base64');
    hashes[id] = bytes.toString('base64');
  }
}
await writeFile(new URL('../data/game-card-display/printing-hashes.json', import.meta.url), JSON.stringify(hashes) + '\n');
await writeFile(new URL('../data/game-card-display/printing-features.json', import.meta.url), JSON.stringify(features) + '\n');
console.log(Object.keys(hashes).length + ' print hashes');
