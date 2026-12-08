import {
  Body,
  Box,
  Chain,
  Circle,
  Contact,
  Fixture,
  RevoluteJoint,
  Vec2,
  WeldJoint,
  World,
} from 'planck';
import { LIMB, LIMITS, NEUTRAL_PAD, padToAngles, MAX_LEAN } from '../game/ik';
import { PartId } from '../game/models';
import { CHECKPOINTS, CRATE, FINISH_X, FLAG, GATE, LEVER, PIT_Y, TERRAIN, groundY } from './level';

/** Tuning. The whole feel of the game lives in these numbers. */
export const TUNING = {
  gravity: -10,
  legTorque: 140,
  legGain: 14,
  legMaxSpeed: 9,
  armTorque: 45,
  armGain: 12,
  armMaxSpeed: 10,
  /** How hard parts nobody controls hold their resting pose. */
  idleTorqueScale: 0.35,
  /** The "balance" that keeps the torso upright, so walking is hard but not impossible. */
  stabilizerGain: 32,
  stabilizerDamping: 9,
  stabilizerMax: 26,
  fallAngle: 1.2,
  respawnAfter: 2.4,
  gripBreakForce: 650,
  gripCooldown: 0.4,
};

/** How much the body helps itself stay upright. Picked in the lobby. */
export const BALANCE = {
  strong: { label: 'Steady', stabilizerGain: 45, stabilizerDamping: 11, stabilizerMax: 40 },
  normal: { label: 'Wobbly', stabilizerGain: 32, stabilizerDamping: 9, stabilizerMax: 26 },
  weak: { label: 'Jelly', stabilizerGain: 22, stabilizerDamping: 7, stabilizerMax: 16 },
} as const;
export type BalanceLevel = keyof typeof BALANCE;

export function setBalance(level: BalanceLevel) {
  const { stabilizerGain, stabilizerDamping, stabilizerMax } = BALANCE[level];
  Object.assign(TUNING, { stabilizerGain, stabilizerDamping, stabilizerMax });
}

export type SimEvent =
  | { type: 'step'; part: PartId }
  | { type: 'grab'; part: PartId; what: string }
  | { type: 'slip'; part: PartId }
  | { type: 'fall' }
  | { type: 'respawn' }
  | { type: 'checkpoint'; label: string }
  | { type: 'gate' }
  | { type: 'flag' }
  | { type: 'finish' };

type Kind = 'ground' | 'crate' | 'lever' | 'flag' | 'gate' | 'foot' | 'hand' | 'head' | 'creature';
interface Tag {
  kind: Kind;
  part?: PartId;
}

interface PadInput {
  x: number;
  y: number;
  grip: boolean;
  /** False when nobody controls this part: it holds its resting pose more gently. */
  owned: boolean;
}

type LegId = 'leftLeg' | 'rightLeg';
type ArmId = 'leftArm' | 'rightArm';

interface Leg {
  thigh: Body;
  shin: Body;
  hip: RevoluteJoint;
  knee: RevoluteJoint;
  footContacts: number;
  lastStep: number;
}

interface Arm {
  upper: Body;
  fore: Body;
  shoulder: RevoluteJoint;
  elbow: RevoluteJoint;
  touching: Map<Fixture, number>;
  weld: WeldJoint | null;
  weldKind: string | null;
  cooldown: number;
}

const DT = 1 / 60;
const GROUP = -1; // creature parts never collide with each other

// Body layout, relative to the creature's spawn point on the ground.
const FOOT_H = 0.08;
const TORSO_HW = 0.28;
const TORSO_HH = 0.45;
const HIP_LOCAL = -0.4;
const SHOULDER_LOCAL = 0.32;
const HEAD_R = 0.3;
const HEAD_LOCAL = TORSO_HH + HEAD_R - 0.04;
const HIP_Y = FOOT_H + LIMB.shin + LIMB.thigh + 0.01;
const TORSO_Y = HIP_Y - HIP_LOCAL;
const SHOULDER_Y = TORSO_Y + SHOULDER_LOCAL;

/**
 * The world: the course, the creature and its five controllable parts. Runs on the shared screen.
 * Phones only say where they want each limb; the motors here try to get it there.
 */
export class Sim {
  world!: World;
  torso!: Body;
  legs!: Record<LegId, Leg>;
  arms!: Record<ArmId, Arm>;
  crate!: Body;
  lever!: Body;
  leverJoint!: RevoluteJoint;
  gate!: Body;
  flag!: Body;

  inputs: Record<PartId, PadInput> = freshInputs();
  frozen = false;
  time = 0;
  faceplants = 0;
  grabbedFlag = false;
  finished = false;
  gateOpen = false;
  checkpoint = 0;
  fallen = false;
  fallenFor = 0;
  headContacts = 0;

