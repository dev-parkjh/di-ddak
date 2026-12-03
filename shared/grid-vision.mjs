export const MOSAIC_LAYOUT_VERSION = 4;
export const CARD_CROP_TOP = 0.72;
export const CARD_CROP_BOTTOM = 0.68;

export function gridGeometry(width, height) {
  if (width / height < 1.72) throw new Error('알리시온 카드 목록을 가로 화면으로 열어 주세요.');
  return {
    x: Math.round(width / 2 - height * 0.782),
    y: Math.round(height * 0.222),
    width: Math.round(height * 1.676),
    height: Math.round(height * 0.7)
  };
}

export function measureColumns({ rgb, width, rect }) {
  const pitch = rect.width / 8;
  const top = Math.round(rect.y + pitch * 0.27);
  const bottom = Math.round(rect.y + rect.height - pitch * 0.12);
  const step = Math.max(1, Math.round(pitch * 0.014));
  // On wide displays the old left-margin probe lands outside the panel. Recover
  // its neutral background from samples inside the list, including empty slots.
  const colors = new Map();
  for (let y = top; y < bottom; y += step * 4) {
    for (let x = rect.x; x < rect.x + rect.width; x += step * 3) {
      const i = (y * width + x) * 3;
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      if (Math.min(r, g, b) < 200 || Math.max(r, g, b) - Math.min(r, g, b) > 6) continue;
      const key = (r << 16) | (g << 8) | b;
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
  }
  const mode = [...colors].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (mode === undefined) return null;
  const background = [mode >> 16, (mode >> 8) & 255, mode & 255];

  const gaps = [];
  for (let col = 1; col < 8; col++) {
    const expected = rect.x + (col - 0.03) * pitch;
    const left = Math.max(0, Math.round(expected - pitch * 0.36));
    const right = Math.min(width, Math.round(expected + pitch * 0.36));
    const spans = [];
    for (let x = left; x < right; x++) {
      let hits = 0;
      let samples = 0;
      for (let y = top; y < bottom; y += step) {
        const i = (y * width + x) * 3;
        if (Math.abs(rgb[i] - background[0]) <= 2 && Math.abs(rgb[i + 1] - background[1]) <= 2
            && Math.abs(rgb[i + 2] - background[2]) <= 2) hits++;
        samples++;
      }
      if (hits < samples * 0.88) continue;
      const last = spans.at(-1);
      if (last?.right === x - 1) last.right = x;
      else spans.push({ left: x, right: x });
    }
    const gap = spans.filter((span) => span.left > left && span.right < right - 1
      && span.right - span.left < pitch * 0.10)
      .sort((a, b) => (b.right - b.left) - (a.right - a.left))[0];
    if (gap) gaps.push({ col, x: (gap.left + gap.right) / 2 });
  }

  // A consistent run of gutters distinguishes the grid from a light border or empty card slot.
  if (gaps.length < 4) return null;
  const pitches = gaps.flatMap((a, i) => gaps.slice(i + 1).map((b) => (b.x - a.x) / (b.col - a.col)));
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const measuredPitch = median(pitches);
  const origin = median(gaps.map((gap) => gap.x - gap.col * measuredPitch));
  if (Math.abs(measuredPitch / pitch - 1) > 0.09 || Math.abs(origin - rect.x) > pitch * 0.40
      || origin < 0 || origin + measuredPitch * 8 > width
      || gaps.filter((gap) => Math.abs(gap.x - origin - gap.col * measuredPitch) <= pitch * 0.022).length < 4) return null;
  return { origin, pitch: measuredPitch };
}

export function columnBounds(frame, x) {
  if (!frame.columns) return null;
  const { origin, pitch } = frame.columns;
  const col = Math.floor((x - origin) / pitch);
  if (col < 0 || col >= 8) return null;
  return { left: Math.round(origin + col * pitch), right: Math.round(origin + (col + 1) * pitch),
    center: origin + (col + 0.5) * pitch };
}

// Search from the neutral drop shadow into the face. The median jump along
// each side suppresses rounded corners, badges and isolated artwork strokes.
export function cardFaceBox(frame, x, y) {
  const column = columnBounds(frame, x);
  if (!column) return null;
  const { rgb, width, rect } = frame;
  const { pitch } = frame.columns;
  const cx = column.center;
  const top = rect.y, bottom = top + rect.height;
  function edge(vertical, side, expected, radius, along, span) {
    let best = null, score = 7;
    for (let pos = Math.round(expected - radius); pos <= Math.round(expected + radius); pos++) {
      const jumps = [];
      for (let k = -8; k <= 8; k++) {
        const axis = Math.round(along + span * k / 8);
        const xx = vertical ? pos : axis, yy = vertical ? axis : pos;
        const ox = vertical ? xx - side : xx, oy = vertical ? yy : yy - side;
        if (Math.min(xx, ox) < 0 || Math.max(xx, ox) >= width || Math.min(yy, oy) < top || Math.max(yy, oy) >= bottom) continue;
        const i = (yy * width + xx) * 3, j = (oy * width + ox) * 3;
        const r = rgb[j], g = rgb[j + 1], b = rgb[j + 2];
        const neutral = Math.min(r, g, b) >= 140 && Math.max(r, g, b) - Math.min(r, g, b) < 25;
        jumps.push(neutral ? Math.max(Math.abs(rgb[i]-r), Math.abs(rgb[i+1]-g), Math.abs(rgb[i+2]-b)) : 0);
      }
      if (jumps.length < 9) continue;
      jumps.sort((a,b) => a-b);
      const strength = jumps[jumps.length >> 1] - Math.abs(pos - expected) / pitch * 100;
      if (strength > score) { score = strength; best = pos; }
    }
    return best;
  }
  const left = edge(true, 1, cx - pitch * .45, pitch * .037, y, pitch * .36);
  const right = edge(true, -1, cx + pitch * .45, pitch * .037, y, pitch * .36);
  if (left === null || right === null || Math.abs((right-left+1) / pitch - .90) > .045) return null;
  const half = pitch * .675;
  const first = edge(false, 1, y - half, pitch * .11, cx, pitch * .32);
  const last = edge(false, -1, y + half, pitch * .11, cx, pitch * .32);
  if (first === null && last === null) return null;
  const h = Math.round(2 * half);
  const faceTop = first ?? last - h + 1, faceBottom = last ?? first + h - 1;
  if (Math.abs((faceBottom - faceTop + 1) / pitch - 1.35) > .075) return null;
  return { left, top: faceTop, width: right-left+1, height: faceBottom-faceTop+1,
    complete: first !== null && last !== null && faceTop > top && faceBottom < bottom - 1 };
}

export function cardEvidenceBox(frame, centerX, centerY, completeOnly = false) {
  const { width, height, rect } = frame;
  if (!Number.isFinite(centerX) || !Number.isFinite(centerY) || centerX < 0 || centerX >= width
      || centerY < 0 || centerY >= height) return null;
  const pitch = rect.width / 8;
  const face = cardFaceBox(frame, centerX, centerY);
  if (face) {
    if (completeOnly && !face.complete) return null;
    const top = Math.max(rect.y, face.top);
    const bottom = Math.min(rect.y + rect.height, face.top + face.height);
    return bottom > top ? { left: face.left, top, width: face.width, height: bottom - top } : null;
  }
  const bounds = columnBounds(frame, centerX);
  const left = bounds?.left ?? Math.max(0, Math.round(centerX - pitch * 0.49));
  const right = bounds?.right ?? Math.min(width, Math.round(centerX + pitch * 0.49));
  const idealTop = Math.round(centerY - pitch * CARD_CROP_TOP);
  const idealBottom = Math.round(centerY + pitch * CARD_CROP_BOTTOM);
  const top = Math.max(rect.y, idealTop);
  const bottom = Math.min(rect.y + rect.height, idealBottom);
  if (completeOnly && (top - idealTop > 2 || idealBottom - bottom > 2 || (right - left) < pitch * 0.93)) return null;
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

export function isInk(pixels, offset) {
  const r = pixels[offset];
  const g = pixels[offset + 1];
  const b = pixels[offset + 2];
  return Math.min(r, g, b) < 199 && (Math.min(r, g, b) < 154 || Math.max(r, g, b) - Math.min(r, g, b) > 27);
}

export function locateRows(frame) {
  const { pixels, sampleWidth, sampleHeight, rect } = frame;
  const rowInk = [];
  for (let y = 0; y < sampleHeight; y++) {
    let marks = 0;
    for (let x = 0; x < sampleWidth; x++) {
      if (isInk(pixels, (y * sampleWidth + x) * 3)) marks++;
    }
    rowInk.push(marks >= 4);
  }

  const spans = [];
  let start = -1;
  let last = -1;
  const scale = rect.height / sampleHeight;
  const pitch = rect.width / 8;
  const maxHole = Math.round(pitch * 0.08 / scale);
  for (let y = 0; y <= sampleHeight + maxHole; y++) {
    if (rowInk[y]) {
      if (start < 0) start = y;
      last = y;
    } else if (start >= 0 && y - last > maxHole) {
      const span = (last - start + 1) * scale;
      if (span >= pitch * 0.67 && span < pitch * 1.45) {
        spans.push({ start, end: last + 1, y: rect.y + (start + last) * scale / 2 });
      }
      start = -1;
    }
  }

  return spans.map(({ start, end, y }) => {
    const cells = [];
    for (let col = 0; col < 8; col++) {
      let hits = 0;
      let samples = 0;
      for (let yy = start + 5; yy < end - 5; yy += 3) {
        for (let xx = col * 12 + 2; xx < col * 12 + 9; xx++) {
          samples++;
          if (isInk(pixels, (yy * sampleWidth + xx) * 3)) hits++;
        }
      }
      if (hits > samples * 0.22) cells.push({ x: rect.x + (col + 0.47) * pitch, col });
    }
    const clippedTop = start <= Math.round(pitch * 0.055 / scale);
    const clippedBottom = end >= sampleHeight - Math.round(pitch * 0.085 / scale);
    const full = (end - start) * scale >= pitch * 1.13;
    // For clipped rows, anchor the center to the visible bottom or top edge.
    const halfCard = pitch * 0.63;
    const center = clippedTop ? rect.y + end * scale - halfCard
      : clippedBottom ? rect.y + start * scale + halfCard : y;
    return { y: center, cells, full, clippedTop, clippedBottom };
  }).filter((row) => row.cells.length);
}

export function displacement(before, after, direction) {
  const { pixels: a, sampleWidth: w, sampleHeight: h, rect } = before;
  const b = after.pixels;
  const step = w * 3;
  const max = Math.floor(h * 0.62);
  let best = { shift: 0, error: Infinity };
  for (let shift = 0; shift <= max; shift++) {
    const top = direction > 0 ? shift : 0;
    const bottom = direction > 0 ? h : h - shift;
    const columns = Array(8).fill(0);
    const samples = Array(8).fill(0);
    for (let y = top + 8; y < bottom - 8; y += 3) {
      const from = y * step;
      const to = (y - direction * shift) * step;
      for (let x = 1; x < w - 1; x += 3) {
        const source = from + x * 3;
        const target = to + x * 3;
        const col = Math.floor(x * 8 / w);
        const difference = Math.abs(a[source] - b[target])
          + Math.abs(a[source + 1] - b[target + 1])
          + Math.abs(a[source + 2] - b[target + 2]);
        columns[col] += Math.min(42, difference);
        samples[col]++;
      }
    }
    // Foil animations can change the same card substantially between frames.
    const errors = columns.map((sum, col) => sum / samples[col]).sort((x, y) => x - y);
    const error = errors.slice(0, 5).reduce((sum, value) => sum + value, 0) / 5;
    if (error < best.error) best = { shift, error };
  }
  if (best.error > 23) throw new Error('연속 화면의 겹치는 구간을 확인하지 못했습니다. 목록 스크롤이 멈춘 뒤 다시 시도해 주세요.');
  return best.shift < 3 ? 0 : best.shift * rect.height / h;
}

