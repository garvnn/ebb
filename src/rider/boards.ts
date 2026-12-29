/** The boards. Shape, paint, the mark each one leaves, and how it rides. */

/** Every number runs 1 to 9, and 5 is ordinary. Each board's six add up to the same total, see `loadout.ts`. */
export interface BoardStats { speed: number; turn: number; grip: number; accel: number; spin: number; land: number }
/** How it takes to each kind of ground, 1 to 9. These add up to the same total too. */
export interface Footing { soft: number; crust: number; coral: number; wet: number }

/** Outline and side view, in metres. */
export interface Shape {
  length: number; width: number;
  /** Roundness of each end: 1.4 is a needle, 2 an oval, 5 nearly square. */ nose: number; tail: number;
  /** How much narrower the middle is. */ waist: number;
  /** Where the widest point sits, 0 nose to 1 tail. */ wide: number;
  noseUp: number; tailUp: number; thick: number;
  /** Depth of a swallow tail. */ notch: number;
}
/** The groove in the sand: how many lines, how wide, how deep, and whether it is ribbed. */
export interface Trail { lines: number; width: number; depth: number; rib: number; light: number }
export interface Paint { name: string; base: string; mark: string; wake: string }
export type Deck = "planks" | "stringer" | "bands" | "arrow" | "tread" | "ray" | "glass";

export interface BoardDef {
  id: string; name: string; kind: string; blurb: string;
  /** -1 short, 1 long. Meets the rider's weight in `loadout.ts`. */
  size: number;
  stats: BoardStats; footing: Footing; shape: Shape; trail: Trail; deck: Deck;
  paints: [Paint, Paint, Paint, Paint];
  cost: number;
}

