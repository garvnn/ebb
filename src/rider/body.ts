/**
 * Rider physics. Pure simulation: no rendering, no DOM, fixed timestep, so it runs headless in tests
 * and identically in the attract mode, the player and the bots.
 *
 * The feel rests on one button. Holding it makes you heavy: you press into the sand, pick up speed on the
 * way down and lose it on the way up. Letting go springs you off. Held in the air it opens the sail.
 */
import { Quaternion, Vector3 } from "three";
import { clamp, damp, sat, smooth, wrapPi } from "../core/math.ts";

export const STEP = 1 / 120;

/** Everything that differs between one rider on one board and another. `loadout.ts` makes these. */
export interface Tune {
  gravity: number; airGravity: number; heavyDown: number; heavyUp: number;
  roll: number; drag: number; dragCrouch: number; fast: number; maxSpeed: number;
  pull: number; push: number; climb: number;
  turn: number; leanIn: number; leanOut: number; grip: number; gripCrouch: number; carveKeep: number;
  popMin: number; popCharge: number; chargeTime: number;
  flipRate: number; spinRate: number; whip: number; sailDrain: number;
  landTilt: number; landSoft: number; landHit: number; landLevel: number; landKeep: number; landLoss: number;
  flowHold: number; flowSpeed: number; flowCarve: number; flowTrick: number;
  fallTime: number; fallKeep: number; solidHit: number;
  soft: number; crust: number; coral: number; wet: number;
}

/** An ordinary rider on an ordinary board. */
export const TUNE: Tune = {
  gravity: 15.5,
  airGravity: 12.2,
  heavyDown: 1.42, // slope pull while crouched on a descent
  heavyUp: 1.3, // and the price of doing it on a climb
  roll: 0.02,
  drag: 0.0033,
  dragCrouch: 0.0023,
  fast: 40, // where the air starts to feel solid
  maxSpeed: 56,
  pull: 1, // slope pull while still slow: how quickly you are up and running
  push: 7,
  climb: 1, // how much a rising slope takes
  turn: 1,
  leanIn: 6.5,
  leanOut: 8.5,
  grip: 4.6,
  gripCrouch: 3.4,
  carveKeep: 0.95,
  popMin: 4.0,
  popCharge: 4.6,
  chargeTime: 0.55,
  flipRate: 6.9,
  spinRate: 8.2,
  whip: 7, // how fast a rotation starts
  sailDrain: 0.17,
  landTilt: 1.12, // radians off the slope before you fall
  landSoft: 0.42, // and still call it clean
  landHit: 27,
  landLevel: 6,
  landKeep: 0.34,
  landLoss: 0.03,
  flowHold: 0.007,
  flowSpeed: 0.006,
  flowCarve: 0.045,
  flowTrick: 1,
  fallTime: 1.05,
  fallKeep: 0.55,
  solidHit: 13,
  // How the board takes to each ground: -1 hates it, 1 loves it.
  soft: 0, crust: 0, coral: 0, wet: 0,
};

/** What is underfoot, each 0..1. Loose sand lies on the steep faces, salt on the pans, coral in the channels. */
export interface Underfoot { soft: number; crust: number; coral: number }
export const underfoot = (g: GroundSample, o: Underfoot): Underfoot => {
  o.crust = smooth(0.14, 0.42, -g.b);
  o.coral = smooth(0.14, 0.44, g.b) * 0.85;
  o.soft = smooth(0.26, 0.56, Math.hypot(g.dx, g.dz)) * (1 - o.crust);
  return o;
};

export interface GroundSample { y: number; dx: number; dz: number; h: number; a: number; b: number; wet?: number }
export interface Surface { sample(x: number, z: number, o: GroundSample): GroundSample }

/** A rideable spine: arc-length parameterised polyline. */
export interface Rail {
  id: number;
  length: number;
  at(s: number, out: { x: number; y: number; z: number; tx: number; ty: number; tz: number }): void;
}
export interface Obstacles {
  /** Resolves the body against nearby solids. Returns the strongest closing speed into a surface. */
  collide(b: Body): number;
  /** Finds a rail to land on. */
  rail(b: Body): { rail: Rail; s: number } | null;
  /** Bouncy things in the air. Returns launch speed or 0. */
  bounce(b: Body): number;
}

export interface RiderInput {
  steer: number; // -1 left, 1 right
  pitch: number; // 1 forward, -1 back
  press: boolean;
  brake: boolean;
}
export const newInput = (): RiderInput => ({ steer: 0, pitch: 0, press: false, brake: false });

export type Mode = "ground" | "air" | "rail" | "tumble";

