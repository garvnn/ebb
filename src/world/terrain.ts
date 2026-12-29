/**
 * The dune field.
 *
 * One height function, written twice: here for the CPU (physics, placement, trails) and in
 * terrainGLSL.ts for the GPU (mesh displacement, shadow bake). Both read the same gradient table and the
 * same constants, so what you see is what you ride. `tests/browser/parity.mjs` reads the GPU result back
 * and checks that the two agree.
 *
 * Space: x is lateral, s = -z is distance downhill. The whole world tilts down along s by GRADE, and the
 * wind blows the same way. Every dune is a wave with a long windward climb and a steep lee face,
 * so riding with the wind means climbing gently and dropping hard.
 */
import { mulberry, TAU } from "../core/math.ts";

export const GRADE = 0.165;
export const TABLE = 256;

/** Lattice noise layers: [cells per metre in x, cells per metre in s, table offset x, table offset y]. */
export const LAYERS = [
  [1 / 2600, 1 / 2100, 11, 7], // 0 biome A: size of the swell
  [1 / 1900, 1 / 2700, 97, 53], // 1 biome B: + channels, - pans
  [1 / 640, 1 / 1150, 31, 171], // 2 mega warp
  [1 / 820, 1 / 610, 143, 19], // 3 mega amplitude
  [1 / 215, 1 / 340, 67, 201], // 4 medium warp
  [1 / 250, 1 / 185, 181, 89], // 5 medium amplitude
  [1 / 66, 1 / 96, 5, 131], // 6 chop warp
  [1 / 150, 1 / 120, 219, 37], // 7 chop amplitude
  [1 / 880, 1 / 700, 73, 149], // 8 channel warp
  [1 / 1500, 1 / 1250, 157, 233], // 9 broad relief
  [1 / 470, 1 / 620, 41, 113], // 10 ridge warp
  [1 / 520, 1 / 780, 197, 61], // 11 ridge amplitude
] as const;

/** Wave trains: phase = x*kx + s*ks + warp (in turns). */
export const WAVES = [
  [0, 1 / 430], // mega dunes
  [0.0016, 1 / 131], // medium dunes
  [0.0065, 1 / 43], // chop
  [1 / 270, 0], // channels running downhill
  [1 / 230, 1 / 610], // ridges: long knife edges that lead away downhill
] as const;

export const SHAPE = {
  megaAmp: 34, megaSkew: 0.5, megaWarp: 0.62,
  medAmp: 11, medSkew: 0.56, medWarp: 0.6,
  chopAmp: 1.5, chopSkew: 0.35, chopWarp: 0.5,
  ridgeAmp: 9, ridgeSkew: 0.42, ridgeWarp: 0.5, ridgeKnife: 0.8,
  // How much each train swells and sinks along its length. This is what gives a skyline peaks and saddles.
  megaMean: 0.72, megaVary: 0.6, medMean: 0.6, medVary: 0.72,
  chanAmp: 17, chanSkew: 0.0, chanWarp: 0.85,
  relief: 26,
  edge: 0.17, megaKnife: 0.55, medKnife: 0.6, chopKnife: 0.25, chanKnife: 0.2,
} as const;

export interface TerrainSample {
  /** World height. */
  y: number;
  /** Slope along world x and z. */
  dx: number;
  dz: number;
  /** Height above the tilted base plane. */
  h: number;
  /** Biome fields in roughly -1..1. */
  a: number;
  b: number;
}

export const newSample = (): TerrainSample => ({ y: 0, dx: 0, dz: 0, h: 0, a: 0, b: 0 });