export const BOARDS: BoardDef[] = [
  {
    id: "drift", name: "Driftwood", kind: "All-rounder", blurb: "A hatch cover that got ideas.", size: 0, deck: "planks", cost: 0,
    stats: { speed: 5, turn: 5, grip: 5, accel: 5, spin: 5, land: 5 }, footing: { soft: 5, crust: 5, coral: 5, wet: 5 },
    shape: { length: 1.56, width: 0.35, nose: 2.6, tail: 3.6, waist: 0.12, wide: 0.45, noseUp: 0.2, tailUp: 0.1, thick: 0.034, notch: 0 },
    trail: { lines: 1, width: 1, depth: 1, rib: 0, light: 1 },
    paints: [{ name: "Bare", base: "#d9b98a", mark: "#8a5a3a", wake: "#ffb070" }, { name: "Hull", base: "#b8452f", mark: "#f3dfb8", wake: "#ff8a5a" }, { name: "Shallows", base: "#3f8f93", mark: "#efe6cc", wake: "#5ff2e0" }, { name: "Tar", base: "#2b2a33", mark: "#d99a4e", wake: "#ffc27a" }],
  },
  {
    id: "long", name: "Longshore", kind: "Longboard", blurb: "Takes its time, and keeps it.", size: 1, deck: "stringer", cost: 0,
    stats: { speed: 7, turn: 3, grip: 6, accel: 4, spin: 2, land: 8 }, footing: { soft: 6, crust: 6, coral: 4, wet: 4 },
    shape: { length: 2.18, width: 0.37, nose: 2.0, tail: 1.6, waist: 0.0, wide: 0.46, noseUp: 0.24, tailUp: 0.07, thick: 0.045, notch: 0 },
    trail: { lines: 1, width: 1.35, depth: 0.75, rib: 0, light: 0.8 },
    paints: [{ name: "Cedar", base: "#9a5a36", mark: "#f0dcb4", wake: "#ffc88a" }, { name: "Foam", base: "#efe6d4", mark: "#2f6f7c", wake: "#a8fff0" }, { name: "Dusk", base: "#6a4a7a", mark: "#ffc27a", wake: "#e0a0ff" }, { name: "Kelp", base: "#3d5a44", mark: "#d8c878", wake: "#b8f08a" }],
  },
  {
    id: "sprat", name: "Sprat", kind: "Freestyle", blurb: "Hardly there. That is the point.", size: -1, deck: "bands", cost: 0,
    stats: { speed: 2, turn: 7, grip: 3, accel: 7, spin: 9, land: 2 }, footing: { soft: 3, crust: 6, coral: 6, wet: 5 },
    shape: { length: 1.24, width: 0.33, nose: 4.2, tail: 4.2, waist: 0.2, wide: 0.5, noseUp: 0.19, tailUp: 0.19, thick: 0.026, notch: 0 },
    trail: { lines: 1, width: 0.72, depth: 0.7, rib: 0, light: 1.4 },
    paints: [{ name: "Lure", base: "#f2c640", mark: "#d8412f", wake: "#ffe25a" }, { name: "Mint", base: "#a8e6cf", mark: "#24505c", wake: "#8affd8" }, { name: "Coral", base: "#ff8f7a", mark: "#fff0e0", wake: "#ff9ab0" }, { name: "Night", base: "#252a4a", mark: "#8ab0ff", wake: "#9ab8ff" }],
  },
  {
    id: "marlin", name: "Marlin", kind: "Race", blurb: "Built to arrive before its own sound.", size: 0.5, deck: "arrow", cost: 0,
    stats: { speed: 9, turn: 3, grip: 7, accel: 6, spin: 3, land: 2 }, footing: { soft: 3, crust: 8, coral: 3, wet: 6 },
    shape: { length: 1.86, width: 0.275, nose: 1.45, tail: 5, waist: 0.05, wide: 0.6, noseUp: 0.15, tailUp: 0.03, thick: 0.034, notch: 0 },
    trail: { lines: 2, width: 0.72, depth: 1.05, rib: 0, light: 1.2 },
    paints: [{ name: "Signal", base: "#e8e4dc", mark: "#d8412f", wake: "#ff7a5a" }, { name: "Deep", base: "#1d3f7a", mark: "#ffcf5a", wake: "#7ea8ff" }, { name: "Brass", base: "#c08a3e", mark: "#2a2430", wake: "#ffd07a" }, { name: "Squid", base: "#1b1a22", mark: "#ff5fa0", wake: "#ff7ac0" }],
  },
  {
    id: "limpet", name: "Limpet", kind: "All-terrain", blurb: "Holds on to anything. Lets go of nothing.", size: 0.2, deck: "tread", cost: 0,
    stats: { speed: 3, turn: 5, grip: 9, accel: 4, spin: 3, land: 6 }, footing: { soft: 5, crust: 5, coral: 7, wet: 3 },
    shape: { length: 1.5, width: 0.41, nose: 3.4, tail: 4.6, waist: 0.16, wide: 0.48, noseUp: 0.27, tailUp: 0.13, thick: 0.05, notch: 0 },
    trail: { lines: 3, width: 1.12, depth: 1.25, rib: 1, light: 0.7 },
    paints: [{ name: "Moss", base: "#5d6b45", mark: "#e6b45a", wake: "#d8e07a" }, { name: "Rust", base: "#9a4f34", mark: "#2c2a30", wake: "#ff9a5a" }, { name: "Slate", base: "#4a5866", mark: "#ff9a4a", wake: "#ffb878" }, { name: "Bone", base: "#e4d8c0", mark: "#5a4a44", wake: "#fff0c0" }],
  },
  {
    id: "manta", name: "Manta", kind: "Floater", blurb: "Flew here. Will not discuss it.", size: 0.4, deck: "ray", cost: 60,
    stats: { speed: 4, turn: 6, grip: 4, accel: 5, spin: 4, land: 7 }, footing: { soft: 9, crust: 2, coral: 3, wet: 6 },
    shape: { length: 1.66, width: 0.5, nose: 2.0, tail: 2.6, waist: 0.0, wide: 0.36, noseUp: 0.26, tailUp: 0.05, thick: 0.034, notch: 0.26 },
    trail: { lines: 2, width: 1.6, depth: 0.6, rib: 0, light: 1 },
    paints: [{ name: "Ray", base: "#33405e", mark: "#dfe8f0", wake: "#a0c8ff" }, { name: "Sunfish", base: "#e08a3c", mark: "#fff0d0", wake: "#ffb060" }, { name: "Lagoon", base: "#1f8a8a", mark: "#bff5e4", wake: "#6afff0" }, { name: "Orchid", base: "#8a4a86", mark: "#ffd6ec", wake: "#ff9ae8" }],
  },
  {
    id: "glass", name: "Seaglass", kind: "Slider", blurb: "The tide polished it for a hundred years.", size: -0.3, deck: "glass", cost: 180,
    stats: { speed: 7, turn: 7, grip: 1, accel: 6, spin: 6, land: 3 }, footing: { soft: 3, crust: 6, coral: 2, wet: 9 },
    shape: { length: 1.42, width: 0.34, nose: 2.3, tail: 2.3, waist: 0.04, wide: 0.5, noseUp: 0.17, tailUp: 0.13, thick: 0.03, notch: 0 },
    trail: { lines: 1, width: 0.9, depth: 0.45, rib: 0, light: 3 },
    paints: [{ name: "Bottle", base: "#4fae8a", mark: "#c8ffe8", wake: "#7affc8" }, { name: "Cobalt", base: "#3a6ad0", mark: "#c8dcff", wake: "#7aa8ff" }, { name: "Amber", base: "#e09a3a", mark: "#fff0c0", wake: "#ffc85a" }, { name: "Rose", base: "#e07a9a", mark: "#ffe0ea", wake: "#ff9ac0" }],
  },
];
export const boardById = (id: string) => BOARDS.find((b) => b.id === id) ?? BOARDS[0];
export const paintOf = (b: BoardDef, i: number) => b.paints[i] ?? b.paints[0];
