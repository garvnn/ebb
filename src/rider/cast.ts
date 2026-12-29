/** The riders. Salvagers, keepers and drifters of the dry sea. */
export type Head = "helm" | "hood" | "brim" | "shell" | "crest" | "veil";
export type Drape = "poncho" | "cape" | "tails" | "wrap" | "coat" | "mantle";
/** What a rider's free hand does when they let go of themselves in the air. */
export type Grab = "indy" | "method" | "nose" | "tail" | "stale" | "none";

/** Every number runs 1 to 9, and 5 is ordinary. Each rider's seven add up to the same total, see `loadout.ts`. */
export interface RiderStats { speed: number; accel: number; turn: number; flip: number; jump: number; land: number; keep: number }

/** Body shape, as multiples of an ordinary figure. This is what makes a silhouette. */
export interface Build { height: number; bulk: number; shoulders: number; leg: number; arm: number; head: number }

/** How they stand and move. All small numbers around zero, read by the pose code in `model.ts`. */
export interface Stance {
  /** Extra bend at rest. */ low: number;
  /** Chest: 0 side-on, 1 square to the nose. */ open: number;
  /** Arms: -1 kept in, 1 flung wide. */ wide: number;
  /** How far they throw themselves into a turn. */ throw: number;
  /** Reaches down and drags a hand through the sand in a hard turn. */ drag: number;
  /** Bounce and sway; 0 is a statue. */ loose: number;
  /** Hands folded behind the back while cruising. */ folded: number;
  /** Racer's tuck at speed. */ tuck: number;
}

export interface RiderDef {
  id: string; name: string; role: string; blurb: string;
  /** What they do that no one else does. Plain words, shown to the player. */
  gift: string;
  head: Head; drape: Drape;
  scarf: number; // length in metres
  cloth: string; clothEdge: string; scarfCol: string;
  tunic: string; trousers: string; boots: string; metal: string; wake: string;
  /** -1 light, 1 heavy. Meets the board's size in `loadout.ts`. */
  weight: number;
  stats: RiderStats; build: Build; stance: Stance; grabs: [Grab, Grab];
  /** Notes this rider's call is made from, in scale degrees. */
  call: [number, number, number];
  /** Sea glass needed before they join you. */
  cost: number;
}

