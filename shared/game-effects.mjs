const sectionLabels = new Set(['카드 효과', '진화원 효과', '시큐리티 효과']);

/** @returns {{ label: string, text: string }[] | undefined} */
export function gameEffectSections(value) {
  if (!Array.isArray(value) || value.length > 16) return;
  for (const section of value) {
    if (!sectionLabels.has(section?.label) || typeof section.text !== 'string'
        || !section.text.trim() || section.text.length > 8192) return;
  }
  return value.map(({ label, text }) => ({ label, text }));
}
