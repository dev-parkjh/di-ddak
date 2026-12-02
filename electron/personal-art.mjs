import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { CARD_ID } from '../shared/card-data.mjs';
import { gameEffectSections } from '../shared/game-effects.mjs';
import { listCardPortraits } from './thumbnails.mjs';
import { looksLikeDetail } from './vision.mjs';

function sampleRange(start, end, n = 30) {
  return Array.from({ length: n }, (_, i) => Math.round(start + i * (end - start) / (n - 1)));
}

function cardBox(pixels, width, height) {
  // The game draws the whole left-hand card over a dark, horizontally striped panel.
  // Compare each test pixel with the background on that same scan line.
  const margin = Math.round(width * 0.012);
  function foreground(x, y) {
    const position = (y * width + x) * 3;
    const background = (y * width + margin) * 3;
    return Math.abs(pixels[position] - pixels[background]) > 33
      || Math.abs(pixels[position + 1] - pixels[background + 1]) > 33
      || Math.abs(pixels[position + 2] - pixels[background + 2]) > 33;
  }
  const ys = sampleRange(height * 0.17, height * 0.83);
  const column = x => ys.filter(y => foreground(x, y)).length / ys.length;
  let left = margin + 1;
  while (left < width * 0.35 && column(left) < 0.6) left++;
  if (left >= width * 0.35) return null;

  let right = left + Math.round(height * 0.55);
  const limit = Math.min(width / 2, left + height * 0.69);
  while (right < limit && column(right) >= 0.18) right++;
  if (right >= limit || column(right + Math.round(height * 0.006)) >= 0.18) return null;
  const xs = sampleRange(left + (right - left) * 0.1, left + (right - left) * 0.9);
  const row = y => xs.filter(x => foreground(x, y)).length / xs.length;
  let top = Math.round(height * 0.02);
  while (top < height * 0.18 && row(top) < 0.54) top++;
  let bottom = Math.round(height * 0.98);
  while (bottom > height * 0.82 && row(bottom) < 0.54) bottom--;
  const ratio = (right - left) / (bottom - top + 1);
  if (top >= height * 0.18 || bottom <= height * 0.82 || ratio < 0.68 || ratio > 0.755) return null;
  return { left: left - 1, top: top - 1, width: right - left + 2, height: bottom - top + 3 };
}

export async function cropDetailCard(png) {
  const { data, info } = await sharp(png).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const box = cardBox(data, info.width, info.height);
  if (!box) throw new Error('상세 화면에서 카드 전체 테두리를 찾지 못했습니다.');
  return sharp(png).extract(box).webp({ quality: 94, effort: 3 }).toBuffer();
}

function art(buffer, credit) {
  return { url: 'data:image/webp;base64,' + buffer.toString('base64'), credit };
}

