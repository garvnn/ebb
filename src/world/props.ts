/** Everything the sea left behind, sculpted at load. No downloaded assets. */
import { BoxGeometry, type BufferGeometry, CylinderGeometry, LatheGeometry, SphereGeometry, TorusGeometry, Vector2 } from "three";
import { lerp, mulberry, sat, smooth } from "../core/math.ts";
import { levels } from "../gfx/lod.ts";
import { chain, ellipsoid, hex, limb, merge, noise3, type Paint, sculpt, type Sdf, smax, smin, tint, toGeometry, tube, type V3 } from "../gfx/sdf.ts";

const shadeBy = (c: [number, number, number], lo: number, hi: number, y0: number, y1: number): Paint => (_x, y, _z, _n, o) => {
  const k = lerp(lo, hi, sat((y - y0) / (y1 - y0)));
  o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
};
const lathe = (pts: number[][], seg: number, paint: Paint | [number, number, number], glow = 0) => {
  const g = new LatheGeometry(pts.map((p) => new Vector2(p[0], p[1])), seg);
  g.computeVertexNormals();
  return tint(g, paint, glow);
};

const BONE = hex("#efe2cc"), WOOD = hex("#6a5046"), WOOD2 = hex("#8a6a55"), CREAM = hex("#efdfc6"), CORAL = hex("#c55f4b"), VERD = hex("#3f827a"), BRASS = hex("#b98a48"), IRON = hex("#4a4650");
const RUST: Paint = (x, y, z, _n, o) => { const t = sat(noise3(x * 1.1, y * 0.9, z * 1.1) * 0.8 + 0.5), a = hex("#5b4648"), b = hex("#a85f45"); o.r = lerp(a[0], b[0], t); o.g = lerp(a[1], b[1], t); o.b = lerp(a[2], b[2], t); };

const rock = (f: Sdf, seed: number, amp: number, band: number): Sdf => (x, y, z) => {
  const d = f(x, y, z);
  if (d > 2.5) return d;
  // Strata: old sea levels cut into the stone as ledges, soft on top and undercut below.
  const p = (y * band) / 6.283 + noise3(x * 0.1 + seed, y * 0.08, z * 0.1) * 0.45, f1 = p - Math.floor(p), ledge = f1 < 0.72 ? f1 / 0.72 : (1 - f1) / 0.28;
  return d + (0.5 - ledge) * 0.62 * amp + noise3(x * 0.34 + seed, y * 0.42, z * 0.34) * 0.6 * amp + noise3(x * 1.1, y * 1.3 + seed, z * 1.1) * 0.16 * amp;
};
const rockPaint = (a: string, b: string, seed: number): Paint => {
  const A = hex(a), B = hex(b);
  return (x, y, z, n, o) => {
    const t = sat(0.5 + 0.5 * Math.sin(y * 1.15 + noise3(x * 0.1 + seed, y * 0.1, z * 0.1) * 2.5)) * 0.75 + 0.25 * sat(n), k = 0.94 + 0.2 * sat(n * 0.5 + 0.5);
    o.r = lerp(A[0], B[0], t) * k; o.g = lerp(A[1], B[1], t) * k; o.b = lerp(A[2], B[2], t) * k;
    o.glow = -1; // tells the surface shader this is stone
  };
};

export type PropKey =
  | "rib" | "skull" | "vertebra" | "arch0" | "arch1" | "stack0" | "stack1" | "tower" | "roof" | "hull" | "mast" | "buoy" | "bell" | "shell" | "stone0" | "stone1" | "tuft0" | "tuft1" | "kelp0" | "kelp1" | "anchor"
  | "grass0" | "grass1" | "fan0" | "fan1" | "fin" | "house0" | "house1" | "helmet" | "pole" | "flag" | "log";

/** Share of triangles kept at middle and far distance. */
const LOD: Partial<Record<PropKey, readonly number[]>> = {
  rib: [0.5, 0.25], skull: [0.25, 0.06], vertebra: [0.22, 0.06], arch0: [0.22, 0.05], arch1: [0.22, 0.05], stack0: [0.22, 0.05], stack1: [0.22, 0.05], tower: [0.45, 0.14], roof: [0.5, 0.2], hull: [0.45, 0.16], mast: [0.5, 0.2],
  buoy: [0.4, 0.15], shell: [0.4, 0.12], stone0: [0.3, 0.08], stone1: [0.3, 0.08], tuft0: [0.4, 0.12], tuft1: [0.4, 0.12], kelp0: [0.5, 0.25], kelp1: [0.5, 0.25], anchor: [0.4, 0.15],
  fan0: [0.4, 0.14], fan1: [0.4, 0.14], fin: [0.3, 0.1], house0: [0.3, 0.1], house1: [0.3, 0.1], helmet: [0.4, 0.14], log: [0.4, 0.15],
};
export const buildLods = () => {
  const P = buildProps(), out = {} as Record<PropKey, BufferGeometry[]>;
  for (const k of Object.keys(P) as PropKey[]) out[k] = LOD[k] ? levels(P[k], LOD[k]!) : [P[k]];
  return out;
};