  onEvent: (e: SimEvent) => void = () => undefined;

  private spawnLayout: { body: Body; dx: number; dy: number }[] = [];
  private accumulator = 0;

  constructor() {
    this.reset();
  }

  /** A whole new run: fresh world, creature at the start, clock at zero. */
  reset() {
    this.world = new World({ gravity: Vec2(0, TUNING.gravity) });
    this.time = 0;
    this.faceplants = 0;
    this.grabbedFlag = false;
    this.finished = false;
    this.gateOpen = false;
    this.checkpoint = 0;
    this.fallen = false;
    this.fallenFor = 0;
    this.headContacts = 0;
    this.accumulator = 0;
    this.buildCourse();
    this.buildCreature(CHECKPOINTS[0].x);
    this.world.on('begin-contact', (c) => this.contact(c, +1));
    this.world.on('end-contact', (c) => this.contact(c, -1));
  }

  setInput(part: PartId, x: number, y: number, grip: boolean) {
    this.inputs[part] = { x, y, grip, owned: true };
  }

  /** Which parts have a player. The rest relax into their resting pose. */
  setOwned(parts: Set<PartId>) {
    for (const part of Object.keys(this.inputs) as PartId[]) {
      if (!parts.has(part)) this.inputs[part] = { ...NEUTRAL_PAD, grip: false, owned: false };
      else this.inputs[part].owned = true;
    }
  }

  /** Advances real time; physics runs in fixed 1/60 s steps. */
  advance(seconds: number) {
    this.accumulator = Math.min(this.accumulator + seconds, DT * 5);
    while (this.accumulator >= DT) {
      this.step();
      this.accumulator -= DT;
    }
  }

  get progress(): number {
    return Math.min(1, Math.max(0, this.torso.getPosition().x / FINISH_X));
  }

  // ---- One physics step ----

  private step() {
    if (!this.frozen) {
      this.driveLegs();
      this.driveArms();
      this.balance();
      this.driveLever();
    } else {
      // Countdown: hold the pose, but let nothing move.
      for (const b of this.spawnLayout) {
        b.body.setLinearVelocity(Vec2(0, 0));
        b.body.setAngularVelocity(0);
      }
    }

    this.world.step(DT, 8, 3);

    if (this.frozen) return;
    this.time += this.finished ? 0 : DT;
    this.checkGrips();
    this.moveGate();
    this.checkFall();
    this.checkProgress();
  }

  private driveLegs() {
    for (const id of ['leftLeg', 'rightLeg'] as LegId[]) {
      const leg = this.legs[id];
      const input = this.inputs[id];
      const target = padToAngles(id, input.x, input.y);
      const scale = input.owned ? 1 : TUNING.idleTorqueScale;
      drive(leg.hip, target.root, TUNING.legGain, TUNING.legMaxSpeed, TUNING.legTorque * scale);
      drive(leg.knee, target.bend, TUNING.legGain, TUNING.legMaxSpeed, TUNING.legTorque * scale);
    }
  }

  private driveArms() {
    for (const id of ['leftArm', 'rightArm'] as ArmId[]) {
      const arm = this.arms[id];
      const input = this.inputs[id];
      const target = padToAngles(id, input.x, input.y);
      // Resting arms dangle slightly forward rather than straight down.
      const root = input.owned ? target.root : 0.25;
      const bend = input.owned ? target.bend : 0.3;
      const scale = input.owned ? 1 : TUNING.idleTorqueScale;
      drive(arm.shoulder, root, TUNING.armGain, TUNING.armMaxSpeed, TUNING.armTorque * scale);
      drive(arm.elbow, bend, TUNING.armGain, TUNING.armMaxSpeed, TUNING.armTorque * scale);
      arm.cooldown = Math.max(0, arm.cooldown - DT);

      if (input.grip && !arm.weld && arm.cooldown === 0) this.tryGrab(id, arm);
      if (!input.grip && arm.weld) this.release(arm);
    }
  }

  /** The torso wants to stay upright (or at the core player's lean), with limited strength. */
  private balance() {
    const core = this.inputs.core;
    const lean = core.owned ? -core.x * MAX_LEAN : 0;
    const angle = normalize(this.torso.getAngle());
    let torque =
      TUNING.stabilizerGain * (lean - angle) - TUNING.stabilizerDamping * this.torso.getAngularVelocity();
    torque = Math.max(-TUNING.stabilizerMax, Math.min(TUNING.stabilizerMax, torque));
    // Once properly over, balance mostly gives up: getting up again is the players' job.
    if (Math.abs(angle) > TUNING.fallAngle) torque *= 0.25;
    this.torso.applyTorque(torque, true);
  }

