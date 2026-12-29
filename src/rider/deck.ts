/** Turns a board's outline and paint into something you can stand on. Nose points to -Z, metres, deck near y = 0.05. */
import { BufferAttribute, type BufferGeometry, CylinderGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SphereGeometry, TorusGeometry, UnsignedByteType } from "three";
import { lerp, sat, smooth } from "../core/math.ts";
import { hex, merge, noise3, tint, toGeometry, tube, type V3 } from "../gfx/sdf.ts";
import type { BoardDef, Deck, Paint, Shape } from "./boards.ts";

type RGB = [number, number, number];
const mix3 = (a: RGB, b: RGB, k: number): RGB => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const times = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const dash = (v: number, a: number, b: number, soft: number) => smooth(a - soft, a + soft, v) * (1 - smooth(b - soft, b + soft, v));

/** Half width at `t`, 0 nose to 1 tail. */
export const halfWidth = (s: Shape, t: number) => {
  const front = t < s.wide, e = front ? (s.wide - t) / s.wide : (t - s.wide) / (1 - s.wide), n = front ? s.nose : s.tail;
  const round = n < 2 ? 0.5 + (2 - n) * 0.5 : 0.5; // below 2 the end comes to a point
  return (s.width / 2) * Math.max(0.012, 1 - e ** n) ** round * (1 - s.waist * Math.exp(-(((t - 0.5) / 0.2) ** 2)));
};
export const rocker = (s: Shape, t: number) => s.noseUp * sat((0.27 - t) / 0.27) ** 2.1 + s.tailUp * sat((t - 0.8) / 0.2) ** 2;
/** Board z for `t` along and `u` -1..1 across; a swallow tail is notched in the middle. */
export const along = (s: Shape, t: number, u: number) => (t - 0.5) * s.length - s.notch * sat((t - 0.72) / 0.28) ** 1.6 * (1 - Math.abs(u)) ** 1.3;

/** Colour of the top at (t along, u across). */
const DECKS: Record<Deck, (t: number, u: number, base: RGB, mark: RGB, light: RGB, s: Shape) => RGB> = {
  planks: (t, u, base, mark) => {
    const k = Math.floor((u + 1) * 2), f = (u + 1) * 2 - k, seam = Math.min(f, 1 - f);
    const grain = noise3(u * 9 + k * 7, t * 3.2 + k, 1) * 0.16 + noise3(u * 40, t * 6, k) * 0.07;
    let c = times(base, 0.92 + grain + ((k * 37) % 5) * 0.035);
    if (dash(t, 0.17, 0.215, 0.003) + dash(t, 0.79, 0.835, 0.003) > 0.5) c = times(mark, 0.95 + noise3(u * 14, t * 60, 4) * 0.12);
    return times(c, 0.45 + 0.55 * smooth(0.0, 0.07, seam));
  },
  stringer: (t, u, base, mark) => {
    const a = Math.abs(u), grain = noise3(u * 16, t * 2.2, 3) * 0.14 + noise3(u * 60, t * 5, 2) * 0.05;
    const inlay = dash(a, -0.05, 0.05, 0.012) + dash(a, 0.3, 0.345, 0.012);
    let c = mix3(times(base, 0.95 + grain), times(mark, 0.96 + grain * 0.4), sat(inlay));
    const cap = smooth(0.135, 0.13, t + a * a * 0.02) + smooth(0.915, 0.92, t);
    c = mix3(c, times(mark, 0.98), sat(cap));
    return mix3(c, times(base, 0.5), dash(t + a * a * 0.02, 0.134, 0.142, 0.002) + dash(t, 0.908, 0.916, 0.002));
  },
  bands: (t, u, base, mark) => {
    const d = t + u * 0.055;
    let c = d < 0.5 ? base : mix3(base, mark, 0.0);
    for (let i = 0; i < 5; i++) if (dash(d, 0.40 + i * 0.045, 0.40 + i * 0.045 + 0.034 - i * 0.006, 0.003) > 0.5) c = mark;
    if (d > 0.65) c = mark;
    if (d > 0.70) for (let i = 0; i < 3; i++) if (dash(d, 0.74 + i * 0.05, 0.755 + i * 0.05, 0.003) > 0.5) c = base;
    return times(c, 1 + noise3(u * 3, t * 5, 1) * 0.04);
  },
  arrow: (t, u, base, mark) => {
    const a = Math.abs(u), long = 1 - sat((t - 0.05) / 0.9);
    let c = base;
    if (a < 0.34 * (1 - long) ** 0.9 && t < 0.93) c = mark;
    if (a < 0.34 * (1 - long) ** 0.9 - 0.12) c = base;
    if (dash(a, 0.74, 0.82, 0.02) > 0.5 && t > 0.2) c = mark;
    if (t < 0.115) c = mark;
    return times(c, 1 + 0.05 * Math.sin(t * 6));
  },
  tread: (t, u, base, mark) => {
    const a = Math.abs(u), rib = Math.sin(t * 150) > 0.1 ? 1 : 0.72, pad = dash(t, 0.2, 0.42, 0.004) + dash(t, 0.58, 0.8, 0.004);
    let c = times(base, 0.94 + noise3(u * 6, t * 9, 5) * 0.12);
    if (pad > 0.5 && a < 0.74) c = times([0.035, 0.035, 0.045], rib + 0.25);
    if (a > 0.82) c = mark;
    if (dash(t, 0.485, 0.515, 0.004) > 0.5 && a < 0.74) c = mark;
    return c;
  },
  ray: (t, u, base, mark) => {
    const a = Math.abs(u), wing = smooth(0.45, 1.05, a + 0.35 * Math.abs(t - 0.36));
    let c = mix3(base, times(base, 1.6), wing * 0.55);
    // Pale spots in rows, and two eyes.
    const gx = a * 5.2, gz = t * 17 + (Math.floor(gx) % 2) * 0.5, fx = gx - Math.floor(gx) - 0.5, fz = gz - Math.floor(gz) - 0.5;
    const r = Math.hypot(fx, fz), big = 0.18 + 0.12 * noise3(Math.floor(gx), Math.floor(gz), 8);
    if (r < big && t > 0.26 && t < 0.9 && a > 0.12) c = mark;
    if (a < 0.05 && t > 0.2) c = mix3(c, mark, 0.75);
    if (Math.hypot((a - 0.5) * 0.25, t - 0.13) < 0.022) c = [0.01, 0.01, 0.015];
    else if (Math.hypot((a - 0.5) * 0.25, t - 0.13) < 0.034) c = mark;
    return c;
  },
  glass: (t, u, base, mark) => {
    const swirl = noise3(u * 1.6 + t * 2, t * 4.5, 2) * 0.5 + 0.5, bubble = noise3(u * 22, t * 46, 5) > 0.72 ? 0.5 : 0;
    return mix3(base, mark, sat(smooth(0.55, 0.95, swirl) * 0.55 + smooth(0.78, 1, Math.abs(u)) * 0.6 + bubble));
  },
};