export const buildProps = (): Record<PropKey, BufferGeometry> => {
  const P = {} as Record<PropKey, BufferGeometry>;

  // Rib: unit sized, foot at x=1, curling up and in.
  {
    const pts: V3[] = [], r: number[] = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16, a = -0.42 + t * 1.78; pts.push([Math.cos(a) * (1.02 - 0.08 * t), Math.sin(a) * 1.0, 0.16 * Math.sin(t * 3) - 0.1 * t]); r.push(lerp(0.075, 0.03, t) * (1 + 0.25 * Math.exp(-((t - 0.1) ** 2) * 60))); }
    P.rib = tube(pts, r, 8, shadeBy(BONE, 0.72, 1, 0, 1), 0.62);
  }
  // Whale skull, nose to -z.
  {
    const f: Sdf = (x, y, z) => {
      const ax = Math.abs(x);
      let d = ellipsoid([0, 1.5, 2.2], [2.1, 1.7, 1.9])(x, y, z);
      d = smin(d, chain([[0, 1.7, 1.2], [0, 1.5, -2.2], [0, 0.7, -5.4]], [1.15, 0.72, 0.16], 0.5)(x, y, z), 0.8);
      d = smin(d, chain([[1.5, 0.7, 2.2], [1.75, 0.2, -1.2], [0.45, 0.1, -5.2]], [0.42, 0.32, 0.12], 0.3)(ax, y, z), 0.35);
      d = smax(d, -ellipsoid([1.6, 1.75, 0.9], [0.62, 0.55, 0.75])(ax, y, z), 0.25);
      d = smax(d, -ellipsoid([0.5, 2.7, 0.4], [0.3, 0.6, 0.8])(ax, y, z), 0.2);
      return d + noise3(x * 0.9, y * 0.9, z * 0.9) * 0.06;
    };
    P.skull = sculpt(f, [-2.6, -0.6, -6], [2.6, 3.6, 4.6], 0.24, (_x, y, _z, n, o) => { const k = 0.78 + 0.16 * sat(y / 3) + 0.08 * n; o.r = BONE[0] * k; o.g = BONE[1] * k; o.b = BONE[2] * k; });
  }
  // Vertebra: rail segment, about a metre long, top at y=0.
  P.vertebra = sculpt((x, y, z) => {
    let d = smin(limb([0, -0.26, -0.34], [0, -0.26, 0.34], 0.27, 0.27)(x, y, z), limb([0, -0.25, 0], [0, -0.03, 0.05], 0.13, 0.05)(x, y, z), 0.12);
    d = smin(d, limb([0, -0.28, 0], [0.62, -0.42, 0.1], 0.11, 0.05)(Math.abs(x), y, z), 0.12);
    return smax(d, y + 0.0, 0.05);
  }, [-0.75, -0.65, -0.72], [0.75, 0.1, 0.72], 0.075, shadeBy(BONE, 0.72, 1.02, -0.5, 0));

  // Arches.
  const arch = (seed: number, w: number, h: number, t: number, a: string, b: string) => {
    const r = mulberry(seed), pts: V3[] = [], rad: number[] = [];
    for (let i = 0; i <= 8; i++) { const u = i / 8, an = Math.PI * (1 - u); pts.push([Math.cos(an) * w * (1 + (r() - 0.5) * 0.12), Math.sin(an) ** 0.75 * h - (i === 0 || i === 8 ? 5 : 0), (r() - 0.5) * 2.2]); rad.push(t * lerp(1.45, 0.72, Math.sin(an)) * (0.9 + r() * 0.3)); }
    let f = chain(pts, rad, 2.2);
    const spur = limb([w * 1.3, -4, 1.5], [w * 1.12, h * 0.55, -0.5], t * 1.5, t * 0.45), base = f;
    f = (x, y, z) => smin(base(x, y, z), spur(x, y, z), 1.8);
    return sculpt(rock(f, seed, 1, 1.3), [-w * 1.6, -4, -t * 2.6], [w * 1.75, h * 1.35, t * 2.6], 0.52, rockPaint(a, b, seed));
  };
  P.arch0 = arch(11, 10, 14, 2.5, "#b5665a", "#dd9b80");
  P.arch1 = arch(23, 15, 19, 3.1, "#a15d6a", "#d98f85");
  const stack = (seed: number, h: number, r0: number) => {
    // Beds of different hardness: each one is a slab with its own width, stacked slightly out of true.
    const r = mulberry(seed * 7 + 1), beds: { y: number; h: number; r: number; x: number; z: number; e: number }[] = [];
    let y0 = -5, ox = 0, oz = 0;
    while (y0 < h) {
      const u = sat(y0 / h), hh = (0.7 + r() * 1.5) * (r0 / 3.6), waist = 1.28 - 0.62 * smooth(0, 0.62, u) + 0.42 * smooth(0.72, 0.95, u), hard = r() < 0.4 ? 1.13 : 0.93 + r() * 0.1;
      ox += (r() - 0.5) * 0.45; oz += (r() - 0.5) * 0.45;
      beds.push({ y: y0 + hh, h: hh, r: r0 * waist * hard, x: ox * u, z: oz * u, e: 0.84 + r() * 0.3 });
      y0 += hh * 1.86;
    }
    const f: Sdf = (x, y, z) => {
      let d = 99;
      for (const b of beds) {
        if (Math.abs(y - b.y) > b.h + 3) continue;
        const rd = 0.34 * b.h, q = Math.hypot((x - b.x) * b.e, (z - b.z) / b.e) - b.r + rd, w = Math.abs(y - b.y) - b.h + rd;
        d = smin(d, Math.min(Math.max(q, w), 0) + Math.hypot(Math.max(q, 0), Math.max(w, 0)) - rd, 0.45);
      }
      return d > 2.5 ? d : d + noise3(x * 0.3 + seed, y * 0.12, z * 0.3) * 0.75 + noise3(x * 0.95, y * 0.5 + seed, z * 0.95) * 0.24;
    };
    return sculpt(f, [-r0 * 2.1, -4, -r0 * 2.1], [r0 * 2.1, h + r0 * 1.1, r0 * 2.1], 0.46, rockPaint("#b0605c", "#e6a888", seed));
  };
  P.stack0 = stack(5, 15, 3.4);
  P.stack1 = stack(8, 23, 4.6);

  // Lighthouse, origin at the sand line. Lamp room at y = 24.
  {
    const L: BufferGeometry[] = [];
    // The wall is two ribbons, one cream and one red, wound around each other. Mesh edges follow the paint, so it stays crisp.
    for (const [from, to, c] of [[0, 0.5, CORAL], [0.5, 1, CREAM]] as const) {
      const pos: number[] = [], nor: number[] = [], idx: number[] = [], H = 56, W = 22;
      for (let i = 0; i <= H; i++) for (let j = 0; j <= W; j++) {
        const y = lerp(-9, 21, i / H), a = (lerp(from, to, j / W) - y / 9.2) * Math.PI * 2, r = y < 0 ? 3.5 : lerp(3.5, 2.1, (y / 21) ** 0.8);
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r); nor.push(Math.cos(a), 0.07, Math.sin(a));
        if (i < H && j < W) { const k = i * (W + 1) + j; idx.push(k, k + W + 1, k + 1, k + 1, k + W + 1, k + W + 2); }
      }
      L.push(toGeometry({ pos, nor, idx }, (x, y, z, _n, o) => { const k = 0.86 + 0.16 * (noise3(x * 0.8, y * 0.35, z * 0.8) * 0.5 + 0.5); o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; }));
    }
    L.push(lathe([[2.0, 20.6], [3.0, 21.3], [3.15, 21.5], [3.15, 21.75], [1.9, 21.75]], 32, IRON));
    L.push(tint(new TorusGeometry(3.05, 0.05, 6, 36).rotateX(Math.PI / 2).translate(0, 22.7, 0), IRON));
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; L.push(tint(new CylinderGeometry(0.04, 0.04, 1, 5).translate(Math.cos(a) * 3.05, 22.2, Math.sin(a) * 3.05), IRON)); }
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; L.push(tint(new CylinderGeometry(0.07, 0.07, 3.1, 5).translate(Math.cos(a) * 1.6, 23.3, Math.sin(a) * 1.6), IRON)); }
    L.push(lathe([[1.2, 21.75], [1.35, 22.2], [0.7, 22.5]], 20, BRASS));
    // Door and windows.
    L.push(tint(new SphereGeometry(1, 14, 10).scale(0.8, 1.5, 0.35).translate(0, 1.6, 3.3), WOOD));
    for (const [y, a] of [[8, 0.4], [13, 2.2], [17, 4]]) L.push(tint(new SphereGeometry(1, 10, 8).scale(0.34, 0.6, 0.22).translate(0, 0, lerp(3.5, 2.1, (y / 21) ** 0.8)).rotateY(a).translate(0, y, 0), hex("#ffbf6e"), 0.5));
    P.tower = merge(L);
    P.roof = merge([lathe([[2.15, 24.7], [2.1, 24.95], [1.5, 25.7], [0.7, 26.5], [0.22, 27.1], [0.2, 27.6], [0.001, 27.9]], 32, VERD), lathe([[0.001, 24.72], [2.15, 24.7]], 32, IRON), tint(new SphereGeometry(0.28, 12, 8).translate(0, 27.7, 0), BRASS), tint(new CylinderGeometry(0.03, 0.03, 1.4, 5).translate(0, 28.5, 0), IRON)]);
  }

  // Hull: a wooden ship reduced to frames, a keel and a few stubborn planks. Bow toward -z, 24 m long.
  {
    const L: BufferGeometry[] = [], r = mulberry(77);
    const beam = (t: number) => 4.4 * Math.sqrt(Math.max(0.02, 1 - Math.abs(2 * t - 1) ** 2.4)), sheer = (t: number) => 5.2 + 2.6 * (2 * t - 1) ** 2;
    const at = (t: number, u: number): V3 => { const a = u * 1.42; return [Math.sin(a) * beam(t) * (1 + 0.1 * u), (1 - Math.cos(a)) * sheer(t) * 1.12, lerp(-12, 12, t)]; };
    const keel: V3[] = [], kr: number[] = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20; keel.push([0, -0.2 + 6.8 * sat((0.16 - t) / 0.16) ** 1.7 + 2.4 * sat((t - 0.88) / 0.12) ** 2, lerp(-13.4, 12.4, t)]); kr.push(0.36); }
    L.push(tube(keel, kr, 7, WOOD));
    for (let i = 1; i < 14; i++) for (const s of [-1, 1]) {
      const t = i / 14, cut = r() < 0.25 ? 0.55 + r() * 0.3 : 1, pts: V3[] = [], rr: number[] = [];
      for (let k = 0; k <= 9; k++) { const p = at(t, (k / 9) * cut); pts.push([p[0] * s, p[1], p[2]]); rr.push(lerp(0.24, 0.13, k / 9)); }
      L.push(tube(pts, rr, 6, shadeBy(WOOD, 0.75, 1.1, 0, 6)));
    }
    for (let j = 0; j < 9; j++) for (const s of [-1, 1]) {
      if (r() < 0.3) continue;
      const u = 0.16 + j * 0.1, a = r() * 0.35 + 0.05, b = a + 0.25 + r() * 0.45, pts: V3[] = [], rr: number[] = [];
      for (let k = 0; k <= 10; k++) { const p = at(Math.min(0.95, lerp(a, b, k / 10)), u); pts.push([p[0] * s * 1.03, p[1], p[2]]); rr.push(0.30); }
      L.push(tube(pts, rr, 6, r() < 0.5 ? WOOD2 : shadeBy(WOOD, 0.9, 1.1, 0, 6), 0.28));
    }
    P.hull = merge(L);
    const M: BufferGeometry[] = [tube([[0, -2, 0], [0.1, 6, 0], [0.5, 13, 0.3], [1.3, 19, 0.6]], [0.34, 0.3, 0.22, 0.1], 8, WOOD)];
    M.push(tube([[-4.6, 12.4, 0.2], [0.5, 12.9, 0.35], [5.2, 12.6, 0.4]], [0.08, 0.15, 0.07], 6, WOOD2), tube([[-3, 16.4, 0.4], [0.9, 16.7, 0.55], [4.2, 16.2, 0.6]], [0.06, 0.11, 0.05], 6, WOOD2));
    // Torn sail.
    const cloth = hex("#d8c3a4"), pos: number[] = [], idx: number[] = [], nor: number[] = [], C = 14, R = 9;
    for (let j = 0; j <= R; j++) for (let i = 0; i <= C; i++) {
      const u = i / C, v = j / R, hem = 1 - 0.5 * sat(noise3(u * 7, 3.3, 0) * 0.5 + 0.5) - 0.25 * Math.abs(u - 0.5);
      pos.push(lerp(-4.2, 4.8, u) * (1 - 0.1 * v), 12.4 - v * hem * 8.5, 0.3 + Math.sin(v * 2.6) * 1.5 + Math.sin(u * 9 + v * 3) * 0.16); nor.push(0, 0, 1);
      if (i < C && j < R) { const k = j * (C + 1) + i; idx.push(k, k + C + 1, k + 1, k + 1, k + C + 1, k + C + 2); }
    }
    const g = toGeometry({ pos, nor, idx }, cloth);
    g.computeVertexNormals();
    M.push(g);
    P.mast = merge(M);
  }

  // Buoy with a cage; the bell swings on its own.
  P.buoy = merge([
    lathe([[0.001, -2.2], [0.9, -1.8], [1.5, -0.4], [1.62, 0.4], [1.5, 1.0], [0.5, 1.35], [0.001, 1.4]], 24, (x, y, z, _n, o) => { const s = y > 0.0 && y < 0.62 ? CREAM : CORAL, k = 0.8 + 0.2 * noise3(x * 2, y * 2, z * 2); o.r = s[0] * k; o.g = s[1] * k; o.b = s[2] * k; }),
    ...[0, 1, 2, 3].map((i) => { const a = (i / 4) * Math.PI * 2 + 0.4, c = Math.cos(a), s = Math.sin(a); return tube([[c * 1.05, 1.1, s * 1.05], [c * 0.75, 3, s * 0.75], [c * 0.28, 4.7, s * 0.28]], [0.075, 0.065, 0.06], 6, IRON); }),
    tint(new TorusGeometry(0.86, 0.045, 6, 20).rotateX(Math.PI / 2).translate(0, 2.4, 0), IRON),
    tint(new SphereGeometry(0.32, 14, 10).translate(0, 4.95, 0), hex("#ff8f6b"), 0.9),
  ]);
  P.bell = lathe([[0.001, 0], [0.14, -0.02], [0.24, -0.2], [0.3, -0.55], [0.46, -0.86], [0.5, -0.95], [0.44, -0.95], [0.26, -0.6], [0.001, -0.3]].reverse(), 20, BRASS);

  // Nautilus, seven metres across, resting on its side in the sand.
  {
    const pts: V3[] = [], rad: number[] = [];
    for (let i = 0; i <= 110; i++) { const t = i / 110, a = t * Math.PI * 2 * 2.6, r = 0.12 + 3.1 * t ** 2.1; pts.push([Math.cos(a) * r, Math.sin(a) * r, Math.sin(a * 0.5) * 0.02]); rad.push(0.08 + 1.75 * t ** 1.9); }
    const A = hex("#f0dcc6"), B2 = hex("#b0586a");
    P.shell = tube(pts, rad, 18, (x, y, z, _n, o) => { const a = Math.atan2(y, x), r = Math.hypot(x, y), s = smooth(0.35, 0.6, Math.sin(a * 11 + r * 1.1) * 0.5 + 0.5) * smooth(0.7, 2, r), k = 0.86 + 0.14 * Math.sin(a * 34); o.r = lerp(A[0], B2[0], s) * k; o.g = lerp(A[1], B2[1], s) * k; o.b = lerp(A[2], B2[2], s) * k; }, 0.8);
  }
  const stone = (seed: number) => sculpt((x, y, z) => ellipsoid([0, 0, 0], [0.9, 0.55, 0.7])(x, y, z) + noise3(x * 1.3 + seed, y * 1.6, z * 1.3) * 0.2, [-1.3, -0.8, -1.1], [1.3, 0.9, 1.1], 0.16, rockPaint("#a8655f", "#dca084", seed));
  P.stone0 = stone(3); P.stone1 = stone(9);
  // Dry coral: branching fans.
  const tuft = (seed: number, col: string) => {
    const r = mulberry(seed), L: BufferGeometry[] = [], c = hex(col);
    const grow = (p: V3, a: number, b: number, l: number, w: number, d: number) => {
      const q: V3 = [p[0] + Math.sin(a) * l, p[1] + Math.cos(a) * l, p[2] + Math.sin(b) * l * 0.5];
      L.push(tube([p, [(p[0] + q[0]) / 2 + (r() - 0.5) * 0.05, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], q], [w, w * 0.85, w * 0.7], 5, shadeBy(c, 0.62, 1.15, 0, 1.3)));
      if (d > 0) for (let i = 0; i < 2 + (r() < 0.35 ? 1 : 0); i++) grow(q, a + (r() - 0.5) * 1.5, b + (r() - 0.5) * 1.4, l * (0.66 + r() * 0.2), w * 0.68, d - 1);
    };
    for (let i = 0; i < 3; i++) grow([(r() - 0.5) * 0.2, -0.15, (r() - 0.5) * 0.2], (i - 1) * 0.55 + (r() - 0.5) * 0.3, (r() - 0.5) * 1.6, 0.42, 0.055, 3);
    return merge(L);
  };
  P.tuft0 = tuft(4, "#d86f63"); P.tuft1 = tuft(31, "#e9b98f");
  // Kelp that learned to stand in air. Bulbs carry the light at night.
  const kelp = (seed: number, h: number, a: string, b: string) => {
    const r = mulberry(seed), L: BufferGeometry[] = [], A = hex(a), B2 = hex(b), G = hex("#7ff0d2");
    const stem: V3[] = [], rad: number[] = [], bend = (y: number): V3 => [Math.sin(y * 0.5 + seed) * 0.28 * (y / h), y, Math.cos(y * 0.43) * 0.2 * (y / h)];
    for (let i = 0; i <= 14; i++) { stem.push(bend(-0.6 + (h + 0.6) * (i / 14))); rad.push(lerp(0.085, 0.02, i / 14)); }
    L.push(tube(stem, rad, 5, shadeBy(A, 0.6, 1, 0, h)));
    const n = Math.round(h * 2.1);
    for (let i = 1; i < n; i++) {
      const y = (i / n) * h, p = bend(y), an = i * 2.4 + r() * 0.5, len = lerp(1.5, 0.7, y / h) * (0.75 + r() * 0.5), c = Math.cos(an), s = Math.sin(an), pts: V3[] = [];
      for (let k = 0; k <= 5; k++) { const t = k / 5; pts.push([p[0] + c * len * t * 0.8, p[1] + len * (0.55 * t - 0.75 * t * t), p[2] + s * len * t * 0.8]); }
      L.push(tube(pts, [0.03, 0.13, 0.17, 0.14, 0.08, 0.01], 4, (_x, yy, _z, _n, o) => { const k = sat((yy) / h) * 0.6 + 0.4 * r(); o.r = lerp(A[0], B2[0], k); o.g = lerp(A[1], B2[1], k); o.b = lerp(A[2], B2[2], k); }, 0.14));
      if (i % 3 === 0) L.push(tint(new SphereGeometry(0.1 + r() * 0.06, 8, 6).scale(1, 1.35, 1).translate(p[0] + c * 0.13, y + 0.1, p[2] + s * 0.13), G, 1));
    }
    return merge(L);
  };
  P.kelp0 = kelp(2, 7, "#3c6b5c", "#a9b86a"); P.kelp1 = kelp(6, 10.5, "#2f5f63", "#7fae82");
  P.anchor = merge([
    // Crown at the origin, shank up, arms in the xy plane.
    tube([[0, -0.2, 0], [0, 2.4, 0], [0, 5.6, 0]], [0.36, 0.27, 0.21], 10, RUST), tint(new TorusGeometry(0.62, 0.12, 8, 22).translate(0, 6.25, 0), RUST),
    tube([[0, 5.0, -2.0], [0, 5.0, 0], [0, 5.0, 2.0]], [0.12, 0.2, 0.12], 8, RUST), tint(new SphereGeometry(0.24, 10, 8).translate(0, 5, 2.05), RUST), tint(new SphereGeometry(0.24, 10, 8).translate(0, 5, -2.05), RUST),
    ...[-1, 1].flatMap((s) => {
      const arm: V3[] = [], rad: number[] = [];
      for (let i = 0; i <= 12; i++) { const t = i / 12, a = t * 1.12; arm.push([Math.sin(a) * 3.1 * s, 2.7 - Math.cos(a) * 3.0, 0]); rad.push(lerp(0.36, 0.17, t)); }
      const tip = tint(new SphereGeometry(1, 16, 10).scale(0.13, 1.15, 0.72).translate(0, -0.35, 0).rotateZ(-0.62 * s).translate(2.52 * s, 1.55, 0), RUST);
      return [tube(arm, rad, 10, RUST), tip];
    }),
  ]);

  // Marram: the first thing that grew once the water left. Each blade is one bent ribbon.
  const grass = (seed: number, n: number, h: number, a: string, b: string) => {
    const r = mulberry(seed), A = hex(a), B = hex(b), pos: number[] = [], nor: number[] = [], idx: number[] = [], tone: number[] = [];
    for (let i = 0; i < n; i++) {
      const an = r() * 6.28, d = Math.sqrt(r()) * 0.34, lean = 0.16 + r() * 0.5, len = h * (0.55 + r() * 0.55), w = 0.018 + r() * 0.014, c = Math.cos(an), s = Math.sin(an), fx = -s, fz = c, base = pos.length / 3, S = 4, k = 0.85 + r() * 0.3;
      for (let j = 0; j <= S; j++) {
        const t = j / S, out = d + lean * len * t * t, y = -0.08 + len * (t - 0.22 * t * t * lean * 1.6), ww = w * (1 - t ** 1.6);
        for (const e of [-1, 1]) { pos.push(c * out + fx * ww * e, y, s * out + fz * ww * e - 0.12 * t * t * len); nor.push(c * 0.5, 0.75, s * 0.5); tone.push(t, k); }
        if (j < S) { const q = base + j * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    }
    let v = 0;
    return toGeometry({ pos, nor, idx }, (_x, _y, _z, _n, o) => { const t = tone[v * 2], k = tone[v * 2 + 1] * (0.6 + 0.5 * t); v++; o.r = lerp(A[0], B[0], t) * k; o.g = lerp(A[1], B[1], t) * k; o.b = lerp(A[2], B[2], t) * k; });
  };
  P.grass0 = grass(12, 26, 0.95, "#7d7a52", "#e6cf95"); P.grass1 = grass(44, 20, 0.7, "#5f7a66", "#c9cf9a");

  // Sea fans the size of trees. Flat as a hand, turned across the wind, all lace at the rim.
  const fan = (seed: number, h: number, a: string, b: string) => {
    const r = mulberry(seed), L: BufferGeometry[] = [], A = hex(a), B = hex(b);
    const paint: Paint = (x, y, _z, _n, o) => { const t = sat(Math.hypot(x, y) / (h * 1.02)), k = 0.72 + 0.4 * t; o.r = lerp(A[0], B[0], t) * k; o.g = lerp(A[1], B[1], t) * k; o.b = lerp(A[2], B[2], t) * k; };
    const grow = (x: number, y: number, z: number, an: number, l: number, w: number, d: number) => {
      const bend = (r() - 0.5) * 0.35, mx = x + Math.sin(an + bend) * l * 0.5, my = y + Math.cos(an + bend) * l * 0.5, ex = x + Math.sin(an) * l, ey = y + Math.cos(an) * l, ez = z + (r() - 0.5) * 0.14 * l;
      L.push(tube([[x, y, z], [mx, my, (z + ez) / 2], [ex, ey, ez]], [w, w * 0.86, w * 0.74], d > 3 ? 7 : d > 1 ? 5 : 3, paint));
      if (d === 0) return;
      // Side twigs all the way up make the lace; the fork at the end keeps the outline round.
      const twigs = d > 3 ? 0 : 3;
      for (let i = 0; i < twigs; i++) { const t = 0.22 + 0.28 * i + r() * 0.12, s = i % 2 ? 1 : -1; grow(lerp(x, ex, t), lerp(y, ey, t), lerp(z, ez, t), an + s * (0.6 + r() * 0.35), l * 0.5, w * 0.42, Math.max(0, d - 2)); }
      const spread = 0.30 + r() * 0.16;
      grow(ex, ey, ez, an - spread, l * (0.74 + r() * 0.12), w * 0.68, d - 1);
      grow(ex, ey, ez, an + spread, l * (0.74 + r() * 0.12), w * 0.68, d - 1);
      if (d > 3 && r() < 0.7) grow(ex, ey, ez, an + (r() - 0.5) * 0.2, l * 0.8, w * 0.6, d - 1);
    };
    grow(0, -1.2, 0, (r() - 0.5) * 0.12, h * 0.27 + 0.6, h * 0.034, 5);
    return merge(L);
  };
  P.fan0 = fan(3, 7.5, "#96244c", "#ff8f63"); P.fan1 = fan(18, 9.5, "#6a3a86", "#f08fb4");

  // A blade of rock standing where the shelf used to drop away. Seen from a kilometre off.
  {
    const spine = chain([[0, -10, 3], [0, 10, 1], [0, 27, 5], [0, 41, 12], [0, 48, 17]], [17, 13.5, 8.5, 4.2, 1.2], 5), foot = chain([[0, -8, -16], [0, 3, -9]], [9, 5], 3);
    P.fin = sculpt(rock((x, y, z) => smin(spine(x * 2.5, y, z), foot(x * 1.7, y, z), 4) * 0.55, 61, 0.95, 0.9), [-10, -7, -27], [10, 51, 22], 1.15, rockPaint("#7e4658", "#cf8574", 61));
  }

  // Fishermen's houses, plastered and round-shouldered, doors under the sand. Someone still keeps the lamps.
  const house = (seed: number, w: number, d: number, h: number, wall: string, tile: string) => {
    const WALL = hex(wall), TILE = hex(tile), pitch = 0.82, eave = h, box: Sdf = (x, y, z) => { const qx = Math.abs(x) - w + 0.22, qy = Math.abs(y - h / 2 + 1) - h / 2 - 1 + 0.22, qz = Math.abs(z) - d + 0.22; return Math.min(Math.max(qx, qy, qz), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) - 0.22; };
    const gable: Sdf = (x, y, z) => Math.max((Math.abs(x) * pitch + (y - eave) - w * pitch) * 0.77, Math.abs(z) - d + 0.05, eave - 0.3 - y);
    const L = [sculpt((x, y, z) => smin(box(x, y, z), gable(x, y, z), 0.12) + noise3(x * 0.9 + seed, y * 0.9, z * 0.9) * 0.05, [-w - 0.4, -1.6, -d - 0.4], [w + 0.4, h + w * pitch + 0.3, d + 0.4], 0.24, (x, y, z, _n, o) => { const k = 0.82 + 0.2 * (noise3(x * 0.7 + seed, y * 0.45, z * 0.7) * 0.5 + 0.5), damp = 0.75 + 0.25 * smooth(-0.5, 1.6, y + noise3(x, 0, z) * 0.6); o.r = WALL[0] * k * damp; o.g = WALL[1] * k * damp; o.b = WALL[2] * k * damp; })];
    // Slates in courses, each lapped over the one below, a few slipped.
    const r = mulberry(seed * 13), slope = Math.atan(pitch), run = (w + 0.42) / Math.cos(slope), rows = Math.round(run / 0.42);
    for (const side of [-1, 1]) for (let i = 0; i < rows; i++) for (let k = 0, z = -d - 0.32; z < d + 0.3; k++) {
      const wide = 0.42 + r() * 0.24, t = (i + 0.5) / rows, x = (w + 0.42) * (1 - t), y = h + w * pitch - x * pitch + 0.12 + r() * 0.015, zz = z + wide / 2 + (r() - 0.5) * 0.03, tone = 0.72 + r() * 0.42, slip = r() < 0.05 ? 0.16 : 0;
      z += wide;
      L.push(tint(new BoxGeometry(run / rows * 1.4, 0.065, wide - 0.025).rotateZ(side * -(slope - 0.085)).translate(side * (x + slip), y - slip * pitch, zz), [TILE[0] * tone, TILE[1] * tone, TILE[2] * tone]));
    }
    L.push(tint(new CylinderGeometry(0.15, 0.15, d * 2 + 0.7, 8).rotateX(Math.PI / 2).translate(0, h + w * pitch + 0.12, 0), [TILE[0] * 0.7, TILE[1] * 0.7, TILE[2] * 0.7]));
    L.push(sculpt((x, y, z) => Math.max(Math.abs(x) - 0.26 - (y > 0.72 && y < 0.98 ? 0.09 : 0), Math.abs(z) - 0.32 - (y > 0.72 && y < 0.98 ? 0.09 : 0), Math.abs(y) - 1.1) - 0.05 + noise3(x * 2, y * 2, z * 2) * 0.03, [-0.6, -1.4, -0.6], [0.6, 1.4, 0.6], 0.11, WALL).translate(w * 0.45, h + w * pitch * 0.75, d * 0.4));
    const pane = (x: number, y: number, z: number, side: boolean, s = 1) => {
      const g = tint(new SphereGeometry(1, 16, 10).scale(side ? 0.12 : 0.36 * s, 0.44 * s, side ? 0.36 * s : 0.12), hex("#ffbf6e"), 0.62), f = tint(new TorusGeometry(0.43 * s, 0.09, 6, 18).scale(0.9, 1.08, 1).rotateY(side ? Math.PI / 2 : 0), WOOD);
      L.push(g.translate(x, y, z), f.translate(x, y, z));
    };
    pane(0, h * 0.62, -d, false); pane(w * 0.55, h * 0.62, -d, false, 0.8); pane(0, h + w * pitch * 0.42, d, false, 0.8); pane(-w, h * 0.62, d * 0.35, true); pane(w, h * 0.62, -d * 0.3, true); pane(-w, h * 0.62, -d * 0.45, true, 0.8);
    return merge(L);
  };
  P.house0 = house(4, 2.5, 3.4, 3.1, "#e9d9c4", "#3f7c78"); P.house1 = house(17, 2.1, 2.7, 4.6, "#d9b7a4", "#6b4a63");

  // A diver's helmet, for a diver nobody has ever been tall enough to be.
  {
    const C = hex("#b07a45"), D = hex("#4f9a8b"), patina: Paint = (x, y, z, n, o) => { const t = sat(0.42 + noise3(x * 0.32, y * 0.42, z * 0.32) * 0.9 - 0.25 * n), k = 0.86 + 0.22 * noise3(x * 1.4, y * 1.4, z * 1.4); o.r = lerp(C[0], D[0], t) * k; o.g = lerp(C[1], D[1], t) * k; o.b = lerp(C[2], D[2], t) * k; };
    const pts: number[][] = [[0.001, 7.2]];
    for (let i = 1; i <= 22; i++) { const a = (i / 22) * 2.35; pts.push([Math.sin(a) * 6.6, Math.cos(a) * 7.2]); }
    pts.push([5.2, -5.6], [6.9, -6.1], [7.4, -6.5], [7.4, -7.2], [5.6, -7.4]);
    const L = [lathe(pts.reverse(), 56, patina)];
    const port = (yaw: number, up: number, s: number) => {
      const put = (g: BufferGeometry) => g.scale(s, s, s).translate(0, 0, 6.35).rotateX(-up).rotateY(yaw);
      L.push(put(tint(new TorusGeometry(2.25, 0.42, 12, 40), patina)), put(tint(new TorusGeometry(1.85, 0.2, 8, 36).translate(0, 0, 0.25), patina)), put(tint(new SphereGeometry(1.85, 28, 14).scale(1, 1, 0.24), hex("#ffb765"), 0.34)));
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; L.push(put(tint(new SphereGeometry(0.2, 8, 6).translate(Math.cos(a) * 2.27, Math.sin(a) * 2.27, 0.4), patina))); }
      for (const x of [-0.65, 0.65]) L.push(put(tint(new CylinderGeometry(0.1, 0.1, 3.5, 6).translate(x, 0, 0.62), patina)), put(tint(new CylinderGeometry(0.1, 0.1, 3.5, 6).rotateZ(Math.PI / 2).translate(0, x, 0.62), patina)));
    };
    port(Math.PI, 0.05, 1); port(Math.PI / 2, 0.02, 0.72); port(-Math.PI / 2, 0.02, 0.72); port(Math.PI, 0.95, 0.6);
    L.push(tint(new CylinderGeometry(0.7, 0.9, 1.4, 20).translate(0, 7.5, 0), patina), tint(new TorusGeometry(0.8, 0.22, 8, 24).rotateX(Math.PI / 2).translate(0, 8.2, 0), patina));
    P.helmet = merge(L);
  }

  P.pole = tube([[0, -1, 0], [0.03, 1.6, 0], [0.1, 4.3, 0.02]], [0.075, 0.06, 0.035], 7, shadeBy(WOOD2, 0.75, 1.1, 0, 4));
  {
    const pos: number[] = [], nor: number[] = [], idx: number[] = [], N = 16, R = hex("#e4573f"), W = CREAM;
    for (let i = 0; i <= N; i++) { const t = i / N, x = t * 2.7, w = 0.36 * (1 - t * 0.72) - (t > 0.99 ? 0.05 : 0); for (const e of [-1, 0, 1]) { pos.push(x - (e === 0 ? t ** 8 * 0.5 : 0), e * w, 0); nor.push(0, 0, 1); } if (i < N) for (const o of [0, 1]) { const q = i * 3 + o; idx.push(q, q + 3, q + 1, q + 1, q + 3, q + 4); } }
    P.flag = toGeometry({ pos, nor, idx }, (x, _y, _z, _n, o) => { const c = x > 1.7 && x < 2.15 ? W : R; o.r = c[0]; o.g = c[1]; o.b = c[2]; o.glow = 0.04; });
  }
  // Driftwood, silver and forked.
  {
    const G = hex("#a79487"), g = sculpt(((): Sdf => { const a = chain([[-1.9, 0.05, 0.1], [-0.6, 0.22, -0.1], [0.7, 0.18, 0.12], [2.0, 0.5, -0.1]], [0.26, 0.22, 0.17, 0.07], 0.12), b = chain([[0.3, 0.2, 0], [0.9, 0.62, 0.42], [1.2, 1.15, 0.6]], [0.13, 0.09, 0.04], 0.08), c = limb([-0.9, 0.2, 0], [-1.5, 0.75, -0.42], 0.11, 0.04); return (x, y, z) => smin(smin(a(x, y, z), b(x, y, z), 0.12), c(x, y, z), 0.12) + noise3(x * 1.2, y * 7, z * 7) * 0.025; })(), [-2.3, -0.4, -0.8], [2.3, 1.4, 0.9], 0.085, (x, y, z, n, o) => { const k = 0.78 + 0.18 * noise3(x * 1.2, y * 9, z * 9) + 0.12 * n; o.r = G[0] * k; o.g = G[1] * k; o.b = G[2] * k; });
    P.log = g;
  }
  return P;
};
