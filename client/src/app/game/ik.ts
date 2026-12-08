/**
 * Limb geometry shared by the physics (on the shared screen) and the pad previews (on phones),
 * so the limb drawn on a phone bends the same way the creature's limb will.
 *
 * Angles are measured counter-clockwise from "hanging straight down", in the torso's frame,
 * with the creature facing +x. So a positive hip angle swings the leg forward.
 */
import { PartId } from './models';

export const LIMB = {
  thigh: 0.5,
  shin: 0.5,
  upperArm: 0.42,
  forearm: 0.42,
};

export const LIMITS = {
  hip: [-0.9, 1.9],
  knee: [-2.5, 0.02],
  shoulder: [-1.6, 3.6],
  elbow: [-0.02, 2.6],
} as const;

/** Biggest lean the core player can ask for, in radians. */
export const MAX_LEAN = 0.6;

export interface LimbAngles {
  root: number;
  bend: number;
}

/**
 * Two-link inverse kinematics. Target is relative to the root joint.
 * `bendSign` -1 bends the second link backwards (a knee), +1 forwards (an elbow).
 */
export function solveLimb(tx: number, ty: number, a: number, b: number, bendSign: 1 | -1): LimbAngles {
  const reach = a + b;
  let d = Math.hypot(tx, ty);
  if (d < 1e-4) {
    tx = 0;
    ty = -1e-4;
    d = 1e-4;
  }
  const clamped = Math.min(Math.max(d, Math.abs(a - b) + 1e-3), reach - 1e-3);
  const cosBend = (clamped * clamped - a * a - b * b) / (2 * a * b);
  const bend = bendSign * Math.acos(Math.min(1, Math.max(-1, cosBend)));
  const toTarget = Math.atan2(tx, -ty);
  const root = toTarget - Math.atan2(b * Math.sin(bend), a + b * Math.cos(bend));
  return { root, bend };
}

/** Where a limb's end ends up, given its angles. Handy for drawing previews. */
export function limbPoints(angles: LimbAngles, a: number, b: number) {
  const j = { x: a * Math.sin(angles.root), y: -a * Math.cos(angles.root) };
  const total = angles.root + angles.bend;
  const end = { x: j.x + b * Math.sin(total), y: j.y - b * Math.cos(total) };
  return { joint: j, end };
}

/**
 * Pad position (x, y in -1..1, y up) to the joint angles a part should aim for.
 * Legs: the pad is the space below the hip; the top edge is hip height, the bottom a straight leg.
 * Arms: the pad is a circle around the shoulder.
 */
export function padToAngles(part: PartId, x: number, y: number): LimbAngles {
  if (part === 'leftLeg' || part === 'rightLeg') {
    const len = LIMB.thigh + LIMB.shin;
    const tx = x * len * 0.85;
    const ty = -len * (0.995 - 0.8 * ((y + 1) / 2));
    const s = solveLimb(tx, ty, LIMB.thigh, LIMB.shin, -1);
    return { root: clamp(s.root, LIMITS.hip), bend: clamp(s.bend, LIMITS.knee) };
  }
  if (part === 'leftArm' || part === 'rightArm') {
    const len = LIMB.upperArm + LIMB.forearm;
    const s = solveLimb(x * len, y * len, LIMB.upperArm, LIMB.forearm, 1);
    return { root: clamp(wrapNear(s.root, 1), LIMITS.shoulder), bend: clamp(s.bend, LIMITS.elbow) };
  }
  return { root: x * MAX_LEAN, bend: 0 };
}

/** Where a pad rests when nobody is touching it: legs straight down, arms hanging. */
export const NEUTRAL_PAD = { x: 0, y: -1 };

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/** Brings an angle into the 2π window centred on `center`, so arm targets don't flip at ±π. */
function wrapNear(angle: number, center: number) {
  let a = angle;
  while (a < center - Math.PI) a += 2 * Math.PI;
  while (a > center + Math.PI) a -= 2 * Math.PI;
  return a;
}
