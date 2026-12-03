import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { CARD_CROP_BOTTOM, CARD_CROP_TOP, columnBounds, displacement, gridFrame } from './vision.mjs';
import { listPixels, readThumbnail } from './thumbnails.mjs';
import { writeJson } from './storage.mjs';
import { matchGameArt, observePrinting, resolveCardPrinting } from '../shared/card-printing-match.mjs';
import { cardFaceBox, MOSAIC_LAYOUT_VERSION } from '../shared/grid-vision.mjs';

const evidence = /^list\/\d{4,}\.png$/;
const rowTurns = 1.42;
const background = { r: 237, g: 237, b: 237 };
export { MOSAIC_LAYOUT_VERSION };

function frameReader(run) {
  const cache = new Map();
  return async (file) => {
    if (!evidence.test(file)) throw new Error('저장된 캡처 경로를 확인해 주세요.');
    if (!cache.has(file)) {
      const oldest = cache.keys().next().value;
      if (cache.size >= 5) cache.delete(oldest);
      cache.set(file, readFile(join(run.folder, file)).then((bytes) => gridFrame(bytes)).then(listPixels));
    }
    return cache.get(file);
  };
}

function clipped(frame, row, pitch) {
  return row.clippedTop || row.clippedBottom || row.y - pitch * CARD_CROP_TOP < frame.rect.y
    || row.y + pitch * CARD_CROP_BOTTOM > frame.rect.y + frame.rect.height;
}

async function planRows(run, readFrame, signal, progress) {
  const sources = run.captureFrames?.length ? run.captureFrames
    : Array.from({ length: run.pages }, (_, index) => ({ file: `list/${String(index + 1).padStart(4, '0')}.png` }));
  const rows = [];
  const offsets = new Map();
  let before;
  let position = 0;
  let pitch;
  let columns;
  for (const [i, source] of sources.entries()) {
    signal.throwIfAborted();
    const frame = await readFrame(source.file);
    pitch ??= frame.rect.width / 8;
    columns ??= frame.columns;
    position = source.offset ?? (before ? position + displacement(before, frame, 1) : 0);
    offsets.set(source.file, { position, height: frame.height, width: frame.width, rect: frame.rect });
    for (const row of frame.rows.filter((item) => item.full)) {
      const coordinate = position + row.y;
      let target = rows.find((item) => Math.abs(item.coordinate - coordinate) < pitch * 0.43);
      if (!target) {
        target = { coordinate, views: [] };
        rows.push(target);
      }
      target.views.push({ file: source.file, y: row.y, height: frame.height, width: frame.width, cells: row.cells,
        cut: clipped(frame, row, pitch) });
    }
    before = frame;
    progress('스크롤 이미지 합성 중', `겹친 화면 정렬 ${i + 1} / ${sources.length}`);
  }
  rows.sort((a, b) => a.coordinate - b.coordinate);
  if (rows.some((row, i) => i && row.coordinate - rows[i - 1].coordinate > pitch * 1.76)) {
    throw new Error('이어 붙일 수 없는 카드 줄이 있습니다. 원본 목록은 저장했습니다.');
  }
  return { rows, offsets, width: Math.round((columns?.pitch ?? pitch) * 8), pitch };
}

function brightness(frame, x, y, pitch) {
  let glare = 0;
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      const xx = Math.round(x + (col - 4) * pitch * 0.073);
      const yy = Math.round(y + (row - 5) * pitch * 0.077);
      if (xx < 0 || xx >= frame.width || yy < frame.rect.y || yy >= frame.rect.y + frame.rect.height) continue;
      const i = (yy * frame.width + xx) * 3;
      const minimum = Math.min(frame.rgb[i], frame.rgb[i + 1], frame.rgb[i + 2]);
      glare += Math.max(0, minimum - 210);
    }
  }
  return glare;
}

