/**
 * Where things are. The world is divided into cells; each cell decides what it holds from the seed alone, so
 * every client in a room agrees without a word being sent. Cells near the rider are built, far ones are dropped.
 */
import { InstancedMesh, Matrix4, Mesh, Object3D, Quaternion, type Scene, type ShaderMaterial, Vector3, type BufferGeometry } from "three";
import { clamp, hash3, lerp, mulberry, pick, type Rng, smooth, wrapPi } from "../core/math.ts";
import { surface } from "../gfx/surface.ts";
import type { Body, Obstacles, Rail } from "../rider/body.ts";
import type { Devil } from "./devils.ts";
import { buildLods, type PropKey } from "./props.ts";
import { TIDE_HIGH } from "./tide.ts";
import { newSample, type Terrain } from "./terrain.ts";
import type { TerrainUniforms } from "./terrainGLSL.ts";

export type PlaceKind = "light" | "ribs" | "spine" | "arch" | "stack" | "wreck" | "buoy" | "shell" | "anchor" | "kelp" | "small" | "fans" | "fin" | "village" | "diver" | "pennants";
interface Part { k: PropKey; m: Matrix4 }
interface Capsule { ax: number; ay: number; az: number; bx: number; by: number; bz: number; r: number }
export interface Gate { x: number; y: number; z: number; nx: number; nz: number; half: number; top: number; i: number }

export interface Place {
  id: number; kind: PlaceKind; x: number; y: number; z: number; yaw: number; r: number; name: string;
  parts: Part[]; solids: Capsule[]; rails: Rail[]; gates: Gate[]; reach: number;
}
export interface Jelly { x: number; y: number; z: number; s: number; ph: number; hit: number }
export interface Shard { x: number; y: number; z: number; ph: number; taken: boolean; /** seconds since taken */ t: number; run: number; n: number; last: boolean }
interface Cell { i: number; j: number; places: Place[]; jellies: Jelly[]; shards: Shard[] }

const CELL = 256;
export const LIGHT_DX = 2600, LIGHT_DZ = 1400;

const LIGHTS_A = ["Halloran", "Saint Orrin", "Merrow", "Tallis", "Ansgar", "Quill", "Penhale", "Isolde", "Corrin", "Dunmore", "Vesper", "Marrow", "Skerry", "Marisol", "Anselm", "Farewell", "Kestrel", "Osprey", "Wick", "Lorn", "Thessaly", "Candlemas", "Gannet", "Ravel"];
const LIGHTS_B = ["Light", "Light", "Lamp", "Point", "Head", "Station"];
const NAMES: Partial<Record<PlaceKind, string[]>> = {
  ribs: ["The Long Breath", "Leviathan's Rest", "The Organ", "Hollow Mother", "Choir of Ribs", "The Last Whale"],
  arch: ["Needle's Door", "Tidegate", "The Open Hand", "Mourner's Arch", "Swallow Gate", "The Keyhole", "Two Lovers"],
  wreck: ["The Patience", "The Marigold", "Second Wind", "The Obedient", "Lady Fathom", "Far Harbour", "The Unsunk", "The Good Intention"],
  shell: ["The Listening Shell", "Echo's House", "The Slow Clock"],
  anchor: ["Dead Weight", "The Last Mooring", "Hold Fast"],
  fans: ["The Red Orchard", "Lacework", "The Quiet Grove", "Fan Garden"],
  fin: ["The Widow", "Old Patience", "The Black Sail", "Grandfather", "The Tall Friend"],
  village: ["Low Harbour", "Salt Row", "Nine Chimneys", "Wintering", "The Lower Street"],
  diver: ["The Listener", "Deep Thomas", "The Held Breath"],
};

export const lightAt = (seed: number, a: number, b: number) => {
  const r = mulberry(hash3(a, b, seed ^ 0x11647));
  const first = a === 0 && b === 0;
  return { x: a * LIGHT_DX + (first ? 40 : (r() - 0.5) * 760), z: -(b * LIGHT_DZ + 760 + (first ? 0 : (r() - 0.5) * 300)), name: `${pick(r, LIGHTS_A)} ${pick(r, LIGHTS_B)}`, id: hash3(a, b, seed ^ 0x77) };
};

const Y = new Vector3(0, 1, 0), _q = new Quaternion(), _q2 = new Quaternion(), _s = new Vector3(), _p = new Vector3(), _v = new Vector3();

const CAP: Record<PropKey, number> = { rib: 420, skull: 12, vertebra: 900, arch0: 14, arch1: 14, stack0: 20, stack1: 20, tower: 10, roof: 10, hull: 30, mast: 12, buoy: 24, bell: 1, shell: 12, stone0: 220, stone1: 220, tuft0: 220, tuft1: 220, kelp0: 260, kelp1: 260, anchor: 14, grass0: 900, grass1: 900, fan0: 90, fan1: 90, fin: 12, house0: 30, house1: 30, helmet: 6, pole: 90, flag: 90, log: 60 };
/** Small things, and how far away they stop being drawn. */
const SMALL: Partial<Record<PropKey, number>> = { stone0: 380, stone1: 380, tuft0: 380, tuft1: 380, log: 380, grass0: 230, grass1: 230, vertebra: 1100, pole: 700, flag: 700 };