export type RiderEvent =
  | { t: "jump"; power: number; crest: boolean }
  | { t: "land"; impact: number; clean: boolean; flips: number; spins: number; air: number; combo: number; glide: number }
  | { t: "tumble"; speed: number }
  | { t: "recover" }
  | { t: "rail"; on: boolean; time: number }
  | { t: "bounce" }
  | { t: "sail"; open: boolean }
  | { t: "bump"; speed: number };

const UP = new Vector3(0, 1, 0);
const _f = new Vector3(), _u = new Vector3(), _r = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion();

/** Orientation whose -Z is `f` and +Y is close to `u`. */
export const lookFrame = (f: Vector3, u: Vector3, out: Quaternion) => {
  const r = _r.crossVectors(f, u).normalize();
  const uu = _u.crossVectors(r, f);
  // Rotation matrix columns: r, uu, -f
  const m00 = r.x, m01 = uu.x, m02 = -f.x, m10 = r.y, m11 = uu.y, m12 = -f.y, m20 = r.z, m21 = uu.z, m22 = -f.z;
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    out.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    out.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    out.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    out.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
  }
  return out;
};

export class Body {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  /** Heading. 0 looks straight downhill (-z), positive turns right (+x). */
  yaw = 0;
  mode: Mode = "ground";
  lean = 0;
  crouch = 0;
  charge = 0;
  flow = 0.35;
  sail = 0;
  slip = 0;
  brake = 0;
  /** Seconds in the current mode. */
  time = 0;
  /** Air rotation. */
  flip = 0; flipV = 0; spin = 0; spinV = 0; pitch0 = 0;
  /** Smoothed surface normal, used for orientation. */
  nx = 0; ny = 1; nz = 0;
  /** 0..1 pull from a friend's wake. Set from outside. */
  draft = 0;
  /** Seconds since switch stance flipped, drives a quick pivot in the visuals. */
  pivot = 0;
  combo = 0;
  comboT = 0;
  wet = 0;
  rail: Rail | null = null;
  railS = 0;
  railDir = 1;
  railCool = 0;
  events: RiderEvent[] = [];
  readonly q = new Quaternion();
  readonly ground: GroundSample = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
  private held = false;
  private armed = false;
  private glide = 0;
  private bounceCool = 0;
  private slow = 0;
  readonly under: Underfoot = { soft: 0, crust: 0, coral: 0 };
  tune: Tune;
  private railOff = [0, 0, 0];
  private railOut = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 };
  surface: Surface;
  obstacles: Obstacles | null = null;

  constructor(surface: Surface, tune: Tune = TUNE) {
    this.surface = surface;
    this.tune = tune;
  }

  get speed() { return Math.hypot(this.vx, this.vy, this.vz); }
  get airborne() { return this.mode === "air"; }

  /** Drop in from above, already moving. */
  spawn(x: number, z: number, yaw = 0, height = 0, speed = 12) {
    this.x = x; this.z = z;
    this.surface.sample(x, z, this.ground);
    this.y = this.ground.y + height;
    this.yaw = yaw;
    this.vx = Math.sin(yaw) * speed; this.vz = -Math.cos(yaw) * speed;
    this.vy = height > 0 ? -3 : this.vx * this.ground.dx + this.vz * this.ground.dz;
    this.mode = height > 0 ? "air" : "ground";
    this.time = 0;
    this.flip = this.flipV = this.spin = this.spinV = this.pitch0 = 0;
    this.lean = this.crouch = this.charge = this.slip = this.sail = 0;
    this.rail = null;
    this.armed = false;
    this.setNormal(1);
    this.orient(0);
  }

  private setNormal(k: number) {
    const g = this.ground, l = 1 / Math.hypot(g.dx, 1, g.dz);
    this.nx += (-g.dx * l - this.nx) * k;
    this.ny += (l - this.ny) * k;
    this.nz += (-g.dz * l - this.nz) * k;
    const m = 1 / Math.hypot(this.nx, this.ny, this.nz);
    this.nx *= m; this.ny *= m; this.nz *= m;
  }

  private setMode(m: Mode) {
    this.mode = m;
    this.time = 0;
  }

  addFlow(v: number) { this.flow = sat(this.flow + v); }

  step(input: RiderInput, dt = STEP) {
    this.time += dt;
    this.pivot = Math.max(0, this.pivot - dt * 3.2);
    this.comboT -= dt;
    if (this.comboT < 0 && this.mode === "ground") this.combo = 0;
    this.railCool -= dt;
    this.bounceCool -= dt;
    const steer = clamp(input.steer, -1, 1);
    // Leaning in takes a moment, coming out is quicker. That lag is what gives a carve its weight.
    this.lean = damp(this.lean, steer, Math.abs(steer) > Math.abs(this.lean) ? this.tune.leanIn : this.tune.leanOut, dt);
    this.brake = damp(this.brake, input.brake ? 1 : 0, 8, dt);
    switch (this.mode) {
      case "ground": this.stepGround(input, dt); break;
      case "air": this.stepAir(input, dt); break;
      case "rail": this.stepRail(input, dt); break;
      case "tumble": this.stepTumble(dt); break;
    }
    this.held = input.press;
    this.flow = sat(this.flow - dt * this.tune.flowHold * (0.4 + this.flow));
    this.orient(dt);
  }

  /** Jellies and dust devils: something soft throws you up. */
  private lifted() {
    const up = this.bounceCool <= 0 && this.obstacles ? this.obstacles.bounce(this) : 0;
    if (up <= 0) return false;
    this.vy = Math.max(up, -this.vy * 0.5 + up * 0.6);
    this.bounceCool = 0.6;
    this.combo++;
    this.comboT = 3;
    this.addFlow(0.16);
    this.events.push({ t: "bounce" });
    return true;
  }

  // -- ground -------------------------------------------------------------------------------------------

  private stepGround(input: RiderInput, dt: number) {
    const G = this.ground, T = this.tune;
    this.surface.sample(this.x, this.z, G);
    this.wet = G.wet ?? 0;
    const U = underfoot(G, this.under), W = this.wet;
    // Soft sand drags and salt runs fast; a board made for either feels it differently.
    const footDrag = (1 + U.soft * (0.13 - 0.42 * T.soft)) * (1 - U.crust * (0.12 + 0.3 * T.crust)) * (1 + U.coral * (0.14 - 0.36 * T.coral)) * (1 - W * (0.3 + 0.26 * T.wet));
    const footGrip = (1 + U.soft * (0.1 + 0.12 * T.soft)) * (1 - U.crust * (0.24 - 0.24 * T.crust)) * (1 - U.coral * (0.08 - 0.16 * T.coral)) * (1 - W * (0.35 - 0.3 * T.wet));
    const footRoll = (1 + U.soft * (0.5 - 0.9 * T.soft)) * (1 - 0.5 * U.crust) * (1 + U.coral * (0.8 - 1.1 * T.coral)) * (1 - 0.6 * W);
    this.setNormal(1 - Math.exp(-22 * dt));
    let speed = this.speed;
    if (this.lifted()) { this.armed = false; this.y += 0.05; this.takeOff(); return; }

    // Crouch, charge and pop.
    if (input.press) {
      this.armed = true;
      this.charge = Math.min(1, this.charge + dt / this.tune.chargeTime);
    }
    this.crouch = damp(this.crouch, input.press ? 1 : 0, input.press ? 13 : 18, dt);
    if (this.armed && !input.press) {
      this.jump();
      return;
    }

    // Steering.
    const rate = T.turn * (2.7 - 1.45 * smooth(5, 42, speed)) * (1 - 0.18 * this.crouch) * (1 + 0.7 * this.brake);
    this.yaw += this.lean * rate * dt;
    const velYaw = Math.atan2(this.vx, -this.vz);
    const fall = Math.atan2(-G.dx, G.dz); // direction of steepest descent
    const idle = 1 - Math.min(1, Math.abs(input.steer) * 3);
    if (speed > 2) this.yaw += wrapPi(velYaw - this.yaw) * 1.6 * idle * dt;
    // Let go and the board finds the fall line by itself, gently at speed and firmly when slow.
    this.yaw += clamp(wrapPi(fall - this.yaw), -1.2, 1.2) * (0.16 + 0.9 * (1 - smooth(3, 16, speed))) * idle * dt;

    // Frame on the slope.
    const nl = 1 / Math.hypot(G.dx, 1, G.dz), nx = -G.dx * nl, ny = nl, nz = -G.dz * nl;
    let fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw), fy = fx * G.dx + fz * G.dz;
    const fl = 1 / Math.hypot(fx, fy, fz);
    fx *= fl; fy *= fl; fz *= fl;

    // Slope pull. Heavy when crouched: more on the way down, and it costs you on the way up.
    const g = this.tune.gravity;
    const climbing = this.vy > 0;
    const heavy = 1 + this.crouch * ((climbing ? this.tune.heavyUp : this.tune.heavyDown) - 1);
    // Quick riders are quick while they are still slow; heavy ones shrug off a climb.
    const pull = climbing ? T.climb : 1 + (T.pull - 1) * (1 - smooth(20, 40, speed));
    const gn = g * ny * heavy * pull;
    this.vx += nx * gn * dt;
    this.vy += (-g * heavy * pull + ny * gn) * dt;
    this.vz += nz * gn * dt;

    // A push to get going, and the tail wind that never lets you strand.
    if (input.pitch > 0.2 && speed < 9) {
      const a = T.push * (1 - speed / 9) * dt;
      this.vx += fx * a; this.vy += fy * a; this.vz += fz * a;
    }
    this.slow = speed < 7 && !input.brake ? this.slow + dt : 0;
    if (this.slow > 0.35) {
      const a = T.push * 0.74 * Math.min(1, this.slow) * dt;
      const wx = fx * 0.5, wz = fz * 0.5 - 0.5;
      this.vx += wx * a; this.vz += wz * a; this.vy += (wx * G.dx + wz * G.dz) * a;
    }
    // Friends' wakes and good flow both carry you.
    const boost = (this.draft * 4.6 + this.flow * 0.55) * smooth(6, 14, speed) * dt;
    this.vx += fx * boost; this.vy += fy * boost; this.vz += fz * boost;

    // Edge: bleed sideways motion into forward motion.
    const vf = this.vx * fx + this.vy * fy + this.vz * fz;
    let lx = this.vx - fx * vf, ly = this.vy - fy * vf, lz = this.vz - fz * vf;
    const vl = Math.hypot(lx, ly, lz);
    speed = Math.hypot(vf, vl);
    const grip = (T.grip - (T.grip - T.gripCrouch) * this.crouch) * (1 - 0.72 * this.brake) * footGrip;
    const keepL = Math.exp(-grip * dt);
    const kept = vl * keepL;
    let nf = Math.sqrt(vf * vf + (vl * vl - kept * kept) * (this.tune.carveKeep - 0.5 * this.brake)) * (vf < 0 ? -1 : 1);
    if (vf < -2) {
      // Rolled over backwards: just call it switch stance.
      this.yaw = wrapPi(this.yaw + Math.PI);
      this.pivot = 1;
      this.lean = -this.lean;
    }
    this.vx = fx * nf + lx * keepL; this.vy = fy * nf + ly * keepL; this.vz = fz * nf + lz * keepL;
    const slip = speed > 1 ? vl / speed : 0;
    this.slip = damp(this.slip, Math.min(1, slip * 2.2 + Math.abs(this.lean) * 0.35), 14, dt);

    // Resistance.
    const c = (T.drag + (T.dragCrouch - T.drag) * this.crouch) * (1 - 0.22 * this.flow) * footDrag;
    const over = Math.max(0, speed - T.fast) * 0.02;
    const roll = (this.tune.roll * footRoll + this.brake * (0.16 + 0.5 * Math.min(1, slip * 2))) * g * ny;
    const slowDown = Math.exp(-(c * speed + over + roll / Math.max(speed, 1.5)) * dt);
    this.vx *= slowDown; this.vy *= slowDown; this.vz *= slowDown;

    // Flow: speed keeps it alive, carving feeds it.
    this.addFlow(dt * (T.flowSpeed * smooth(14, 26, speed) + T.flowCarve * Math.abs(this.lean) * smooth(12, 26, speed) * (1 - this.brake) + this.draft * 0.09));

    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.solids();
    if (this.mode !== "ground") return;
    if (this.obstacles && this.railCool <= 0 && speed > 7) {
      const hit = this.obstacles.rail(this);
      if (hit) { this.mount(hit.rail, hit.s); return; }
    }

    // Stay on the sand, unless it falls away faster than gravity can follow.
    this.surface.sample(this.x, this.z, G);
    const l2 = 1 / Math.hypot(G.dx, 1, G.dz);
    const away = (this.vx * -G.dx + this.vy - this.vz * G.dz) * l2;
    const hold = g * l2 * (0.86 + 1.3 * this.crouch);
    if (this.y > G.y && away / dt > hold && speed > 7) {
      this.takeOff();
      return;
    }
    this.y = G.y;
    const sp = this.speed;
    this.vx -= -G.dx * l2 * away; this.vy -= l2 * away; this.vz -= -G.dz * l2 * away;
    const sp2 = this.speed;
    if (sp2 > 0.01) {
      const k = Math.min(1.02, sp / sp2);
      this.vx *= k; this.vy *= k; this.vz *= k;
    }
    this.limit();
  }

  private limit() {
    const s = this.speed;
    if (s > this.tune.maxSpeed) {
      const k = this.tune.maxSpeed / s;
      this.vx *= k; this.vy *= k; this.vz *= k;
    }
  }

  private takeOff() {
    this.setMode("air");
    const h = Math.hypot(this.vx, this.vz);
    this.pitch0 = Math.atan2(this.vy, h) * 0.8;
    this.flip = this.flipV = this.spin = this.spinV = 0;
    this.glide = 0;
    this.slip = 0;
  }

  private jump() {
    const G = this.ground, speed = this.speed;
    // Reward releasing at the lip: is the ground about to drop away?
    const look = 0.28;
    const ahead = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
    this.surface.sample(this.x + this.vx * look, this.z + this.vz * look, ahead);
    const drop = G.y + this.vy * look - ahead.y;
    const crest = speed > 11 && drop > 0.55;
    const pop = (this.tune.popMin + this.tune.popCharge * this.charge) * (crest ? 1.28 : 1);
    const l = 1 / Math.hypot(G.dx, 1, G.dz);
    this.vx += -G.dx * l * pop * 0.35;
    this.vz += -G.dz * l * pop * 0.35;
    this.vy = Math.max(this.vy, this.vy * 0.6) + pop;
    this.y += 0.03;
    if (crest) this.addFlow(0.05);
    this.events.push({ t: "jump", power: this.charge, crest });
    this.takeOff();
    this.charge = 0;
    this.armed = false;
  }

  // -- air ----------------------------------------------------------------------------------------------

  private stepAir(input: RiderInput, dt: number) {
    const G = this.ground;
    this.crouch = damp(this.crouch, 0, 7, dt);
    this.wet = 0;

    // Sail: hold in the air. Costs flow.
    const wants = input.press && this.time > 0.12 && this.flow > 0.015;
    if (wants && !this.held && this.sail < 0.05) this.events.push({ t: "sail", open: true });
    if (!wants && this.sail > 0.3 && this.held) this.events.push({ t: "sail", open: false });
    this.sail = damp(this.sail, wants ? 1 : 0, wants ? 6 : 10, dt);
    const S = this.sail;

    const hv = Math.hypot(this.vx, this.vz);
    let gr: number = this.tune.airGravity;
    if (S > 0.01) {
      this.flow = Math.max(0, this.flow - this.tune.sailDrain * S * dt);
      this.glide += dt * S;
      // Lift settles the fall to a slow sink; pushing forward trades height for speed.
      const sink = -3.4 - 7 * Math.max(0, input.pitch) + 2.2 * Math.max(0, -input.pitch);
      this.vy += (sink - this.vy) * (1 - Math.exp(-2.6 * dt)) * S * (this.vy < sink ? 1 : 0.35);
      gr *= 1 - 0.8 * S;
      const push = (Math.max(0, input.pitch) * 5 + (hv < 19 ? 4 : 0)) * S * dt;
      if (hv > 0.1) { this.vx += (this.vx / hv) * push; this.vz += (this.vz / hv) * push; }
      // Banked turn.
      const turn = this.lean * 1.05 * S * dt, c = Math.cos(turn), s = Math.sin(turn);
      const vx = this.vx * c - this.vz * s, vz = this.vx * s + this.vz * c;
      this.vx = vx; this.vz = vz; this.yaw += turn;
    }
    this.vy -= gr * dt;
    const d = Math.exp(-0.0011 * hv * dt);
    this.vx *= d; this.vz *= d;

    // A touch of lateral drift so you can aim at things.
    if (hv > 1) {
      const a = input.steer * 4.2 * (1 - S) * dt;
      this.vx += (-this.vz / hv) * a; this.vz += (this.vx / hv) * a;
    }

    // Tricks.
    const free = 1 - S;
    const flipT = -input.pitch * this.tune.flipRate * free, spinT = input.steer * this.tune.spinRate * free;
    this.flipV = damp(this.flipV, flipT, Math.abs(flipT) > 0.1 ? this.tune.whip + 0.5 : 5, dt);
    this.spinV = damp(this.spinV, spinT, Math.abs(spinT) > 0.1 ? this.tune.whip - 0.5 : 6, dt);
    this.flip += this.flipV * dt;
    this.spin += this.spinV * dt;

    // Look ahead to the landing and help the rider meet it.
    this.surface.sample(this.x + this.vx * 0.3, this.z + this.vz * 0.3, G);
    const eta = this.landingEta();
    const hd = Math.max(hv, 0.1), slope = (this.vx * G.dx + this.vz * G.dz) / hd;
    const near = 1 - smooth(0.25, 0.9, eta);
    const wantPitch = S > 0.3 ? 0.06 : Math.atan(slope) * near + clamp(Math.atan2(this.vy, hd), -0.5, 0.5) * 0.55 * (1 - near);
    this.pitch0 = damp(this.pitch0, wantPitch, 2.5 + 7 * near, dt);
    if (Math.abs(input.pitch) < 0.15 || S > 0.5) {
      const e = wrapPi(this.flip);
      if (Math.abs(e) < 1.5) this.flip -= e * (1 - Math.exp(-(2.5 + this.tune.landLevel * near + 8 * S) * dt)) * (Math.abs(this.flipV) < 3.5 || near > 0.5 ? 1 : 0);
    }
    if (Math.abs(input.steer) < 0.15 || S > 0.5) {
      const e = this.spin - Math.round(this.spin / Math.PI) * Math.PI;
      if (Math.abs(this.spinV) < 4) this.spin -= e * (1 - Math.exp(-(2 + 5 * near + 6 * S) * dt));
    }

    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.solids();
    if (this.mode !== "air") return;

    if (this.obstacles) {
      if (this.railCool <= 0 && this.vy < 3) {
        const hit = this.obstacles.rail(this);
        if (hit) { this.mount(hit.rail, hit.s); return; }
      }
      this.lifted();
    }

    this.surface.sample(this.x, this.z, G);
    if (this.y <= G.y) this.land();
  }

  /** Rough seconds until touchdown. */
  landingEta() {
    const o = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
    let t = 0;
    const g = this.tune.airGravity * (1 - 0.8 * this.sail);
    for (let i = 0; i < 10; i++) {
      t += 0.16;
      this.surface.sample(this.x + this.vx * t, this.z + this.vz * t, o);
      if (this.y + this.vy * t - 0.5 * g * t * t <= o.y) return t;
    }
    return 9;
  }

  private land() {
    const G = this.ground;
    this.y = G.y;
    const l = 1 / Math.hypot(G.dx, 1, G.dz), nx = -G.dx * l, ny = l, nz = -G.dz * l;
    const vn = -(this.vx * nx + this.vy * ny + this.vz * nz);
    const speedIn = this.speed;
    const hd = Math.max(0.1, Math.hypot(this.vx, this.vz));
    const slope = Math.atan((this.vx * G.dx + this.vz * G.dz) / hd);
    const err = Math.abs(wrapPi(this.flip + this.pitch0 - slope));
    const air = this.time;
    const flips = Math.round(Math.abs(this.flip) / (Math.PI * 2)), spins = Math.round(Math.abs(this.spin) / Math.PI) / 2;

    if ((err > this.tune.landTilt && air > 0.35) || vn > this.tune.landHit) {
      this.tumble(vn);
      return;
    }
    // Remove the part of the motion going into the ground, but give a little of it back as speed.
    this.vx += nx * vn; this.vy += ny * vn; this.vz += nz * vn;
    let heading = this.yaw + this.spin;
    const velYaw = Math.atan2(this.vx, -this.vz);
    let off = wrapPi(heading - velYaw);
    if (Math.abs(off) > Math.PI / 2) {
      heading += Math.PI;
      off = wrapPi(heading - velYaw);
      this.pivot = 1;
    }
    this.yaw = wrapPi(heading);
    const clean = err < this.tune.landSoft && Math.abs(off) < 0.5 && vn < this.tune.landHit * 0.56;
    const sp = this.speed;
    if (sp > 0.5) {
      const keep = clean ? this.tune.landKeep : this.tune.landKeep * 0.3;
      const target = sp + (speedIn - sp) * keep + (clean ? (flips * 2.2 + Math.min(spins, 3) * 1.1) : 0);
      const k = target / sp;
      this.vx *= k; this.vy *= k; this.vz *= k;
    }
    const tricks = flips + spins;
    if (tricks > 0 || this.glide > 1.2) { this.combo += Math.ceil(tricks) || 1; this.comboT = 3.2; }
    if (clean) this.addFlow(0.03 + (flips * 0.15 + spins * 0.09) * this.tune.flowTrick + Math.min(air, 4) * 0.015);
    else this.addFlow(-this.tune.landLoss);
    this.events.push({ t: "land", impact: vn, clean, flips, spins, air, combo: this.combo, glide: this.glide });
    this.flip = this.flipV = this.spin = this.spinV = 0;
    this.sail = 0;
    this.slip = Math.min(1, Math.abs(off) * 1.4);
    this.armed = false;
    this.charge = 0;
    this.setMode("ground");
    this.setNormal(0.6);
    this.limit();
  }

  // -- rails --------------------------------------------------------------------------------------------

  private mount(rail: Rail, s: number) {
    this.rail = rail;
    this.railS = s;
    const o = this.railOut;
    rail.at(s, o);
    // Slide onto the line over a few frames instead of snapping to it.
    this.railOff[0] = this.x - o.x; this.railOff[1] = this.y - o.y; this.railOff[2] = this.z - o.z;
    const along = this.vx * o.tx + this.vy * o.ty + this.vz * o.tz;
    this.railDir = along >= 0 ? 1 : -1;
    const v = Math.max(9, Math.abs(along) * 0.6 + this.speed * 0.4);
    this.vx = o.tx * v * this.railDir; this.vy = o.ty * v * this.railDir; this.vz = o.tz * v * this.railDir;
    this.flip = this.flipV = this.spin = this.spinV = this.sail = 0;
    this.combo++;
    this.comboT = 4;
    this.armed = false;
    this.setMode("rail");
    this.events.push({ t: "rail", on: true, time: 0 });
  }

  private stepRail(input: RiderInput, dt: number) {
    const o = this.railOut, rail = this.rail!;
    let v = this.speed;
    this.comboT = 3;
    if (input.press) { this.armed = true; this.charge = Math.min(1, this.charge + dt / this.tune.chargeTime); }
    this.crouch = damp(this.crouch, input.press ? 1 : 0.35, 12, dt);
    rail.at(this.railS, o);
    v += -this.tune.gravity * o.ty * this.railDir * dt;
    v += (22 - v) * 0.12 * dt;
    v = clamp(v, 6, 50);
    this.railS += v * this.railDir * dt;
    rail.at(this.railS, o);
    const e = Math.exp(-13 * this.time);
    this.x = o.x + this.railOff[0] * e; this.y = o.y + this.railOff[1] * e; this.z = o.z + this.railOff[2] * e;
    this.vx = o.tx * v * this.railDir; this.vy = o.ty * v * this.railDir; this.vz = o.tz * v * this.railDir;
    this.yaw = Math.atan2(this.vx, -this.vz);
    this.addFlow(dt * 0.13);
    const off = this.railS <= 0 || this.railS >= rail.length;
    if (off || (this.armed && !input.press)) {
      this.events.push({ t: "rail", on: false, time: this.time });
      this.railCool = 0.5;
      this.rail = null;
      if (!off) {
        this.vy += this.tune.popMin + this.tune.popCharge * this.charge;
        this.vx += Math.cos(this.yaw) * input.steer * 4; this.vz += Math.sin(this.yaw) * input.steer * 4;
        this.events.push({ t: "jump", power: this.charge, crest: false });
      } else this.vy += 1.5;
      this.y += 0.05;
      this.takeOff();
      this.charge = 0;
      this.armed = false;
    }
  }

  // -- wipeouts -----------------------------------------------------------------------------------------

  tumble(impact: number) {
    if (this.mode === "tumble") return;
    this.events.push({ t: "tumble", speed: this.speed });
    this.setMode("tumble");
    this.combo = 0;
    this.addFlow(-this.flow * (1 - this.tune.fallKeep));
    this.vx *= 0.62; this.vz *= 0.62;
    this.vy = Math.min(4.5, 1.5 + impact * 0.16);
    this.sail = 0;
    this.charge = 0;
    this.armed = false;
    this.rail = null;
  }

  private stepTumble(dt: number) {
    const G = this.ground;
    this.vy -= this.tune.gravity * dt;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.solids();
    this.surface.sample(this.x, this.z, G);
    if (this.y <= G.y) {
      this.y = G.y;
      const l = 1 / Math.hypot(G.dx, 1, G.dz);
      const away = (this.vx * -G.dx + this.vy - this.vz * G.dz) * l;
      if (away < 0) {
        const b = away < -5 ? 1.35 : 1;
        this.vx += G.dx * l * away * b; this.vy -= l * away * b; this.vz += G.dz * l * away * b;
      }
      const k = Math.exp(-0.75 * dt);
      this.vx *= k; this.vz *= k;
    }
    this.setNormal(1 - Math.exp(-6 * dt));
    if (this.time > this.tune.fallTime && this.y - G.y < 0.4) {
      // Back on the board with whatever speed is left. No menu, no checkpoint.
      const h = Math.hypot(this.vx, this.vz);
      this.yaw = h > 1 ? Math.atan2(this.vx, -this.vz) : 0;
      const v = Math.max(h, 7);
      this.vx = Math.sin(this.yaw) * v; this.vz = -Math.cos(this.yaw) * v;
      this.vy = this.vx * G.dx + this.vz * G.dz;
      this.y = G.y;
      this.flip = this.spin = this.flipV = this.spinV = 0;
      this.setMode("ground");
      this.events.push({ t: "recover" });
    }
  }

  private solids() {
    if (!this.obstacles) return;
    const hit = this.obstacles.collide(this);
    if (hit > this.tune.solidHit && this.mode !== "tumble") this.tumble(hit);
    else if (hit > 2) this.events.push({ t: "bump", speed: hit });
  }

  // -- orientation --------------------------------------------------------------------------------------

  private orient(dt: number) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    if (this.mode === "ground" || this.mode === "tumble") {
      _f.set(sy, 0, -cy);
      const n = { x: this.nx, y: this.ny, z: this.nz };
      const d = _f.x * n.x + _f.z * n.z;
      _f.set(sy - n.x * d, -n.y * d, -cy - n.z * d).normalize();
      _r.set(n.x, n.y, n.z);
      lookFrame(_f, _q3.copy(_r), _q);
      const k = dt === 0 ? 1 : 1 - Math.exp(-(this.time < 0.25 ? 24 : 40) * dt);
      this.q.slerp(_q, k);
    } else if (this.mode === "rail") {
      const v = Math.max(this.speed, 0.1);
      _f.set(this.vx / v, this.vy / v, this.vz / v);
      lookFrame(_f, UP, _q);
      // Boardslide: turned across the spine.
      _q2.setFromAxisAngle(UP, -0.95 * smooth(0, 0.25, this.time));
      _q.multiply(_q2);
      this.q.slerp(_q, 1 - Math.exp(-18 * dt));
    } else {
      _q.setFromAxisAngle(UP, -this.yaw);
      _q2.setFromAxisAngle(_r.set(1, 0, 0), this.pitch0 + this.flip);
      _q.multiply(_q2);
      _q2.setFromAxisAngle(UP, -this.spin);
      _q.multiply(_q2);
      if (this.sail > 0.01) {
        _q2.setFromAxisAngle(_r.set(0, 0, 1), -this.lean * 0.5 * this.sail);
        _q.multiply(_q2);
      }
      this.q.slerp(_q, 1 - Math.exp(-(this.time < 0.2 ? 16 : 45) * dt));
    }
  }
}
const _q3 = new Vector3();

