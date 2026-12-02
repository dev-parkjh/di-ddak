import catalog from '../../data/game-card-web/localizations.json';
import { canonicalCardId } from '../../shared/card-data.mjs';
import type { EffectRun, GameFaceRule } from './game-effect-layout';

export const cardLanguages = {
  ko: { label: '한국어', main: '카드 효과', rule: '규칙', inherited: '진화원 효과', security: '시큐리티 효과', empty: '수록된 효과가 없는 카드입니다.' },
  en: { label: 'English', main: 'Card Effect', rule: 'Rule', inherited: 'Inherited Effect', security: 'Security Effect', empty: 'This card has no effects.' },
  ja: { label: '日本語', main: 'カード効果', rule: 'ルール', inherited: '進化元効果', security: 'セキュリティ効果', empty: 'このカードに効果はありません。' },
  'zh-Hans': { label: '简体中文', main: '卡牌效果', rule: '规则', inherited: '进化源效果', security: '安防效果', empty: '此卡牌没有效果。' },
  'zh-Hant': { label: '繁體中文', main: '卡牌效果', rule: '規則', inherited: '進化源効果', security: '安全效果', empty: '此卡牌沒有效果。' }
} as const;

export type CardLanguage = keyof typeof cardLanguages;
export type GameCardText = {
  name: string;
  typeLabel: string;
  traits: string;
  rules: Partial<Record<GameFaceRule['kind'], EffectRun[]>>;
  lowerKind: 'inherited' | 'security';
};
type Localizations = Partial<Record<CardLanguage, GameCardText>>;
const cards = catalog.cards as Record<string, Localizations>;
const printings = catalog.printings as Record<string, Localizations>;
const symbols: Record<string, Partial<Record<CardLanguage, string>>> = catalog.symbols;
export const gameCardUi = catalog.ui;

export function gameCardTexts(id: string, printingId?: string): Localizations {
  const card = canonicalCardId(id);
  if (printingId && Object.hasOwn(printings, printingId)) return printings[printingId];
  return Object.hasOwn(cards, card) ? cards[card] : {};
}

const japaneseKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function gameCardDisplayTexts(id: string, printingId?: string): Localizations {
  const texts = gameCardTexts(id, printingId);
  const { 'zh-Hant': traditional, ...otherLanguages } = texts;
  if (!traditional) return texts;

  // The game's TW column can contain Japanese card text alongside translated UI labels.
  const fields = [traditional.name, traditional.traits, traditional.typeLabel,
    ...Object.values(traditional.rules).flatMap(runs => runs.map(run => run.text))];
  return fields.some(text => japaneseKana.test(text)) ? otherLanguages : texts;
}

export function gameCardSearchTexts(id: string, printingIds: string[]) {
  const texts = new Set([gameCardTexts(id), ...printingIds.map(printingId => gameCardTexts(id, printingId))]);
  return [...texts].flatMap(text => (Object.keys(text) as CardLanguage[]).map(language => ({
    language, text: text[language]!
  })));
}

export function koreanGameCardTexts(): GameCardText[] {
  return [...Object.values(cards), ...Object.values(printings)].flatMap(({ ko }) => ko ? [ko] : []);
}

export function localizedSymbol(src: string, language: CardLanguage): string {
  return symbols[src]?.[language] ?? src;
}

export function visibleRuleText(text: string): string {
  return text.replaceAll('\u200b', ' ');
}

export function gameRuleSections(text: GameCardText, language: CardLanguage) {
  const labels = cardLanguages[language];
  const sections = [
    { label: labels.main, runs: text.rules.main },
    { label: labels.rule, runs: text.rules.rule },
    { label: labels[text.lowerKind], runs: text.rules.lower }
  ];
  return sections.flatMap(({ label, runs }) => {
    const content = visibleRuleText(runs?.map(run => run.text).join('') ?? '').trim();
    return runs && content && !/^[-–—]$/u.test(content) ? [{ label, runs }] : [];
  });
}