  /** The lever springs back up unless someone holds it down. */
  private driveLever() {
    this.leverJoint.setMotorSpeed(-this.leverJoint.getJointAngle() * 3);
    // Pulled down either way counts: the players are struggling enough already.
    if (!this.gateOpen && Math.abs(this.leverJoint.getJointAngle()) > 0.85) {
      this.gateOpen = true;
      this.onEvent({ type: 'gate' });
    }
  }

  private moveGate() {
    const y = this.gate.getPosition().y;
    this.gate.setLinearVelocity(Vec2(0, this.gateOpen && y < GATE.height + 0.2 ? 2.2 : 0));
  }

  private tryGrab(id: ArmId, arm: Arm) {
    let target: Fixture | null = null;
    for (const [fixture, count] of arm.touching) {
      if (count <= 0) continue;
      const kind = tagOf(fixture).kind;
      // The lever and the flag beat the floor when the hand touches both.
      if (!target || kind === 'lever' || kind === 'flag') target = fixture;
    }
    if (!target) return;
    const kind = tagOf(target).kind;
    const hand = arm.fore.getWorldPoint(Vec2(0, -LIMB.forearm));
    const weld = this.world.createJoint(
      new WeldJoint({ frequencyHz: 0, dampingRatio: 0 }, arm.fore, target.getBody(), hand),
    );
    arm.weld = weld;
    arm.weldKind = kind;
    this.onEvent({ type: 'grab', part: id, what: kind });
    if (kind === 'flag' && !this.grabbedFlag) {
      this.grabbedFlag = true;
      this.onEvent({ type: 'flag' });
    }
  }

  private release(arm: Arm) {
    if (arm.weld) this.world.destroyJoint(arm.weld);
    arm.weld = null;
    arm.weldKind = null;
  }

  /** A grip that has to hold far too much lets go, rather than flinging the creature about. */
  private checkGrips() {
    for (const id of ['leftArm', 'rightArm'] as ArmId[]) {
      const arm = this.arms[id];
      if (!arm.weld) continue;
      if (arm.weld.getReactionForce(1 / DT).length() > TUNING.gripBreakForce) {
        this.release(arm);
        arm.cooldown = TUNING.gripCooldown;
        this.onEvent({ type: 'slip', part: id });
      }
    }
  }

  private checkFall() {
    const angle = normalize(this.torso.getAngle());
    const inPit = this.torso.getPosition().y < PIT_Y;
    const down = inPit || Math.abs(angle) > TUNING.fallAngle || this.headContacts > 0;
    if (down && !this.fallen) {
      this.faceplants++;
      this.onEvent({ type: 'fall' });
    }
    this.fallen = down;
    this.fallenFor = down ? this.fallenFor + DT : 0;
    if (this.fallenFor > (inPit ? 1 : TUNING.respawnAfter)) this.respawn();
  }

  private checkProgress() {
    const x = this.torso.getPosition().x;
    const next = CHECKPOINTS[this.checkpoint + 1];
    if (next && x > next.x && !this.fallen) {
      this.checkpoint++;
      this.onEvent({ type: 'checkpoint', label: next.label });
    }
    if (!this.finished && x > FINISH_X) {
      this.finished = true;
      this.onEvent({ type: 'finish' });
    }
  }

  /** Back on its feet at the last checkpoint. Grips let go; the course stays as it was. */
  respawn() {
    for (const arm of Object.values(this.arms)) this.release(arm);
    const x = CHECKPOINTS[this.checkpoint].x;
    const y = groundY(x);
    for (const { body, dx, dy } of this.spawnLayout) {
      body.setTransform(Vec2(x + dx, y + dy), 0);
      body.setLinearVelocity(Vec2(0, 0));
      body.setAngularVelocity(0);
      body.setAwake(true);
    }
    this.fallen = false;
    this.fallenFor = 0;
    this.headContacts = 0;
    for (const leg of Object.values(this.legs)) leg.footContacts = 0;
    for (const arm of Object.values(this.arms)) arm.touching.clear();
    this.onEvent({ type: 'respawn' });
  }

  // ---- Contacts ----

  private contact(c: Contact, delta: 1 | -1) {
    const a = c.getFixtureA();
    const b = c.getFixtureB();
    this.touch(a, b, delta);
    this.touch(b, a, delta);
  }

