/**
 * The levels, in metres. y is up; each level's ground surface is a polyline.
 * A level is plain data; the Sim builds its bodies and the Renderer draws them.
 */

export type Mode = 'coop' | 'race' | 'sumo';

export interface Checkpoint {
  x: number;
  label: string;
}

export interface LeverDef {
  /** Pivot of the stick. */
  x: number;
  y: number;
  length: number;
  /** The gate this lever opens. */
  gateX: number;
  gateHeight: number;
}

export interface BarsDef {
  from: number;
  to: number;
  y: number;
  spacing: number;
}

export interface EggDef {
  /** A pedestal for the egg at each checkpoint, by checkpoint index. */
  pedestals: number[];
  pedestalHeight: number;
  basketX: number;
  basketHeight: number;
}

export interface Level {
  id: string;
  name: string;
  blurb: string;
  /** Which ways it can be played. */
  modes: Mode[];
  terrain: [number, number][];
  checkpoints: Checkpoint[];
  signs: { x: number; text: string }[];
  /** Crossing this x finishes a course. Absent for the arena and the egg level. */
  finishX?: number;
  flag?: { x: number; height: number };
  /** Below this the creature has fallen off the world. */
  pitY: number;
  crates?: { x: number; size: number }[];
  levers?: LeverDef[];
  bars?: BarsDef;
  egg?: EggDef;
  /** Sumo: where the two creatures start, facing each other, and the points to win. */
  arena?: { spawns: [number, number]; pointsToWin: number };
  /** Metres of world shown top to bottom. */
  viewHeight?: number;
}

const FIRST_STEPS: Level = {
  id: 'first-steps',
  name: 'First Steps',
  blurb: 'Learn to walk: a step, a crate, a pit, stairs, and a lever that opens a gate.',
  modes: ['coop', 'race'],
  terrain: [
    [-3, 6], [-3, 0], [6, 0], [6, 0.22], [10, 0.22], [10, 0], [16.2, 0], [16.2, -3], [16.85, -3],
    [16.85, 0], [21, 0], [21, 0.2], [21.7, 0.2], [21.7, 0.4], [22.4, 0.4], [22.4, 0.6], [24.5, 0.6],
    [26, 0], [33, 0], [33, 0.28], [33.35, 0.28], [33.35, 0], [42, 0], [42, 6],
  ],
  checkpoints: [
    { x: 0, label: 'Start' },
    { x: 11.2, label: 'Crate' },
    { x: 18, label: 'Stairs' },
    { x: 27, label: 'Lever' },
    { x: 31, label: 'Home stretch' },
  ],
  signs: [
    { x: 2.2, text: 'Left, right, left…' },
    { x: 7.8, text: 'Lift those knees' },
    { x: 12.2, text: 'Push the crate' },
    { x: 15, text: 'Mind the gap' },
    { x: 27.2, text: 'GRAB the lever, yank it' },
    { x: 32, text: 'Step over the log' },
  ],
  finishX: 39,
  flag: { x: 38.3, height: 2.6 },
  pitY: -1.2,
  crates: [{ x: 13.2, size: 0.7 }],
  levers: [{ x: 28.6, y: 1.3, length: 0.8, gateX: 30, gateHeight: 3.2 }],
};

const MONKEY_BARS: Level = {
  id: 'monkey-bars',
  name: 'Monkey Bars',
  blurb: 'Hands do the walking. Swing across a deep pit, bar by bar, then work the lever.',
  modes: ['coop', 'race'],
  terrain: [[-3, 6], [-3, 0], [8.6, 0], [8.6, -5], [16.6, -5], [16.6, 0], [26, 0], [26, 6]],
  checkpoints: [
    { x: 0, label: 'Start' },
    { x: 7.2, label: 'Monkey bars' },
    { x: 17.6, label: 'Lever' },
  ],
  signs: [
    { x: 1.6, text: 'Arms up! Hold GRAB on a bar' },
    { x: 6.4, text: 'One hand, then the other' },
    { x: 18.4, text: 'GRAB and yank the lever' },
  ],
  finishX: 23.5,
  flag: { x: 22.8, height: 2.6 },
  pitY: -1.2,
  // The bars start over solid ground, so there's room to practise before the pit.
  bars: { from: 3.7, to: 16.3, y: 2.5, spacing: 0.4 },
  levers: [{ x: 19.4, y: 1.3, length: 0.8, gateX: 20.8, gateHeight: 3.2 }],
};

const SPECIAL_DELIVERY: Level = {
  id: 'special-delivery',
  name: 'Special Delivery',
  blurb: 'Pick up the egg and carry it to the basket. Drop it hard and it breaks.',
  modes: ['coop'],
  terrain: [
    [-3, 6], [-3, 0], [5, 0], [5, 0.2], [8, 0.2], [8, 0], [12, 0], [13.8, 0.3], [15.4, 0], [16.6, 0],
    [16.6, -3], [17.1, -3], [17.1, 0], [26, 0], [26, 6],
  ],
  checkpoints: [
    { x: 0, label: 'Start' },
    { x: 9.8, label: 'Hill' },
    { x: 18.2, label: 'Basket' },
  ],
  signs: [
    { x: 3, text: 'GRAB the egg. Gently!' },
    { x: 10.6, text: 'Over the hill' },
    { x: 15.4, text: 'Hop the gap' },
    { x: 21, text: 'Drop it in the basket' },
  ],
  pitY: -1.2,
  egg: { pedestals: [1.2, 11, 19.4], pedestalHeight: 1.0, basketX: 24, basketHeight: 1.0 },
};

const SUMO: Level = {
  id: 'sumo',
  name: 'Sumo Ring',
  blurb: 'Two creatures, one platform. Push, pull or grab the other team off the edge. First to 3.',
  modes: ['sumo'],
  terrain: [[-14, 8], [-14, -5], [-4.5, -5], [-4.5, 0], [4.5, 0], [4.5, -5], [14, -5], [14, 8]],
  checkpoints: [{ x: 0, label: 'Ring' }],
  signs: [],
  pitY: -1.0,
  arena: { spawns: [-1.6, 1.6], pointsToWin: 3 },
  viewHeight: 7,
};

export const LEVELS: Level[] = [FIRST_STEPS, MONKEY_BARS, SPECIAL_DELIVERY, SUMO];

export const levelById = (id: string) => LEVELS.find((l) => l.id === id) ?? FIRST_STEPS;

/** Height of a level's ground surface at x (the highest segment there). */
export function groundY(level: Level, x: number): number {
  const t = level.terrain;
  let best = -Infinity;
  for (let i = 0; i < t.length - 1; i++) {
    const [x1, y1] = t[i];
    const [x2, y2] = t[i + 1];
    if (x1 === x2) continue;
    if (x < Math.min(x1, x2) || x > Math.max(x1, x2)) continue;
    best = Math.max(best, y1 + ((y2 - y1) * (x - x1)) / (x2 - x1));
  }
  return best === -Infinity ? 0 : best;
}

/** The x positions of a level's monkey bars. */
export function barPositions(level: Level): number[] {
  const b = level.bars;
  if (!b) return [];
  const xs: number[] = [];
  for (let x = b.from; x <= b.to + 1e-6; x += b.spacing) xs.push(Math.round(x * 100) / 100);
  return xs;
}
