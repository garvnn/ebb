/** Time of day. Colours are art-directed keyframes, not a scattering model: every hour has a painted intent. */
import { Color, Vector3 } from "three";
import { clamp, fract, lerp, smooth, TAU } from "../core/math.ts";
import { U } from "../gfx/shared.ts";

/** Real seconds for a full day. */
export const DAY_LENGTH = 840;

interface Key {
  t: number;
  zenith: string; sky: string; horizon: string; glow: string; fogNear: string;
  lit: string; shade: string; light: string; amb: string;
  density: number; glowK: number;
}

const KEYS: Key[] = [
  { t: 0.0, zenith: "#070f2b", sky: "#123056", horizon: "#2b6c80", glow: "#6fb2c4", fogNear: "#153a5e", lit: "#6c97b4", shade: "#0f1e42", light: "#7fa6cf", amb: "#1f3a66", density: 1.0, glowK: 0.5 },
  { t: 0.17, zenith: "#0d1a45", sky: "#2f4579", horizon: "#6a86a8", glow: "#c39ab0", fogNear: "#2c4877", lit: "#6d84ab", shade: "#212f60", light: "#8499c8", amb: "#2d4275", density: 1.1, glowK: 0.4 },
  { t: 0.215, zenith: "#26376f", sky: "#8a6c9b", horizon: "#f2a08f", glow: "#ffb08c", fogNear: "#75618f", lit: "#d5a0a4", shade: "#584a7f", light: "#e2a4a0", amb: "#5c5488", density: 1.25, glowK: 0.8 },
  { t: 0.26, zenith: "#4b78a8", sky: "#e0aeb0", horizon: "#ffd2ac", glow: "#ffdca8", fogNear: "#b78fa3", lit: "#ffc7a0", shade: "#8c6d92", light: "#ffc89c", amb: "#8b7aa0", density: 1.2, glowK: 1.0 },
  { t: 0.35, zenith: "#3f94ad", sky: "#a4d6cc", horizon: "#fdebd2", glow: "#fff0cf", fogNear: "#bfb9b3", lit: "#fbd3a6", shade: "#9c7f8e", light: "#fff0d6", amb: "#93a5ad", density: 0.9, glowK: 0.65 },
  { t: 0.5, zenith: "#2b8ca6", sky: "#8fd2cb", horizon: "#f1ecd6", glow: "#fff3d6", fogNear: "#c2c9bd", lit: "#f3d5a6", shade: "#98808a", light: "#fbeed6", amb: "#9db4b4", density: 0.8, glowK: 0.5 },
  { t: 0.64, zenith: "#3f86a0", sky: "#d9cfae", horizon: "#ffdca6", glow: "#ffe2a4", fogNear: "#cfa793", lit: "#ffd097", shade: "#96707f", light: "#ffdba6", amb: "#93929f", density: 0.95, glowK: 0.85 },
  { t: 0.715, zenith: "#3f5c92", sky: "#e5907f", horizon: "#ffb971", glow: "#ffcb78", fogNear: "#b9737c", lit: "#ffad72", shade: "#754b78", light: "#ffb676", amb: "#7b6794", density: 1.1, glowK: 1.15 },
  { t: 0.755, zenith: "#2c3a78", sky: "#b85c86", horizon: "#ff9368", glow: "#ffb067", fogNear: "#8f5380", lit: "#f58e70", shade: "#523a72", light: "#ff9a6e", amb: "#5c4c86", density: 1.15, glowK: 1.2 },
  { t: 0.8, zenith: "#18265c", sky: "#584a8a", horizon: "#d4788c", glow: "#ff9a86", fogNear: "#4d467f", lit: "#a87c9b", shade: "#30305f", light: "#b98aa4", amb: "#3d3f74", density: 1.15, glowK: 0.8 },
  { t: 0.86, zenith: "#0b1638", sky: "#1f3767", horizon: "#4d7c96", glow: "#8fb6c8", fogNear: "#1f3f68", lit: "#6787a8", shade: "#182850", light: "#86a8d0", amb: "#24406c", density: 1.05, glowK: 0.45 },
  { t: 1.0, zenith: "#070f2b", sky: "#123056", horizon: "#2b6c80", glow: "#6fb2c4", fogNear: "#153a5e", lit: "#6c97b4", shade: "#0f1e42", light: "#7fa6cf", amb: "#1f3a66", density: 1.0, glowK: 0.5 },
];

