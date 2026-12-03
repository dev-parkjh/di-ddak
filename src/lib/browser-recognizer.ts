import artIndexUrl from '../../data/card-art-index.json.gz?url';
import cardData from '../../data/decks.json';
import { buildArtTemplates, findCatalogArt, findFoilArt } from '../../shared/art-matching.mjs';
import { isInOrder } from '../../shared/card-order.mjs';
import { matchGameArt, observePrinting } from '../../shared/card-printing-match.mjs';
import { columnBounds } from '../../shared/grid-vision.mjs';
import { readBadge } from './browser-badge';
import type { GridFrame } from './browser-vision';

type Match = { id?: string; rarity?: string; quantity: number | null; view: ReturnType<typeof observePrinting> };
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
    const view = observePrinting(frame, x, y);
    const game = matchGameArt(view);
    const candidate = game && (!range || isInOrder(game.id, range)) ? game
      : range ? findFoilArt(entries, frame, x, y, range)
      : findCatalogArt(entries, frame, x, y) ?? findFoilArt(entries, frame, x, y, null);
    const badgeX = columnBounds(frame,x)?.center ?? x;
    return { id: candidate?.id, rarity: candidate && 'rarity' in candidate ? candidate.rarity : undefined,
      quantity: readBadge(frame, badgeX, y),
      view };
  }};
}
