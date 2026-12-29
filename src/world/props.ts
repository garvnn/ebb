/** Everything the sea left behind, sculpted at load. No downloaded assets. */
import { type BufferGeometry, CylinderGeometry, LatheGeometry, SphereGeometry, TorusGeometry, Vector2 } from "three";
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
  | "rib" | "skull" | "vertebra" | "arch0" | "arch1" | "stack0" | "stack1" | "tower" | "roof" | "hull" | "mast" | "buoy" | "bell" | "shell" | "stone0" | "stone1" | "tuft0" | "tuft1" | "kelp0" | "kelp1" | "anchor";

/** Share of triangles kept at middle and far distance. */
const LOD: Partial<Record<PropKey, readonly number[]>> = {
  rib: [0.5, 0.25], skull: [0.25, 0.06], vertebra: [0.22, 0.06], arch0: [0.22, 0.05], arch1: [0.22, 0.05], stack0: [0.22, 0.05], stack1: [0.22, 0.05], tower: [0.45, 0.14], roof: [0.5, 0.2], hull: [0.45, 0.16], mast: [0.5, 0.2],
  buoy: [0.4, 0.15], shell: [0.4, 0.12], stone0: [0.3, 0.08], stone1: [0.3, 0.08], tuft0: [0.4, 0.12], tuft1: [0.4, 0.12], kelp0: [0.5, 0.25], kelp1: [0.5, 0.25], anchor: [0.4, 0.15],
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
  return P;
};
