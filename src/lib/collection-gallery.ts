import type { CollectionCard } from './collection-catalog';
import type { CollectionPrinting } from './collection-printings';

const overscan = 2;
const captionHeight = 60;

export function collectionGalleryLayout(width: number, targetWidth: number, showRelations: boolean, showPrintings: boolean) {
  const compact = targetWidth <= 540;
  const minWidth = compact ? 125 : 152;
  const columnGap = compact ? 9 : 13;
  const rowGap = compact ? 15 : 19;
  const inset = compact ? 13 : 21;
  const columns = Math.max(1, Math.floor((targetWidth - inset * 2 + columnGap) / (minWidth + columnGap)));
  const faceWidth = Math.max(0, (width - inset * 2 - (columns - 1) * columnGap) / columns);
  const caption = captionHeight + (showPrintings ? 18 : 0);
  const rowHeight = faceWidth * 7 / 5 + caption + (showRelations ? 24 : 0);
  return { columns, rowHeight, rowGap, stride: rowHeight + rowGap, inset, columnGap, captionHeight: caption };
}

export type GalleryCard = {
  key: string;
  card: CollectionCard;
  quantity: number | null;
  printing?: CollectionPrinting;
  unassigned?: number;
};

export function collectionGalleryTiles(groups: GalleryCard[][]) {
  return groups.flat().map((card, index) => ({ ...card, index }));
}

export function collectionGalleryRows(rowCount: number, stride: number, top: number, bottom: number) {
  const start = Math.min(rowCount, Math.max(0, Math.floor(top / stride) - overscan));
  const end = Math.min(rowCount, Math.max(start, Math.ceil(bottom / stride) + overscan));
  return { start, end };
}