export class Places implements Obstacles {
  readonly cells = new Map<string, Cell>();
  /** Places near the rider, refreshed as they move. */
  near: Place[] = [];
  private nearRails: Rail[] = [];
  /** One mesh per prop and level of detail. */
  private meshes = {} as Record<PropKey, InstancedMesh[]>;
  private bells: Mesh[] = [];
  private bellSwing = new Map<number, number>();
  private terrain: Terrain;
  private seed: number;
  private rx = Infinity; private rz = Infinity;
  readonly solid: ShaderMaterial;
  readonly plant: ShaderMaterial;
  private mats: Partial<Record<PropKey, ShaderMaterial>> = {};
  private queue: [number, number][] = [];
  private ci = NaN; private cj = NaN;
  private dirty = true;
  private nearT = 0;
  private o = newSample();
  private radius: number;
  private railN = 1;
  time = 0;
  onBell: (p: Place) => void = () => {};
  onJelly: (j: Jelly) => void = () => {};
  onDevil: (d: Devil) => void = () => {};
  /** Dust devils turning nearby. */
  devils: Devil[] = [];

  constructor(scene: Scene, terrain: Terrain, tu: TerrainUniforms, radius: number, castAll: boolean) {
    this.terrain = terrain;
    this.seed = terrain.seed;
    this.radius = radius;
    const geo: Record<PropKey, BufferGeometry[]> = buildLods();
    this.solid = surface({ sanded: tu, nearFade: true });
    this.plant = surface({ sway: true, thin: 0.7, doubleSide: true });
    const bits = surface({ sanded: tu, nearFade: true, farFade: 380 }), grass = surface({ sway: 14, thin: 0.8, doubleSide: true, farFade: 230 }), far = surface({ sanded: tu, farFade: 700 });
    for (const k of ["stone0", "stone1", "tuft0", "tuft1", "log"] as const) this.mats[k] = bits;
    this.mats.grass0 = this.mats.grass1 = grass; this.mats.kelp0 = this.mats.kelp1 = this.plant;
    this.mats.fan0 = this.mats.fan1 = surface({ sanded: tu, thin: 0.9, nearFade: true });
    this.mats.pole = far; this.mats.flag = surface({ flag: true, thin: 0.8, doubleSide: true, farFade: 700 });
    for (const k of Object.keys(geo) as PropKey[]) {
      if (k === "bell") {
        for (let i = 0; i < 5; i++) { const m = new Mesh(geo.bell[0], this.solid); m.visible = false; m.layers.enable(1); this.bells.push(m); scene.add(m); }
        continue;
      }
      const light = /^(kelp|stone|tuft|grass|log)/.test(k);
      this.meshes[k] = geo[k].map((g, lod) => {
        const m = new InstancedMesh(g, this.mats[k] ?? this.solid, CAP[k]);
        m.count = 0;
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        // Only the nearest level can fall inside the shadow map.
        if (lod === 0 && (castAll || !light)) m.layers.enable(1);
        scene.add(m);
        return m;
      });
    }
  }

  setTerrain(t: Terrain) {
    this.terrain = t; this.seed = t.seed;
    this.cells.clear(); this.queue = []; this.ci = NaN; this.near = []; this.nearRails = []; this.dirty = true;
  }

  // -- generation ---------------------------------------------------------------------------------------------

  private ground(x: number, z: number) { return this.terrain.height(x, z); }

  /** Yaw of the fall line, averaged over a wide footprint. */
  private fall(x: number, z: number, d = 26) {
    const gx = this.ground(x + d, z) - this.ground(x - d, z), gz = this.ground(x, z + d) - this.ground(x, z - d);
    return Math.atan2(-gx, gz);
  }

  private crest(x: number, z: number, rad: number) {
    let bx = x, bz = z, bh = -1e9;
    for (let i = 0; i < 40; i++) {
      const a = i * 2.4, r = rad * Math.sqrt(i / 40), px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, h = this.terrain.sample(px, pz, this.o).h;
      if (h > bh) { bh = h; bx = px; bz = pz; }
    }
    return [bx, bz] as const;
  }

  /** Lighthouses stand where the tide cannot reach: the nearest ground that stays an island at night. */
  private ridge(x: number, z: number) {
    let best = this.crest(x, z, 60);
    for (let rad = 60; rad <= 340; rad += 70) {
      let bh = this.terrain.sample(best[0], best[1], this.o).h;
      if (bh > TIDE_HIGH + 3) break;
      for (let i = 0, n = 20 + rad / 6; i < n; i++) {
        const a = (i / n) * 6.2832, px = x + Math.cos(a) * rad, pz = z + Math.sin(a) * rad;
        if (this.terrain.sample(px, pz, this.o).h > bh) { bh = this.o.h; best = [px, pz]; }
      }
      best = this.crest(best[0], best[1], 30);
    }
    return best;
  }

  private place(kind: PlaceKind, id: number, x: number, z: number, r: Rng, reach: number): Place {
    const y = this.ground(x, z);
    return { id, kind, x, y, z, yaw: 0, r: 12, name: NAMES[kind] ? pick(r, NAMES[kind]!) : "", parts: [], solids: [], rails: [], gates: [], reach };
  }

  private add(p: Place, k: PropKey, x: number, y: number, z: number, q: Quaternion, s: number | Vector3) {
    p.parts.push({ k, m: new Matrix4().compose(_p.set(x - p.x, y - p.y, z - p.z), q, typeof s === "number" ? _s.setScalar(s) : s) });
  }