  /** `mine` is a creature fixture touching `other`, something in the world. */
  private touch(mine: Fixture, other: Fixture, delta: 1 | -1) {
    const tag = tagOf(mine);
    const otherTag = tagOf(other);
    if (isCreature(otherTag.kind) || !isCreature(tag.kind)) return;
    const solid = !other.isSensor();

    if (tag.kind === 'foot' && solid) {
      const leg = this.legs[tag.part as LegId];
      leg.footContacts = Math.max(0, leg.footContacts + delta);
      if (delta > 0 && leg.footContacts === 1 && this.time - leg.lastStep > 0.15) {
        leg.lastStep = this.time;
        this.onEvent({ type: 'step', part: tag.part! });
      }
    } else if (tag.kind === 'head' && solid) {
      this.headContacts = Math.max(0, this.headContacts + delta);
    } else if (tag.kind === 'hand') {
      const arm = this.arms[tag.part as ArmId];
      const n = (arm.touching.get(other) ?? 0) + delta;
      if (n > 0) arm.touching.set(other, n);
      else arm.touching.delete(other);
    }
  }

  // ---- Building ----

  private buildCourse() {
    const ground = this.world.createBody();
    ground.createFixture({
      shape: new Chain(TERRAIN.map(([x, y]) => Vec2(x, y))),
      friction: 0.9,
      userData: { kind: 'ground' } satisfies Tag,
    });

    this.crate = this.world.createDynamicBody({
      position: Vec2(CRATE.x, groundY(CRATE.x) + CRATE.size / 2),
    });
    this.crate.createFixture({
      shape: new Box(CRATE.size / 2, CRATE.size / 2),
      density: 0.6,
      friction: 0.6,
      userData: { kind: 'crate' } satisfies Tag,
    });

    // The lever: a stick on a pivot. Sensors, so only hands interact with it.
    const pivot = Vec2(LEVER.x, LEVER.y);
    this.lever = this.world.createDynamicBody({ position: pivot });
    this.lever.createFixture({
      shape: new Box(0.05, LEVER.length / 2, Vec2(0, LEVER.length / 2)),
      density: 1,
      isSensor: true,
      userData: { kind: 'lever' } satisfies Tag,
    });
    this.lever.createFixture({
      shape: new Circle(Vec2(0, LEVER.length), 0.13),
      density: 1,
      isSensor: true,
      userData: { kind: 'lever' } satisfies Tag,
    });
    this.leverJoint = this.world.createJoint(
      new RevoluteJoint(
        { enableLimit: true, lowerAngle: -1.5, upperAngle: 1.5, enableMotor: true, maxMotorTorque: 4 },
        ground,
        this.lever,
        pivot,
      ),
    )!;

    this.gate = this.world.createKinematicBody({ position: Vec2(GATE.x, 0) });
    this.gate.createFixture({
      shape: new Box(GATE.width / 2, GATE.height / 2, Vec2(0, GATE.height / 2)),
      friction: 0.4,
      userData: { kind: 'gate' } satisfies Tag,
    });

    this.flag = this.world.createBody({ position: Vec2(FLAG.x, groundY(FLAG.x)) });
    this.flag.createFixture({
      shape: new Box(0.06, FLAG.height / 2, Vec2(0, FLAG.height / 2)),
      isSensor: true,
      userData: { kind: 'flag' } satisfies Tag,
    });
  }

