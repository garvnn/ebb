/** The riders. Salvagers, keepers and drifters of the dry sea. */
export type Head = "helm" | "hood" | "brim" | "shell" | "crest";
export type Drape = "poncho" | "cape" | "tails";

export interface RiderDef {
  id: string; name: string; blurb: string;
  head: Head; drape: Drape;
  scarf: number; // length in metres
  cloth: string; clothEdge: string; scarfCol: string;
  tunic: string; trousers: string; boots: string; metal: string;
  board: string; boardStripe: string; wake: string;
  height: number;
  /** Notes this rider's call is made from, in scale degrees. */
  call: [number, number, number];
  /** Sea glass needed before they join you. */
  cost: number;
}

export const CAST: RiderDef[] = [
  { id: "oru", name: "Oru", blurb: "Still wears the helmet. Still waiting for water.", head: "helm", drape: "poncho", scarf: 1.5, cloth: "#c8452f", clothEdge: "#f0c27a", scarfCol: "#f2b35c", tunic: "#2e4a5c", trousers: "#29303f", boots: "#5b3a2c", metal: "#c98d45", board: "#e8d3ac", boardStripe: "#c8452f", wake: "#ff9a5a", height: 1, call: [0, 2, 4], cost: 0 },
  { id: "tamsin", name: "Tamsin", blurb: "Reads the wind by the hem of her cape.", head: "hood", drape: "cape", scarf: 2.3, cloth: "#1f6f78", clothEdge: "#9fe0cf", scarfCol: "#e9f2dc", tunic: "#3b3554", trousers: "#2b2a3d", boots: "#3a2f36", metal: "#9fb4b8", board: "#24505c", boardStripe: "#e9f2dc", wake: "#5ff2e0", height: 1.03, call: [4, 2, 5], cost: 0 },
  { id: "bram", name: "Bram", blurb: "Kept a lighthouse for thirty dry years.", head: "brim", drape: "tails", scarf: 1.2, cloth: "#d9a441", clothEdge: "#7a3b2a", scarfCol: "#a63d2f", tunic: "#6d5a45", trousers: "#3f4a43", boots: "#2f2a28", metal: "#b98b4e", board: "#7a3b2a", boardStripe: "#f0d9a0", wake: "#ffd36a", height: 1.06, call: [0, -3, 2], cost: 0 },
  { id: "nacre", name: "Nacre", blurb: "Found the shell first. The shell found the rest.", head: "shell", drape: "poncho", scarf: 2.0, cloth: "#e58fa0", clothEdge: "#fff0e0", scarfCol: "#7d5aa6", tunic: "#52406e", trousers: "#3a2f52", boots: "#4b3040", metal: "#efe0cf", board: "#f3d9d2", boardStripe: "#7d5aa6", wake: "#ff8fd0", height: 0.97, call: [5, 4, 7], cost: 60 },
  { id: "ibbe", name: "Ibbe", blurb: "Fastest delivery between any two horizons.", head: "crest", drape: "tails", scarf: 2.8, cloth: "#3355a8", clothEdge: "#ffcf5a", scarfCol: "#ffcf5a", tunic: "#e2d7c3", trousers: "#2c3350", boots: "#8a4a2e", metal: "#d8dfe6", board: "#ffcf5a", boardStripe: "#3355a8", wake: "#7ea8ff", height: 0.95, call: [2, 5, 9], cost: 160 },
  { id: "still", name: "Still", blurb: "Nobody has seen them arrive.", head: "helm", drape: "cape", scarf: 2.6, cloth: "#20232e", clothEdge: "#7ff5ff", scarfCol: "#7ff5ff", tunic: "#1b1d27", trousers: "#15161e", boots: "#22242e", metal: "#4a5564", board: "#161922", boardStripe: "#7ff5ff", wake: "#9fffff", height: 1.05, call: [-5, 0, 7], cost: 320 },
];
export const riderById = (id: string) => CAST.find((c) => c.id === id) ?? CAST[0];
