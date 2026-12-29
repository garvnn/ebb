/** Teaches by watching. Each line stays only until you have done the thing it describes. */
import { persist, save } from "../core/save.ts";
import type { Body, RiderEvent } from "../rider/body.ts";
import type { Ui } from "../ui/ui.ts";

type Key = "steer" | "jump" | "trick" | "sail" | "light";
const TEXT: Record<Key, Record<string, string>> = {
  steer: { keys: "<b>A</b> and <b>D</b> lean you into a carve", touch: "Drag your <b>left thumb</b> to carve", pad: "Lean with the <b>left stick</b>" },
  jump: { keys: "Hold <b>Space</b> down the slope. Let go at the crest to jump", touch: "Hold your <b>right thumb</b> down the slope. Let go at the crest to jump", pad: "Hold <b>A</b> down the slope. Let go at the crest to jump" },
  trick: { keys: "In the air, <b>S</b> or <b>W</b> flips and <b>A</b> or <b>D</b> spins", touch: "In the air, your <b>left thumb</b> flips and spins", pad: "In the air, the <b>left stick</b> flips and spins" },
  sail: { keys: "Hold <b>Space</b> in the air to open your sail", touch: "Hold your <b>right thumb</b> in the air to open your sail", pad: "Hold <b>A</b> in the air to open your sail" },
  light: { keys: "Ride to the lighthouse and wake it", touch: "Ride to the lighthouse and wake it", pad: "Ride to the lighthouse and wake it" },
};
const ORDER: Key[] = ["steer", "jump", "trick", "sail", "light"];

export class Hints {
  private ui: Ui;
  private t = 0;
  private wait = 1.6;
  private shown: Key | null = null;
  private lean = 0;
  private times: Partial<Record<Key, number>> = {};
  constructor(ui: Ui) { this.ui = ui; }

  private has(k: Key) { return save.seen.includes(`h:${k}`); }
  private learn(k: Key) {
    if (this.has(k)) return;
    save.seen.push(`h:${k}`);
    persist();
    if (this.shown === k) { this.ui.hint(null); this.shown = null; this.wait = 2.2; }
  }
  event(e: RiderEvent) {
    if (e.t === "jump" && (e.crest || e.power > 0.35)) this.learn("jump");
    if (e.t === "land" && e.flips + e.spins > 0) this.learn("trick");
    if (e.t === "sail" && e.open) this.learn("sail");
  }
  lit() { this.learn("light"); }

  update(b: Body, dt: number) {
    if (b.mode === "ground") this.lean += Math.abs(b.lean) * dt;
    if (this.lean > 1.6) this.learn("steer");
    if (this.shown) { this.t -= dt; if (this.t < 0) { this.shown = null; this.wait = 5; } return; }
    this.wait -= dt;
    if (this.wait > 0) return;
    const k = ORDER.find((q) => !this.has(q) && (this.times[q] ?? 0) < 4);
    if (!k) return;
    // Air lessons wait for air.
    if ((k === "trick" || k === "sail") && !(b.mode === "air" && b.time < 0.5 && b.landingEta() > 1)) return;
    this.times[k] = (this.times[k] ?? 0) + 1;
    this.shown = k;
    this.t = 7;
    this.ui.hint(TEXT[k][this.ui.device] ?? TEXT[k].keys, 7000);
  }
}
