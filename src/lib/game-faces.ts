import index from '../../data/game-card-web/index.json';
import { localizedSymbol, type CardLanguage, type GameCardText } from './game-card-localization';
import { gameTextWidth, type GameFaceRule } from './game-effect-layout';
import type { GameFace } from './game-face-layout';

export type PrintingFace = { printingId: string; set: string };
type RecipeSet = Record<string, GameFace>;

const faces = new Map(Object.entries(index).map(([printingId, set]) => [printingId, { printingId, set }]));
const recipes = import.meta.glob<RecipeSet>('../../data/game-card-web/recipes/*.json', { import: 'default' });
const loadedSets = new Map<string, RecipeSet | Promise<RecipeSet>>();
// Keep shared art and symbols decoded while at least one mounted preview needs them.
const previewTextures = new Map<string, { image: HTMLImageElement; ready: Promise<void>; users: number }>();
const sources = import.meta.glob<string>('../../data/game-card-web/textures/*.webp', {
  eager: true, import: 'default', query: '?url&no-inline'
});

export function printingFace(printing: { id: string; faceReference?: string }): PrintingFace | undefined {
  return faces.get(printing.id) ?? (printing.faceReference ? faces.get(printing.faceReference) : undefined);
}

export function loadPrintingFace({ printingId, set }: PrintingFace): GameFace | Promise<GameFace> {
  let entries = loadedSets.get(set);
  if (!entries) {
    const loadSet = recipes[`../../data/game-card-web/recipes/${set}.json`];
    if (!loadSet) return Promise.reject(new Error(`세트 ${set}의 카드 배치를 찾을 수 없습니다.`));
    entries = loadSet().then(
      loaded => { loadedSets.set(set, loaded); return loaded; },
      error => { loadedSets.delete(set); throw error; }
    );
    loadedSets.set(set, entries);
  }

  function findFace(loaded: RecipeSet) {
    return loaded[printingId] ?? Promise.reject(new Error(`가공 ${printingId}의 카드 배치를 찾을 수 없습니다.`));
  }
  return entries instanceof Promise ? entries.then(findFace) : findFace(entries);
}

export function gameFaceAsset(path: string): string {
  return sources[`../../data/game-card-web/${path}`];
}

export function localizeGameFace(face: GameFace, text: GameCardText, language: CardLanguage): GameFace {
  const rules: GameFaceRule[] = [];
  const extraRule = face.rules.some(rule => rule.kind === 'rule') ? undefined : text.rules.rule;
  // Some name-matching rules are blank in Korean. Place their strip above the title in other languages.
  const ruleY = face.frame.top - 11;
  for (const rule of face.rules) {
    const runs = text.rules[rule.kind] ?? (rule.kind === 'lower' ? [{ text: '-' }] : undefined);
    if (runs) {
      const h = extraRule && rule.kind === 'main' ? Math.min(rule.h, ruleY - rule.y) : rule.h;
      rules.push({ ...rule, h, runs });
    }
  }
  if (extraRule) {
    rules.push({ kind: 'rule', x: 25, y: ruleY, w: 312, h: 10, size: 8.6,
      fill: 'white', stroke: '#171717', runs: extraRule });
  }
  if (language === 'ko') return { ...face, rules };

  const values: Record<string, string> = { rolename: text.name, card_type: text.traits, card_type2: text.typeLabel };
  const labels = face.labels.flatMap(label => {
    // The non-Korean retro plate has these labels printed directly on the texture.
    if (label.key.startsWith('retro_')) return [];
    const value = values[label.key];
    if (value === undefined) return [label];
    if (!value) return [];
    const advance = gameTextWidth(value, language);
    const size = Math.min(label.size, label.maxWidth / Math.max(1, advance));
    return [{ ...label, text: value, size, width: advance * size }];
  });
  const symbols = face.symbols.map(symbol => ({ ...symbol, src: localizedSymbol(symbol.src, language) }));
  return { ...face, symbols, labels, rules };
}

export async function preloadPrintingFace(printing: PrintingFace, language: CardLanguage, signal: AbortSignal) {
  const face = await loadPrintingFace(printing);
  if (signal.aborted) return;
  const paths = new Set([face.art, ...face.symbols.map(symbol => localizedSymbol(symbol.src, language))]);
  if (face.portrait) paths.add(face.portrait.src);

  const textures = [...paths].map(path => {
    let texture = previewTextures.get(path);
    if (!texture) {
      const image = new Image();
      image.src = gameFaceAsset(path);
      const ready = image.decode().catch(error => {
        if (previewTextures.get(path)?.image === image) previewTextures.delete(path);
        throw error;
      });
      texture = { image, ready, users: 0 };
      previewTextures.set(path, texture);
    }
    texture.users++;
    return { path, texture };
  });
  signal.addEventListener('abort', () => {
    for (const { path, texture } of textures) {
      if (--texture.users === 0 && previewTextures.get(path) === texture) previewTextures.delete(path);
    }
  }, { once: true });
  await Promise.all(textures.map(({ texture }) => texture.ready));
}
