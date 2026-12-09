import { Body, Box, Chain, Circle, Contact, Fixture, Joint, RevoluteJoint, Vec2, World } from 'planck';
import { LIMB, LIMITS, MAX_LEAN, NEUTRAL_PAD, padToAngles } from '../game/ik';
import { PartId } from '../game/models';
import { Level, Mode, barPositions, groundY } from './level';

/** Tuning. The whole feel of the game lives in these numbers. */
export const TUNING = {
  gravity: -10,
  legTorque: 140,
  legGain: 14,
  legMaxSpeed: 9,
  armTorque: 60,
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
  /** Hands catch anything within this distance of the fist, not just what they touch. */
  grabRadius: 0.28,
  gripBreakForce: 900,
  gripCooldown: 0.4,
  eggBreakSpeed: 3.4,
  eggRestTime: 2.5,
  sumoPause: 1.6,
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
  | { type: 'step'; team: number; part: PartId }
  | { type: 'grab'; team: number; part: PartId; what: Kind }
  | { type: 'slip'; team: number; part: PartId }
  | { type: 'fall'; team: number }
  | { type: 'respawn'; team: number }
  | { type: 'checkpoint'; team: number; label: string }
  | { type: 'gate' }
  | { type: 'flag'; team: number }
  | { type: 'egg-break' }
  | { type: 'egg-reset' }
  | { type: 'point'; team: number; scores: number[] }
  | { type: 'finish'; winner: number };

export type Kind =
  | 'ground'
  | 'crate'
  | 'lever'
  | 'flag'
  | 'gate'
  | 'bar'
  | 'egg'
  | 'pedestal'
  | 'basket'
  | 'foot'
  | 'hand'
  | 'grab'
  | 'head'
  | 'creature';

interface Tag {
  kind: Kind;
  part?: PartId;
  team?: number;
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

export interface Leg {
  thigh: Body;
  shin: Body;
  hip: RevoluteJoint;
  knee: RevoluteJoint;
  footContacts: number;
  lastStep: number;
}

export interface Arm {
  upper: Body;
  fore: Body;
  shoulder: RevoluteJoint;
  elbow: RevoluteJoint;
  /** What the grab zone around the fist overlaps right now. */
  touching: Map<Fixture, number>;
  grip: Joint | null;
  gripKind: Kind | null;
  cooldown: number;
}

interface LeverState {
  body: Body;
  joint: RevoluteJoint;
  gate: Body;
  open: boolean;
  gateHeight: number;
}

const DT = 1 / 60;

// Collision categories. Creatures pass through items (the egg) but their hands can grab them.
const CAT_WORLD = 0x1;
const CAT_BODY = 0x2;
const CAT_GRAB = 0x4;
const CAT_ITEM = 0x8;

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
const EGG_R = 0.16;

/** One creature: a torso, two legs, two arms, and the team whose phones drive it. */
export class Creature {
  torso!: Body;
  legs!: Record<LegId, Leg>;
  arms!: Record<ArmId, Arm>;
  inputs: Record<PartId, PadInput> = freshInputs();
  checkpoint = 0;
  faceplants = 0;
  fallen = false;
  fallenFor = 0;
  headContacts = 0;
  spawnLayout: { body: Body; dx: number; dy: number }[] = [];

  /** dir is +1 facing right, -1 facing left (the second sumo wrestler). */
  constructor(
    readonly team: number,
    readonly dir: 1 | -1,
  ) {}

  get group() {
    return -(this.team + 1);
  }

  get x() {
    return this.torso.getPosition().x;
  }
}

/**
 * The world: a level and one creature per team. Runs on the shared screen.
 * Phones only say where they want each limb; the motors here try to get it there.
 */
export class Sim {
  world!: World;
  creatures: Creature[] = [];
  crates: { body: Body; size: number }[] = [];
  levers: LeverState[] = [];
  bars: Body[] = [];
  flag: Body | null = null;
  egg: Body | null = null;

  frozen = false;
  time = 0;
  finished = false;
  winner = -1;
  grabbedFlag = false;
  scores = [0, 0];
  eggDelivered = false;

  onEvent: (e: SimEvent) => void = () => undefined;

  private accumulator = 0;
  private eggBroken = false;
  private eggRespawnIn = 0;
  private eggGroundContacts = 0;
  private eggRestFor = 0;
  private sumoPauseFor = 0;

  constructor(
    public level: Level,
    public mode: Mode = 'coop',
  ) {
    this.reset();
  }

  get teams() {
    return this.mode === 'coop' ? 1 : 2;
  }

  /** Switch level or mode; takes effect immediately with a fresh world. */
  load(level: Level, mode: Mode) {
    this.level = level;
    this.mode = mode;
    this.reset();
  }

  /** A whole new run: fresh world, creatures at the start, clock at zero. */
  reset() {
    const keepInputs = this.creatures.map((c) => c.inputs);
    this.world = new World({ gravity: Vec2(0, TUNING.gravity) });
    this.time = 0;
    this.finished = false;
    this.winner = -1;
    this.grabbedFlag = false;
    this.scores = [0, 0];
    this.eggDelivered = false;
    this.eggBroken = false;
    this.eggRespawnIn = 0;
    this.eggGroundContacts = 0;
    this.eggRestFor = 0;
    this.sumoPauseFor = 0;
    this.accumulator = 0;
    this.buildLevel();
    this.creatures = [];
    for (let team = 0; team < this.teams; team++) {
      const dir = this.mode === 'sumo' && team === 1 ? -1 : 1;
      const c = new Creature(team, dir);
      if (keepInputs[team]) c.inputs = keepInputs[team];
      this.buildCreature(c, this.spawnX(c));
      this.creatures.push(c);
    }
    this.world.on('begin-contact', (c) => this.contact(c, +1));
    this.world.on('end-contact', (c) => this.contact(c, -1));
  }

  setInput(team: number, part: PartId, x: number, y: number, grip: boolean) {
    const c = this.creatures[team];
    if (c) c.inputs[part] = { x, y, grip, owned: true };
  }

  /** Which parts of a creature have a player. The rest relax into their resting pose. */
  setOwned(team: number, parts: Set<PartId>) {
    const c = this.creatures[team];
    if (!c) return;
    for (const part of Object.keys(c.inputs) as PartId[]) {
      if (!parts.has(part)) c.inputs[part] = { ...restFor(part), grip: false, owned: false };
      else c.inputs[part].owned = true;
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

  progress(c: Creature): number {
    const end = this.level.finishX ?? this.level.egg?.basketX;
    if (!end) return 0;
    return Math.min(1, Math.max(0, c.x / end));
  }

  // ---- One physics step ----

  private step() {
    if (this.frozen) {
      for (const c of this.creatures)
        for (const b of c.spawnLayout) {
          b.body.setLinearVelocity(Vec2(0, 0));
          b.body.setAngularVelocity(0);
        }
      this.world.step(DT, 8, 3);
      return;
    }

    for (const c of this.creatures) {
      this.driveLegs(c);
      this.driveArms(c);
      this.balance(c);
    }
    this.driveLevers();

    this.world.step(DT, 8, 3);

    if (!this.finished) this.time += DT;
    for (const c of this.creatures) this.checkGrips(c);
    this.moveGates();
    this.updateEgg();
    if (this.mode === 'sumo') this.updateSumo();
    else for (const c of this.creatures) this.checkFall(c);
    if (this.mode !== 'sumo') for (const c of this.creatures) this.checkProgress(c);
  }

  private driveLegs(c: Creature) {
    for (const id of ['leftLeg', 'rightLeg'] as LegId[]) {
      const leg = c.legs[id];
      const input = c.inputs[id];
      const target = padToAngles(id, input.x, input.y);
      const scale = input.owned ? 1 : TUNING.idleTorqueScale;
      drive(leg.hip, target.root * c.dir, TUNING.legGain, TUNING.legMaxSpeed, TUNING.legTorque * scale);
      drive(leg.knee, target.bend * c.dir, TUNING.legGain, TUNING.legMaxSpeed, TUNING.legTorque * scale);
    }
  }

  private driveArms(c: Creature) {
    for (const id of ['leftArm', 'rightArm'] as ArmId[]) {
      const arm = c.arms[id];
      const input = c.inputs[id];
      const target = padToAngles(id, input.x, input.y);
      // Resting arms dangle slightly forward rather than straight down.
      const root = input.owned ? target.root : 0.25;
      const bend = input.owned ? target.bend : 0.3;
      const scale = input.owned ? 1 : TUNING.idleTorqueScale;
      drive(arm.shoulder, root * c.dir, TUNING.armGain, TUNING.armMaxSpeed, TUNING.armTorque * scale);
      drive(arm.elbow, bend * c.dir, TUNING.armGain, TUNING.armMaxSpeed, TUNING.armTorque * scale);
      arm.cooldown = Math.max(0, arm.cooldown - DT);

      if (input.grip && !arm.grip && arm.cooldown === 0) this.tryGrab(c, id, arm);
      if (!input.grip && arm.grip) this.release(arm);
    }
  }

  /** The torso wants to stay upright (or at the core player's lean), with limited strength. */
  private balance(c: Creature) {
    const core = c.inputs.core;
    const lean = core.owned ? -core.x * MAX_LEAN * c.dir : 0;
    const angle = normalize(c.torso.getAngle());
    let torque = TUNING.stabilizerGain * (lean - angle) - TUNING.stabilizerDamping * c.torso.getAngularVelocity();
    torque = Math.max(-TUNING.stabilizerMax, Math.min(TUNING.stabilizerMax, torque));
    // Once properly over, balance mostly gives up: getting up again is the players' job.
    if (Math.abs(angle) > TUNING.fallAngle) torque *= 0.25;
    // Hanging from something: let the body swing freely instead of fighting the grip.
    if (this.isHanging(c)) torque *= 0.3;
    c.torso.applyTorque(torque, true);
  }

  /** Levers spring back up unless someone holds them down. */
  private driveLevers() {
    for (const l of this.levers) {
      l.joint.setMotorSpeed(-l.joint.getJointAngle() * 3);
      // Pulled down either way counts: the players are struggling enough already.
      if (!l.open && Math.abs(l.joint.getJointAngle()) > 0.85) {
        l.open = true;
        this.onEvent({ type: 'gate' });
      }
    }
  }

  private moveGates() {
    for (const l of this.levers) {
      const y = l.gate.getPosition().y;
      l.gate.setLinearVelocity(Vec2(0, l.open && y < l.gateHeight + 0.2 ? 2.2 : 0));
    }
  }

  private tryGrab(c: Creature, id: ArmId, arm: Arm) {
    const hand = arm.fore.getWorldPoint(Vec2(0, -LIMB.forearm));
    let best: Fixture | null = null;
    let bestScore = -Infinity;
    for (const [fixture, count] of arm.touching) {
      if (count <= 0) continue;
      const tag = tagOf(fixture);
      if (tag.kind === 'pedestal' || tag.kind === 'basket') continue;
      // Handles beat the floor when the fist is near both.
      const score = GRAB_PRIORITY[tag.kind] ?? 0;
      if (score > bestScore) {
        best = fixture;
        bestScore = score;
      }
    }
    if (!best) return;
    const kind = tagOf(best).kind;
    const joint = this.world.createJoint(new RevoluteJoint({ collideConnected: false }, arm.fore, best.getBody(), hand));
    if (!joint) return;
    arm.grip = joint;
    arm.gripKind = kind;
    this.onEvent({ type: 'grab', team: c.team, part: id, what: kind });
    if (kind === 'flag' && !this.grabbedFlag) {
      this.grabbedFlag = true;
      this.onEvent({ type: 'flag', team: c.team });
    }
  }

  private release(arm: Arm) {
    if (arm.grip) this.world.destroyJoint(arm.grip);
    arm.grip = null;
    arm.gripKind = null;
  }

  /** A grip that has to hold far too much lets go, rather than flinging the creature about. */
  private checkGrips(c: Creature) {
    for (const id of ['leftArm', 'rightArm'] as ArmId[]) {
      const arm = c.arms[id];
      if (!arm.grip) continue;
      if (arm.grip.getReactionForce(1 / DT).length() > TUNING.gripBreakForce) {
        this.release(arm);
        arm.cooldown = TUNING.gripCooldown;
        this.onEvent({ type: 'slip', team: c.team, part: id });
      }
    }
  }

  private isHanging(c: Creature) {
    return Object.values(c.arms).some((a) => a.grip && a.gripKind !== 'egg');
  }

  private isDown(c: Creature) {
    // Swinging from a bar tilts the torso a lot; that's climbing, not a faceplant.
    if (c.headContacts > 0) return true;
    return !this.isHanging(c) && Math.abs(normalize(c.torso.getAngle())) > TUNING.fallAngle;
  }

  private checkFall(c: Creature) {
    const inPit = c.torso.getPosition().y < this.level.pitY;
    const down = inPit || this.isDown(c);
    if (down && !c.fallen) {
      c.faceplants++;
      this.onEvent({ type: 'fall', team: c.team });
    }
    c.fallen = down;
    c.fallenFor = down ? c.fallenFor + DT : 0;
    if (c.fallenFor > (inPit ? 1 : TUNING.respawnAfter)) this.respawn(c);
  }

  private checkProgress(c: Creature) {
    const next = this.level.checkpoints[c.checkpoint + 1];
    if (next && c.x > next.x && !c.fallen) {
      c.checkpoint++;
      this.onEvent({ type: 'checkpoint', team: c.team, label: next.label });
    }
    const finishX = this.level.finishX;
    if (!this.finished && finishX !== undefined && c.x > finishX) this.finish(this.mode === 'race' ? c.team : -1);
  }

  /** Sumo: falling off the ring scores for the other team, then both reset. */
  private updateSumo() {
    if (this.finished) return;
    if (this.sumoPauseFor > 0) {
      this.sumoPauseFor -= DT;
      if (this.sumoPauseFor <= 0) for (const c of this.creatures) this.respawn(c);
      return;
    }
    for (const c of this.creatures) {
      if (c.torso.getPosition().y < this.level.pitY) {
        const other = 1 - c.team;
        this.scores[other]++;
        c.faceplants++;
        this.onEvent({ type: 'point', team: other, scores: [...this.scores] });
        if (this.scores[other] >= (this.level.arena?.pointsToWin ?? 3)) this.finish(other);
        else this.sumoPauseFor = TUNING.sumoPause;
        return;
      }
      // A faceplant on the ring just puts you back on your spot.
      const down = this.isDown(c);
      if (down && !c.fallen) {
        c.faceplants++;
        this.onEvent({ type: 'fall', team: c.team });
      }
      c.fallen = down;
      c.fallenFor = down ? c.fallenFor + DT : 0;
      if (c.fallenFor > TUNING.respawnAfter) this.respawn(c);
    }
  }

  private finish(winner: number) {
    if (this.finished) return;
    this.finished = true;
    this.winner = winner;
    this.onEvent({ type: 'finish', winner });
  }

  // ---- The egg ----

  private updateEgg() {
    const egg = this.egg;
    const def = this.level.egg;
    if (!egg || !def || this.eggDelivered) return;
    if (this.eggRespawnIn > 0) {
      this.eggRespawnIn -= DT;
      if (this.eggRespawnIn <= 0) this.placeEgg();
      return;
    }
    const held = this.creatures.some((c) => Object.values(c.arms).some((a) => a.gripKind === 'egg'));
    this.eggRestFor = !held && this.eggGroundContacts > 0 ? this.eggRestFor + DT : 0;
    if (this.eggRestFor > TUNING.eggRestTime || egg.getPosition().y < this.level.pitY) {
      this.onEvent({ type: 'egg-reset' });
      this.placeEgg();
    }
  }

  private breakEgg() {
    if (this.eggBroken) return;
    this.eggBroken = true;
    this.onEvent({ type: 'egg-break' });
    this.eggRespawnIn = 1.2;
  }

  /** Puts a fresh egg on the pedestal at the team's latest checkpoint. */
  private placeEgg() {
    const def = this.level.egg;
    if (!def || !this.egg) return;
    for (const c of this.creatures) for (const arm of Object.values(c.arms)) if (arm.gripKind === 'egg') this.release(arm);
    const cp = Math.min(this.creatures[0]?.checkpoint ?? 0, def.pedestals.length - 1);
    const x = def.pedestals[cp];
    this.egg.setTransform(Vec2(x, groundY(this.level, x) + def.pedestalHeight + EGG_R + 0.01), 0);
    this.egg.setLinearVelocity(Vec2(0, 0));
    this.egg.setAngularVelocity(0);
    this.egg.setAwake(true);
    this.eggBroken = false;
    this.eggRestFor = 0;
    this.eggGroundContacts = 0;
  }

  get eggIsBroken() {
    return this.eggBroken;
  }

  // ---- Spawning ----

  private spawnX(c: Creature) {
    if (this.mode === 'sumo') return this.level.arena!.spawns[c.team];
    const x = this.level.checkpoints[c.checkpoint].x;
    // In a race the second creature starts a step behind, so they don't spawn inside each other.
    return this.mode === 'race' && c.team === 1 ? x - 1.1 : x;
  }

  /** Back on its feet at its last checkpoint (or its spot in the ring). Grips let go. */
  respawn(c: Creature) {
    for (const arm of Object.values(c.arms)) this.release(arm);
    // Anyone holding this creature lets go too, or it would be dragged back with them.
    for (const other of this.creatures)
      for (const arm of Object.values(other.arms))
        if (arm.grip && c.spawnLayout.some((s) => s.body === arm.grip!.getBodyB())) this.release(arm);
    const x = this.spawnX(c);
    const y = groundY(this.level, x) + 0.01;
    for (const { body, dx, dy } of c.spawnLayout) {
      body.setTransform(Vec2(x + dx, y + dy), 0);
      body.setLinearVelocity(Vec2(0, 0));
      body.setAngularVelocity(0);
      body.setAwake(true);
    }
    c.fallen = false;
    c.fallenFor = 0;
    c.headContacts = 0;
    for (const leg of Object.values(c.legs)) leg.footContacts = 0;
    for (const arm of Object.values(c.arms)) arm.touching.clear();
    this.onEvent({ type: 'respawn', team: c.team });
  }

  // ---- Contacts ----

  private contact(contact: Contact, delta: 1 | -1) {
    const a = contact.getFixtureA();
    const b = contact.getFixtureB();
    this.touch(a, b, delta);
    this.touch(b, a, delta);
  }

  private touch(mine: Fixture, other: Fixture, delta: 1 | -1) {
    const tag = tagOf(mine);
    const otherTag = tagOf(other);

    if (tag.kind === 'egg') return this.eggTouch(otherTag, other, delta);
    if (!isCreature(tag.kind)) return;
    const c = this.creatures[tag.team ?? 0];
    if (!c) return;
    const worldSolid = !isCreature(otherTag.kind) && !other.isSensor() && otherTag.kind !== 'egg';

    if (tag.kind === 'foot' && !other.isSensor() && otherTag.kind !== 'egg') {
      const leg = c.legs[tag.part as LegId];
      leg.footContacts = Math.max(0, leg.footContacts + delta);
      if (delta > 0 && leg.footContacts === 1 && this.time - leg.lastStep > 0.15) {
        leg.lastStep = this.time;
        this.onEvent({ type: 'step', team: c.team, part: tag.part! });
      }
    } else if (tag.kind === 'head' && worldSolid) {
      c.headContacts = Math.max(0, c.headContacts + delta);
    } else if (tag.kind === 'grab') {
      const arm = c.arms[tag.part as ArmId];
      const n = (arm.touching.get(other) ?? 0) + delta;
      if (n > 0) arm.touching.set(other, n);
      else arm.touching.delete(other);
    }
  }

  private eggTouch(otherTag: Tag, other: Fixture, delta: 1 | -1) {
    if (!this.egg || this.eggDelivered) return;
    if (otherTag.kind === 'basket') {
      if (delta > 0 && !this.eggBroken) {
        this.eggDelivered = true;
        this.finish(-1);
      }
      return;
    }
    if (other.isSensor() || isCreature(otherTag.kind) || otherTag.kind === 'pedestal') return;
    this.eggGroundContacts = Math.max(0, this.eggGroundContacts + delta);
    if (delta > 0 && this.egg.getLinearVelocity().length() > TUNING.eggBreakSpeed) this.breakEgg();
  }

  // ---- Building ----

  private buildLevel() {
    const level = this.level;
    const world = this.world;
    const ground = world.createBody();
    ground.createFixture({
      shape: new Chain(level.terrain.map(([x, y]) => Vec2(x, y))),
      friction: 0.9,
      userData: { kind: 'ground' } satisfies Tag,
    });

    this.crates = (level.crates ?? []).map((cr) => {
      const body = world.createDynamicBody({ position: Vec2(cr.x, groundY(level, cr.x) + cr.size / 2) });
      body.createFixture({
        shape: new Box(cr.size / 2, cr.size / 2),
        density: 0.6,
        friction: 0.6,
        userData: { kind: 'crate' } satisfies Tag,
      });
      return { body, size: cr.size };
    });

    // Levers: a stick on a pivot. Sensors, so only hands interact with them.
    this.levers = (level.levers ?? []).map((def) => {
      const pivot = Vec2(def.x, def.y);
      const body = world.createDynamicBody({ position: pivot });
      body.createFixture({
        shape: new Box(0.05, def.length / 2, Vec2(0, def.length / 2)),
        density: 1,
        isSensor: true,
        userData: { kind: 'lever' } satisfies Tag,
      });
      body.createFixture({
        shape: new Circle(Vec2(0, def.length), 0.13),
        density: 1,
        isSensor: true,
        userData: { kind: 'lever' } satisfies Tag,
      });
      const joint = world.createJoint(
        new RevoluteJoint(
          { enableLimit: true, lowerAngle: -1.5, upperAngle: 1.5, enableMotor: true, maxMotorTorque: 4 },
          ground,
          body,
          pivot,
        ),
      )!;
      const gate = world.createKinematicBody({ position: Vec2(def.gateX, groundY(level, def.gateX)) });
      gate.createFixture({
        shape: new Box(0.15, def.gateHeight / 2, Vec2(0, def.gateHeight / 2)),
        friction: 0.4,
        userData: { kind: 'gate' } satisfies Tag,
      });
      return { body, joint, gate, open: false, gateHeight: def.gateHeight };
    });

    // Monkey bars: thin sensors, so heads pass under them and only hands catch them.
    this.bars = barPositions(level).map((x) => {
      const body = world.createBody({ position: Vec2(x, level.bars!.y) });
      body.createFixture({ shape: new Circle(0.05), isSensor: true, userData: { kind: 'bar' } satisfies Tag });
      return body;
    });

    this.flag = null;
    if (level.flag) {
      this.flag = world.createBody({ position: Vec2(level.flag.x, groundY(level, level.flag.x)) });
      this.flag.createFixture({
        shape: new Box(0.06, level.flag.height / 2, Vec2(0, level.flag.height / 2)),
        isSensor: true,
        userData: { kind: 'flag' } satisfies Tag,
      });
    }

    this.egg = null;
    if (level.egg) {
      const def = level.egg;
      // Pedestals and the basket only touch the egg, so creatures walk straight past them.
      const onlyItems = { filterCategoryBits: CAT_WORLD, filterMaskBits: CAT_ITEM };
      for (const x of def.pedestals) {
        const p = world.createBody({ position: Vec2(x, groundY(level, x)) });
        p.createFixture({
          shape: new Box(0.2, def.pedestalHeight / 2, Vec2(0, def.pedestalHeight / 2)),
          friction: 0.8,
          ...onlyItems,
          userData: { kind: 'pedestal' } satisfies Tag,
        });
      }
      const bx = def.basketX;
      const basket = world.createBody({ position: Vec2(bx, groundY(level, bx) + def.basketHeight) });
      for (const shape of [new Box(0.45, 0.04), new Box(0.04, 0.22, Vec2(-0.45, 0.2)), new Box(0.04, 0.22, Vec2(0.45, 0.2))]) {
        basket.createFixture({ shape, ...onlyItems, userData: { kind: 'pedestal' } satisfies Tag });
      }
      basket.createFixture({
        shape: new Box(0.38, 0.15, Vec2(0, 0.2)),
        isSensor: true,
        ...onlyItems,
        userData: { kind: 'basket' } satisfies Tag,
      });

      this.egg = world.createDynamicBody({ position: Vec2(0, 0), bullet: true });
      this.egg.createFixture({
        shape: new Circle(EGG_R),
        density: 0.6,
        friction: 0.8,
        restitution: 0.1,
        filterCategoryBits: CAT_ITEM,
        filterMaskBits: CAT_WORLD | CAT_GRAB,
        userData: { kind: 'egg' } satisfies Tag,
      });
      this.placeEgg();
    }
  }

  private buildCreature(c: Creature, x: number) {
    const base = groundY(this.level, x) + 0.01;
    const world = this.world;
    const d = c.dir;
    c.spawnLayout = [];
    const add = (body: Body) => {
      const p = body.getPosition();
      c.spawnLayout.push({ body, dx: p.x - x, dy: p.y - base });
      return body;
    };
    const solid = { filterGroupIndex: c.group, filterCategoryBits: CAT_BODY, filterMaskBits: CAT_WORLD | CAT_BODY | CAT_GRAB };
    const tag = (kind: Kind, part?: PartId): Tag => ({ kind, part, team: c.team });
    const limits = ([lo, hi]: readonly [number, number]) =>
      d === 1 ? { lowerAngle: lo, upperAngle: hi } : { lowerAngle: -hi, upperAngle: -lo };

    c.torso = add(world.createDynamicBody({ position: Vec2(x, base + TORSO_Y), angularDamping: 0.5 }));
    c.torso.createFixture({ shape: new Box(TORSO_HW, TORSO_HH), density: 2, friction: 0.5, ...solid, userData: tag('creature') });
    c.torso.createFixture({
      shape: new Circle(Vec2(0, HEAD_LOCAL), HEAD_R),
      density: 0.8,
      friction: 0.5,
      ...solid,
      userData: tag('head'),
    });

    const joint = (a: Body, b: Body, at: Vec2, lim: readonly [number, number], torque: number) =>
      world.createJoint(
        new RevoluteJoint({ enableLimit: true, ...limits(lim), enableMotor: true, maxMotorTorque: torque }, a, b, at),
      )!;

    const makeLeg = (id: LegId): Leg => {
      const hipPos = Vec2(x, base + HIP_Y);
      const thigh = add(world.createDynamicBody({ position: hipPos }));
      thigh.createFixture({
        shape: new Box(0.09, LIMB.thigh / 2, Vec2(0, -LIMB.thigh / 2)),
        density: 2,
        friction: 0.5,
        ...solid,
        userData: tag('creature', id),
      });
      const kneePos = Vec2(x, base + HIP_Y - LIMB.thigh);
      const shin = add(world.createDynamicBody({ position: kneePos }));
      shin.createFixture({
        shape: new Box(0.075, LIMB.shin / 2, Vec2(0, -LIMB.shin / 2)),
        density: 2,
        friction: 0.5,
        ...solid,
        userData: tag('creature', id),
      });
      shin.createFixture({
        shape: new Box(0.17, FOOT_H / 2, Vec2(0.07 * d, -LIMB.shin - FOOT_H / 2)),
        density: 2,
        friction: 1.6,
        ...solid,
        userData: tag('foot', id),
      });
      return {
        thigh,
        shin,
        hip: joint(c.torso, thigh, hipPos, LIMITS.hip, TUNING.legTorque),
        knee: joint(thigh, shin, kneePos, LIMITS.knee, TUNING.legTorque),
        footContacts: 0,
        lastStep: -1,
      };
    };

    const makeArm = (id: ArmId): Arm => {
      const shoulderPos = Vec2(x, base + SHOULDER_Y);
      const upper = add(world.createDynamicBody({ position: shoulderPos }));
      upper.createFixture({
        shape: new Box(0.07, LIMB.upperArm / 2, Vec2(0, -LIMB.upperArm / 2)),
        density: 1.5,
        ...solid,
        userData: tag('creature', id),
      });
      const elbowPos = Vec2(x, base + SHOULDER_Y - LIMB.upperArm);
      const fore = add(world.createDynamicBody({ position: elbowPos }));
      fore.createFixture({
        shape: new Box(0.06, LIMB.forearm / 2, Vec2(0, -LIMB.forearm / 2)),
        density: 1.5,
        ...solid,
        userData: tag('creature', id),
      });
      fore.createFixture({
        shape: new Circle(Vec2(0, -LIMB.forearm), 0.1),
        density: 1.5,
        friction: 1.2,
        ...solid,
        userData: tag('hand', id),
      });
      // The grab zone: a sensor a bit bigger than the fist. Whatever it overlaps can be gripped.
      fore.createFixture({
        shape: new Circle(Vec2(0, -LIMB.forearm), TUNING.grabRadius),
        isSensor: true,
        filterGroupIndex: c.group,
        filterCategoryBits: CAT_GRAB,
        filterMaskBits: CAT_WORLD | CAT_BODY | CAT_ITEM,
        userData: tag('grab', id),
      });
      return {
        upper,
        fore,
        shoulder: joint(c.torso, upper, shoulderPos, LIMITS.shoulder, TUNING.armTorque),
        elbow: joint(upper, fore, elbowPos, LIMITS.elbow, TUNING.armTorque),
        touching: new Map(),
        grip: null,
        gripKind: null,
        cooldown: 0,
      };
    };

    c.legs = { leftLeg: makeLeg('leftLeg'), rightLeg: makeLeg('rightLeg') };
    c.arms = { leftArm: makeArm('leftArm'), rightArm: makeArm('rightArm') };
  }
}

/** Handles win over the floor when a fist is near both. */
const GRAB_PRIORITY: Partial<Record<Kind, number>> = {
  egg: 9,
  lever: 8,
  flag: 8,
  bar: 7,
  head: 6,
  creature: 6,
  foot: 5,
  hand: 5,
  crate: 4,
  gate: 2,
  ground: 1,
};

function restFor(part: PartId) {
  return part === 'core' ? { x: 0, y: 0 } : NEUTRAL_PAD;
}

function freshInputs(): Record<PartId, PadInput> {
  const idle = (part: PartId): PadInput => ({ ...restFor(part), grip: false, owned: false });
  return {
    leftLeg: idle('leftLeg'),
    rightLeg: idle('rightLeg'),
    leftArm: idle('leftArm'),
    rightArm: idle('rightArm'),
    core: idle('core'),
  };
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
const isCreature = (k: Kind) => k === 'foot' || k === 'hand' || k === 'head' || k === 'creature' || k === 'grab';
