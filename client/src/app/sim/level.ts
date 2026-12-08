/**
 * The obstacle course, in metres. y is up; the ground's top surface is the polyline below.
 * Sections: learn to walk, a step, a crate, a pit, stairs and a ramp, a lever-and-gate,
 * a log to step over, then the finish flag.
 */
export const TERRAIN: [number, number][] = [
  [-3, 6],
  [-3, 0],
  [6, 0],
  [6, 0.22],
  [10, 0.22],
  [10, 0],
  [16.2, 0],
  [16.2, -3],
  [16.85, -3],
  [16.85, 0],
  [21, 0],
  [21, 0.2],
  [21.7, 0.2],
  [21.7, 0.4],
  [22.4, 0.4],
  [22.4, 0.6],
  [24.5, 0.6],
  [26, 0],
  [33, 0],
  [33, 0.28],
  [33.35, 0.28],
  [33.35, 0],
  [42, 0],
  [42, 6],
];

export interface Checkpoint {
  x: number;
  label: string;
}

/** Where the creature comes back after a faceplant. Each sits on flat ground at y = 0. */
export const CHECKPOINTS: Checkpoint[] = [
  { x: 0, label: 'Start' },
  { x: 11.2, label: 'Crate' },
  { x: 18, label: 'Stairs' },
  { x: 27, label: 'Lever' },
  { x: 31, label: 'Home stretch' },
];

/** Signs drawn along the course, to teach as it goes. */
export const SIGNS: { x: number; text: string }[] = [
  { x: 2.2, text: 'Left, right, left…' },
  { x: 7.8, text: 'Lift those knees' },
  { x: 12.2, text: 'Push the crate' },
  { x: 15, text: 'Mind the gap' },
  { x: 27.2, text: 'GRAB the lever, yank it down' },
  { x: 32, text: 'Step over the log' },
];

export const FINISH_X = 39;
export const START_X = 0;
export const PIT_Y = -1.2;

export const CRATE = { x: 13.2, size: 0.7 };
export const LEVER = { x: 28.6, y: 1.3, length: 0.8 };
export const GATE = { x: 30, width: 0.3, height: 3.2 };
export const FLAG = { x: 38.3, height: 2.6 };

/** Height of the ground's top surface at x (the highest segment there). */
export function groundY(x: number): number {
  let best = -Infinity;
  for (let i = 0; i < TERRAIN.length - 1; i++) {
    const [x1, y1] = TERRAIN[i];
    const [x2, y2] = TERRAIN[i + 1];
    if (x1 === x2) continue;
    const lo = Math.min(x1, x2);
    const hi = Math.max(x1, x2);
    if (x < lo || x > hi) continue;
    const t = (x - x1) / (x2 - x1);
    best = Math.max(best, y1 + (y2 - y1) * t);
  }
  return best === -Infinity ? 0 : best;
}
