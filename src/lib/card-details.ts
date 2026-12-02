import details from '../../data/card-details.json';
import gameStats from '../../data/game-card-display/cards.json';
import { canonicalCardId } from '../../shared/card-data.mjs';
import { cardPrintings } from '../../shared/card-printings.mjs';
import type { Art, CardEffectSection, Color } from '../model';
import { printingFace, type PrintingFace } from './game-faces';

export type CardArtwork = Art | PrintingFace;

type CardDetails = {
  name?: string;
  image?: Art & { kind: string; sourceUrl: string };
  effects?: {
    sections: CardEffectSection[];
    originalSections?: CardEffectSection[];
    sourceLabel: string;
    sourceUrl: string;
    language: string;
  };
};

const catalog: Record<string, CardDetails> = details.cards;
type CardStats = {
  name: string; type: string; colors: Color[]; rarity: string; level: number | null;
  cost: number | null; dp: number | null; evolution: { color: Color; level: number; cost: number }[];
};
const displayedStats = gameStats as Record<string, CardStats>;
export const PERSONAL_ART_CREDIT = '직접 가져온 이미지';

export function cardDisplayStats(id: string): CardStats | undefined {
  const key = canonicalCardId(id);
  return Object.hasOwn(displayedStats, key) ? displayedStats[key] : undefined;
}

export function cardDetail(id: string): CardDetails | undefined {
  const key = canonicalCardId(id);
  return Object.hasOwn(catalog, key) ? catalog[key] : undefined;
}

export function cardArtCandidates(id: string, local?: Art | null, fallback?: Art | null): CardArtwork[] {
  const korean = cardDetail(id)?.image;
  const printings = cardPrintings(id);
  const base = printings.find(printing => printing.kind === 'base');
  const face = base && printingFace(base);
  const localOptions = [local, local?.alternate, local?.alternate?.alternate].filter((item): item is Art => Boolean(item));
  const thumbnailCredit = '휴대폰 목록 캡처 · 저해상도';
  const personal = localOptions.filter(item => item.credit === PERSONAL_ART_CREDIT);
  const ordered = [
    ...personal,
    face,
    korean?.kind === 'game-ko' ? korean : null,
    ...localOptions.filter(item => item.credit !== thumbnailCredit),
    korean,
    ...localOptions.filter(item => item.credit === thumbnailCredit),
    fallback
  ];
  const seen = new Set<string>();
  return ordered.filter((art): art is CardArtwork => {
    if (!art) return false;
    if ('printingId' in art) return true;
    if (!art.url || seen.has(art.url)) return false;
    seen.add(art.url);
    return true;
  });
}
