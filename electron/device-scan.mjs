import { connect } from './adb.mjs';
import { catalogArt } from './catalog-art.mjs';
import { scanDevice } from './scanner.mjs';
import { readJson, writeJson } from './storage.mjs';
import { learnSavedRun, referenceIndex, saveReferences } from './thumbnails.mjs';

export async function runDeviceScan({ session, serial, ocr, signal, progress, previous, catalog, thumbnailCache, confirmDetails }) {
  const device = await connect(serial);
  const references = referenceIndex(await readJson(thumbnailCache, null).catch(() => null));
  await learnSavedRun(references, previous, signal);
  const cards = new Map(catalog.map((card) => [card.id, card]));
  try {
    await scanDevice(session, device, ocr, signal, progress, {
      previous, references, cards, art: await catalogArt(), confirmDetails: confirmDetails === true
    });
  } finally {
    if (references.length) await writeJson(thumbnailCache, saveReferences(references))
      .catch((error) => console.warn('썸네일 저장 실패:', error.message));
  }
}
