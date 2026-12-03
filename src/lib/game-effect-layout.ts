import koAdvances from '../../data/game-card-web/fonts/ko-advances.json';
import localizedAdvances from '../../data/game-card-web/fonts/localized-advances.json';
import type { CardLanguage } from './game-card-localization';

export type EffectRun = { text: string; mark?: string };
export type GameFaceRule = {
  kind: 'main' | 'lower' | 'rule';
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  fill: string;
  stroke?: string;
  runs: EffectRun[];
};

type Token = EffectRun & { em: number };
export type EffectBadge = { mark: string; x: number; y: number; w: number; h: number };
type TextSpan = { text: string; x: number; width: number; mark?: string };
type TokenLine = { tokens: Token[]; hardBreak: boolean };
type Line = { baseline: number; hardBreak: boolean; spans: TextSpan[] };
type Layout = { size: number; badges: EffectBadge[]; lines: Line[] };

const advances: Record<CardLanguage, Record<string, number>> = { ko: koAdvances, ...localizedAdvances };
const invisiblePadding = '\u200b'; // TMP uses the advance of a hidden lowercase "a".
const badgeHeight = 1.35;

export function gameTextWidth(text: string, language: CardLanguage): number {
  const glyphs = advances[language];
  let width = 0;
  for (const char of text) {
    const key = char === invisiblePadding ? 'a' : char;
    width += glyphs[key] ?? advances.ko[key] ?? advances.ko['가'];
  }
  return width;
}

function tokensFor(runs: EffectRun[], language: CardLanguage): Token[] {
  return runs.flatMap(({ text, mark }) => {
    // CJK text can wrap between characters. Latin words, numbers and timing chips stay together.
    const pattern = language === 'ko'
      ? /[가-힣]|[^가-힣\s\u200b]+|\u200b|[^\S\n]+|\n/gu
      : /[\p{sc=Hangul}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[^\p{sc=Hangul}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\s\u200b]+|\u200b|[^\S\n]+|\n/gu;
    const parts = mark ? [text] : text.match(pattern) ?? [];
    return parts.map(part => ({ text: part, mark, em: gameTextWidth(part, language) }));
  });
}

function wrap(tokens: Token[], maxEm: number): TokenLine[] | undefined {
  const lines: TokenLine[] = [{ tokens: [], hardBreak: false }];
  let used = 0;
  for (const token of tokens) {
    if (token.text === '\n') {
      lines.push({ tokens: [], hardBreak: true });
      used = 0;
      continue;
    }
    const space = !token.text.trim() || token.text === invisiblePadding;
    if (!space && used && used + token.em > maxEm) {
      lines.push({ tokens: [], hardBreak: false });
      used = 0;
    }
    if (!used && space) continue;
    if (!space && token.em > maxEm) return undefined;
    lines[lines.length - 1].tokens.push(token);
    used += token.em;
  }
  return lines;
}

function stripLayout(rule: GameFaceRule, language: CardLanguage): Layout {
  const runs = rule.runs.map(run => ({ ...run, text: run.text.replaceAll(invisiblePadding, ' ') }));
  const padding = rule.h * .36;
  const emWidth = runs.reduce((sum, run) => sum + gameTextWidth(run.text, language), 0);
  const size = Math.min(rule.size, (rule.w - padding * runs.length) / Math.max(1, emWidth));
  const heading: Line = { baseline: rule.y + (rule.h + size * .73) / 2, hardBreak: false, spans: [] };
  const layout: Layout = { size, badges: [], lines: [heading] };
  let x = rule.x + rule.w - emWidth * size - padding * runs.length;
  for (const run of runs) {
    const width = gameTextWidth(run.text, language) * size;
    if (run.mark) layout.badges.push({ mark: run.mark, x, y: rule.y, w: width + padding, h: rule.h });
    heading.spans.push({ text: run.text, mark: run.mark, x: x + padding / 2, width });
    x += width + padding;
  }
  return layout;
}

// Recipe rules are immutable. Reuse their layout when a virtualized card mounts again.
const layouts = new WeakMap<GameFaceRule, Partial<Record<CardLanguage, Layout>>>();

export function layoutEffect(rule: GameFaceRule, language: CardLanguage = 'ko'): Layout {
  let byLanguage = layouts.get(rule);
  if (!byLanguage) {
    byLanguage = {};
    layouts.set(rule, byLanguage);
  }
  return byLanguage[language] ??= fitEffect(rule, language);
}

function fitEffect(rule: GameFaceRule, language: CardLanguage): Layout {
  if (rule.kind === 'rule') return stripLayout(rule, language);
  const tokens = tokensFor(rule.runs, language);
  const lineAdvance = language === 'en' ? 1.43 : 1.47;
  // Fit in quarter-unit steps on the fixed card viewBox. The same layout works at any display size.
  let low = 1, high = Math.max(1, Math.floor(rule.size * 4));
  let size = .25;
  let wrapped: TokenLine[] = [];
  while (low <= high) {
    const step = Math.floor((low + high) / 2);
    const candidate = step / 4;
    const lines = wrap(tokens, rule.w / candidate);
    if (lines && ((lines.length - 1) * lineAdvance + badgeHeight) * candidate <= rule.h) {
      size = candidate;
      wrapped = lines;
      low = step + 1;
    } else {
      high = step - 1;
    }
  }

  const badges: EffectBadge[] = [];
  const lines = wrapped.map(({ tokens, hardBreak }, index) => {
    const y = rule.y + index * size * lineAdvance;
    const spans: TextSpan[] = [];
    let x = rule.x;
    for (const token of tokens) {
      const width = token.em * size;
      if (token.mark) {
        badges.push({ mark: token.mark, x, y: y - size * .08, w: width, h: size * badgeHeight });
        const text = token.text.replaceAll(invisiblePadding, ' ');
        const label = text.trim();
        const left = gameTextWidth(token.text.match(/^[\s\u200b]*/u)?.[0] ?? '', language) * size;
        const right = gameTextWidth(token.text.match(/[\s\u200b]*$/u)?.[0] ?? '', language) * size;
        if (left) spans.push({ text: ' ', mark: token.mark, x, width: left });
        spans.push({ text: label, mark: token.mark, x: x + left, width: width - left - right });
        if (right) spans.push({ text: ' ', mark: token.mark, x: x + width - right, width: right });
      } else if (token.text !== invisiblePadding) {
        const previous = spans[spans.length - 1];
        if (previous && previous.text.trim() && !previous.mark && Math.abs(previous.x + previous.width - x) < .001) {
          previous.text += token.text;
          previous.width += width;
        } else {
          spans.push({ text: token.text, x, width });
        }
      } else if (spans.length) {
        // Keep the gap as actual whitespace in selections and copies across badge boundaries.
        spans.push({ text: ' ', x, width });
      }
      x += width;
    }
    return { baseline: y + size * .96, hardBreak, spans };
  });
  return { size, badges, lines };
}