function blitTile(output, width, height, pitch, col, centerY, source, x, y) {
  const slotPitch = width / 8;
  const bounds = columnBounds(source, x);
  const centerX = (col + 0.5) * slotPitch;
  const half = Math.floor(pitch * 0.475);
  const above = Math.round(pitch * CARD_CROP_TOP);
  const below = Math.round(pitch * CARD_CROP_BOTTOM);
  const dx = Math.round(centerX);
  const dy = Math.round(centerY);
  const sx = Math.round(bounds?.center ?? x);
  const sy = Math.round(y);
  const face = cardFaceBox(source, x, y);
  const sourceLeft = face?.left ?? bounds?.left ?? sx - half;
  const sourceRight = face ? face.left + face.width : bounds?.right ?? sx + half + 1;
  const left = Math.max(sourceLeft - sx, Math.round(col * slotPitch) - dx, -sx);
  const right = Math.min(sourceRight - sx, Math.round((col + 1) * slotPitch) - dx, source.width - sx);
  for (let row = -above; row <= below; row++) {
    const fromY = sy + row;
    const toY = dy + row;
    if (face && (fromY < face.top || fromY >= face.top + face.height)) continue;
    if (fromY < source.rect.y || fromY >= source.rect.y + source.rect.height || toY < 0 || toY >= height) continue;
    const first = (fromY * source.width + sx + left) * 3;
    const start = (toY * width + dx + left) * 3;
    source.rgb.copy(output, start, first, first + (right - left) * 3);
  }
  return { x: dx + x - sx, badgeX: bounds ? dx : undefined };
}

