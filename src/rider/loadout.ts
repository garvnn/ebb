/**
 * A rider and a board become one set of physics numbers.
 *
 * The figures on the selection screen are read back from the same `Tune` the body rides on, so a bar can never
 * promise something the sand does not deliver. Two things cannot be read off either card alone:
 *
 *   leverage  a heavy rider bends a long board and a light one spins a short board; mismatched, both are clumsy
 *   float     board area against rider weight decides who skims soft sand and who ploughs it
 */
import { clamp, lerp } from "../core/math.ts";
import { type BoardDef, boardById, paintOf } from "./boards.ts";
import { TUNE, type Tune } from "./body.ts";
import { type RiderDef, riderById } from "./cast.ts";

/** What travels over the network and into storage. */
export interface Loadout { rider: string; board: string; paint: number }

export const RIDER_BUDGET = 36, BOARD_BUDGET = 30, FOOTING_BUDGET = 20;

/** 1..9 to -1..1. */
const n = (v: number) => (v - 5) / 4;

/** -1 fights the board, 1 made for it. */
export const leverage = (r: RiderDef, b: BoardDef) => clamp(1 - Math.abs(r.weight - b.size) * 1.1, -1, 1);
export const float = (r: RiderDef, b: BoardDef) => clamp(n(b.footing.soft) - r.weight * 0.45, -1.2, 1.2);

export const combine = (r: RiderDef, b: BoardDef): Tune => {
  const R = r.stats, B = b.stats, lev = leverage(r, b);
  const top = n(R.speed) + n(B.speed), acc = n(R.accel) + n(B.accel), turn = n(R.turn) + n(B.turn) * 0.9 + lev * 0.12;
  const land = n(R.land) + n(B.land), keep = n(R.keep) + b.size * 0.3, grip = n(B.grip) + n(R.turn) * 0.25;
  const spin = n(R.flip) * 0.75 + n(B.spin) * 0.85 + lev * 0.12, flip = n(R.flip) * 1.2 + n(B.spin) * 0.4;
  const T: Tune = {
    ...TUNE,
    drag: TUNE.drag * (1 - 0.13 * top), dragCrouch: TUNE.dragCrouch * (1 - 0.13 * top),
    fast: TUNE.fast + 3.6 * top, maxSpeed: TUNE.maxSpeed + 4 * top,
    pull: TUNE.pull + 0.16 * acc, push: TUNE.push * (1 + 0.3 * acc),
    turn: TUNE.turn * (1 + 0.2 * turn), leanIn: TUNE.leanIn * (1 + 0.2 * turn), leanOut: TUNE.leanOut * (1 + 0.14 * turn),
    grip: TUNE.grip * (1 + 0.36 * grip), gripCrouch: TUNE.gripCrouch * (1 + 0.36 * grip), carveKeep: clamp(TUNE.carveKeep + 0.035 * n(B.grip) + 0.02 * n(R.turn), 0.88, 0.995),
    flipRate: TUNE.flipRate * (1 + 0.19 * flip), spinRate: TUNE.spinRate * (1 + 0.24 * spin), whip: TUNE.whip * (1 + 0.22 * n(B.spin) + 0.16 * lev),
    popMin: TUNE.popMin * (1 + 0.24 * n(R.jump)), popCharge: TUNE.popCharge * (1 + 0.24 * n(R.jump) + 0.05 * lev),
    landTilt: TUNE.landTilt * (1 + 0.15 * land), landSoft: TUNE.landSoft * (1 + 0.24 * land), landHit: TUNE.landHit + 3 * land, landLevel: TUNE.landLevel * (1 + 0.3 * land), landKeep: clamp(TUNE.landKeep + 0.07 * land + 0.05 * keep, 0.08, 0.7),
    climb: TUNE.climb * (1 - 0.13 * keep), roll: TUNE.roll * (1 - 0.3 * keep), flowHold: TUNE.flowHold * (1 - 0.3 * keep), landLoss: TUNE.landLoss * (1 - 0.35 * keep),
    soft: float(r, b), crust: n(b.footing.crust), coral: n(b.footing.coral), wet: n(b.footing.wet),
  };
  // Gifts.
  if (r.id === "oru") { T.fallTime *= 0.5; T.fallKeep = 0.8; }
  if (r.id === "ibbe") T.flowSpeed *= 2.6;
  if (r.id === "tamsin") T.sailDrain *= 0.66;
  if (r.id === "nacre") T.flowCarve *= 2;
  if (r.id === "bram") T.solidHit *= 1.6;
  if (r.id === "still") T.flowTrick *= 1.34;
  return T;
};

