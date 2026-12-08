import { Body, Vec2 } from 'planck';
import { LIMB } from '../game/ik';
import { PartId } from '../game/models';
import { CHECKPOINTS, CRATE, FINISH_X, FLAG, GATE, LEVER, SIGNS, TERRAIN } from './level';
import { Sim } from './sim';

export interface Owner {
  name: string;
  color: string;
}

const FUR = '#f3e6d3';
const FUR_SHADE = '#d9c6ab';
const UNOWNED = '#bfb3a3';
const INK = '#2b2233';

/** Draws the course and the creature onto a canvas, with a camera that follows the creature. */
export class Renderer {
  private camX = 0;
  private camY = 1.6;
  private eye = { x: 1, y: 0 };
  private t = 0;
  /** Metres of world shown top to bottom. */
  viewHeight = 6.2;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  snapCamera(sim: Sim) {
    const p = sim.torso.getPosition();
    this.camX = p.x + 1.5;
    this.camY = Math.max(1.6, p.y + 0.2);
  }

  render(sim: Sim, owners: Partial<Record<PartId, Owner>>, dt: number) {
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

    // Camera leads a little ahead of the creature, the way it is heading.
    const p = sim.torso.getPosition();
    const k = 1 - Math.exp(-dt * 3);
    this.camX += (p.x + 1.5 - this.camX) * k;
    this.camY += (Math.max(1.6, p.y + 0.2) - this.camY) * k;

    const scale = h / this.viewHeight;
    this.drawSky(ctx, w, h, dpr);

    ctx.setTransform(dpr * scale, 0, 0, -dpr * scale, dpr * (w / 2 - this.camX * scale), dpr * (h / 2 + this.camY * scale));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    this.drawSigns(ctx, scale, sim);
    this.drawFinish(ctx, scale);
    this.drawTerrain(ctx);
    this.drawCrate(ctx, sim.crate);
    this.drawGate(ctx, sim.gate);
    this.drawLever(ctx, sim);
    this.drawCreature(ctx, sim, owners, scale, dt);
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

  private drawTerrain(ctx: CanvasRenderingContext2D) {
    ctx.beginPath();
    ctx.moveTo(TERRAIN[0][0], -8);
    for (const [x, y] of TERRAIN) ctx.lineTo(x, y);
    ctx.lineTo(TERRAIN[TERRAIN.length - 1][0], -8);
    ctx.closePath();
    ctx.fillStyle = '#8a5a3b';
    ctx.fill();

    ctx.beginPath();
    for (const [i, [x, y]] of TERRAIN.entries()) (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = '#5fbf4a';
    ctx.lineWidth = 0.14;
    ctx.stroke();
  }

  private drawSigns(ctx: CanvasRenderingContext2D, scale: number, sim: Sim) {
    for (const s of SIGNS) {
      ctx.fillStyle = '#7a5134';
      ctx.fillRect(s.x - 0.04, 0, 0.08, 1.5);
      ctx.fillStyle = '#fff8e6';
      ctx.strokeStyle = '#7a5134';
      ctx.lineWidth = 0.05;
      roundRect(ctx, s.x - 1.15, 1.35, 2.3, 0.5, 0.08);
      ctx.fill();
      ctx.stroke();
      text(ctx, scale, s.text, s.x, 1.6, 15, INK, 'center', 600);
    }
    for (const [i, c] of CHECKPOINTS.entries()) {
      if (i === 0) continue;
      const reached = sim.checkpoint >= i;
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

  private drawFinish(ctx: CanvasRenderingContext2D, scale: number) {
    // Checkered line.
    const size = 0.25;
    for (let row = 0; row < 12; row++) {
      for (let col = 0; col < 2; col++) {
        ctx.fillStyle = (row + col) % 2 ? '#222' : '#fff';
        ctx.fillRect(FINISH_X + col * size - size, row * size, size, size);
      }
    }
    // Flag on its pole, waving.
    ctx.fillStyle = '#ccc';
    ctx.fillRect(FLAG.x - 0.05, 0, 0.1, FLAG.height);
    ctx.fillStyle = '#ff5c8a';
    ctx.beginPath();
    ctx.moveTo(FLAG.x + 0.05, FLAG.height);
    for (let i = 0; i <= 10; i++) {
      const fx = FLAG.x + 0.05 + i * 0.09;
      ctx.lineTo(fx, FLAG.height - 0.02 + Math.sin(this.t * 6 + i * 0.7) * 0.05 * (i / 10));
    }
    for (let i = 10; i >= 0; i--) {
      const fx = FLAG.x + 0.05 + i * 0.09;
      ctx.lineTo(fx, FLAG.height - 0.55 + Math.sin(this.t * 6 + i * 0.7) * 0.05 * (i / 10));
    }
    ctx.fill();
    text(ctx, scale, 'FINISH', FINISH_X - size / 2, 3.25, 22, INK, 'center', 800);
  }

  private drawCrate(ctx: CanvasRenderingContext2D, crate: Body) {
    withBody(ctx, crate, () => {
      const s = CRATE.size / 2;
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

  private drawGate(ctx: CanvasRenderingContext2D, gate: Body) {
    const p = gate.getPosition();
    const hw = GATE.width / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.x - hw, p.y, GATE.width, GATE.height);
    ctx.clip();
    for (let y = -1; y < GATE.height + 1; y += 0.4) {
      ctx.fillStyle = Math.round(y / 0.4) % 2 ? '#ffcc33' : '#2b2233';
      ctx.beginPath();
      ctx.moveTo(p.x - hw, p.y + y);
      ctx.lineTo(p.x + hw, p.y + y + 0.3);
      ctx.lineTo(p.x + hw, p.y + y + 0.7);
      ctx.lineTo(p.x - hw, p.y + y + 0.4);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawLever(ctx: CanvasRenderingContext2D, sim: Sim) {
    ctx.fillStyle = '#555';
    ctx.fillRect(LEVER.x - 0.25, LEVER.y - 0.12, 0.5, 0.24);
    ctx.fillRect(LEVER.x - 0.05, 0, 0.1, LEVER.y);
    withBody(ctx, sim.lever, () => {
      ctx.strokeStyle = '#888';
      ctx.lineWidth = 0.1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, LEVER.length);
      ctx.stroke();
      ctx.fillStyle = sim.gateOpen ? '#3ddc97' : '#ff5c5c';
      ctx.beginPath();
      ctx.arc(0, LEVER.length, 0.13 + (sim.gateOpen ? 0 : Math.sin(this.t * 5) * 0.015), 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // ---- The creature ----

  private drawCreature(
    ctx: CanvasRenderingContext2D,
    sim: Sim,
    owners: Partial<Record<PartId, Owner>>,
    scale: number,
    dt: number,
  ) {
    const colorOf = (part: PartId) => owners[part]?.color ?? UNOWNED;

    // Far side first (left limbs, a little darker), then the body, then the near side.
    // The far limbs are nudged back a touch so a standing pose doesn't hide them.
    ctx.save();
    ctx.translate(-0.08, 0.01);
    this.drawArm(ctx, sim, 'leftArm', shade(colorOf('leftArm')));
    this.drawLeg(ctx, sim, 'leftLeg', shade(colorOf('leftLeg')));
    ctx.restore();
    this.drawBody(ctx, sim, owners.core?.color, dt);
    this.drawLeg(ctx, sim, 'rightLeg', colorOf('rightLeg'));
    this.drawArm(ctx, sim, 'rightArm', colorOf('rightArm'));

    // Name tags at the end of each limb, so everyone can find their part.
    for (const part of ['leftLeg', 'rightLeg', 'leftArm', 'rightArm'] as PartId[]) {
      const owner = owners[part];
      if (!owner) continue;
      const end = this.limbEnd(sim, part);
      const dy = part.endsWith('Leg') ? -0.28 : 0.0;
      const dx = part.startsWith('left') ? -0.35 : 0.35;
      text(ctx, scale, owner.name, end.x + dx, end.y + dy, 13, owner.color, 'center', 800, true);
    }
    if (owners.core) {
      const p = sim.torso.getWorldPoint(Vec2(0, 1.25));
      text(ctx, scale, owners.core.name, p.x, p.y, 13, owners.core.color, 'center', 800, true);
    }
  }

  private limbEnd(sim: Sim, part: PartId) {
    if (part === 'leftLeg' || part === 'rightLeg') return sim.legs[part].shin.getWorldPoint(Vec2(0, -LIMB.shin));
    if (part === 'leftArm' || part === 'rightArm') return sim.arms[part].fore.getWorldPoint(Vec2(0, -LIMB.forearm));
    return sim.torso.getPosition();
  }

  private drawLeg(ctx: CanvasRenderingContext2D, sim: Sim, id: 'leftLeg' | 'rightLeg', color: string) {
    const leg = sim.legs[id];
    const hip = leg.thigh.getPosition();
    const knee = leg.shin.getPosition();
    const ankle = leg.shin.getWorldPoint(Vec2(0, -LIMB.shin));
    limb(ctx, [hip, knee, ankle], 0.19, color);
    withBody(ctx, leg.shin, () => {
      ctx.fillStyle = darker(color);
      roundRect(ctx, -0.12, -LIMB.shin - 0.09, 0.38, 0.1, 0.05);
      ctx.fill();
    });
  }

  private drawArm(ctx: CanvasRenderingContext2D, sim: Sim, id: 'leftArm' | 'rightArm', color: string) {
    const arm = sim.arms[id];
    const shoulder = arm.upper.getPosition();
    const elbow = arm.fore.getPosition();
    const hand = arm.fore.getWorldPoint(Vec2(0, -LIMB.forearm));
    limb(ctx, [shoulder, elbow, hand], 0.15, color);
    const gripping = sim.inputs[id].grip;
    ctx.fillStyle = arm.weld ? darker(darker(color)) : gripping ? darker(color) : color;
    ctx.beginPath();
    ctx.arc(hand.x, hand.y, arm.weld || gripping ? 0.1 : 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.025;
    ctx.stroke();
  }

  private drawBody(ctx: CanvasRenderingContext2D, sim: Sim, coreColor: string | undefined, dt: number) {
    const v = sim.torso.getLinearVelocity();
    // Pupils drift toward where the body is moving, with a little lag: googly eyes.
    const want = v.length() > 0.3 ? { x: v.x / v.length(), y: v.y / v.length() } : { x: 1, y: -0.2 };
    const k = 1 - Math.exp(-dt * 8);
    this.eye.x += (want.x - this.eye.x) * k;
    this.eye.y += (want.y - this.eye.y) * k;

    withBody(ctx, sim.torso, () => {
      ctx.fillStyle = FUR;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.035;
      roundRect(ctx, -0.29, -0.47, 0.58, 0.94, 0.22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FUR_SHADE;
      roundRect(ctx, 0.0, -0.3, 0.22, 0.5, 0.11);
      ctx.fill();
      if (coreColor) {
        ctx.fillStyle = coreColor;
        ctx.fillRect(-0.29, -0.12, 0.58, 0.12);
      }

      // Head.
      ctx.fillStyle = FUR;
      ctx.beginPath();
      ctx.arc(0, 0.71, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Ears.
      for (const ex of [-0.17, 0.12]) {
        ctx.beginPath();
        ctx.ellipse(ex, 1.0, 0.07, 0.12, ex < 0 ? 0.3 : -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    });

    // Eyes are drawn in world space so pupils can point in world directions.
    for (const local of [Vec2(0.07, 0.78), Vec2(0.21, 0.76)]) {
      const c = sim.torso.getWorldPoint(local);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.02;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 0.075, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(c.x + this.eye.x * 0.035, c.y + this.eye.y * 0.035, 0.035, 0, Math.PI * 2);
      ctx.fill();
    }

    withBody(ctx, sim.torso, () => {
      ctx.strokeStyle = INK;
      ctx.fillStyle = '#7a2e3b';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      if (sim.fallen) {
        ctx.ellipse(0.16, 0.6, 0.05, 0.065, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.arc(0.15, 0.64, 0.07, Math.PI * 1.15, Math.PI * 1.85);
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
