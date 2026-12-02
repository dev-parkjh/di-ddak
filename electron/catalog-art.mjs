import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { buildArtTemplates } from '../shared/art-matching.mjs';
export { findCatalogArt, frameColor, compareWithoutGlare, foilCandidates, findFoilArt } from '../shared/art-matching.mjs';

const INDEX = new URL('../data/card-art-index.json.gz', import.meta.url);
const CATALOG = new URL('../data/decks.json', import.meta.url);
let loaded;

export function catalogArt() {
  loaded ??= Promise.all([
    readFile(INDEX),
    readFile(CATALOG, 'utf8').then((value) => JSON.parse(value).cards).catch(() => ({}))
  ]).then(([bytes, metadata]) => buildArtTemplates(JSON.parse(gunzipSync(bytes).toString('utf8')), metadata, value => Buffer.from(value, 'base64'))).catch(() => []);
  return loaded;
}
