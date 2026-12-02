// Generate card matching hashes from a folder of locally extracted card images.
// Filenames are ID.webp or ID_numericPrint.png. Only comparison bits leave the folder.
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import cards from '../data/card-details.json' with { type: 'json' };
import { gameArtHash } from '../shared/game-art-hash.mjs';

const folder = process.argv[2];
if (!folder) throw new Error('카드 이미지 폴더를 지정하세요.');
const entries = new Map();
for (const name of (await readdir(folder)).sort()) {
  const match = /^([A-Z0-9]+-\d+)(?:_\d+)?\.(?:webp|png)$/.exec(name);
  if (!match || !Object.hasOwn(cards.cards, match[1])) continue;
  const { data, info } = await sharp(join(folder, name)).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (info.width < 80 || info.height < 120) continue;
  const hash = gameArtHash(data, info.width, info.height, 0, 0, info.width, info.height);
  if (!hash) continue;
  const bytes = Buffer.alloc(hash.length * 4);
  hash.forEach((word, i) => bytes.writeUInt32LE(word, i * 4));
  const hashes = entries.get(match[1]) ?? new Set();
  hashes.add(bytes.toString('base64'));
  entries.set(match[1], hashes);
}
if (entries.size !== Object.keys(cards.cards).length) throw new Error('현재 도감의 모든 카드 번호에 대한 이미지가 필요합니다.');
const index = Object.fromEntries([...entries].map(([id, hashes]) => [id, [...hashes]]));
await writeFile(new URL('../data/game-card-hashes.json', import.meta.url), JSON.stringify(index) + '\n');
console.log(entries.size + ' cards, ' + [...entries.values()].reduce((sum, v) => sum + v.size, 0) + ' distinct print hashes');