type ColKey = "zenith" | "sky" | "horizon" | "glow" | "fogNear" | "lit" | "shade" | "light" | "amb";
const COLS: ColKey[] = ["zenith", "sky", "horizon", "glow", "fogNear", "lit", "shade", "light", "amb"];
const TARGET: Record<ColKey, Color> = {
  zenith: U.uZenith.value, sky: U.uSky.value, horizon: U.uHorizon.value, glow: U.uGlow.value, fogNear: U.uFogNear.value,
  lit: U.uSandLit.value, shade: U.uSandShade.value, light: U.uLight.value, amb: U.uAmb.value,
};
// Blend in a perceptual-ish space (sRGB values) so midpoints keep their saturation.
const PARSED = KEYS.map((k) => {
  const o = {} as Record<ColKey, [number, number, number]>;
  for (const c of COLS) { const n = parseInt(k[c].slice(1), 16); o[c] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
  return o;
});

export interface Weather { dust: number; cloud: number; wind: number; mist: number }

const dustCol: [number, number, number] = [0.93, 0.68, 0.5];

export class Atmosphere {
  /** 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. */
  tod = 0.7;
  night = 0;
  sunElevation = 0;
  readonly keyDir = new Vector3(0, 1, 0);
  readonly sunDir = new Vector3(0, 1, 0);
  readonly moonDir = new Vector3(0, 1, 0);
  keyStrength = 1;
  /** Test hook: freezes the clock. */
  frozen: number | null = null;

  /** World clock in seconds to time of day. Lingers at sunrise and sunset, hurries through noon and midnight. */
  static clock(worldTime: number) {
    const t = fract(worldTime / DAY_LENGTH);
    return fract(t + (0.5 / (2 * TAU)) * Math.sin(2 * TAU * t));
  }

  update(worldTime: number, w: Weather) {
    this.tod = this.frozen ?? Atmosphere.clock(worldTime);
    const t = this.tod;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].t <= t) i++;
    const k = smooth(0, 1, (t - KEYS[i].t) / (KEYS[i + 1].t - KEYS[i].t));
    const A = PARSED[i], B = PARSED[i + 1];
    const day = smooth(0.2, 0.32, t) * (1 - smooth(0.72, 0.82, t));
    for (const c of COLS) {
      let r = lerp(A[c][0], B[c][0], k), g = lerp(A[c][1], B[c][1], k), b = lerp(A[c][2], B[c][2], k);
      if (w.dust > 0) {
        // A sandstorm pulls every colour toward the sand, dimmed by the hour.
        const amt = w.dust * (c === "glow" || c === "light" ? 0.35 : c === "zenith" || c === "sky" || c === "horizon" || c === "fogNear" ? 0.72 : 0.28);
        const lum = (r + g + b) / 3 * (0.75 + 0.25 * day) + 0.04;
        r = lerp(r, dustCol[0] * lum * 1.35, amt); g = lerp(g, dustCol[1] * lum * 1.35, amt); b = lerp(b, dustCol[2] * lum * 1.35, amt);
      }
      if (w.cloud > 0.4 && (c === "light" || c === "lit")) { const m = 1 - (w.cloud - 0.4) * 0.35; r *= m; g *= m; b *= m; }
      TARGET[c].setRGB(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1), "srgb");
    }

    // The sun rises behind the right shoulder and sets ahead, over the way down.
    const day01 = (t - 0.235) / (0.775 - 0.235);
    const el = Math.sin(clamp(day01, -0.2, 1.2) * Math.PI) * 0.74 - 0.05;
    const az = lerp(1.9, -0.32, clamp(day01, -0.1, 1.1));
    const ce = Math.cos(Math.asin(clamp(el, -1, 1)));
    this.sunElevation = el;
    this.sunDir.set(Math.sin(az) * ce, el, -Math.cos(az) * ce).normalize();
    // The moon takes over from the other side.
    const n01 = fract(t + 0.235) / 0.47;
    const mel = Math.sin(clamp(n01, 0, 1) * Math.PI) * 0.55 + 0.1;
    const maz = lerp(-0.9, 0.55, clamp(n01, 0, 1)), cm = Math.cos(Math.asin(mel));
    this.moonDir.set(Math.sin(maz) * cm, mel, -Math.cos(maz) * cm).normalize();

    const sunUp = smooth(-0.13, 0.02, el), moonUp = 1 - smooth(-0.2, -0.14, el);
    this.night = 1 - smooth(0.17, 0.235, t) + smooth(0.79, 0.85, t);
    const useSun = sunUp >= moonUp;
    this.keyDir.copy(useSun ? this.sunDir : this.moonDir);
    // Never let the key light graze below the slope or every dune goes black.
    if (useSun && this.keyDir.y < 0.035) { this.keyDir.y = 0.035; this.keyDir.normalize(); }
    this.keyStrength = (useSun ? sunUp : moonUp) * (1 - 0.65 * w.dust) * (1 - 0.35 * smooth(0.5, 1, w.cloud));
    U.uSunDir.value.copy(useSun ? this.sunDir : this.moonDir);
    const dens = lerp(KEYS[i].density, KEYS[i + 1].density, k), glowK = lerp(KEYS[i].glowK, KEYS[i + 1].glowK, k);
    U.uFog.value.set((dens / 1750) * (1 + 0.5 * w.mist + 6.5 * w.dust), 24 + 14 * w.mist, glowK * (useSun ? 1 : 0.8) * (1 - 0.4 * w.dust), w.dust);
    U.uSkyMix.value.set(this.night, this.night * (1 - 0.8 * w.cloud) * (1 - w.dust), w.cloud, 0);
    return this;
  }
}