/** Steers a body down the line. Drives the title screen and the headless tests. */
export class Autopilot {
  private t = 0;
  private sway: number;
  private hold = 0;
  private trick = 0;
  readonly input = newInput();
  targetX: number | null = null;
  /** 0 calm cruise, 1 pumps, jumps and flips. */
  skill: number;
  constructor(skill = 1, phase = 0) { this.skill = skill; this.sway = phase; }

  update(b: Body, dt: number) {
    this.t += dt;
    const i = this.input;
    if (b.mode === "ground") {
      this.trick = 0;
      const wander = Math.sin(this.t * 0.42 + this.sway) * 0.55 + Math.sin(this.t * 0.17 + this.sway * 2) * 0.3;
      let want = wander;
      if (this.targetX !== null) want = clamp((this.targetX - b.x) / 160, -0.8, 0.8) + wander * 0.35;
      i.steer = clamp(wrapPi(want - b.yaw) * 2.2, -1, 1);
      if (Math.abs(i.steer) < 0.12) i.steer = 0;
      i.pitch = b.speed < 8 ? 1 : 0;
      const o = { y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 };
      b.surface.sample(b.x + b.vx * 0.22, b.z + b.vz * 0.22, o);
      const slopeAhead = (b.vx * o.dx + b.vz * o.dz) / Math.max(1, b.speed);
      const slopeNow = b.vy / Math.max(1, b.speed);
      if (this.skill > 0) {
        if (!i.press && slopeNow < -0.22) i.press = true;
        this.hold = i.press ? this.hold + dt : 0;
        if (i.press && slopeNow > -0.12 && slopeAhead < slopeNow - 0.02) i.press = false;
        else if (i.press && slopeNow > 0.12) i.press = false;
      }
    } else if (b.mode === "air") {
      i.press = false;
      i.steer = 0; i.pitch = 0;
      const eta = b.landingEta();
      if (this.skill > 0 && b.time > 0.15) {
        if (this.trick === 0) this.trick = eta > 1.25 ? (Math.sin(this.t * 7.3) > -0.2 ? 1 : 2) : -1;
        // Go round again only if this rider on this board can finish before the sand arrives.
        const more = (turned: number, rate: number, whole: number) => {
          const part = turned % whole, left = (whole - part) / rate;
          return part > 0.9 && part < whole * 0.74 ? eta > 0.3 : part <= 0.9 && left + 0.34 < eta;
        };
        if (this.trick === 1 && more(Math.abs(b.flip), b.tune.flipRate, Math.PI * 2)) i.pitch = -1;
        if (this.trick === 2 && more(Math.abs(b.spin), b.tune.spinRate, Math.PI * 2)) i.steer = 1;
      }
    } else {
      i.steer = 0; i.pitch = 0; i.press = false;
    }
    return i;
  }
}
