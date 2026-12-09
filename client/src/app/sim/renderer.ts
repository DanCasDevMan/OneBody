import { Body, Vec2 } from 'planck';
import { LIMB } from '../game/ik';
import { PartId } from '../game/models';
import { barPositions } from './level';
import { Arm, Creature, Leg, Sim } from './sim';

export interface Owner {
  name: string;
  color: string;
}

/** Owners by team, then by part. */
export type Owners = Partial<Record<PartId, Owner>>[];

export const TEAMS = [
  { name: 'Red', color: '#ff5a5f', fur: '#ffd9d2', shade: '#f1b5aa' },
  { name: 'Blue', color: '#4c9bff', fur: '#d4e6ff', shade: '#a9c8f0' },
];
const COOP_FUR = { fur: '#f3e6d3', shade: '#d9c6ab' };

const UNOWNED = '#bfb3a3';
const INK = '#2b2233';

/** Draws a level and its creatures onto a canvas, with a camera that keeps everyone in view. */
export class Renderer {
  private camX = 0;
  private camY = 1.6;
  private viewH = 6.2;
  private eyes: { x: number; y: number }[] = [];
  private t = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  snapCamera(sim: Sim) {
    const target = this.cameraTarget(sim, this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight));
    this.camX = target.x;
    this.camY = target.y;
    this.viewH = target.h;
  }

  render(sim: Sim, owners: Owners, dt: number) {
    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d')!;
    this.t += dt;

    const target = this.cameraTarget(sim, w / Math.max(1, h));
    const k = 1 - Math.exp(-dt * 3);
    this.camX += (target.x - this.camX) * k;
    this.camY += (target.y - this.camY) * k;
    this.viewH += (target.h - this.viewH) * k;

    const scale = h / this.viewH;
    this.drawSky(ctx, w, h, dpr);

    ctx.setTransform(dpr * scale, 0, 0, -dpr * scale, dpr * (w / 2 - this.camX * scale), dpr * (h / 2 + this.camY * scale));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    this.drawSigns(ctx, scale, sim);
    this.drawFinish(ctx, scale, sim);
    this.drawEggStuff(ctx, sim, true);
    this.drawTerrain(ctx, sim);
    this.drawBars(ctx, sim);
    for (const crate of sim.crates) this.drawCrate(ctx, crate.body, crate.size / 2);
    this.drawLevers(ctx, sim);
    for (const c of sim.creatures) this.drawCreature(ctx, sim, c, owners[c.team] ?? {}, scale, dt);
    this.drawEggStuff(ctx, sim, false);
  }

  /** Follows the creatures; zooms out (within reason) so two of them stay on screen. */
  private cameraTarget(sim: Sim, aspect: number) {
    const base = sim.level.viewHeight ?? 6.2;
    if (sim.mode === 'sumo') return { x: 0, y: 1.2, h: base };
    const xs = sim.creatures.map((c) => c.torso.getPosition().x);
    const ys = sim.creatures.map((c) => c.torso.getPosition().y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const spread = maxX - minX + 4;
    const h = Math.min(11, Math.max(base, spread / Math.max(aspect, 0.5)));
    const lead = sim.creatures.length > 1 ? 0.5 : 1.5;
    return { x: (minX + maxX) / 2 + lead, y: Math.max(1.6, Math.max(...ys) + 0.2) + (h - base) * 0.3, h };
  }

  // ---- Scenery ----

  private drawSky(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#7ec8f2');
    g.addColorStop(1, '#d9f1ff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Two layers of hills that scroll slower than the ground.
    const layers = [
      { speed: 0.15, color: '#b6dfb0', base: 0.62, amp: 40, freq: 0.004 },
      { speed: 0.35, color: '#93cf8c', base: 0.7, amp: 30, freq: 0.007 },
    ];
    for (const l of layers) {
      ctx.fillStyle = l.color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 10; x += 10) {
        const wx = x + this.camX * 60 * l.speed;
        ctx.lineTo(x, h * l.base - Math.sin(wx * l.freq) * l.amp - Math.sin(wx * l.freq * 2.3) * l.amp * 0.4);
      }
      ctx.lineTo(w, h);
      ctx.fill();
    }
  }

  private drawTerrain(ctx: CanvasRenderingContext2D, sim: Sim) {
    const t = sim.level.terrain;
    ctx.beginPath();
    ctx.moveTo(t[0][0], -12);
    for (const [x, y] of t) ctx.lineTo(x, y);
    ctx.lineTo(t[t.length - 1][0], -12);
    ctx.closePath();
    ctx.fillStyle = '#8a5a3b';
    ctx.fill();

    ctx.beginPath();
    for (const [i, [x, y]] of t.entries()) (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = '#5fbf4a';
    ctx.lineWidth = 0.14;
    ctx.stroke();

    // The sumo ring gets a painted edge so everyone can see where "out" begins.
    if (sim.mode === 'sumo') {
      ctx.fillStyle = '#f6e7c8';
      ctx.fillRect(-4.5, -0.25, 9, 0.25);
      ctx.fillStyle = '#d64545';
      ctx.fillRect(-4.5, -0.08, 0.5, 0.08);
      ctx.fillRect(4.0, -0.08, 0.5, 0.08);
    }
  }

  private drawSigns(ctx: CanvasRenderingContext2D, scale: number, sim: Sim) {
    for (const s of sim.level.signs) {
      ctx.fillStyle = '#7a5134';
      ctx.fillRect(s.x - 0.04, 0, 0.08, 1.5);
      ctx.fillStyle = '#fff8e6';
      ctx.strokeStyle = '#7a5134';
      ctx.lineWidth = 0.05;
      roundRect(ctx, s.x - 1.25, 1.35, 2.5, 0.5, 0.08);
      ctx.fill();
      ctx.stroke();
      text(ctx, scale, s.text, s.x, 1.6, 14, INK, 'center', 600);
    }
    const lead = sim.creatures[0]?.checkpoint ?? 0;
    for (const [i, c] of sim.level.checkpoints.entries()) {
      if (i === 0 || sim.mode === 'sumo') continue;
      const reached = sim.mode === 'coop' && lead >= i;
      ctx.fillStyle = '#ddd';
      ctx.fillRect(c.x - 0.025, 0, 0.05, 1.0);
      ctx.fillStyle = reached ? '#3ddc97' : '#ffffff';
      ctx.beginPath();
      ctx.moveTo(c.x + 0.025, 1.0);
      ctx.lineTo(c.x + 0.4, 0.88);
      ctx.lineTo(c.x + 0.025, 0.76);
      ctx.fill();
    }
  }

  private drawFinish(ctx: CanvasRenderingContext2D, scale: number, sim: Sim) {
    const fx = sim.level.finishX;
    if (fx !== undefined) {
      const size = 0.25;
      for (let row = 0; row < 12; row++) {
        for (let col = 0; col < 2; col++) {
          ctx.fillStyle = (row + col) % 2 ? '#222' : '#fff';
          ctx.fillRect(fx + col * size - size, row * size, size, size);
        }
      }
      text(ctx, scale, 'FINISH', fx - size / 2, 3.25, 22, INK, 'center', 800);
    }
    const flag = sim.level.flag;
    if (!flag) return;
    ctx.fillStyle = '#ccc';
    ctx.fillRect(flag.x - 0.05, 0, 0.1, flag.height);
    ctx.fillStyle = '#ff5c8a';
    ctx.beginPath();
    ctx.moveTo(flag.x + 0.05, flag.height);
    for (let i = 0; i <= 10; i++) {
      ctx.lineTo(flag.x + 0.05 + i * 0.09, flag.height - 0.02 + Math.sin(this.t * 6 + i * 0.7) * 0.05 * (i / 10));
    }
    for (let i = 10; i >= 0; i--) {
      ctx.lineTo(flag.x + 0.05 + i * 0.09, flag.height - 0.55 + Math.sin(this.t * 6 + i * 0.7) * 0.05 * (i / 10));
    }
    ctx.fill();
  }

  private drawBars(ctx: CanvasRenderingContext2D, sim: Sim) {
    const bars = sim.level.bars;
    if (!bars) return;
    const xs = barPositions(sim.level);
    const top = bars.y + 0.45;
    // Frame: two posts and a beam, with a rung hanging at each bar.
    ctx.fillStyle = '#6b6f7a';
    ctx.fillRect(xs[0] - 0.35, 0, 0.12, top);
    ctx.fillRect(xs[xs.length - 1] + 0.23, 0, 0.12, top);
    ctx.fillRect(xs[0] - 0.35, top - 0.1, xs[xs.length - 1] - xs[0] + 0.7, 0.14);
    ctx.strokeStyle = '#9aa0ad';
    ctx.lineWidth = 0.03;
    for (const x of xs) {
      ctx.beginPath();
      ctx.moveTo(x, top - 0.1);
      ctx.lineTo(x, bars.y);
      ctx.stroke();
      ctx.fillStyle = '#ffcc33';
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.arc(x, bars.y, 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#9aa0ad';
    }
  }

  private drawCrate(ctx: CanvasRenderingContext2D, crate: Body, s: number) {
    withBody(ctx, crate, () => {
      ctx.fillStyle = '#c98b4a';
      ctx.fillRect(-s, -s, s * 2, s * 2);
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 0.05;
      ctx.strokeRect(-s + 0.03, -s + 0.03, s * 2 - 0.06, s * 2 - 0.06);
      ctx.beginPath();
      ctx.moveTo(-s, -s);
      ctx.lineTo(s, s);
      ctx.moveTo(-s, s);
      ctx.lineTo(s, -s);
      ctx.stroke();
    });
  }

  private drawLevers(ctx: CanvasRenderingContext2D, sim: Sim) {
    for (const [i, l] of sim.levers.entries()) {
      const def = sim.level.levers![i];
      // The gate.
      const p = l.gate.getPosition();
      ctx.save();
      ctx.beginPath();
      ctx.rect(p.x - 0.15, p.y, 0.3, l.gateHeight);
      ctx.clip();
      for (let y = -1; y < l.gateHeight + 1; y += 0.4) {
        ctx.fillStyle = Math.round(y / 0.4) % 2 ? '#ffcc33' : '#2b2233';
        ctx.beginPath();
        ctx.moveTo(p.x - 0.15, p.y + y);
        ctx.lineTo(p.x + 0.15, p.y + y + 0.3);
        ctx.lineTo(p.x + 0.15, p.y + y + 0.7);
        ctx.lineTo(p.x - 0.15, p.y + y + 0.4);
        ctx.fill();
      }
      ctx.restore();
      // The lever.
      ctx.fillStyle = '#555';
      ctx.fillRect(def.x - 0.25, def.y - 0.12, 0.5, 0.24);
      ctx.fillRect(def.x - 0.05, 0, 0.1, def.y);
      withBody(ctx, l.body, () => {
        ctx.strokeStyle = '#888';
        ctx.lineWidth = 0.1;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, def.length);
        ctx.stroke();
        ctx.fillStyle = l.open ? '#3ddc97' : '#ff5c5c';
        ctx.beginPath();
        ctx.arc(0, def.length, 0.13 + (l.open ? 0 : Math.sin(this.t * 5) * 0.015), 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  /** Pedestals and basket behind the creatures (back = true); the egg in front of them. */
  private drawEggStuff(ctx: CanvasRenderingContext2D, sim: Sim, back: boolean) {
    const def = sim.level.egg;
    if (!def) return;
    if (back) {
      for (const x of def.pedestals) {
        ctx.fillStyle = '#b9b2a6';
        ctx.fillRect(x - 0.12, 0, 0.24, def.pedestalHeight);
        ctx.fillStyle = '#d8d1c4';
        ctx.fillRect(x - 0.22, def.pedestalHeight - 0.06, 0.44, 0.06);
      }
      const bx = def.basketX;
      ctx.fillStyle = '#7a5134';
      ctx.fillRect(bx - 0.06, 0, 0.12, def.basketHeight);
      ctx.fillStyle = '#c99a5b';
      ctx.strokeStyle = '#7a5134';
      ctx.lineWidth = 0.04;
      ctx.beginPath();
      ctx.moveTo(bx - 0.5, def.basketHeight + 0.42);
      ctx.lineTo(bx - 0.42, def.basketHeight - 0.04);
      ctx.lineTo(bx + 0.42, def.basketHeight - 0.04);
      ctx.lineTo(bx + 0.5, def.basketHeight + 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(bx - 0.46, def.basketHeight + i * 0.1);
        ctx.lineTo(bx + 0.46, def.basketHeight + i * 0.1);
        ctx.stroke();
      }
      return;
    }
    const egg = sim.egg;
    if (!egg) return;
    const p = egg.getPosition();
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(egg.getAngle());
    if (sim.eggIsBroken) {
      // Splat.
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(0, -0.12, 0.32, 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffcc33';
      ctx.beginPath();
      ctx.arc(0.04, -0.1, 0.07, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#fffaf0';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.025;
      ctx.beginPath();
      ctx.ellipse(0, 0.02, 0.15, 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e8d9bd';
      ctx.beginPath();
      ctx.arc(-0.05, 0.07, 0.025, 0, Math.PI * 2);
      ctx.arc(0.05, -0.03, 0.02, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- The creatures ----

  private drawCreature(
    ctx: CanvasRenderingContext2D,
    sim: Sim,
    c: Creature,
    owners: Partial<Record<PartId, Owner>>,
    scale: number,
    dt: number,
  ) {
    const colorOf = (part: PartId) => owners[part]?.color ?? UNOWNED;
    const look = sim.mode === 'coop' ? COOP_FUR : TEAMS[c.team];

    // Far side first (left limbs, a little darker), nudged back so a standing pose doesn't hide them.
    ctx.save();
    ctx.translate(-0.08 * c.dir, 0.01);
    this.drawArm(ctx, c, c.arms.leftArm, c.inputs.leftArm.grip, shade(colorOf('leftArm')));
    this.drawLeg(ctx, c, c.legs.leftLeg, shade(colorOf('leftLeg')));
    ctx.restore();
    this.drawBody(ctx, sim, c, look, owners.core?.color, dt);
    this.drawLeg(ctx, c, c.legs.rightLeg, colorOf('rightLeg'));
    this.drawArm(ctx, c, c.arms.rightArm, c.inputs.rightArm.grip, colorOf('rightArm'));

    // Team label over the head in versus.
    if (sim.mode !== 'coop') {
      const p = c.torso.getWorldPoint(Vec2(0, 1.45));
      text(ctx, scale, TEAMS[c.team].name.toUpperCase(), p.x, p.y, 15, TEAMS[c.team].color, 'center', 900, true);
    }

    // Name tags at the end of each limb, so everyone can find their part.
    for (const part of ['leftLeg', 'rightLeg', 'leftArm', 'rightArm'] as const) {
      const owner = owners[part];
      if (!owner) continue;
      const end =
        part === 'leftLeg' || part === 'rightLeg'
          ? c.legs[part].shin.getWorldPoint(Vec2(0, -LIMB.shin))
          : c.arms[part].fore.getWorldPoint(Vec2(0, -LIMB.forearm));
      const dy = part.endsWith('Leg') ? -0.28 : 0;
      const dx = (part.startsWith('left') ? -0.35 : 0.35) * c.dir;
      text(ctx, scale, owner.name, end.x + dx, end.y + dy, 13, owner.color, 'center', 800, true);
    }
    if (owners.core) {
      const p = c.torso.getWorldPoint(Vec2(0, sim.mode === 'coop' ? 1.25 : 1.7));
      text(ctx, scale, owners.core.name, p.x, p.y, 13, owners.core.color, 'center', 800, true);
    }
  }

  private drawLeg(ctx: CanvasRenderingContext2D, c: Creature, leg: Leg, color: string) {
    const hip = leg.thigh.getPosition();
    const knee = leg.shin.getPosition();
    const ankle = leg.shin.getWorldPoint(Vec2(0, -LIMB.shin));
    limb(ctx, [hip, knee, ankle], 0.19, color);
    withBody(ctx, leg.shin, () => {
      ctx.fillStyle = darker(color);
      roundRect(ctx, c.dir === 1 ? -0.12 : -0.26, -LIMB.shin - 0.09, 0.38, 0.1, 0.05);
      ctx.fill();
    });
  }

  private drawArm(ctx: CanvasRenderingContext2D, c: Creature, arm: Arm, gripping: boolean, color: string) {
    const shoulder = arm.upper.getPosition();
    const elbow = arm.fore.getPosition();
    const hand = arm.fore.getWorldPoint(Vec2(0, -LIMB.forearm));
    limb(ctx, [shoulder, elbow, hand], 0.15, color);
    // A faint ring shows a fist that has something within reach.
    const reachable = [...arm.touching.values()].some((n) => n > 0);
    if (!arm.grip && reachable) {
      ctx.strokeStyle = 'rgba(255,255,255,.85)';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      ctx.arc(hand.x, hand.y, 0.2 + Math.sin(this.t * 10) * 0.02, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = arm.grip ? darker(darker(color)) : gripping ? darker(color) : color;
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, arm.grip || gripping ? 0.1 : 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = arm.grip ? '#ffffff' : INK;
    ctx.lineWidth = arm.grip ? 0.04 : 0.025;
    ctx.stroke();
  }

  private drawBody(
    ctx: CanvasRenderingContext2D,
    sim: Sim,
    c: Creature,
    look: { fur: string; shade: string },
    coreColor: string | undefined,
    dt: number,
  ) {
    const d = c.dir;
    const v = c.torso.getLinearVelocity();
    // Pupils drift toward where the body is moving, with a little lag: googly eyes.
    const eye = (this.eyes[c.team] ??= { x: d, y: 0 });
    const want = v.length() > 0.3 ? { x: v.x / v.length(), y: v.y / v.length() } : { x: d, y: -0.2 };
    const k = 1 - Math.exp(-dt * 8);
    eye.x += (want.x - eye.x) * k;
    eye.y += (want.y - eye.y) * k;

    withBody(ctx, c.torso, () => {
      ctx.fillStyle = look.fur;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.035;
      roundRect(ctx, -0.29, -0.47, 0.58, 0.94, 0.22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = look.shade;
      roundRect(ctx, d === 1 ? 0 : -0.22, -0.3, 0.22, 0.5, 0.11);
      ctx.fill();
      if (coreColor) {
        ctx.fillStyle = coreColor;
        ctx.fillRect(-0.29, -0.12, 0.58, 0.12);
      }
      ctx.fillStyle = look.fur;
      ctx.beginPath();
      ctx.arc(0, 0.71, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      for (const ex of [-0.17 * d, 0.12 * d]) {
        ctx.beginPath();
        ctx.ellipse(ex, 1.0, 0.07, 0.12, ex < 0 ? 0.3 : -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    });

    for (const local of [Vec2(0.07 * d, 0.78), Vec2(0.21 * d, 0.76)]) {
      const p = c.torso.getWorldPoint(local);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.02;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.075, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(p.x + eye.x * 0.035, p.y + eye.y * 0.035, 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    withBody(ctx, c.torso, () => {
      ctx.strokeStyle = INK;
      ctx.fillStyle = '#7a2e3b';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      if (c.fallen) {
        ctx.ellipse(0.16 * d, 0.6, 0.05, 0.065, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.arc(0.15 * d, 0.64, 0.07, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    });
  }
}

// ---- Drawing helpers (all in world units, y up) ----

function withBody(ctx: CanvasRenderingContext2D, body: Body, draw: () => void) {
  const p = body.getPosition();
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(body.getAngle());
  draw();
  ctx.restore();
}

function limb(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[], width: number, color: string) {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.strokeStyle = INK;
  ctx.lineWidth = width + 0.05;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Text at a world point, drawn upright at a fixed pixel size. */
function text(
  ctx: CanvasRenderingContext2D,
  scale: number,
  value: string,
  x: number,
  y: number,
  px: number,
  color: string,
  align: CanvasTextAlign,
  weight: number,
  outline = false,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 / scale, -1 / scale);
  ctx.font = `${weight} ${px}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (outline) {
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.strokeText(value, 0, 0);
  }
  ctx.fillStyle = color;
  ctx.fillText(value, 0, 0);
  ctx.restore();
}

/** Accepts '#rrggbb' or 'rgb(r, g, b)'. */
function darker(color: string, amount = 0.25) {
  let rgb: number[];
  if (color.startsWith('#')) {
    const n = parseInt(color.slice(1), 16);
    rgb = [n >> 16, (n >> 8) & 255, n & 255];
  } else {
    rgb = (color.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number);
  }
  const [r, g, b] = rgb.map((c) => Math.round(c * (1 - amount)));
  return `rgb(${r}, ${g}, ${b})`;
}

/** The far-side limbs: same colour, a shade deeper. */
const shade = (color: string) => darker(color, 0.18);
