import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { load } from 'cheerio';

const feed = JSON.parse(await readFile(new URL('../data/decks.json', import.meta.url), 'utf8'));
const cards = Object.values(feed.cards);
const outputFile = new URL('../data/card-art-index.json.gz', import.meta.url);
const existing = await readFile(outputFile).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
const previous = existing ? JSON.parse(gunzipSync(existing)) : null;
const allowed = new Set(['https://digimon-alysion.com', 'https://world.digimoncard.com', 'https://alysion.gg']);
const community = 'https://alysion.gg';
const listing = await fetch(community + '/cards/', { signal: AbortSignal.timeout(15_000) });
if (!listing.ok) throw new Error('공개 카드 목록을 확인하지 못했습니다.');
const $ = load(await listing.text());
const pages = new Map($('article.card-cell[data-availability="In the game"] [data-card-tip]').toArray()
  .flatMap((anchor) => {
    const id = $(anchor).attr('data-card-tip');
    const path = $(anchor).attr('href');
    return id && /^\/cards\/[a-z0-9-]+\/[a-z0-9-]+\/$/.test(path ?? '') ? [[id, path]] : [];
  }));
const width = 48;
const height = 68;
let next = 0;
const index = [];

async function render(url) {
  if (!allowed.has(new URL(url).origin)) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok || !allowed.has(new URL(response.url).origin)
      || !response.headers.get('content-type')?.startsWith('image/')) return null;
  const image = Buffer.from(await response.arrayBuffer());
  if (image.length > 4_000_000) return null;
  const pixels = await sharp(image, { limitInputPixels: 5_000_000 })
    .resize(width, height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  return pixels.map((value) => value & 248).toString('base64');
}

async function worker() {
  while (next < cards.length) {
    const card = cards[next++];
    const sources = new Set();
    if (card.image?.url) sources.add(card.image.url);
    if (/^(?:BT[1-4]-\d{3}|ST\d{1,2}-\d{2}|P-\d{3})$/.test(card.id)) {
      sources.add(`https://world.digimoncard.com/images/cardlist/card/${card.id}.png`);
    }
    const path = pages.get(card.id);
    if (path) {
      try {
        const response = await fetch(community + path, { signal: AbortSignal.timeout(8000) });
        if (response.ok && new URL(response.url).origin === community) {
          const detail = load(await response.text());
          const variants = detail('.variant-tile img').toArray().flatMap((node) => {
            const src = detail(node).attr('src');
            const label = detail(node).attr('alt') ?? '';
            const name = src?.match(/^\/game\/([A-Z0-9-]+)_[0-9A-Za-z_-]+\.webp$/);
            return name?.[1] === card.id ? [{ src, label }] : [];
          });
          const alternate = variants.filter(({ label }) => /alt.art|parallel|premium|deluxe/i.test(label)).slice(0, 3);
          const shine = variants.find(({ label }) => /shiny\+/i.test(label));
          for (const { src } of [...alternate, ...(shine ? [shine] : [])]) sources.add(community + src);
        }
      } catch {
        // The official base picture is still usable if variants are temporarily unavailable.
      }
    }
    for (const url of sources) {
      const bytes = await render(url).catch(() => null);
      if (bytes) index.push({ id: card.id, rarity: card.rarity, bytes });
    }
  }
}

await Promise.all(Array.from({ length: 8 }, worker));
const collected = new Set(index.map((entry) => entry.id));
if (previous?.width === width && previous.height === height) {
  const missing = new Set(cards.filter((card) => !collected.has(card.id)).map((card) => card.id));
  index.push(...previous.cards.filter((entry) => missing.has(entry.id)));
}
if (new Set(index.map((card) => card.id)).size < 410) throw new Error('카드 이미지 참조를 충분히 확보하지 못했습니다.');
index.sort((a, b) => a.id.localeCompare(b.id) || a.bytes.localeCompare(b.bytes));
const output = gzipSync(JSON.stringify({ width, height, cards: index }), { level: 9 });
const temporary = new URL(`./card-art-index.${process.pid}.tmp`, outputFile);
try {
  await writeFile(temporary, output);
  await rename(temporary, outputFile);
} finally {
  await rm(temporary, { force: true });
}
console.log(new Set(index.map((card) => card.id)).size, 'cards', index.length, 'artwork references', output.length, 'bytes');