function previousItems(run, plan) {
  const result = new Map();
  for (const item of run.items) {
    const frame = plan.offsets.get(item.list);
    if (!frame || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    const y = frame.position + item.y * frame.height;
    const row = plan.rows.find((entry) => Math.abs(entry.coordinate - y) < plan.pitch * 0.43);
    const col = Math.floor((item.x * frame.width - frame.rect.x) / plan.pitch);
    if (row && col >= 0 && col < 8) {
      const mapped = result.get(row) ?? new Map();
      mapped.set(col, item);
      result.set(row, mapped);
    }
  }
  return result;
}

export async function stitchAndAnalyze(run, tesseract, signal, progress, { references = [], cards = new Map(), art = [] } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'di-ddak-stitch-'));
  const imagePath = join(run.folder, 'collection.png');
  const temporary = join(run.folder, 'collection.tmp.png');
  try {
    const readFrame = frameReader(run);
    const plan = await planRows(run, readFrame, signal, progress);
    if (!plan.rows.length) return;
    run.mosaicOwnsItems ??= !run.items.length;
    const assigned = previousItems(run, plan);
    const rowHeight = Math.ceil(plan.pitch * rowTurns);
    const rowY = Math.round((rowHeight - 1 + plan.pitch * (CARD_CROP_TOP - CARD_CROP_BOTTOM)) / 2);
    // Keep an exportable long image even with very long lists. OCR always uses native row pixels.
    const pixels = plan.width * plan.rows.length * rowHeight;
    const scale = Math.min(1, Math.sqrt(85_000_000 / pixels));
    const exportWidth = Math.max(1, Math.round(plan.width * scale));
    const exportHeight = Math.max(1, Math.floor(rowHeight * scale));
    const strips = [];
    let nextIndex = run.items.reduce((last, item) => Math.max(last, item.index), 0);
    for (const [i, row] of plan.rows.entries()) {
      signal.throwIfAborted();
      const base = [...row.views].sort((a, b) => b.cells.length - a.cells.length || Number(a.cut) - Number(b.cut))[0];
      const sources = await Promise.all(row.views.map(async (pose) => ({ pose, frame: await readFrame(pose.file) })));
      const rgb = Buffer.alloc(plan.width * rowHeight * 3, 237);
      const items = [];
      const views = new Map();
      for (const cell of base.cells) {
        const alternatives = sources.flatMap(({ pose, frame }) => {
          const current = pose.cells.find((entry) => entry.col === cell.col);
          if (!current) return [];
          return [{ file: pose.file, x: current.x, y: pose.y, score: (pose.cut ? 5001 : 0) + brightness(frame, current.x, pose.y, plan.pitch), frame }];
        }).sort((a, b) => a.score - b.score);
        if (!alternatives.length) continue;
        const best = alternatives[0];
        const placement = blitTile(rgb, plan.width, rowHeight, plan.pitch, cell.col, rowY, best.frame, best.x, best.y);
        let item = assigned.get(row)?.get(cell.col);
        if (run.mosaicOwnsItems) {
          if (!item) {
            item = { index: ++nextIndex, detail: null, quantity: null, analyzed: false, reason: '합성 이미지 분석 대기' };
            run.items.push(item);
          }
          if (!item.reviewed && !item.excluded) {
            Object.assign(item, { list: base.file, x: cell.x / base.width, y: base.y / base.height });
          }
        }
        if (item) {
          items.push({ item, ...placement });
          views.set(item.index, alternatives.map(({ frame, ...pose }) => pose));
        }
      }
      const raw = { width: plan.width, height: rowHeight, channels: 3 };
      const file = join(scratch, `row-${i}.png`);
      const exportFile = scale < 1 ? join(scratch, `export-${i}.png`) : file;
      await sharp(rgb, { raw }).png().toFile(file);
      if (scale < 1) await sharp(rgb, { raw }).resize(exportWidth, exportHeight, { fit: 'fill' }).png().toFile(exportFile);
      strips.push({ file, exportFile, items, views });
      progress('스크롤 이미지 합성 중', `반사와 잘림이 적은 카드 선택 ${i + 1} / ${plan.rows.length}줄`);
    }
    signal.throwIfAborted();
    await sharp({ create: { width: exportWidth, height: exportHeight * strips.length, channels: 3, background } })
      .composite(strips.map((strip, i) => ({ input: strip.exportFile, left: 0, top: i * exportHeight })))
      .png({ compressionLevel: 4 }).toFile(temporary);
    signal.throwIfAborted();
    await rename(temporary, imagePath);
    run.stitched = 'collection.png';
    await writeJson(join(run.folder, 'manifest.json'), run);

    let done = 0;
    const needsAnalysis = ({ item }) => !item.excluded && !item.reviewed && !item.detail
      && (!item.analyzed || item.reason || item.printingId === undefined);
    const total = strips.reduce((count, strip) => count + strip.items.filter(needsAnalysis).length, 0);
    let processedRows = 0;
    for (const strip of strips) {
      signal.throwIfAborted();
      const targets = strip.items.filter(needsAnalysis);
      if (!targets.length) continue;
      const rgb = await sharp(strip.file).removeAlpha().raw().toBuffer();
      const stitched = { rgb, width: plan.width, height: rowHeight,
        rect: { x: 0, y: 0, width: plan.width, height: rowHeight } };
      await Promise.all(targets.map(async ({ item, x, badgeX }) => {
        const poses = await Promise.all(strip.views.get(item.index).slice(0, 3).map(async pose => {
          const frame = await readFrame(pose.file);
          return { ...pose, frame, view: observePrinting(frame, pose.x, pose.y) };
        }));
        const identities = new Map();
        for (const { view } of poses) {
          const match = matchGameArt(view);
          if (match) identities.set(match.id, match.rarity);
        }
        let id = item.id ?? (identities.size === 1 ? identities.keys().next().value : undefined);
        let rarity = item.rarity ?? identities.get(id);
        let quantity = item.quantity ?? null;
        for (const pose of poses) {
          if (id && quantity != null) break;
          const read = await readThumbnail(pose.frame, pose.x, pose.y, references, cards, tesseract, signal, art,
            { id, rarity, quantity, view: pose.view });
          id ??= read.id;
          rarity ??= read.rarity;
          quantity ??= read.quantity;
        }
        if (!id || quantity == null) {
          const read = await readThumbnail(stitched, x, rowY, references, cards, tesseract, signal, art,
            { id, rarity, quantity, badgeX });
          id ??= read.id;
          rarity ??= read.rarity;
          quantity ??= read.quantity;
        }
        if (!item.id && identities.size > 1) { id = undefined; rarity = undefined; }
        const printingId = item.printingId !== undefined ? item.printingId
          : id ? resolveCardPrinting(id, poses.map(pose => pose.view)) ?? undefined : undefined;
        const reason = !id ? '목록에서 카드 번호 확인 필요' : quantity === null ? '보유 수량 확인 필요' : '';
        Object.assign(item, { id, rarity, quantity, printingId, analyzed: true, reason });
        done++;
      }));
      progress('합성 이미지 분석 중', `${done} / ${total}칸`);
      if (++processedRows % 10 === 0) await writeJson(join(run.folder, 'manifest.json'), run);
    }
    run.mosaicLayoutVersion = MOSAIC_LAYOUT_VERSION;
    await writeJson(join(run.folder, 'manifest.json'), run);
  } finally {
    await Promise.all([rm(scratch, { recursive: true, force: true }), rm(temporary, { force: true })]);
  }
}
