import artIndexUrl from '../../data/card-art-index.json.gz?url';
import { buildArtTemplates, findCatalogArt, findFoilArt } from '../../shared/art-matching.mjs';
import { isInOrder } from '../../shared/card-order.mjs';
import { matchCardPrinting } from '../../shared/card-printing-match.mjs';
import {
  gridGeometry, measureColumns, columnBounds, isInk, locateRows, displacement as distance,
  CARD_CROP_TOP, CARD_CROP_BOTTOM
} from '../../shared/grid-vision.mjs';
import { readBadge } from './browser-badge';
import { matchGameArt } from './game-art-match';
import cardData from '../../data/decks.json';

type Rect = { x: number; y: number; width: number; height: number };
export type GridRow = { y: number; full: boolean; clippedTop: boolean; clippedBottom: boolean; cells: { x: number; col: number }[] };
export type GridFrame = {
  rgb: Uint8Array; width: number; height: number; rect: Rect;
  rows: GridRow[]; empty: boolean; columns: { origin: number; pitch: number } | null;
  pixels: Uint8Array; sampleWidth: number; sampleHeight: number;
};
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

export async function readGridFrame(png: Blob, expected?: {width: number; height: number}): Promise<GridFrame> {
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
    const ctx = canvas(width, height);
    ctx.drawImage(picture, 0, 0);
    const source = rgb(ctx);
    return { rgb: source, columns: measureColumns({ rgb: source, width, rect }), rect, width, height, rows,
      empty: !rows.length, sampleHeight, sampleWidth, pixels };
  } finally { picture.close(); }
}

export function displacement(before: GridFrame, after: GridFrame, direction: number): number {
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
  const p = frame.rect.width / 8, col = columnBounds(frame, x);
  const left = col?.left ?? Math.max(0, Math.round(x - p * 0.49));
  const right = col?.right ?? Math.min(frame.width, Math.round(x + p * 0.49));
  const top = Math.max(frame.rect.y, Math.round(y - p * CARD_CROP_TOP));
  const bottom = Math.min(frame.rect.y + frame.rect.height, Math.round(y + p * CARD_CROP_BOTTOM));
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

type Match = { id?: string; rarity?: string; quantity: number | null; printingId?: string };
export type OrderRange = { prefix: string; low: number; high: number };
export type BrowserRecognizer = { read(frame: GridFrame, x: number, y: number, range?: OrderRange): Match };
async function artTemplates(signal: AbortSignal) {
  const response = await fetch(artIndexUrl, { signal });
  if (!response.ok || !response.body) throw new Error('카드 인식용 도감을 불러오지 못했습니다. 연결을 확인해 주세요.');
  // Some hosts apply Content-Encoding automatically; the response stream is then already plain JSON.
  const data = new Uint8Array(await response.arrayBuffer());
  const blob = new Blob([data]);
  const json = data[0] === 0x1f && data[1] === 0x8b
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json() : await new Response(blob).json();
  signal.throwIfAborted();
  const entries = buildArtTemplates(json, cardData.cards, (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0)));
  if (!entries.length) throw new Error('카드 인식용 도감의 형식을 확인할 수 없습니다.');
  return entries;
}
let cachedArt: Awaited<ReturnType<typeof artTemplates>> | undefined;
export async function createBrowserRecognizer(signal: AbortSignal): Promise<BrowserRecognizer> {
  const entries = cachedArt ??= await artTemplates(signal);
  return { read(frame, x, y, range) {
    signal.throwIfAborted();
    const game = matchGameArt(frame, x, y);
    const candidate = game && (!range || isInOrder(game.id, range)) ? game
      : range ? findFoilArt(entries, frame, x, y, range)
      : findCatalogArt(entries, frame, x, y) ?? findFoilArt(entries, frame, x, y, null);
    const badgeX = columnBounds(frame,x)?.center ?? x;
    return { id: candidate?.id, rarity: candidate && 'rarity' in candidate ? candidate.rarity : undefined,
      quantity: readBadge(frame, badgeX, y),
      printingId: candidate ? matchCardPrinting(candidate.id, frame, x, y, game?.art) ?? undefined : undefined };
  }};
}
