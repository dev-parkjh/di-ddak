import {
  cardEvidenceBox, gridGeometry, measureColumns, isInk, locateRows, displacement as distance,
  CARD_CROP_TOP, CARD_CROP_BOTTOM
} from '../../shared/grid-vision.mjs';

type Rect = { x: number; y: number; width: number; height: number };
export type GridRow = { y: number; full: boolean; clippedTop: boolean; clippedBottom: boolean; cells: { x: number; col: number }[] };
export type GridSample = {
  width: number; height: number; rect: Rect;
  rows: GridRow[]; empty: boolean;
  pixels: Uint8Array; sampleWidth: number; sampleHeight: number;
};
export type GridFrame = GridSample & { rgb: Uint8Array; columns: { origin: number; pitch: number } | null };
type Dimensions = { width: number; height: number };
type Canvas = OffscreenCanvasRenderingContext2D;
function canvas(width: number, height: number) {
  const node = new OffscreenCanvas(width, height);
  const ctx = node.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('이 브라우저에서 카드 캡처 픽셀을 읽을 수 없습니다.');
  return ctx;
}
function rgb(ctx: Canvas) {
  const { width, height } = ctx.canvas;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const out = new Uint8Array(width * height * 3);
  for (let i = 0, p = 0; i < pixels.length; i += 4) {
    out[p++] = pixels[i]; out[p++] = pixels[i+1]; out[p++] = pixels[i+2];
  }
  return out;
}

function sample(picture: ImageBitmap, bounds: Rect, width: number, height: number) {
  const ctx = canvas(width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, width, height);
  return rgb(ctx);
}

export function readGridFrame(png: Blob, expected?: Dimensions): Promise<GridFrame>;
export function readGridFrame(png: Blob, expected: Dimensions | undefined, mode: 'scroll'): Promise<GridSample>;
export async function readGridFrame(png: Blob, expected?: Dimensions, mode?: 'scroll'): Promise<GridSample | GridFrame> {
  const picture = await createImageBitmap(png);
  try {
    const { width, height } = picture;
    if (expected && (width !== expected.width || height !== expected.height)) throw new Error('캡처 중 기기 화면 크기가 바뀌었습니다.');
    const rect = gridGeometry(width, height);
    const panel = sample(picture, { x: rect.x, y: height * 0.15, width: rect.width * 0.42, height: height * 0.05 }, 18, 4);
    const filter = sample(picture, { x: rect.x + rect.width * 0.91, y: height * 0.156, width: rect.width * 0.078, height: height * 0.033 }, 10, 4);
    let bright = 0, blue = 0;
    for (let i = 0; i < panel.length; i += 3) {
      const low = Math.min(panel[i], panel[i+1], panel[i+2]);
      if (low > 197 && Math.max(panel[i], panel[i+1], panel[i+2]) - low < 34) bright++;
    }
    for (let i = 0; i < filter.length; i += 3) if (filter[i+1] > 120 && filter[i+2] > filter[i] + 32) blue++;
    if (bright < 48 || blue < 14) throw new Error('알리시온에서 카드 → 카드 목록을 열고 보유 중인 카드만 표시하세요.');
    const sampleWidth = 96, sampleHeight = Math.round(rect.height / 2);
    const pixels = sample(picture, rect, sampleWidth, sampleHeight);
    const rows = locateRows({ pixels, sampleWidth, sampleHeight, rect }) as GridRow[];
    if (!rows.length) {
      let ink = 0;
      for (let i = 0; i < pixels.length; i += 3) if (isInk(pixels, i)) ink++;
      if (ink > pixels.length / 3 * 0.037) throw new Error('카드 목록에서 지원하는 그리드를 확인하지 못했습니다.');
    }
    const grid = { rect, width, height, rows, empty: !rows.length, sampleHeight, sampleWidth, pixels };
    // Scroll alignment needs only the sampled rows. The analysis pass reopens the saved PNG.
    if (mode === 'scroll') return grid;
    const ctx = canvas(width, height);
    ctx.drawImage(picture, 0, 0);
    const source = rgb(ctx);
    return { ...grid, rgb: source, columns: measureColumns({ rgb: source, width, rect }) };
  } finally { picture.close(); }
}

export function displacement(before: GridSample, after: GridSample, direction: number): number {
  return distance(before, after, direction);
}

export function cardExposure(frame: GridFrame, x: number, y: number, row: GridRow): number {
  const pitch = frame.rect.width / 8;
  let score = row.clippedTop || row.clippedBottom || y - pitch * CARD_CROP_TOP < frame.rect.y
    || y + pitch * CARD_CROP_BOTTOM > frame.rect.y + frame.rect.height ? 5001 : 0;
  for (let yy = -5; yy <= 3; yy++) for (let xx = -4; xx <= 4; xx++) {
    const i = (Math.round(y + yy * pitch * 0.077) * frame.width + Math.round(x + xx * pitch * 0.073)) * 3;
    score += Math.max(0, Math.min(frame.rgb[i], frame.rgb[i+1], frame.rgb[i+2]) - 210);
  }
  return score;
}

export async function cropCardEvidence(frame: GridFrame, x: number, y: number): Promise<Blob> {
  const box = cardEvidenceBox(frame, x, y);
  if (!box) throw new Error('저장된 화면에서 카드 위치를 찾지 못했습니다.');
  const { left, top } = box;
  const right = left + box.width, bottom = top + box.height;
  const ctx = canvas(right - left, bottom - top);
  const image = ctx.createImageData(right-left, bottom-top);
  let at = 0;
  for (let yy=top; yy<bottom; yy++) {
    let i=(yy * frame.width + left) * 3;
    for (let xx=left; xx<right; xx++) {
      image.data[at++] = frame.rgb[i++]; image.data[at++] = frame.rgb[i++]; image.data[at++] = frame.rgb[i++]; image.data[at++] = 255;
    }
  }
  ctx.putImageData(image,0,0);
  return ctx.canvas.convertToBlob({ type: 'image/png' });
}
