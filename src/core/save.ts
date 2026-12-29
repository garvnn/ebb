/** What persists between visits. Small, local, and safe to lose. */
import type { QualitySetting } from "./quality.ts";

export interface Save {
  name: string; rider: string; board: string; /** Chosen paint for each board. */ paints: Record<string, number>; glass: number; best: number; lamps: number; seen: string[];
  music: number; effects: number; muted: boolean; quality: QualitySetting; calm: boolean; rides: number;
}
const DEFAULT: Save = { name: "", rider: "oru", board: "drift", paints: {}, glass: 0, best: 0, lamps: 0, seen: [], music: 0.7, effects: 0.85, muted: false, quality: "auto", calm: matchMediaSafe("(prefers-reduced-motion: reduce)"), rides: 0 };
function matchMediaSafe(q: string) { try { return matchMedia(q).matches; } catch { return false; } }
const KEY = "ebb.save.1";

export const save: Save = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Save>, out = { ...DEFAULT };
    for (const k of Object.keys(DEFAULT) as (keyof Save)[]) if (typeof raw[k] === typeof DEFAULT[k]) (out as Record<string, unknown>)[k] = raw[k];
    return out;
  } catch { return { ...DEFAULT }; }
})();
let timer = 0;
export const persist = () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* storage full or blocked */ } }, 250);
};
