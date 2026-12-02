import type { CardEffectSection } from '../model';
import type { EffectRun } from './game-effect-layout';
import { gameRuleSections, koreanGameCardTexts, visibleRuleText } from './game-card-localization';

const groups = [
  { label: '키워드', marks: ['000000'] },
  { label: '발동 타이밍', marks: ['000001'] },
  { label: '기타 효과', marks: ['000002', '000004'] }
];
const markGroups = new Map(groups.flatMap(group => group.marks.map(mark => [mark, group.label] as const)));
const labelOrder = new Intl.Collator('ko-KR', { numeric: true });

const badgeVariants = [
  { value: 'jamming', label: '재밍', pattern: /^(?:재밍|jamming|ジャミング|干扰|干擾)$/u },
  { value: 'when-attacking', label: '어택 시', pattern: /^(?:어택시|whenattacking|アタック時|攻击时|攻擊時)$/u },
  { value: 'draw', label: '드로우', pattern: /^(?:\d*드로우|드로우\d+|draw\d+|\d+ドロー|抽\d+[张張]卡)$/u },
  { value: 'reboot', label: '재기동', pattern: /^(?:재기동|reboot|再起動|重启|重啟)$/u },
  { value: '시큐리티어택', label: '시큐리티 어택', pattern: /^(?:시큐리티어택|s어택|securityattack|securitya)\d+$/u },
  { value: '리커버리', label: '리커버리', pattern: /^(?:리커버리\d*(?:덱)?|recovery\d+(?:deck)?)$/u },
  { value: '흡수진화', label: '흡수진화', pattern: /^(?:흡수진화|digisorption)\d*$/u },
  { value: '퇴화', label: '퇴화', pattern: /^(?:퇴화|dedigivolve)\d*$/u },
  { value: '디지버스트', label: '디지버스트', pattern: /^(?:디지버스트|digiburst)\d*$/u },
  { value: '진화시', label: '진화 시', pattern: /^(?:진화시|whendigivolving)$/u }
];

function effectOption(text: string) {
  const label = visibleRuleText(text).trim().replace(/\s+/gu, ' ');
  const value = label.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const variant = badgeVariants.find(({ pattern }) => pattern.test(value));
  return variant ? { value: variant.value, label: variant.label } : { value, label };
}

const options = new Map<string, { value: string; label: string; group: string }>();
for (const text of koreanGameCardTexts()) {
  for (const { runs } of gameRuleSections(text, 'ko')) {
    for (const run of runs) {
      const group = markGroups.get(run.mark ?? '');
      if (!group) continue;
      const option = effectOption(run.text);
      // Some localizations put the recovery keyword outside its deck badge.
      if (option.value && option.value !== '덱' && !options.has(option.value)) {
        options.set(option.value, { ...option, group });
      }
    }
  }
}

export const CARD_EFFECT_GROUPS = groups.map(({ label }) => ({
  label,
  options: [...options.values()].filter(option => option.group === label)
    .sort((a, b) => labelOrder.compare(a.label, b.label))
}));
export const CARD_EFFECT_OPTIONS = CARD_EFFECT_GROUPS.flatMap(group => group.options);

export function isCollectionEffect(value: string): boolean {
  return options.has(value);
}

export function collectionEffectValues(runs: EffectRun[], sections: CardEffectSection[]): string[] {
  const labels = runs.filter(run => run.mark && markGroups.has(run.mark)).map(run => run.text);
  for (const section of sections) {
    for (const match of section.text.matchAll(/【([^】\n]+)】|《([^》\n]+)》/gu)) {
      labels.push(match[1] ?? match[2]);
    }
  }
  return [...new Set(labels.map(label => effectOption(label).value).filter(isCollectionEffect))];
}
