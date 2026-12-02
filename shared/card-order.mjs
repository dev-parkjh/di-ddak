const code = (id) => typeof id === 'string' ? id.match(/^([A-Z]+\d*)-(\d+)$/) : null;

function anchor(item) {
  const parts = !item.excluded && !item.reason && item.analyzed ? code(item.id) : null;
  return parts ? { prefix: parts[1], number: Number(parts[2]) } : null;
}

export function orderHints(items) {
  const anchors = items.map(anchor);
  const hints = new Map();
  const confirmed = anchors.filter(Boolean);
  const comparable = confirmed.slice(1).flatMap((next, i) => {
    const previous = confirmed[i];
    return previous.prefix === next.prefix && previous.number !== next.number
      ? [Math.sign(next.number - previous.number)] : [];
  });
  const direction = Math.sign(comparable.reduce((sum, value) => sum + value, 0));
  if (comparable.length < 10 || comparable.filter((value) => value === direction).length < comparable.length * 0.92) {
    return hints;
  }
  for (const [index, item] of items.entries()) {
    const halves = [-1, 1].map((side) => {
      const nearby = [];
      for (let offset = 1; offset <= 20 && nearby.length < 6; offset++) {
        const entry = anchors[index + side * offset];
        if (entry) nearby.push(entry);
      }
      return nearby;
    });
    const prefix = halves[0].find((entry) => halves.every((half) => half.filter((seen) => seen.prefix === entry.prefix).length >= 4))?.prefix;
    if (!prefix) continue;
    const [before, after] = halves.map((half) => half.filter((entry) => entry.prefix === prefix));
    const increasing = [...before].reverse().concat(after).map((entry) => direction * entry.number);
    if (new Set(increasing).size < 3 || increasing.some((number, i) => i && number < increasing[i - 1])) continue;
    const a = before[0].number;
    const b = after[0].number;
    if (Math.abs(a - b) > 12) continue;
    hints.set(item.index, { prefix, low: Math.min(a, b), high: Math.max(a, b) });
  }
  return hints;
}

export function isInOrder(id, range) {
  if (!range) return false;
  const parts = code(id);
  return parts?.[1] === range.prefix && Number(parts[2]) >= range.low && Number(parts[2]) <= range.high;
}