const cache = new Map<string, Tune>();
export const tuneFor = (rider: string, board: string): Tune => {
  const r = riderById(rider), b = boardById(board), k = `${r.id}+${b.id}`;
  let t = cache.get(k);
  if (!t) cache.set(k, (t = combine(r, b)));
  return t;
};

// -- what the player is shown --------------------------------------------------------------------------------------

export const TRAITS = ["speed", "accel", "turn", "grip", "spin", "jump", "land", "keep"] as const;
export type Trait = (typeof TRAITS)[number];
export const TRAIT_NAMES: Record<Trait, string> = { speed: "Top speed", accel: "Acceleration", turn: "Turning", grip: "Grip", spin: "Spin and flip", jump: "Jump", land: "Landing", keep: "Momentum" };
export const GROUNDS = ["soft", "crust", "coral", "wet"] as const;
export type Ground = (typeof GROUNDS)[number];
export const GROUND_NAMES: Record<Ground, string> = { soft: "Soft sand", crust: "Salt crust", coral: "Coral", wet: "Wet sand" };

/** Straight from the physics numbers, each stretched to 0..1 over the range any pairing can reach. */
const RAW: Record<Trait, (t: Tune) => number> = {
  speed: (t) => -t.drag, accel: (t) => t.pull, turn: (t) => t.turn, grip: (t) => t.grip, spin: (t) => t.flipRate / TUNE.flipRate + t.spinRate / TUNE.spinRate,
  jump: (t) => t.popMin + t.popCharge, land: (t) => t.landSoft, keep: (t) => -t.climb,
};
let span: Record<Trait, [number, number]> | null = null;
export const readTraits = (t: Tune, all: () => Tune[]): Record<Trait, number> => {
  if (!span) {
    const every = all();
    span = {} as Record<Trait, [number, number]>;
    for (const k of TRAITS) { const v = every.map(RAW[k]); span[k] = [Math.min(...v), Math.max(...v)]; }
  }
  const out = {} as Record<Trait, number>;
  for (const k of TRAITS) out[k] = lerp(0.08, 1, clamp((RAW[k](t) - span[k][0]) / (span[k][1] - span[k][0] || 1), 0, 1));
  return out;
};
export const readGround = (t: Tune): Record<Ground, number> => ({ soft: clamp(0.5 + t.soft * 0.42, 0.04, 1), crust: 0.5 + t.crust * 0.44, coral: 0.5 + t.coral * 0.44, wet: 0.5 + t.wet * 0.44 });

/** One plain sentence about how these two get on. */
export const fit = (r: RiderDef, b: BoardDef): string => {
  const lev = leverage(r, b), f = float(r, b);
  if (r.weight > 0.6 && b.size < -0.2) return "Heavy on a short board: it digs in, and it is slow to spin.";
  if (r.weight < -0.3 && b.size > 0.4) return "Light on a long board: steady, but hard to throw around.";
  if (f > 0.9) return "Floats over soft sand that swallows other boards.";
  if (f < -0.6) return "Sinks in soft sand. Look for hard ground.";
  if (r.stats.turn >= 8 && b.stats.grip >= 7) return "Turns as if on rails. Every carve pays.";
  if (r.stats.turn >= 6 && b.stats.grip <= 3) return "Slides through turns sideways, on purpose.";
  if (r.stats.speed + b.stats.speed >= 15) return "Very fast, and very little room for error.";
  if (r.stats.flip + b.stats.spin >= 15) return "Turns over before you have thought about it.";
  if (r.stats.land + b.stats.land >= 14) return "Lands almost anything.";
  if (r.stats.keep + b.size * 2 >= 9) return "Slow to start. Slower to stop.";
  if (lev > 0.7) return "A natural pair.";
  return "An honest match, with no bad habits.";
};
export const lookOf = (l: Loadout) => { const r = riderById(l.rider), b = boardById(l.board); return { rider: r, board: b, paint: paintOf(b, l.paint) }; };
