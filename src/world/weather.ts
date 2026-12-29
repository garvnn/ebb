/** Weather is a function of the room's clock, so everyone rides through the same storm. */
import { hash3, lerp, sat, smooth } from "../core/math.ts";
import { START_CLOCK } from "../../shared/protocol.ts";
import type { Weather } from "./atmosphere.ts";

const slow = (seed: number, t: number, ch: number) => {
  const i = Math.floor(t), f = t - i, a = hash3(i, ch, seed) / 4294967295, b = hash3(i + 1, ch, seed) / 4294967295;
  return lerp(a, b, f * f * (3 - 2 * f));
};

export const weatherAt = (seed: number, t: number, tod: number, o: Weather): Weather => {
  const storm = slow(seed, t / 95, 1) * 0.65 + slow(seed, t / 310, 2) * 0.35;
  // Never in a room's first minutes: people should meet the desert before the desert meets them.
  o.dust = smooth(0.67, 0.84, storm) * smooth(START_CLOCK + 260, START_CLOCK + 360, t);
  o.cloud = sat(slow(seed, t / 160, 3) * 1.25 - 0.1);
  o.wind = 0.25 + 0.5 * slow(seed, t / 40, 4) + o.dust;
  o.mist = smooth(0.19, 0.25, tod) * (1 - smooth(0.3, 0.38, tod)) * (0.4 + 0.6 * slow(seed, t / 200, 5));
  return o;
};
