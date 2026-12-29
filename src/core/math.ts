export const TAU = Math.PI * 2;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, x: number) => sat((x - a) / (b - a));
export const smooth = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Framerate independent exponential approach. `rate` is roughly "1 / seconds to get most of the way". */
export const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);
export const wrapPi = (a: number) => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const dampAngle = (a: number, b: number, rate: number, dt: number) => a + wrapPi(b - a) * (1 - Math.exp(-rate * dt));
export const fract = (x: number) => x - Math.floor(x);

/** Critically damped spring; keeps velocity in `state.v`. */
export interface Spring { x: number; v: number }
export const spring = (s: Spring, target: number, freq: number, damping: number, dt: number) => {
  const w = freq * TAU;
  const steps = dt > 1 / 90 ? 2 : 1;
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const a = w * w * (target - s.x) - 2 * damping * w * s.v;
    s.v += a * h;
    s.x += s.v * h;
  }
  return s.x;
};

export type Rng = () => number;
export const mulberry = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
/** Stable integer hash of up to three integers. */
export const hash3 = (a: number, b: number, c = 0) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};
export const hashString = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return hash3(h, s.length, 77);
};
export const pick = <T>(r: Rng, a: readonly T[]): T => a[Math.floor(r() * a.length) % a.length];
