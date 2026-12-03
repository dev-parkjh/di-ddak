import { join } from 'node:path';
import sharp from 'sharp';
import { identifySavedPrintings } from '../shared/card-printing-match.mjs';
import { gridGeometry, measureColumns } from '../shared/grid-vision.mjs';

export function savedPrintings(scan, cardId) {
  return identifySavedPrintings(scan.items, cardId, async (file) => {
    const { data: rgb, info: { width, height } } = await sharp(join(scan.folder, file))
      .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const rect = gridGeometry(width, height);
    return { rgb, width, height, rect, columns: measureColumns({ rgb, width, rect }) };
  }, scan.captureFrames);
}