export interface Deckwork { slab: BufferGeometry; fittings: BufferGeometry; art: DataTexture }
const cache = new Map<string, Deckwork>();
export const buildDeck = (b: BoardDef, p: Paint): Deckwork => {
  const key = `${b.id}.${p.name}`, hit = cache.get(key);
  if (hit) return hit;
  const s = b.shape, base = hex(p.base), mark = hex(p.mark), light = hex(p.wake), N = 54, S = 30, deck = DECKS[b.deck];

  // The top is painted into a small texture so every edge stays crisp. Stored as square roots to keep the darks.
  const W = 96, H = 384, px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, bl = 0;
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.75]]) { const c = deck((y + oy) / H, ((x + ox) / W) * 2 - 1, base, mark, light, s); r += c[0]; g += c[1]; bl += c[2]; }
    px.set([255 * Math.sqrt(sat(r / 2)), 255 * Math.sqrt(sat(g / 2)), 255 * Math.sqrt(sat(bl / 2)), 255], (y * W + x) * 4);
  }
  const art = new DataTexture(px, W, H, RGBAFormat, UnsignedByteType);
  art.minFilter = LinearMipmapLinearFilter; art.magFilter = LinearFilter; art.generateMipmaps = true; art.anisotropy = 8; art.needsUpdate = true;

  const pos: number[] = [], nor: number[] = [], idx: number[] = [], uv: [number, number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const q = i / N, t = q < 0.5 ? 0.5 * (2 * q) ** 1.25 : 1 - 0.5 * (2 - 2 * q) ** 1.25; // more rows at the ends, where the shape is
    const w = halfWidth(s, t), y = rocker(s, t), th = (s.thick / 2) * (0.55 + 0.45 * smooth(0, 0.12, Math.min(t, 1 - t)));
    for (let j = 0; j < S; j++) {
      const a = (j / S) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), top = Math.sign(sn) * Math.abs(sn) ** 0.45;
      pos.push(c * w, y + s.thick / 2 + 0.004 + top * th - (sn > 0 ? 0.006 * (1 - c * c) : 0), along(s, t, c));
      nor.push(c * 0.6, top, 0);
      uv.push([t, c, sn]);
      if (i < N) { const k = i * S + j, k2 = i * S + ((j + 1) % S); idx.push(k, k2, k + S, k2, k2 + S, k + S); }
    }
  }
  let v = 0;
  const rail = b.deck === "arrow" ? [0.03, 0.03, 0.04] as RGB : b.deck === "tread" ? mark : b.deck === "glass" ? mark : times(base, 0.6);
  const slab = toGeometry({ pos, nor, idx }, (_x, _y, _z, _n, o) => {
    const [, u, sn] = uv[v++], c = sn < -0.2 ? (Math.abs(u) < 0.12 ? light : times(mix3(base, light, 0.65), 0.75)) : rail;
    o.r = c[0]; o.g = c[1]; o.b = c[2];
    // The underside carries a little of the light that ends up in the trail.
    o.glow = sn < -0.2 ? 0.3 : b.deck === "glass" ? 0.16 + 0.2 * smooth(0.7, 1, Math.abs(u)) : 0;
  });
  // The last number says how much of the paint shows: all of it on top, none below.
  slab.setAttribute("aArt", new BufferAttribute(new Float32Array(uv.flatMap(([t, c, sn]) => [c * 0.5 + 0.5, t, sn > 0.19 ? 1 : 0])), 3));
  slab.computeVertexNormals();

  const L: BufferGeometry[] = [], dark: RGB = [0.03, 0.03, 0.04], h = s.length / 2, top = s.thick + 0.004;
  // Bindings: a plate and two straps for each foot.
  for (const [z, r] of [[-0.3, 0.32], [0.3, 0.06]] as const) {
    L.push(tint(new CylinderGeometry(0.115, 0.12, 0.014, 20).scale(1, 1, 0.62).rotateY(r).translate(-0.01, top + 0.005, z), dark));
    for (const d of [-0.045, 0.05]) L.push(tint(new TorusGeometry(0.093, 0.012, 6, 18, Math.PI).scale(1, 1.2, 2.2).translate(0, 0, d).rotateY(Math.PI / 2 + r).translate(-0.01, top, z), mark));
  }
  if (b.deck === "tread") {
    // Steel runners along both edges, bolted down.
    for (const side of [-1, 1]) {
      const pts: V3[] = [], rr: number[] = [];
      for (let i = 0; i <= 26; i++) { const t = lerp(0.04, 0.97, i / 26); pts.push([side * (halfWidth(s, t) + 0.006), rocker(s, t) + 0.012, along(s, t, side)]); rr.push(0.016); }
      L.push(tube(pts, rr, 6, [0.42, 0.43, 0.46]));
      for (const t of [0.16, 0.5, 0.84]) L.push(tint(new SphereGeometry(0.014, 8, 6).translate(side * (halfWidth(s, t) - 0.03), rocker(s, t) + top, along(s, t, side)), [0.5, 0.5, 0.52]));
    }
    L.push(tint(new TorusGeometry(0.05, 0.01, 6, 16).rotateY(Math.PI / 2).translate(0, s.noseUp + 0.05, -h + 0.05), mark));
  }
  if (b.deck === "ray") {
    // Horns at the nose and a whip of a tail.
    for (const side of [-1, 1]) L.push(tube([[side * 0.09, s.noseUp * 0.75, -h + 0.13], [side * 0.12, s.noseUp + 0.03, -h - 0.02], [side * 0.075, s.noseUp + 0.075, -h - 0.10]], [0.034, 0.028, 0.009], 8, times(base, 1.25), 0.6));
    L.push(tube([[0, 0.03, h - 0.3], [0, 0.05, h - 0.06], [0.015, 0.13, h + 0.24], [-0.01, 0.17, h + 0.42]], [0.024, 0.018, 0.01, 0.003], 7, times(base, 0.9)));
  }
  if (b.deck === "arrow") {
    L.push(tube([[0, s.noseUp * 0.72, -h + 0.08], [0, s.noseUp + 0.01, -h - 0.10], [0, s.noseUp + 0.05, -h - 0.25]], [0.024, 0.014, 0.003], 8, mark));
    L.push(tube([[0, 0.02, h - 0.2], [0, 0.13, h - 0.03], [0, 0.17, h + 0.03]], [0.05, 0.03, 0.006], 6, mark, 0.2));
  }
  if (b.deck === "stringer") for (const z of [h - 0.26]) L.push(tube([[0, 0.02, z - 0.08], [0, 0.10, z + 0.06], [0, 0.12, z + 0.11]], [0.045, 0.026, 0.006], 6, mark, 0.22));
  if (b.deck === "planks") {
    const rope: V3[] = [], rr: number[] = [];
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI; rope.push([Math.cos(a) * 0.075, s.noseUp * 0.62 + Math.sin(a) * 0.085 + 0.03, -h + 0.13 - Math.sin(a) * 0.05]); rr.push(0.011); }
    L.push(tube(rope, rr, 6, hex("#cdb48c")));
  }
  const out: Deckwork = { slab, fittings: merge(L), art };
  cache.set(key, out);
  return out;
};
