/** Segment the white counter glyphs on the dark list badge, then compare their
 * outlines with ordinary sans-serif digit shapes. Keep ambiguous counts for review. */
type Mask = { data: Uint8Array; width: number; height: number };
type Outline = { mask: Uint8Array; near: Uint8Array; length: number; aspect: number };
type Frame = { rgb: Uint8Array; width: number; height: number; rect: { y: number; width: number; height: number } };
const W = 17, H = 23;

function outline(source: Mask, x0: number, y0: number, x1: number, y1: number): Outline {
  const mask = new Uint8Array(W * H);
  const near = new Uint8Array(W * H);
  const width = x1 - x0 + 1, height = y1 - y0 + 1;
  let length = 0;
  for (let y = 0; y < H; y++) {
    const row = (y0 + Math.floor((y + 0.5) * height / H)) * source.width;
    for (let x = 0; x < W; x++) {
      if (!source.data[row + x0 + Math.floor((x + 0.5) * width / W)]) continue;
      mask[y * W + x] = 1;
      length++;
      for (let dy = Math.max(0, y - 1); dy <= Math.min(H - 1, y + 1); dy++) {
        for (let dx = Math.max(0, x - 1); dx <= Math.min(W - 1, x + 1); dx++) near[dy * W + dx] = 1;
      }
    }
  }
  return { mask, near, length, aspect: width / height };
}

let cached: Outline[][] | undefined;
function templates() {
  if (cached) return cached;
  const groups: Outline[][] = Array.from({ length: 10 }, () => []);
  const canvas = new OffscreenCanvas(90, 90), context = canvas.getContext('2d')!;
  for (const font of ['Arial, sans-serif', 'sans-serif', 'serif', 'monospace']) {
    for (let digit = 0; digit < 10; digit++) {
      context.clearRect(0, 0, 90, 90);
      context.font = '58px ' + font;
      context.fillText(String(digit), 10, 68);
      const pixels = context.getImageData(0, 0, 90, 90).data;
      const data = new Uint8Array(90 * 90);
      let l = 90, t = 90, r = -1, b = -1;
      for (let i = 0; i < data.length; i++) {
        if (pixels[i * 4 + 3] < 130) continue;
        data[i] = 1;
        const x = i % 90, y = Math.floor(i / 90);
        l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
      }
      if (r >= l) groups[digit].push(outline({ data, width: 90, height: 90 }, l, t, r, b));
    }
  }
  return cached = groups;
}

function classify(glyph: Outline) {
  if (!glyph.length || glyph.aspect < 0.14 || glyph.aspect > 0.94) return null;
  const scores = templates().map((list, digit) => {
    let lowest = Infinity;
    for (const ref of list) {
      let outside = 0, absent = 0, mismatch = 0;
      for (let i = 0; i < W * H; i++) {
        outside += glyph.mask[i] & (1 - ref.near[i]);
        absent += ref.mask[i] & (1 - glyph.near[i]);
        mismatch += glyph.mask[i] ^ ref.mask[i];
      }
      const distance = (outside / glyph.length + absent / ref.length) / 2
        + mismatch / (ref.length + glyph.length) * 0.25 + Math.abs(ref.aspect - glyph.aspect) * 0.12;
      lowest = Math.min(lowest, distance);
    }
    return { digit, score: lowest };
  }).sort((a, b) => a.score - b.score);
  return scores[0].score < 0.225 && scores[1].score - scores[0].score > 0.035 ? scores[0].digit : null;
}

function readContrast(frame: Frame, x: number, y: number, threshold: number) {
  const pitch = frame.rect.width / 8;
  const left = Math.round(x + pitch * 0.07);
  const top = Math.round(y + pitch * 0.45);
  const width = Math.round(pitch * 0.39), height = Math.round(pitch * 0.20);
  if (width < 12 || top < frame.rect.y || top + height > frame.rect.y + frame.rect.height
      || left < 0 || left + width > frame.width) return null;
  const data = new Uint8Array(width * height);
  for (let yy = 0; yy < height; yy++) {
    for (let xx = 0; xx < width; xx++) {
      const i = ((top + yy) * frame.width + left + xx) * 3;
      if (Math.min(frame.rgb[i], frame.rgb[i+1], frame.rgb[i+2]) >= threshold) data[yy * width + xx] = 1;
    }
  }
  const mask = { data, width, height };
  const visited = new Uint8Array(width * height);
  const components: { l: number; t: number; r: number; b: number }[] = [];
  for (let start = 0; start < data.length; start++) {
    if (!data[start] || visited[start]) continue;
    const queue = [start];
    visited[start] = 1;
    let l = width, t = height, r = -1, b = -1;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i], xx = at % width, yy = Math.floor(at / width);
      l = Math.min(l, xx); r = Math.max(r, xx); t = Math.min(t, yy); b = Math.max(b, yy);
      for (let ny = Math.max(yy - 1, 0); ny <= Math.min(yy + 1, height - 1); ny++) {
        for (let nx = Math.max(xx - 1, 0); nx <= Math.min(xx + 1, width - 1); nx++) {
          const to = ny * width + nx;
          if (data[to] && !visited[to]) { visited[to] = 1; queue.push(to); }
        }
      }
    }
    const h = b - t + 1, w = r - l + 1;
    if (h >= pitch * 0.067 && h <= pitch * 0.135 && w >= pitch * 0.014 && w <= pitch * 0.115
        && l > 0 && r < width-1 && t > 0 && b < height-1) components.push({ l, r, t, b });
  }
  if (!components.length || components.length > 3) return null;
  components.sort((a,b) => a.l - b.l);
  // A leftover digit of a partially cropped multi-digit badge cannot stand in for the quantity.
  const midpoint = (components[0].l + components.at(-1)!.r) / 2 + left;
  if (Math.abs(midpoint - (x + pitch * 0.265)) > pitch * 0.036) return null;
  const baseline = components[0].b;
  let number = 0;
  for (const c of components) {
    if (Math.abs(c.b - baseline) > pitch * 0.015) return null;
    const digit = classify(outline(mask, c.l, c.t, c.r, c.b));
    if (digit === null || (number === 0 && digit === 0)) return null;
    number = number * 10 + digit;
  }
  return number;
}

export function readBadge(frame: Frame, x: number, y: number) {
  const first = readContrast(frame, x, y, 148), second = readContrast(frame, x, y, 168);
  if (first !== null && first === second) return first;
  const third = readContrast(frame, x, y, 187);
  return third !== null && (third === first || third === second) ? third : null;
}