export class Terrain {
  readonly table: Float32Array;
  readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    const r = mulberry(seed ^ 0x5eaf00d);
    this.table = new Float32Array(TABLE * TABLE * 2);
    for (let i = 0; i < TABLE * TABLE; i++) {
      const a = r() * TAU;
      this.table[i * 2] = Math.cos(a);
      this.table[i * 2 + 1] = Math.sin(a);
    }
  }

  // Noise result registers: value, d/dx, d/ds. Avoids allocating in the hot path.
  private v = 0;
  private vx = 0;
  private vs = 0;

  private noise(layer: number, x: number, s: number) {
    const L = LAYERS[layer];
    const px = x * L[0], py = s * L[1];
    const ix = Math.floor(px), iy = Math.floor(py);
    const fx = px - ix, fy = py - iy;
    const t = this.table, M = TABLE - 1;
    const x0 = (ix + L[2]) & M, x1 = (x0 + 1) & M;
    const y0 = ((iy + L[3]) & M) * TABLE, y1 = (((iy + L[3]) & M) + 1 & M) * TABLE;
    const a = (y0 + x0) * 2, b = (y0 + x1) * 2, c = (y1 + x0) * 2, d = (y1 + x1) * 2;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const dux = 30 * fx * fx * (fx * (fx - 2) + 1), duy = 30 * fy * fy * (fy * (fy - 2) + 1);
    const va = t[a] * fx + t[a + 1] * fy;
    const vb = t[b] * (fx - 1) + t[b + 1] * fy;
    const vc = t[c] * fx + t[c + 1] * (fy - 1);
    const vd = t[d] * (fx - 1) + t[d + 1] * (fy - 1);
    const k = va - vb - vc + vd, uxy = ux * uy;
    this.v = 1.5 * (va + ux * (vb - va) + uy * (vc - va) + uxy * k);
    this.vx = 1.5 * L[0] * (t[a] + ux * (t[b] - t[a]) + uy * (t[c] - t[a]) + uxy * (t[a] - t[b] - t[c] + t[d]) + dux * (uy * k + vb - va));
    this.vs = 1.5 * L[1] * (t[a + 1] + ux * (t[b + 1] - t[a + 1]) + uy * (t[c + 1] - t[a + 1]) + uxy * (t[a + 1] - t[b + 1] - t[c + 1] + t[d + 1]) + duy * (ux * k + vc - va));
  }

  // Wave profile registers.
  private w = 0;
  private wx = 0;
  private ws = 0;

  /** Asymmetric wave with narrow crests and wide troughs, 0..1. Uses the noise registers as its warp. */
  private wave(i: number, x: number, s: number, warp: number, skew: number, knife: number) {
    const W = WAVES[i];
    const th = TAU * (x * W[0] + s * W[1] + warp * this.v);
    const tx = TAU * (W[0] + warp * this.vx), ts = TAU * (W[1] + warp * this.vs);
    const inner = th - skew * Math.sin(th), di = 1 - skew * Math.cos(th);
    const q = 0.5 + 0.5 * Math.sin(inner), dq = 0.5 * Math.cos(inner) * di;
    // Blend a soft swell with a ridge that comes to an edge. The edge catches light and throws riders.
    const r = Math.sqrt(1 - q + SHAPE.edge * SHAPE.edge);
    const y = (1 - knife) * q * (0.18 + 0.82 * q) + knife * (1 - r), dy = ((1 - knife) * (0.18 + 1.64 * q) + (knife * 0.5) / r) * dq;
    this.w = y;
    this.wx = dy * tx;
    this.ws = dy * ts;
  }

  sample(x: number, z: number, o: TerrainSample): TerrainSample {
    const s = -z;
    this.noise(0, x, s);
    const a = this.v, ax = this.vx, as = this.vs;
    this.noise(1, x, s);
    const b = this.v, bx = this.vx, bs = this.vs;

    // Biome weights.
    let t = Math.min(Math.max((a + 0.7) / 1.4, 0), 1);
    const swell = 0.5 + 0.5 * t * t * (3 - 2 * t), dSwell = (0.5 * 6 * t * (1 - t)) / 1.4;
    t = Math.min(Math.max((b - 0.05) / 0.55, 0), 1);
    const chan = t * t * (3 - 2 * t), dChan = (6 * t * (1 - t)) / 0.55;
    t = Math.min(Math.max((-b - 0.12) / 0.5, 0), 1);
    const pan = t * t * (3 - 2 * t), dPan = -(6 * t * (1 - t)) / 0.5;

    // Broad relief.
    this.noise(9, x, s);
    let h = SHAPE.relief * this.v, hx = SHAPE.relief * this.vx, hs = SHAPE.relief * this.vs;

    // Mega dunes.
    this.noise(3, x, s);
    let m = SHAPE.megaMean + SHAPE.megaVary * this.v, mx = SHAPE.megaVary * this.vx, ms = SHAPE.megaVary * this.vs;
    this.noise(2, x, s);
    this.wave(0, x, s, SHAPE.megaWarp, SHAPE.megaSkew, SHAPE.megaKnife);
    let k = SHAPE.megaAmp * swell * (1 - 0.45 * chan), kD: number = SHAPE.megaAmp;
    let kx = kD * (dSwell * ax * (1 - 0.45 * chan) - swell * 0.45 * dChan * bx);
    let ks = kD * (dSwell * as * (1 - 0.45 * chan) - swell * 0.45 * dChan * bs);
    h += k * m * this.w;
    hx += kx * m * this.w + k * mx * this.w + k * m * this.wx;
    hs += ks * m * this.w + k * ms * this.w + k * m * this.ws;

    // Medium dunes: the rhythm section. Fade out on the pans.
    this.noise(5, x, s);
    m = SHAPE.medMean + SHAPE.medVary * this.v; mx = SHAPE.medVary * this.vx; ms = SHAPE.medVary * this.vs;
    this.noise(4, x, s);
    this.wave(1, x, s, SHAPE.medWarp, SHAPE.medSkew, SHAPE.medKnife);
    kD = SHAPE.medAmp;
    k = kD * (1 - 0.72 * pan);
    kx = -kD * 0.72 * dPan * bx;
    ks = -kD * 0.72 * dPan * bs;
    h += k * m * this.w;
    hx += kx * m * this.w + k * mx * this.w + k * m * this.wx;
    hs += ks * m * this.w + k * ms * this.w + k * m * this.ws;

    // Chop: patchy little waves.
    this.noise(7, x, s);
    t = Math.min(Math.max((this.v + 0.15) / 0.8, 0), 1);
    let c = t * t * (3 - 2 * t);
    const dc = (6 * t * (1 - t)) / 0.8;
    const cx = dc * this.vx, cs = dc * this.vs;
    this.noise(6, x, s);
    this.wave(2, x, s, SHAPE.chopWarp, SHAPE.chopSkew, SHAPE.chopKnife);
    k = SHAPE.chopAmp * (1 - 0.9 * pan);
    kx = -SHAPE.chopAmp * 0.9 * dPan * bx;
    ks = -SHAPE.chopAmp * 0.9 * dPan * bs;
    h += k * c * this.w;
    hx += kx * c * this.w + k * cx * this.w + k * c * this.wx;
    hs += ks * c * this.w + k * cs * this.w + k * c * this.ws;

    // Channels: long half-pipes that run with the fall line.
    this.noise(8, x, s);
    this.wave(3, x, s, SHAPE.chanWarp, SHAPE.chanSkew, SHAPE.chanKnife);
    h += SHAPE.chanAmp * chan * this.w;
    hx += SHAPE.chanAmp * (dChan * bx * this.w + chan * this.wx);
    hs += SHAPE.chanAmp * (dChan * bs * this.w + chan * this.ws);

    // Ridges: patchy, and gone where channels or pans have the ground.
    this.noise(11, x, s);
    t = Math.min(Math.max((this.v + 0.25) / 0.9, 0), 1);
    c = t * t * (3 - 2 * t);
    const dr = (6 * t * (1 - t)) / 0.9, rx = dr * this.vx, rs = dr * this.vs;
    this.noise(10, x, s);
    this.wave(4, x, s, SHAPE.ridgeWarp, SHAPE.ridgeSkew, SHAPE.ridgeKnife);
    const free = 1 - 0.85 * chan - 0.7 * pan;
    k = SHAPE.ridgeAmp * free;
    const dFree = SHAPE.ridgeAmp * (-0.85 * dChan - 0.7 * dPan);
    h += k * c * this.w;
    hx += dFree * bx * c * this.w + k * rx * this.w + k * c * this.wx;
    hs += dFree * bs * c * this.w + k * rs * this.w + k * c * this.ws;

    o.h = h;
    o.y = h - GRADE * s;
    o.dx = hx;
    o.dz = GRADE - hs;
    o.a = a;
    o.b = b;
    return o;
  }

  private tmp = newSample();
  height(x: number, z: number) {
    return this.sample(x, z, this.tmp).y;
  }
}