  private build(i: number, j: number): Cell {
    const r = mulberry(hash3(i, j, this.seed ^ 0x9e11)), cell: Cell = { i, j, places: [], jellies: [], shards: [] };
    const cx = (i + 0.5) * CELL, cz = -(j + 0.5) * CELL;
    const x = cx + (r() - 0.5) * 130, z = cz + (r() - 0.5) * 130;
    const S = this.terrain.sample(cx, cz, this.o), b = S.b;
    const near0 = Math.abs(cx) < CELL && Math.abs(cz) < CELL * 1.2;

    // Lighthouses own their ground.
    let light = false;
    const a0 = Math.round(cx / LIGHT_DX), b0 = Math.round((-cz - 760) / LIGHT_DZ);
    for (let bb = b0 - 1; bb <= b0 + 1; bb++) {
      const L = lightAt(this.seed, a0, bb);
      if (Math.floor(L.x / CELL) === i && Math.floor(-L.z / CELL) === j) { cell.places.push(this.makeLight(L, r)); light = true; }
      else if (Math.hypot(L.x - x, L.z - z) < 130) light = true;
    }
    if (!light && !near0) {
      const roll = r();
      const table: [PlaceKind | "none", number][] =
        b > 0.14 ? [["arch", 0.17], ["stack", 0.10], ["kelp", 0.14], ["spine", 0.09], ["ribs", 0.04], ["fans", 0.22], ["fin", 0.03]]
        : b < -0.14 ? [["wreck", 0.15], ["buoy", 0.13], ["shell", 0.08], ["anchor", 0.07], ["spine", 0.08], ["ribs", 0.06], ["village", 0.11], ["diver", 0.05], ["pennants", 0.05]]
        : [["spine", 0.14], ["ribs", 0.10], ["kelp", 0.06], ["buoy", 0.05], ["arch", 0.06], ["wreck", 0.04], ["anchor", 0.02], ["pennants", 0.12], ["fin", 0.06], ["village", 0.05], ["fans", 0.05], ["diver", 0.02]];
      let acc = 0;
      for (const [k, w] of table) { acc += w; if (roll < acc) { this.make(k as PlaceKind, cell, x, z, r); break; } }
    }
    this.scatter(cell, cx, cz, b, r);
    if (r() < 0.24 && !near0) this.jellies(cell, cx + (r() - 0.5) * 160, cz + (r() - 0.5) * 100, r);
    if (r() < 0.58 || (i === 0 && j === 0)) this.glass(cell, near0 ? 0 : cx + (r() - 0.5) * 170, near0 ? -70 : cz + CELL * 0.3 * r(), r);
    return cell;
  }

  private makeLight(L: ReturnType<typeof lightAt>, r: Rng): Place {
    const [x, z] = this.ridge(L.x, L.z), p = this.place("light", L.id, x, z, r, 2400);
    p.name = L.name;
    p.yaw = r() * 6.28;
    p.r = 70;
    _q.setFromAxisAngle(_v.set(Math.cos(p.yaw), 0, Math.sin(p.yaw)), r() * 0.09);
    _q.multiply(_q2.setFromAxisAngle(Y, p.yaw));
    this.add(p, "tower", x, p.y, z, _q, 1);
    this.add(p, "roof", x, p.y, z, _q, 1);
    p.solids.push({ ax: x, ay: p.y - 5, az: z, bx: x, by: p.y + 20, bz: z, r: 3.3 });
    return p;
  }

