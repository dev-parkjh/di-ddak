import sharp from 'sharp';
import { run } from './process.mjs';
import { CARD_ID, RARITIES } from './catalog.mjs';

import { gridGeometry, isInk, locateRows } from '../shared/grid-vision.mjs';
export { gridGeometry, columnBounds, measureColumns, displacement, CARD_CROP_TOP, CARD_CROP_BOTTOM } from '../shared/grid-vision.mjs';

function region(rect) {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

export async function gridFrame(png, expected) {
  const { width, height } = await sharp(png).metadata();
  const rect = gridGeometry(width, height);
  if (expected && (expected.width !== width || expected.height !== height)) {
    throw new Error('캡처 중 기기 화면 크기가 바뀌었습니다.');
  }
  const [panel, filter] = await Promise.all([
    sharp(png).extract({
      left: rect.x, top: Math.round(height * 0.15),
      width: Math.round(rect.width * 0.42), height: Math.round(height * 0.05)
    }).resize(18, 4, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
    sharp(png).extract({
      left: Math.round(rect.x + rect.width * 0.91), top: Math.round(height * 0.156),
      width: Math.round(rect.width * 0.078), height: Math.round(height * 0.033)
    }).resize(10, 4, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  ]);
  let bright = 0;
  for (let i = 0; i < panel.length; i += 3) {
    const [r, g, b] = panel.subarray(i, i + 3);
    if (r > 197 && g > 197 && b > 197 && Math.max(r, g, b) - Math.min(r, g, b) < 34) bright++;
  }
  let blue = 0;
  for (let i = 0; i < filter.length; i += 3) {
    const [r, g, b] = filter.subarray(i, i + 3);
    if (g > 120 && b > r + 32) blue++;
  }
  if (bright < 48 || blue < 14) {
    throw new Error('카드 목록 화면을 확인하지 못했습니다. 카드 → 카드 목록을 열어 주세요.');
  }

  const sampleWidth = 96;
  const sampleHeight = Math.round(rect.height / 2);
  const pixels = await sharp(png).extract(region(rect))
    .resize(sampleWidth, sampleHeight, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const frame = { png, width, height, rect, pixels, sampleWidth, sampleHeight };
  frame.rows = locateRows(frame);
  if (!frame.rows.length) {
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 3) {
      if (isInk(pixels, i)) ink++;
    }
    frame.empty = ink < pixels.length / 3 * 0.037;
    if (!frame.empty) throw new Error('카드 그리드의 화면 배치가 지원 범위를 벗어났습니다.');
  }
  return frame;
}

function detailBox(width, height, kind, anchored) {
  // The game's landscape layout uses height-scaled offsets on wide screens.
  const origin = anchored ? width / 2 : 0;
  const unit = anchored ? height : width;
  const spec = kind === 'id'
    ? (anchored ? [0.49, 0.086, 0.208, 0.041] : [0.709, 0.086, 0.09, 0.041])
    : (anchored ? [0.857, 0.132, 0.101, 0.046] : [0.855, 0.132, 0.07, 0.046]);
  const left = Math.max(0, Math.min(width - 2, Math.round(origin + spec[0] * unit)));
  return {
    left, top: Math.round(spec[1] * height),
    width: Math.min(width - left, Math.round(spec[2] * unit)), height: Math.round(spec[3] * height)
  };
}

export async function looksLikeDetail(png) {
  const { width, height } = await sharp(png).metadata();
  if (width < 250 || width < height) return false;
  const [edge, card] = await Promise.all([
    sharp(png).extract({
      left: Math.round(width * 0.06), top: Math.round(height * 0.2),
      width: Math.round(width * 0.028), height: Math.round(height * 0.62)
    }).resize(3, 12, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
    sharp(png).extract({
      left: Math.round(width * 0.155), top: Math.round(height * 0.15),
      width: Math.round(width * 0.81), height: Math.round(height * 0.7)
    }).resize(24, 20, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  ]);
  return edge.filter((value) => value < 105).length >= edge.length * 0.92
    && card.filter((value) => value > 125).length >= card.length * 0.17;
}

async function recognize(path, png, box, mode, signal, invert = false, digitsOnly = false) {
  const gray = sharp(png).extract(box).extractChannel('green');
  let image;
  if (digitsOnly) {
    const pixels = await gray.raw().toBuffer();
    const mask = Buffer.from(pixels.map((pixel) => pixel >= 135 ? 0 : 255));
    image = sharp(mask, { raw: { width: box.width, height: box.height, channels: 1 } }).resize({ height: 80 });
  } else {
    image = gray.resize({ height: 70 });
    if (invert) image = image.negate();
  }
  const buffer = await image.extend({ top: 16, bottom: 16, left: 16, right: 16,
    background: invert || digitsOnly ? 'white' : 'black' }).png().toBuffer();
  const args = ['stdin', 'stdout', '-l', 'eng', '--psm', String(mode)];
  if (digitsOnly) args.push('-c', 'tessedit_char_whitelist=0123456789');
  const { stdout } = await run(path, [...args, 'tsv'], { input: buffer, signal, timeout: 8_000 });
  return stdout.toString().split(/\r?\n/).slice(1).flatMap((line) => {
    const columns = line.split('\t');
    return columns[11]?.trim() ? [{ text: columns[11].trim(), confidence: Number(columns[10]) }] : [];
  });
}

function fromCode(words) {
  const text = words.map((word) => word.text).join(' ').toUpperCase()
    .replace(/[‐‑–—−]/g, '-').replace(/\s*-\s*/g, '-');
  const match = text.match(/\b([A-Z]{1,4}\d{0,3}-\d{2,4})\b\s*(SEC|SR|[CURP])?\b/);
  if (!match || !CARD_ID.test(match[1])) return {};
  const confidence = Math.max(...words.filter((word) => word.text.includes('-')).map((word) => word.confidence), -1);
  return { id: match[1], rarity: RARITIES.includes(match[2]) ? match[2] : '', confidence };
}

async function readCode(png, box, tesseract, signal) {
  const code = fromCode(await recognize(tesseract, png, box, 7, signal));
  if (code.id && code.confidence >= 67) return code;
  const alternate = fromCode(await recognize(tesseract, png, box, 7, signal, true));
  return (alternate.confidence ?? -1) > (code.confidence ?? -1) ? alternate : code;
}

// Unowned cards can have a readable number without a quantity badge.
export async function detailCardId(png, tesseract, signal) {
  if (!await looksLikeDetail(png)) return null;
  const { width, height } = await sharp(png).metadata();
  const code = await readCode(png, detailBox(width, height, 'id', width / height >= 2.17), tesseract, signal);
  return code.confidence >= 67 ? code.id : null;
}

async function tightDigitBox(png, box) {
  const pixels = await sharp(png).extract(box).extractChannel('green').raw().toBuffer();
  let left = box.width;
  let right = -1;
  let top = box.height;
  let bottom = -1;
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      if (pixels[y * box.width + x] < 145) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top) return null;
  const padding = Math.max(3, Math.round((bottom - top) * 0.23));
  const x = Math.max(0, left - padding);
  const y = Math.max(0, top - padding);
  return {
    left: box.left + x,
    top: box.top + y,
    width: Math.min(box.width, right + padding + 1) - x,
    height: Math.min(box.height, bottom + padding + 1) - y
  };
}

export async function readDetail(png, tesseract, signal) {
  let dimensions;
  try {
    dimensions = await sharp(png).metadata();
  } catch {
    return { reason: '이미지 파일을 열 수 없습니다.' };
  }
  const { width, height } = dimensions;
  if (!(await looksLikeDetail(png))) return { reason: '카드 상세 화면을 확인할 수 없습니다.' };
  const anchored = width / height >= 2.17;
  const idBox = detailBox(width, height, 'id', anchored);
  const quantityBox = detailBox(width, height, 'quantity', anchored);
  const [code, countWords] = await Promise.all([
    readCode(png, idBox, tesseract, signal),
    recognize(tesseract, png, quantityBox, 7, signal)
  ]);
  let count = countWords.find((word) => /^\d{1,4}$/.test(word.text));
  if (!count || count.confidence < 65) {
    const alternate = (await recognize(tesseract, png, quantityBox, 10, signal, true))
      .find((word) => /^\d{1,4}$/.test(word.text));
    if ((alternate?.confidence ?? -1) > (count?.confidence ?? -1)) count = alternate;
  }
  if (!count || count.confidence < 65) {
    const tightBox = await tightDigitBox(png, quantityBox);
    if (tightBox) {
      const alternate = (await recognize(tesseract, png, tightBox, 7, signal, true, true))
        .find((word) => /^\d{1,4}$/.test(word.text));
      if ((alternate?.confidence ?? -1) > (count?.confidence ?? -1)) count = alternate;
    }
  }
  const quantity = count ? Number(count.text) : null;
  const reason = !code.id ? '카드 번호 인식 실패'
    : quantity === null ? '보유 수량 인식 실패'
    : code.confidence < 67 || count.confidence < 65 ? '인식 결과 확인 필요' : '';
  return { id: code.id, rarity: code.rarity, quantity, reason };
}
