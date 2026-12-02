import type { GameFaceRule } from './game-effect-layout';

// Keep the artwork inside the frame's antialiased corners so its backing cannot show through.
export const frameUnderlayRadius = 20;

export type FaceImage = {
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
  angle?: number;
};

export type FaceLabel = {
  key: string;
  text: string;
  x: number;
  y: number;
  size: number;
  align: 'middle' | 'end' | 'start';
  font: 'ko' | 'level' | 'cost';
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  width?: number;
  maxWidth: number;
};

type FaceFrame = {
  x: number;
  y: number;
  sx: number;
  sy: number;
  top: number;
  effect: number | null;
  title: string;
  stripe: string;
  level: string | null;
  edge: string[];
  seal?: string[];
};

export type GameFace = {
  art: string;
  symbols: FaceImage[];
  portrait?: FaceImage;
  frame: FaceFrame;
  color: number;
  labels: FaceLabel[];
  rules: GameFaceRule[];
};

function octagon(left: number, top: number, right: number, bottom: number, cut: number) {
  return `M${left + cut} ${top} H${right - cut} L${right} ${top + cut} V${bottom - cut}
    L${right - cut} ${bottom} H${left + cut} L${left} ${bottom - cut} V${top + cut} Z`;
}

/** Construct adjacent contours so a translucent foil ink is applied once per surface. */
export function platePaths(frame: FaceFrame) {
  const { top, effect, level } = frame;
  const left = 20.25, right = 346.75, cut = 5.75;
  const stripe = top + 29.5, bottom = top + 38.25;
  const tabEdge = `H70 V${top + 9} L64 ${top + 3} H${left + 3} L${left} ${top + cut}`;
  const paths = [
    {
      fill: frame.title,
      d: `M${left + cut} ${top} H${right - cut} L${right} ${top + cut} V${stripe}
        ${level ? tabEdge : `H${left} V${top + cut}`} Z`
    },
    {
      fill: frame.stripe,
      d: `M${left} ${stripe} H${right} V${bottom - cut} L${right - cut} ${bottom}
        H${left + cut} L${left} ${bottom - cut} Z`
    }
  ];
  if (level) paths.push({ fill: level, d: `M${left} ${stripe} ${tabEdge} Z` });
  if (effect !== null) {
    const end = top > 400 ? 523 : 494.75;
    const contours = frame.edge.map((_, i) =>
      octagon(left + i, effect + i, right - i, end - i, cut - i * .5)
    );
    frame.edge.forEach((fill, i) => paths.push({ fill, d: contours[i] + (contours[i + 1] ?? '') }));
  }
  return paths;
}

function pointedRim(halfSize: number, shoulder: number, tip: number, corner: number) {
  let side = [[-corner, -halfSize]];
  if (shoulder) side.push([-shoulder, -halfSize], [-.7, -tip], [.7, -tip], [shoulder, -halfSize]);
  side.push([corner, -halfSize]);
  const points: string[] = [];
  for (let turn = 0; turn < 4; turn++) {
    for (const [x, y] of side) points.push(`${x},${y}`);
    side = side.map(([x, y]) => [-y, x]);
  }
  return 'M' + points.join(' ') + 'Z';
}

// Four tips, a chamfered inner seal and a heart-shaped opening, traced in the game's plate coordinates.
export const securityRims = [
  pointedRim(21, 5.45, 25.5, 15.15),
  pointedRim(19.05, 4.65, 23.35, 14.4),
  pointedRim(19.05, 0, 0, 14.4)
];

export function portraitCorners(portrait: FaceImage) {
  const x = portrait.x - 1.4, y = portrait.y - 1.4;
  const right = portrait.x + portrait.w + 1.4, bottom = portrait.y + portrait.h + 1.4;
  return `M${x + 7} ${y} H${x} v7 M${right - 7} ${y} H${right} v7
    M${x + 7} ${bottom} H${x} v-7 M${right - 7} ${bottom} H${right} v-7`;
}