  private buildCreature(x: number) {
    const base = groundY(x) + 0.01;
    const world = this.world;
    this.spawnLayout = [];
    const add = (body: Body) => {
      const p = body.getPosition();
      this.spawnLayout.push({ body, dx: p.x - x, dy: p.y - base });
      return body;
    };
    const part = (kind: Kind, partId?: PartId): Tag => ({ kind, part: partId });

    this.torso = add(world.createDynamicBody({ position: Vec2(x, base + TORSO_Y), angularDamping: 0.5 }));
    this.torso.createFixture({
      shape: new Box(TORSO_HW, TORSO_HH),
      density: 2,
      friction: 0.5,
      filterGroupIndex: GROUP,
      userData: part('creature'),
    });
    this.torso.createFixture({
      shape: new Circle(Vec2(0, HEAD_LOCAL), HEAD_R),
      density: 0.8,
      friction: 0.5,
      filterGroupIndex: GROUP,
      userData: part('head'),
    });

    const makeLeg = (id: LegId): Leg => {
      const hipPos = Vec2(x, base + HIP_Y);
      const thigh = add(world.createDynamicBody({ position: hipPos }));
      thigh.createFixture({
        shape: new Box(0.09, LIMB.thigh / 2, Vec2(0, -LIMB.thigh / 2)),
        density: 2,
        friction: 0.5,
        filterGroupIndex: GROUP,
        userData: part('creature', id),
      });
      const kneePos = Vec2(x, base + HIP_Y - LIMB.thigh);
      const shin = add(world.createDynamicBody({ position: kneePos }));
      shin.createFixture({
        shape: new Box(0.075, LIMB.shin / 2, Vec2(0, -LIMB.shin / 2)),
        density: 2,
        friction: 0.5,
        filterGroupIndex: GROUP,
        userData: part('creature', id),
      });
      shin.createFixture({
        shape: new Box(0.17, FOOT_H / 2, Vec2(0.07, -LIMB.shin - FOOT_H / 2)),
        density: 2,
        friction: 1.6,
        filterGroupIndex: GROUP,
        userData: part('foot', id),
      });
      const hip = world.createJoint(
        new RevoluteJoint(
          {
            enableLimit: true,
            lowerAngle: LIMITS.hip[0],
            upperAngle: LIMITS.hip[1],
            enableMotor: true,
            maxMotorTorque: TUNING.legTorque,
          },
          this.torso,
          thigh,
          hipPos,
        ),
      )!;
      const knee = world.createJoint(
        new RevoluteJoint(
          {
            enableLimit: true,
            lowerAngle: LIMITS.knee[0],
            upperAngle: LIMITS.knee[1],
            enableMotor: true,
            maxMotorTorque: TUNING.legTorque,
          },
          thigh,
          shin,
          kneePos,
        ),
      )!;
      return { thigh, shin, hip, knee, footContacts: 0, lastStep: -1 };
    };

    const makeArm = (id: ArmId): Arm => {
      const shoulderPos = Vec2(x, base + SHOULDER_Y);
      const upper = add(world.createDynamicBody({ position: shoulderPos }));
      upper.createFixture({
        shape: new Box(0.07, LIMB.upperArm / 2, Vec2(0, -LIMB.upperArm / 2)),
        density: 1.5,
        filterGroupIndex: GROUP,
        userData: part('creature', id),
      });
      const elbowPos = Vec2(x, base + SHOULDER_Y - LIMB.upperArm);
      const fore = add(world.createDynamicBody({ position: elbowPos }));
      fore.createFixture({
        shape: new Box(0.06, LIMB.forearm / 2, Vec2(0, -LIMB.forearm / 2)),
        density: 1.5,
        filterGroupIndex: GROUP,
        userData: part('creature', id),
      });
      fore.createFixture({
        shape: new Circle(Vec2(0, -LIMB.forearm), 0.1),
        density: 1.5,
        friction: 1.2,
        filterGroupIndex: GROUP,
        userData: part('hand', id),
      });
      const shoulder = world.createJoint(
        new RevoluteJoint(
          {
            enableLimit: true,
            lowerAngle: LIMITS.shoulder[0],
            upperAngle: LIMITS.shoulder[1],
            enableMotor: true,
            maxMotorTorque: TUNING.armTorque,
          },
          this.torso,
          upper,
          shoulderPos,
        ),
      )!;
      const elbow = world.createJoint(
        new RevoluteJoint(
          {
            enableLimit: true,
            lowerAngle: LIMITS.elbow[0],
            upperAngle: LIMITS.elbow[1],
            enableMotor: true,
            maxMotorTorque: TUNING.armTorque,
          },
          upper,
          fore,
          elbowPos,
        ),
      )!;
      return { upper, fore, shoulder, elbow, touching: new Map(), weld: null, weldKind: null, cooldown: 0 };
    };

    this.legs = { leftLeg: makeLeg('leftLeg'), rightLeg: makeLeg('rightLeg') };
    this.arms = { leftArm: makeArm('leftArm'), rightArm: makeArm('rightArm') };
  }
}

function freshInputs(): Record<PartId, PadInput> {
  const idle = (): PadInput => ({ ...NEUTRAL_PAD, grip: false, owned: false });
  return { leftLeg: idle(), rightLeg: idle(), leftArm: idle(), rightArm: idle(), core: { x: 0, y: 0, grip: false, owned: false } };
}

/** Motor speed proportional to the error: a stiff, slightly springy servo. */
function drive(joint: RevoluteJoint, target: number, gain: number, maxSpeed: number, torque: number) {
  const error = target - joint.getJointAngle();
  joint.setMaxMotorTorque(torque);
  joint.setMotorSpeed(Math.max(-maxSpeed, Math.min(maxSpeed, error * gain)));
}

function normalize(angle: number) {
  let a = angle % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

const tagOf = (f: Fixture) => (f.getUserData() as Tag | undefined) ?? { kind: 'ground' as Kind };
const isCreature = (k: Kind) => k === 'foot' || k === 'hand' || k === 'head' || k === 'creature';
