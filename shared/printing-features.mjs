// Sample identical normalized locations on reference textures and detected faces.
// Keep thin side frames separate from artwork, nameplates and quantity badges.
export const ART_COLUMNS = 10;
export const ART_ROWS = 12;

export function printingFeatures(rgb, stride, box, top = 0, bottom = rgb.length / (stride * 3)) {
  const art = [], border = [];
  function patch(out, x, y, dx, dy) {
    const sum = [0, 0, 0];
    for (const v of [-dy, 0, dy]) {
      const row = Math.floor(box.top + (y + v) * box.height);
      if (row < top || row >= bottom) return false;
      for (const u of [-dx, 0, dx]) {
        const col = Math.floor(box.left + (x + u) * box.width);
        if (col < 0 || col >= stride) return false;
        const i = (row * stride + col) * 3;
        for (let k = 0; k < 3; k++) sum[k] += rgb[i + k];
      }
    }
    out.push(...sum.map(value => Math.round(value / 9)));
    return true;
  }
  for (let row = 0; row < ART_ROWS; row++) {
    for (let col = 0; col < ART_COLUMNS; col++) {
      if (!patch(art, .09 + col * .09, .085 + row * .053, .014, .010)) return null;
    }
  }
  for (const x of [.023, .977]) {
    for (let row = 0; row < 12; row++) {
      if (!patch(border, x, .13 + row * .047, .006, .008)) return null;
    }
  }
  return { art: Uint8Array.from(art), border: Uint8Array.from(border) };
}