export const CAST: RiderDef[] = [
  {
    id: "oru", name: "Oru", role: "All-rounder", blurb: "Still wears the helmet. Still waiting for water.", gift: "Back on the board twice as fast after a fall.",
    head: "helm", drape: "poncho", scarf: 1.5, cloth: "#c8452f", clothEdge: "#f0c27a", scarfCol: "#f2b35c", tunic: "#2e4a5c", trousers: "#29303f", boots: "#5b3a2c", metal: "#c98d45", wake: "#ff9a5a",
    weight: 0.1, stats: { speed: 5, accel: 5, turn: 5, flip: 5, jump: 5, land: 6, keep: 5 },
    build: { height: 1, bulk: 1.08, shoulders: 1.04, leg: 0.97, arm: 1, head: 1.08 }, stance: { low: 0, open: 0.1, wide: 0.1, throw: 0, drag: 0, loose: 1, folded: 0, tuck: 0.2 }, grabs: ["indy", "method"], call: [0, 2, 4], cost: 0,
  },
  {
    id: "ibbe", name: "Ibbe", role: "Racer", blurb: "Fastest delivery between any two horizons.", gift: "Speed itself fills their flow.",
    head: "crest", drape: "tails", scarf: 2.8, cloth: "#3355a8", clothEdge: "#ffcf5a", scarfCol: "#ffcf5a", tunic: "#e2d7c3", trousers: "#2c3350", boots: "#8a4a2e", metal: "#d8dfe6", wake: "#7ea8ff",
    weight: -0.2, stats: { speed: 9, accel: 7, turn: 4, flip: 4, jump: 4, land: 3, keep: 5 },
    build: { height: 0.96, bulk: 0.86, shoulders: 0.92, leg: 1.06, arm: 1.02, head: 0.95 }, stance: { low: 0.16, open: 0.5, wide: -0.55, throw: -0.05, drag: 0, loose: 0.7, folded: 0, tuck: 1 }, grabs: ["nose", "tail"], call: [2, 5, 9], cost: 0,
  },
  {
    id: "tamsin", name: "Tamsin", role: "High flyer", blurb: "Reads the wind by the hem of her cape.", gift: "Her sail drinks a third less flow.",
    head: "hood", drape: "cape", scarf: 2.3, cloth: "#1f6f78", clothEdge: "#9fe0cf", scarfCol: "#e9f2dc", tunic: "#3b3554", trousers: "#2b2a3d", boots: "#3a2f36", metal: "#9fb4b8", wake: "#5ff2e0",
    weight: -0.6, stats: { speed: 4, accel: 4, turn: 5, flip: 5, jump: 9, land: 5, keep: 4 },
    build: { height: 1.05, bulk: 0.84, shoulders: 0.9, leg: 1.08, arm: 1.06, head: 0.96 }, stance: { low: -0.06, open: 0.15, wide: 0.65, throw: 0, drag: 0, loose: 0.8, folded: 0, tuck: -0.1 }, grabs: ["method", "stale"], call: [4, 2, 5], cost: 0,
  },
  {
    id: "nacre", name: "Nacre", role: "Carver", blurb: "Found the shell first. The shell found the rest.", gift: "Every carve feeds them twice as much flow.",
    head: "shell", drape: "wrap", scarf: 1.3, cloth: "#e58fa0", clothEdge: "#fff0e0", scarfCol: "#7d5aa6", tunic: "#52406e", trousers: "#3a2f52", boots: "#4b3040", metal: "#efe0cf", wake: "#ff8fd0",
    weight: -0.3, stats: { speed: 4, accel: 6, turn: 9, flip: 4, jump: 3, land: 5, keep: 5 },
    build: { height: 0.9, bulk: 0.98, shoulders: 0.95, leg: 0.94, arm: 1.08, head: 1.1 }, stance: { low: 0.22, open: 0.25, wide: 0.25, throw: 0.3, drag: 1, loose: 0.9, folded: 0, tuck: 0.1 }, grabs: ["indy", "nose"], call: [5, 4, 7], cost: 0,
  },
  {
    id: "bram", name: "Bram", role: "Cruiser", blurb: "Kept a lighthouse for thirty dry years.", gift: "Hits that would throw anyone else barely slow him.",
    head: "brim", drape: "coat", scarf: 1.2, cloth: "#d9a441", clothEdge: "#7a3b2a", scarfCol: "#a63d2f", tunic: "#6d5a45", trousers: "#3f4a43", boots: "#2f2a28", metal: "#b98b4e", wake: "#ffd36a",
    weight: 0.9, stats: { speed: 6, accel: 3, turn: 3, flip: 3, jump: 4, land: 8, keep: 9 },
    build: { height: 1.07, bulk: 1.34, shoulders: 1.22, leg: 0.96, arm: 1.02, head: 1.06 }, stance: { low: -0.12, open: 0, wide: -0.2, throw: -0.12, drag: 0, loose: 0.45, folded: 1, tuck: -0.4 }, grabs: ["tail", "indy"], call: [0, -3, 2], cost: 0,
  },
  {
    id: "still", name: "Still", role: "Trickster", blurb: "Nobody has seen them arrive.", gift: "Landed tricks give a third more flow.",
    head: "veil", drape: "mantle", scarf: 2.6, cloth: "#20232e", clothEdge: "#7ff5ff", scarfCol: "#7ff5ff", tunic: "#1b1d27", trousers: "#15161e", boots: "#22242e", metal: "#4a5564", wake: "#9fffff",
    weight: -0.4, stats: { speed: 5, accel: 5, turn: 6, flip: 9, jump: 6, land: 2, keep: 3 },
    build: { height: 1.1, bulk: 0.78, shoulders: 1.0, leg: 1.12, arm: 1.12, head: 0.9 }, stance: { low: -0.1, open: 0.05, wide: -0.75, throw: -0.05, drag: 0, loose: 0, folded: 0, tuck: 0 }, grabs: ["none", "stale"], call: [-5, 0, 7], cost: 120,
  },
];
export const riderById = (id: string) => CAST.find((c) => c.id === id) ?? CAST[0];