async function ifPresent(promise, fallback) {
  try { return await promise; } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

const scanDir = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
const detailName = /^detail\/\d{4,}\.png$/;

// Only validated card IDs cross the IPC boundary. Original screen paths stay on this PC.
export function personalArt(root) {
  const directory = join(root, 'card-art');
  const gameDirectory = join(root, 'game-card-art');
  const manifests = new Map();
  const recent = new Map();

  async function gameCardRecords() {
    const manifest = await ifPresent(readFile(join(gameDirectory, 'manifest.json'), 'utf8'), null);
    if (!manifest) return {};
    try {
      const index = JSON.parse(manifest);
      if (index?.format === 'di-ddak-game-art-v1' && index.package === 'com.bandai.digimonalysionw'
          && index.language === 'ko' && index.cards && typeof index.cards === 'object' && !Array.isArray(index.cards)) {
        return index.cards;
      }
    } catch { /* Older captures remain available. */ }
    return {};
  }

  async function savedEffects() {
    const effects = {};
    for (const [id, record] of Object.entries(await gameCardRecords())) {
      if (!CARD_ID.test(id) || record?.file !== id + '.webp') continue;
      const sections = gameEffectSections(record.effects);
      if (sections) effects[id] = sections;
    }
    return effects;
  }

  async function scanEntries(folder) {
    const index = join(folder, 'manifest.json');
    const info = await ifPresent(stat(index), null);
    if (!info) return [];
    const last = manifests.get(folder);
    if (last?.mtime === info.mtimeMs && last.size === info.size) return last.entries;
    const { items = [], captureComplete, mode } = JSON.parse(await readFile(index, 'utf8'));
    const entries = [];
    for (const item of items) {
      if (!item.analyzed || item.reason || item.excluded || !CARD_ID.test(item.id)) continue;
      const detail = detailName.test(item.detail) ? join(folder, item.detail) : null;
      const list = mode === 'device' && captureComplete && /^list\/\d{4,}\.png$/.test(item.list)
        && Number.isFinite(item.x) && Number.isFinite(item.y) ? join(folder, item.list) : null;
      if (detail || list) entries.push({ id: item.id, detail, list, x: item.x, y: item.y });
    }
    manifests.set(folder, { mtime: info.mtimeMs, size: info.size, entries });
    return entries;
  }

  async function saved(ids) {
    if (!Array.isArray(ids) || ids.length > 32 || ids.some(id => typeof id !== 'string' || !CARD_ID.test(id))) {
      throw new Error('카드 번호를 확인해 주세요.');
    }
    const found = {};
    const missing = new Set(ids);
    const game = await gameCardRecords();
    for (const id of missing) {
      const capture = await ifPresent(readFile(join(directory, id + '.webp')), null);
      const record = game[id];
      if (record?.file === id + '.webp') {
        const bytes = await ifPresent(readFile(join(gameDirectory, record.file)), null);
        if (bytes && createHash('sha256').update(bytes).digest('hex') === record.sha256) {
          found[id] = art(bytes, '알리시온 한국어 게임 이미지 · 기기 파일');
          found[id].gameEffects = gameEffectSections(record.effects);
          if (capture) found[id].alternate = art(capture, '내 휴대폰 상세 캡처');
          missing.delete(id);
          continue;
        }
      }
      if (capture) {
        found[id] = art(capture, '내 휴대폰 상세 캡처');
        missing.delete(id);
      }
    }
    if (!missing.size) return found;
    const folders = [];
    for (const source of ['scans', 'web-scans']) {
      const parent = join(root, source);
      const dirs = await ifPresent(readdir(parent, { withFileTypes: true }), []);
      for (const dir of dirs) {
        if (dir.isDirectory() && scanDir.test(dir.name)) folders.push({ id: dir.name, folder: join(parent, dir.name) });
      }
    }
    folders.sort((a, b) => b.id.localeCompare(a.id));
    const scans = await Promise.all(folders.map(({ folder }) => scanEntries(folder)));
    // Across all runs, prefer a verified full-size detail over the latest list thumbnail.
    for (const type of ['detail', 'list']) {
      for (const entries of scans) {
        const groups = new Map();
        for (const entry of entries) {
          if (!entry[type] || !missing.has(entry.id)) continue;
          const group = groups.get(entry[type]) ?? [];
          group.push(entry);
          groups.set(entry[type], group);
        }
        for (const [file, group] of groups) {
          const requested = group.filter(item => missing.has(item.id));
          if (!requested.length) continue;
          const uncached = [];
          for (const item of requested) {
            const cached = recent.get(item);
            if (cached?.type === type) {
              found[item.id] = cached.image;
              missing.delete(item.id);
            } else uncached.push(item);
          }
          if (!uncached.length) continue;
          try {
            let images;
            if (type === 'list') {
              images = await listCardPortraits(file, uncached);
            } else {
              const png = await readFile(file);
              if (!await looksLikeDetail(png)) continue;
              images = new Map([[uncached[0].id, await cropDetailCard(png)]]);
            }
            for (const item of uncached) {
              const bytes = images.get(item.id);
              if (!bytes) continue;
              const image = art(bytes, type === 'list' ? '휴대폰 목록 캡처 · 저해상도' : '저장된 상세 캡처');
              found[item.id] = image;
              missing.delete(item.id);
              recent.set(item, { type, image });
              if (recent.size > 96) recent.delete(recent.keys().next().value);
            }
          } catch { /* Older evidence can still be available if a source file was removed. */ }
        }
        if (!missing.size) return found;
      }
    }
    return found;
  }

  return { saved, savedEffects };
}