  private make(k: PlaceKind, cell: Cell, x: number, z: number, r: Rng) {
    const id = hash3(cell.i, cell.j, this.seed ^ 0x3131);
    const yaw = this.fall(x, z) + (r() - 0.5) * 0.4, fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx;
    const p = this.place(k, id, x, z, r, 1500);
    p.yaw = yaw;
    const cap = (lx: number, lz: number, y0: number, y1: number, rad: number, lx2 = lx, lz2 = lz) => {
      const ax = x + rx * lx + fx * lz, az = z + rz * lx + fz * lz, bx = x + rx * lx2 + fx * lz2, bz = z + rz * lx2 + fz * lz2;
      p.solids.push({ ax, ay: this.ground(ax, az) + y0, az, bx, by: this.ground(bx, bz) + y1, bz, r: rad });
    };
    if (k === "ribs") {
      const n = 9 + Math.floor(r() * 6), gap = 7, size = 5.4 + r() * 1.6;
      let cx = x - fx * n * gap * 0.5, cz = z - fz * n * gap * 0.5, a = yaw;
      for (let i = 0; i < n; i++) {
        a += (r() - 0.5) * 0.05;
        const dx = Math.sin(a), dz = -Math.cos(a), t = i / (n - 1), s = size * (0.62 + 0.38 * Math.sin(Math.PI * (0.12 + t * 0.8)));
        for (const side of [-1, 1]) {
          const bx = cx + -dz * s * side, bz = cz + dx * s * side, by = this.ground(bx, bz) - 0.25;
          if (r() < 0.07) continue;
          _q.setFromAxisAngle(Y, -a + (side < 0 ? Math.PI : 0));
          _q.multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), (r() - 0.5) * 0.12));
          const hs = s * (1.18 + (r() - 0.5) * 0.14);
          // Rib foot sits at local x = 1, so the origin goes on the centre line.
          p.parts.push({ k: "rib", m: new Matrix4().compose(_p.set(cx - p.x, by - p.y + hs * 0.3, cz - p.z), _q, _s.set(s, hs, s)) });
          p.solids.push({ ax: bx, ay: by - 1, az: bz, bx: bx, by: by + s * 0.9, bz, r: 0.42 });
        }
        p.gates.push({ x: cx, y: this.ground(cx, cz), z: cz, nx: dx, nz: dz, half: s, top: s * 1.7, i });
        cx += dx * gap; cz += dz * gap;
      }
      const sx = cx + fx * 7 + rx * 10, sz = cz + fz * 7 + rz * 10;
      _q.setFromAxisAngle(Y, -a - 0.35).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), 0.16));
      this.add(p, "skull", sx, this.ground(sx, sz) - 0.5, sz, _q, 1.15);
      p.solids.push({ ax: sx - fx * 2, ay: this.ground(sx, sz) + 1, az: sz - fz * 2, bx: sx + fx * 4, by: this.ground(sx, sz) + 1, bz: sz + fz * 4, r: 2 });
      p.r = n * gap * 0.55;
    } else if (k === "spine") {
      this.makeRail(p, x, z, yaw, r);
    } else if (k === "arch") {
      const big = r() < 0.45, w = big ? 15 : 10, s = 0.95 + r() * 0.35;
      _q.setFromAxisAngle(Y, -yaw);
      const lo = Math.min(this.ground(x + rx * w * s, z + rz * w * s), this.ground(x - rx * w * s, z - rz * w * s));
      p.y = Math.min(p.y, lo + 2.5) - 0.6;
      this.add(p, big ? "arch1" : "arch0", x, p.y, z, _q, s);
      const t = (big ? 3.1 : 2.5) * s;
      cap(-w * s, 0, -4, 7, t * 1.2); cap(w * s, 0, -4, 7, t * 1.2); cap(w * s * 1.24, 1, -4, 3, t * 1.15);
      p.gates.push({ x, y: this.ground(x, z), z, nx: fx, nz: fz, half: w * s, top: (big ? 19 : 14) * s, i: 0 });
      p.r = 24;
    } else if (k === "stack") {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const lx = (i - (n - 1) / 2) * 24 + (r() - 0.5) * 9, lz = (r() - 0.5) * 30, big = r() < 0.4, s = 0.75 + r() * 0.5, px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz;
        this.add(p, big ? "stack1" : "stack0", px, this.ground(px, pz) - 0.8, pz, _q.setFromAxisAngle(Y, r() * 6.28), s);
        cap(lx, lz, -4, 12, (big ? 4.6 : 3.4) * 1.12 * s);
      }
      p.r = 26;
    } else if (k === "wreck") {
      const roll = (r() < 0.5 ? -1 : 1) * (0.16 + r() * 0.22), h = yaw + (r() - 0.5) * 0.5, dx = Math.sin(h), dz = -Math.cos(h);
      const slope = (this.ground(x + dx * 10, z + dz * 10) - this.ground(x - dx * 10, z - dz * 10)) / 20;
      _q.setFromAxisAngle(Y, -h).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), Math.atan(slope))).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), roll));
      const y = (this.ground(x + dx * 8, z + dz * 8) + this.ground(x - dx * 8, z - dz * 8) + this.ground(x, z)) / 3;
      this.add(p, "hull", x, y - 0.7, z, _q, 1.05);
      const mx = x - dz * 9 * -Math.sign(roll) + dx * 5, mz = z + dx * 9 * -Math.sign(roll) + dz * 5;
      _q.setFromAxisAngle(Y, -h + (r() - 0.5)).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), -roll * 0.9));
      this.add(p, "mast", mx, this.ground(mx, mz), mz, _q, 1);
      p.solids.push({ ax: mx, ay: this.ground(mx, mz), az: mz, bx: mx, by: this.ground(mx, mz) + 8, bz: mz, r: 0.35 });
      for (const s of [-1, 1]) {
        const ax = x - dz * 3.9 * s - dx * 8, az = z + dx * 3.9 * s - dz * 8, bx = x - dz * 3.9 * s + dx * 8, bz = z + dx * 3.9 * s + dz * 8;
        p.solids.push({ ax, ay: this.ground(ax, az) + 1, az, bx, by: this.ground(bx, bz) + 1, bz, r: 0.8 });
      }
      p.gates.push({ x, y: this.ground(x, z), z, nx: dx, nz: dz, half: 3.4, top: 6, i: 0 });
      p.r = 22;
      p.name = `Wreck of ${p.name}`;
    } else if (k === "buoy") {
      const [bx, bz] = this.crest(x, z, 24);
      p.x = bx; p.z = bz; p.y = this.ground(bx, bz);
      _q.setFromAxisAngle(_v.set(r() - 0.5, 0, r() - 0.5).normalize(), 0.12 + r() * 0.2);
      this.add(p, "buoy", bx, p.y + 0.25, bz, _q, 1.05);
      p.solids.push({ ax: bx, ay: p.y, az: bz, bx, by: p.y + 3, bz, r: 1.35 });
      p.r = 13;
    } else if (k === "shell") {
      _q.setFromAxisAngle(Y, r() * 6.28).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), -0.25));
      this.add(p, "shell", x, p.y + 1.7, z, _q, 1.25 + r() * 0.4);
      p.solids.push({ ax: x, ay: p.y + 1.5, az: z, bx: x, by: p.y + 3, bz: z, r: 4 });
      p.r = 22;
    } else if (k === "anchor") {
      _q.setFromAxisAngle(Y, r() * 6.28).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), 0.62 + r() * 0.35));
      this.add(p, "anchor", x, p.y + 0.5, z, _q, 1.7);
      p.solids.push({ ax: x, ay: p.y, az: z, bx: x, by: p.y + 6, bz: z, r: 0.7 });
      p.r = 18;
    } else if (k === "kelp") {
      const n = 14 + Math.floor(r() * 16);
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28, d = Math.sqrt(r()), lx = Math.cos(a) * d * 15 + 0, lz = Math.sin(a) * d * 34;
        if (Math.abs(lx) < 2.4) continue; // leave a lane
        const px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz;
        this.add(p, r() < 0.5 ? "kelp0" : "kelp1", px, this.ground(px, pz) - 0.1, pz, _q.setFromAxisAngle(Y, r() * 6.28), 0.65 + r() * 0.6);
      }
      p.r = 24; p.reach = 1000;
    } else if (k === "fans") {
      // A grove, faces to the wind, with a lane through it.
      const n = 6 + Math.floor(r() * 7);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1, lx = side * (5 + r() * 17), lz = ((i + r()) / n - 0.5) * 78, s = 0.55 + r() * r() * 0.75, px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz;
        _q.setFromAxisAngle(Y, -yaw + (r() - 0.5) * 0.9).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), -0.06 - r() * 0.12));
        this.add(p, r() < 0.55 ? "fan0" : "fan1", px, this.ground(px, pz) - 0.2, pz, _q, s);
        cap(lx, lz, -1, 3 * s, 0.32 * s + 0.1);
      }
      p.r = 34; p.reach = 1300;
    } else if (k === "fin") {
      const s = 0.8 + r() * 0.75, turn = yaw + (r() - 0.5) * 0.8;
      _q.setFromAxisAngle(Y, -turn).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), (r() - 0.5) * 0.16));
      this.add(p, "fin", x, p.y - 2 * s, z, _q, s);
      const dx = Math.sin(turn), dz = -Math.cos(turn);
      for (const [a, b, rad] of [[-13, 1, 6.2], [-15, 10, 4.6]] as const) p.solids.push({ ax: x + dx * a * s, ay: p.y - 6, az: z + dz * a * s, bx: x + dx * b * s, by: p.y + 9 * s, bz: z + dz * b * s, r: rad * s });
      p.r = 34 * s; p.reach = 2400;
    } else if (k === "village") {
      // One street, running down to where the water was.
      const n = 5 + Math.floor(r() * 4);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1, lx = side * (8.5 + r() * 5), lz = (i - (n - 1) / 2) * 10.5 + (r() - 0.5) * 4, px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz, s = 0.9 + r() * 0.35, sunk = 0.4 + r() * r() * 2.6;
        _q.setFromAxisAngle(Y, -yaw + side * Math.PI / 2 + (r() - 0.5) * 0.5).multiply(_q2.setFromAxisAngle(_v.set(r() - 0.5, 0, r() - 0.5).normalize(), r() * 0.17));
        this.add(p, r() < 0.55 ? "house0" : "house1", px, this.ground(px, pz) - sunk, pz, _q, s);
        cap(lx, lz, -2, 2.2, 2.7 * s);
      }
      for (let i = 0; i < 2; i++) {
        const lx = (r() - 0.5) * 9, lz = -n * 5.2 - 6 - i * 8, px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz;
        _q.setFromAxisAngle(Y, r() * 6.28).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), 0.35 + r() * 0.3));
        this.add(p, "hull", px, this.ground(px, pz) - 0.25, pz, _q, 0.27);
      }
      p.gates.push({ x, y: this.ground(x, z), z, nx: fx, nz: fz, half: 6, top: 9, i: 0 });
      p.r = 40; p.reach = 1500;
    } else if (k === "diver") {
      const [bx, bz] = this.crest(x, z, 30), s = 0.85 + r() * 0.35;
      p.x = bx; p.z = bz; p.y = this.ground(bx, bz);
      // Looks back up the slope, at whoever is coming.
      _q.setFromAxisAngle(Y, -yaw + (r() - 0.5) * 0.7 + Math.PI).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), -0.12 - r() * 0.2)).multiply(_q2.setFromAxisAngle(_v.set(0, 0, 1), (r() - 0.5) * 0.7));
      this.add(p, "helmet", bx, p.y + 2.6 * s, bz, _q, s);
      p.solids.push({ ax: bx, ay: p.y + 1, az: bz, bx, by: p.y + 3, bz, r: 6.7 * s });
      p.r = 24; p.reach = 1700;
    } else if (k === "pennants") {
      // A line of poles, left and right of the fall line. It was a channel once; now it is a slalom.
      const n = 7 + Math.floor(r() * 4), gap = 27, wide = 6 + r() * 4;
      for (let i = 0; i < n; i++) {
        const lx = (i % 2 ? 1 : -1) * wide * (0.8 + r() * 0.3), lz = (i - (n - 1) / 2) * gap, px = x + rx * lx + fx * lz, pz = z + rz * lx + fz * lz, y = this.ground(px, pz);
        _q.setFromAxisAngle(_v.set(r() - 0.5, 0, r() - 0.5).normalize(), r() * 0.12);
        this.add(p, "pole", px, y, pz, _q, 1);
        this.add(p, "flag", px + 0.09, y + 3.95, pz, _q.setFromAxisAngle(Y, Math.PI / 2 + (r() - 0.5) * 0.5), 0.9 + r() * 0.25);
        p.gates.push({ x: px, y, z: pz, nx: fx, nz: fz, half: 4.2, top: 5, i });
      }
      p.r = n * gap * 0.52; p.reach = 750;
    }
    cell.places.push(p);
  }

  private makeRail(p: Place, x: number, z: number, yaw: number, r: Rng) {
    const len = 70 + r() * 70, n = Math.round(len), px: number[] = [], pz: number[] = [], ty: number[] = [];
    let a = yaw + (r() - 0.5) * 0.3, cx = x - Math.sin(yaw) * len * 0.5, cz = z + Math.cos(yaw) * len * 0.5;
    const curl = (r() - 0.5) * 0.012, wob = r() * 6;
    for (let i = 0; i <= n; i++) { px.push(cx); pz.push(cz); ty.push(this.ground(cx, cz)); a += curl + Math.sin(i * 0.07 + wob) * 0.006; cx += Math.sin(a); cz -= Math.cos(a); }
    const py = ty.map((h, i) => {
      let s = 0, w = 0;
      for (let k = -9; k <= 9; k++) { const q = clamp(i + k, 0, n), g = Math.exp(-(k * k) / 30); s += ty[q] * g; w += g; }
      const t = i / n, lift = 0.28 + 1.25 * smooth(0, 0.16, t) + 0.8 * smooth(0.8, 1, t);
      return Math.max(s / w + lift, h + 0.28);
    });
    for (let k = 0; k < 3; k++) for (let i = 1; i < n; i++) py[i] = (py[i - 1] + py[i] * 2 + py[i + 1]) / 4;
    const rail: Rail = {
      id: this.railN++, length: n,
      at: (s, o) => {
        const c = clamp(s, 0, n - 0.001), i = Math.floor(c), f = c - i, h = Math.min(n, i + 1);
        o.x = lerp(px[i], px[h], f); o.y = lerp(py[i], py[h], f); o.z = lerp(pz[i], pz[h], f);
        const i0 = Math.max(0, i - 1), i1 = Math.min(n, i + 2);
        const dx = px[i1] - px[i0], dy = py[i1] - py[i0], dz = pz[i1] - pz[i0], l = Math.hypot(dx, dy, dz) || 1;
        o.tx = dx / l; o.ty = dy / l; o.tz = dz / l;
      },
    };
    p.rails.push(rail);
    const o = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 }, step = 0.98;
    for (let s = 0.4; s < n; s += step) {
      rail.at(s, o);
      _q.setFromAxisAngle(Y, Math.atan2(-o.tx, -o.tz)).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), Math.asin(o.ty)));
      const t = s / n, sc = 0.75 + 0.45 * Math.sin(Math.PI * clamp(t * 1.05, 0, 1)) ** 0.6;
      this.add(p, "vertebra", o.x, o.y, o.z, _q, _s.set(sc, sc, 0.98));
    }
    p.r = len * 0.55;
  }

  private scatter(cell: Cell, cx: number, cz: number, b: number, r: Rng) {
    const groups = 2 + Math.floor(r() * 3), p = this.place("small", 0, cx, cz, r, 520);
    for (let g = 0; g < groups; g++) {
      const gx = cx + (r() - 0.5) * CELL, gz = cz + (r() - 0.5) * CELL, n = 2 + Math.floor(r() * 5), coral = r() < (b > 0 ? 0.65 : 0.3);
      for (let i = 0; i < n; i++) {
        const x = gx + (r() - 0.5) * 11, z = gz + (r() - 0.5) * 11, y = this.ground(x, z);
        _q.setFromAxisAngle(Y, r() * 6.28);
        if (coral) this.add(p, r() < 0.5 ? "tuft0" : "tuft1", x, y - 0.05, z, _q, 0.7 + r() * 0.9);
        else this.add(p, r() < 0.5 ? "stone0" : "stone1", x, y - 0.12, z, _q, 0.35 + r() * r() * 1.3);
      }
    }
    // Grass holds where the ground is not too steep and not salt. It grows in drifts, thick in the middle.
    for (let g = 0, n = b < -0.2 ? 0 : 4 + Math.floor(r() * 5); g < n; g++) {
      const gx = cx + (r() - 0.5) * CELL, gz = cz + (r() - 0.5) * CELL, m = 12 + Math.floor(r() * 24), wide = 4 + r() * 9, turn = r() * 3.14;
      for (let i = 0; i < m; i++) {
        const a = r() * 6.28, d = r() * wide, u = Math.cos(a) * d * 1.6, w = Math.sin(a) * d * 0.6, x = gx + u * Math.cos(turn) - w * Math.sin(turn), z = gz + u * Math.sin(turn) + w * Math.cos(turn), S = this.terrain.sample(x, z, this.o);
        if (Math.hypot(S.dx, S.dz) > 0.42) continue;
        this.add(p, r() < 0.6 ? "grass0" : "grass1", x, S.y - 0.03, z, _q.setFromAxisAngle(Y, r() * 6.28), (1.1 + r() * 0.95) * (1.2 - 0.55 * (d / wide)));
      }
    }
    for (let i = 0; i < 2; i++) if (r() < 0.45) {
      const x = cx + (r() - 0.5) * CELL, z = cz + (r() - 0.5) * CELL, S = this.terrain.sample(x, z, this.o);
      _q.setFromUnitVectors(Y, _v.set(-S.dx, 1, -S.dz).normalize()).multiply(_q2.setFromAxisAngle(Y, r() * 6.28));
      this.add(p, "log", x, S.y - 0.06, z, _q, 0.7 + r() * 0.8);
    }
    cell.places.push(p);
  }

  /** Marches down the slope to the next real lip. */
  private lip(x: number, z: number, max = 220) {
    let best = 0, bz = NaN;
    for (let d = 0; d < max; d += 6) {
      const h0 = this.ground(x, z - d), h1 = this.ground(x, z - d - 9), h2 = this.ground(x, z - d - 18), bend = h1 - h0 - (h2 - h1);
      if (bend > best) { best = bend; bz = z - d - 9; }
    }
    return best > 1.6 ? bz : NaN;
  }

  private jellies(cell: Cell, x: number, z: number, r: Rng) {
    const lz = this.lip(x, z);
    if (Number.isNaN(lz)) return;
    const n = 2 + Math.floor(r() * 4);
    // Strung along the arc of a jump, so one bounce carries to the next.
    for (let i = 0; i < n; i++) {
      const jx = x + (r() - 0.5) * 7 + i * (r() - 0.5) * 5, jz = lz - 26 - i * 33 - r() * 6;
      cell.jellies.push({ x: jx, y: this.ground(jx, jz) + 3.4 + r() * 2.4 + i * 0.7, z: jz, s: 0.9 + r() * 0.7, ph: r() * 6.28, hit: 9 });
    }
  }

  private glass(cell: Cell, x: number, z: number, r: Rng) {
    const run = hash3(cell.i, cell.j, 5), out = cell.shards;
    const lz = r() < 0.6 ? this.lip(x, z, 190) : NaN;
    if (!Number.isNaN(lz)) {
      // Follow the flight of a good jump.
      const v = 27 + r() * 4, slope = (this.ground(x, lz + 5) - this.ground(x, lz + 9)) / 4;
      let y = this.ground(x, lz) + 0.9, vy = clamp(slope * -v * -1, -4, 7) * 0.4 + 5.2, zz = lz, t = 0;
      const drift = (r() - 0.5) * 5, pts: [number, number, number][] = [];
      for (let i = 0; i < 260; i++) { t += 1 / 60; vy -= 12.2 / 60; y += vy / 60; zz -= v / 60; pts.push([x + drift * t, y, zz]); if (y < this.ground(x + drift * t, zz) + 0.7) break; }
      const n = clamp(Math.round(pts.length / 9), 5, 14);
      for (let i = 0; i < n; i++) { const p = pts[Math.min(pts.length - 1, Math.round(((i + 0.6) / n) * pts.length))]; out.push({ x: p[0], y: p[1], z: p[2], ph: r() * 6, taken: false, t: 0, run, n: i, last: i === n - 1 }); }
    } else {
      const n = 9 + Math.floor(r() * 5), amp = 5 + r() * 9, f = 0.045 + r() * 0.02, ph = r() * 6;
      for (let i = 0; i < n; i++) { const d = i * 8.5, gx = x + Math.sin(d * f + ph) * amp - Math.sin(ph) * amp, gz = z - d; out.push({ x: gx, y: this.ground(gx, gz) + 0.95, z: gz, ph: r() * 6, taken: false, t: 0, run, n: i, last: i === n - 1 }); }
    }
  }

  // -- streaming ----------------------------------------------------------------------------------------------

  update(x: number, z: number, ox: number, oy: number, oz: number, dt: number, originMoved: boolean) {
    this.time += dt;
    // Favour what is ahead: the window leans downhill.
    const ci = Math.floor(x / CELL), cj = Math.floor((-z + this.radius * 0.35) / CELL), R = Math.ceil(this.radius / CELL);
    if (ci !== this.ci || cj !== this.cj) {
      this.ci = ci; this.cj = cj;
      this.queue = [];
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= R * R + 1 && !this.cells.has(`${ci + i},${cj + j}`)) this.queue.push([ci + i, cj + j]);
      const pi = Math.floor(x / CELL), pj = Math.floor(-z / CELL);
      this.queue.sort((a, b) => Math.hypot(b[0] - pi, b[1] - pj) - Math.hypot(a[0] - pi, a[1] - pj));
      for (const [k, c] of this.cells) if (Math.hypot(c.i - ci, c.j - cj) > R + 1.6) { this.cells.delete(k); this.dirty = true; }
    }
    let budget = this.cells.size < 12 ? 40 : 2;
    while (budget-- > 0 && this.queue.length) {
      const [i, j] = this.queue.pop()!;
      this.cells.set(`${i},${j}`, this.build(i, j));
      this.dirty = true;
    }
    this.nearT -= dt;
    if (this.nearT < 0) {
      this.nearT = 0.12;
      this.near = [];
      this.nearRails = [];
      for (const c of this.cells.values()) for (const p of c.places) {
        if (p.kind === "small") continue;
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < p.r + 90) { this.near.push(p); for (const rl of p.rails) this.nearRails.push(rl); }
      }
    }
    if (this.dirty || originMoved || Math.hypot(x - this.rx, z - this.rz) > 22) { this.dirty = false; this.rx = x; this.rz = z; this.rebuild(x, z, ox, oy, oz); }
    this.swingBells(x, z, ox, oy, oz, dt);
  }

  private rebuild(x: number, z: number, ox: number, oy: number, oz: number) {
    for (const k in this.meshes) for (const m of this.meshes[k as PropKey]) m.count = 0;
    for (const c of this.cells.values()) for (const p of c.places) {
      if (Math.hypot(p.x - x, p.z - z) > p.reach + CELL) continue;
      for (const q of p.parts) {
        const e = q.m.elements, d = Math.hypot(p.x + e[12] - x, p.z + e[14] - z), S = this.meshes[q.k], end = SMALL[q.k], small = end !== undefined;
        if (small && d > end) continue;
        const m = S[Math.min(S.length - 1, d < (small ? 60 : 130) ? 0 : d < (small ? 170 : 420) ? 1 : 2)], i = m.count;
        if (i >= CAP[q.k]) continue;
        const a = m.instanceMatrix.array as Float32Array;
        for (let t = 0; t < 16; t++) a[i * 16 + t] = e[t];
        a[i * 16 + 12] = e[12] + (p.x - ox); a[i * 16 + 13] = e[13] + (p.y - oy); a[i * 16 + 14] = e[14] + (p.z - oz);
        m.count = i + 1;
      }
    }
    for (const k in this.meshes) for (const m of this.meshes[k as PropKey]) {
      m.visible = m.count > 0;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = m.visible;
    }
  }

  private swingBells(x: number, z: number, ox: number, oy: number, oz: number, dt: number) {
    const b = this.near.filter((p) => p.kind === "buoy").sort((a, c) => Math.hypot(a.x - x, a.z - z) - Math.hypot(c.x - x, c.z - z));
    this.bells.forEach((m, i) => {
      const p = b[i];
      m.visible = !!p;
      if (!p) return;
      const s = (this.bellSwing.get(p.id) ?? 0) * Math.exp(-0.45 * dt);
      this.bellSwing.set(p.id, s);
      m.position.set(p.x - ox, p.y - oy + 4.1, p.z - oz);
      m.rotation.set(Math.sin(this.time * 4.2) * (0.05 + s), p.yaw, Math.cos(this.time * 3.7) * s * 0.4);
    });
  }
  ring(p: Place, power: number) { this.bellSwing.set(p.id, Math.min(0.9, power)); }

  /** All lights whose cells are loaded, plus the next one downhill even when it is not. */
  lightsNear(x: number, z: number) {
    const out: { id: number; x: number; z: number; name: string; key: string }[] = [], a0 = Math.round(x / LIGHT_DX), b0 = Math.round((-z - 760) / LIGHT_DZ);
    for (let b = b0 - 1; b <= b0 + 2; b++) for (let a = a0 - 1; a <= a0 + 1; a++) { const L = lightAt(this.seed, a, b); out.push({ ...L, key: `${a},${b}` }); }
    return out;
  }
  /** Exact spot a lighthouse was built on (the crest near its lattice point). */
  lightSpot(L: { x: number; z: number }) { const [x, z] = this.ridge(L.x, L.z); return { x, y: this.ground(x, z), z }; }

  /** A good place to begin: a real crest near the origin with a long drop in front of it. Same for everyone in the room. */
  start() {
    let best = -1e9, bx = 0, bz = -20;
    for (let x = -180; x <= 180; x += 15) for (let s = 10; s <= 250; s += 10) {
      const h = (d: number) => this.terrain.sample(x, -(s + d), this.o).h, h0 = h(0), side = Math.abs(this.o.dx);
      const score = (h0 - h(75)) + (h0 - h(38)) * 0.7 + Math.min(4, (2 * h0 - h(-16) - h(16)) * 0.8) - side * 14 - Math.abs(x) * 0.012;
      if (score > best) { best = score; bx = x; bz = -s; }
    }
    return [bx, bz] as const;
  }

  // -- physics hooks --------------------------------------------------------------------------------------------

  collide(b: Body): number {
    let worst = 0;
    for (const p of this.near) {
      if (!p.solids.length) continue;
      const lim = p.r + 24;
      if (Math.abs(p.x - b.x) > lim || Math.abs(p.z - b.z) > lim) continue;
      for (const c of p.solids) {
        const dx = c.bx - c.ax, dy = c.by - c.ay, dz = c.bz - c.az, px = b.x - c.ax, py = b.y + 0.7 - c.ay, pz = b.z - c.az;
        const t = clamp((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
        let nx = px - dx * t, ny = py - dy * t, nz = pz - dz * t;
        const d = Math.hypot(nx, ny, nz), R = c.r + 0.35;
        if (d >= R || d < 1e-4) continue;
        nx /= d; ny /= d; nz /= d;
        if (b.mode === "ground") { ny = 0; const h = Math.hypot(nx, nz) || 1; nx /= h; nz /= h; }
        b.x += nx * (R - d); b.y += ny * (R - d); b.z += nz * (R - d);
        const vn = b.vx * nx + b.vy * ny + b.vz * nz;
        if (vn < 0) {
          const share = -vn / Math.max(1, b.speed);
          b.vx -= nx * vn * 1.25; b.vy -= ny * vn * 1.1; b.vz -= nz * vn * 1.25;
          // Glancing blows slide along; only a square hit throws you.
          const hit = share > 0.62 ? -vn : -vn * 0.4;
          worst = Math.max(worst, hit);
          if (b.mode === "ground" && b.speed > 2) b.yaw += wrapPi(Math.atan2(b.vx, -b.vz) - b.yaw) * 0.5;
        }
      }
    }
    return worst;
  }

  private ro = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 };
  rail(b: Body): { rail: Rail; s: number } | null {
    const ground = b.mode === "ground";
    for (const R of this.nearRails) {
      const o = this.ro;
      let best = 1e9, bs = 0;
      for (let s = 0; s <= R.length; s += 4) { R.at(s, o); const d = (o.x - b.x) ** 2 + (o.z - b.z) ** 2; if (d < best) { best = d; bs = s; } }
      if (best > 36) continue;
      for (let s = Math.max(0, bs - 4); s <= Math.min(R.length, bs + 4); s += 0.25) { R.at(s, o); const d = (o.x - b.x) ** 2 + (o.z - b.z) ** 2; if (d < best) { best = d; bs = s; } }
      R.at(bs, o);
      const d = Math.sqrt(best), dy = b.y - o.y, along = (b.vx * o.tx + b.vz * o.tz) / Math.max(1, Math.hypot(b.vx, b.vz));
      if (bs > R.length - 3 && along > 0) continue;
      if (ground ? d < 1.0 && dy > -0.85 && Math.abs(along) > 0.8 : d < 2.0 && dy < 1.1 && dy > -0.9 && Math.abs(along) > 0.35) return { rail: R, s: bs };
    }
    return null;
  }

  bounce(b: Body): number {
    if (b.vy > 5) return 0;
    for (const d of this.devils) if (d.k > 0.4 && (d.x - b.x) ** 2 + (d.z - b.z) ** 2 < 12 && b.y - d.y < 11) { this.onDevil(d); return 13.5; }
    for (const c of this.cells.values()) for (const j of c.jellies) {
      const y = this.jellyY(j), dx = j.x - b.x, dz = j.z - b.z, dy = b.y - y;
      if (dx * dx + dz * dz < 7.5 * j.s && dy > -1.6 && dy < 1.8 * j.s) { j.hit = 0; this.onJelly(j); return 12.5; }
    }
    return 0;
  }
  jellyY(j: Jelly) { return j.y + Math.sin(this.time * 0.9 + j.ph) * 0.5; }
}
