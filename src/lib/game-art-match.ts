import reference from '../../data/game-card-hashes.json';
import { gameArtDistance, listArtHashes, unpackGameArtHash } from '../../shared/game-art-hash.mjs';

type Frame = {
  rgb: Uint8Array; width: number; height: number;
  rect: { x: number; y: number; width: number; height: number };
  columns?: { origin: number; pitch: number } | null;
};

const ids = Object.keys(reference);
const prints = Object.values(reference).map(hashes => hashes.map(unpackGameArtHash));

export function matchGameArt(frame: Frame, x: number, y: number) {
  const art = listArtHashes(frame, x, y);
  const distances = new Uint16Array(ids.length).fill(384);
  for (const actual of art) {
    for (let id = 0; id < prints.length; id++) {
      for (const hash of prints[id]) distances[id] = Math.min(distances[id], gameArtDistance(actual, hash));
    }
  }
  let best = -1, score = 384, second = 384;
  for (let i = 0; i < distances.length; i++) {
    const distance = distances[i];
    if (distance < score) { second = score; score = distance; best = i; }
    else if (distance < second) second = distance;
  }
  return best >= 0 && score <= 77 && second - score >= 22 ? { id: ids[best], score, art } : null;
}
