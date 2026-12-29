/** Keyboard, touch and gamepad, reduced to the same four values. */
import { clamp } from "./math.ts";
import { newInput, type RiderInput } from "../rider/body.ts";

export type Action = "call" | "home" | "race" | "menu" | "hud";

export class Input {
  readonly state: RiderInput = newInput();
  enabled = false;
  device: "keys" | "touch" | "pad" = matchMedia("(pointer: coarse)").matches ? "touch" : "keys";
  onAction: (a: Action) => void = () => {};
  onLook: (dx: number, dy: number) => void = () => {};
  onDevice: (d: string) => void = () => {};
  /** While choosing a rider, a drag turns the view, a pinch or wheel brings it closer and a tap says "show me". */
  preview = false;
  onTurn: (dx: number, dy: number) => void = () => {};
  onZoom: (k: number) => void = () => {};
  onTap: () => void = () => {};
  /** Touch stick for the overlay to draw: centre, knob, active. */
  readonly stick = { x: 0, y: 0, kx: 0, ky: 0, on: false, press: false };
  private keys = new Set<string>();
  private stickId = -1;
  private pressIds = new Set<number>();
  private sx = 0; private sy = 0;
  private look = false;
  private padBtn: boolean[] = [];
  private el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "Escape" || e.code === "KeyP") { if (!e.repeat) this.onAction("menu"); return; }
      if (!this.enabled) return;
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      this.use("keys");
      if (!e.repeat) {
        this.keys.add(e.code);
        if (e.code === "KeyE") this.onAction("call");
        if (e.code === "KeyF") this.onAction("home");
        if (e.code === "KeyR") this.onAction("race");
        if (e.code === "KeyH") this.onAction("hud");
      }
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.release());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.release(); });
    el.addEventListener("pointerdown", (e) => {
      if (!this.enabled) return;
      if (e.pointerType === "touch") {
        this.use("touch");
        if (e.clientX < innerWidth * 0.5 && this.stickId < 0) {
          this.stickId = e.pointerId;
          this.stick.x = this.stick.kx = e.clientX; this.stick.y = this.stick.ky = e.clientY; this.stick.on = true;
        } else this.pressIds.add(e.pointerId);
      } else this.look = true;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events cannot be captured */ }
    });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch") { if (this.look && this.enabled) this.onLook(e.movementX, e.movementY); return; }
      if (e.pointerId !== this.stickId) return;
      const R = 58, dx = e.clientX - this.stick.x, dy = e.clientY - this.stick.y, d = Math.hypot(dx, dy);
      // The base follows a long drag, so your thumb never runs out of stick.
      if (d > R * 1.5) { this.stick.x += dx * (1 - (R * 1.5) / d); this.stick.y += dy * (1 - (R * 1.5) / d); }
      const k = Math.min(1, R / Math.max(d, 1));
      this.stick.kx = this.stick.x + dx * k; this.stick.ky = this.stick.y + dy * k;
      const dead = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      this.sx = dead(clamp(dx / R, -1, 1)); this.sy = dead(clamp(-dy / R, -1, 1));
    });
    const up = (e: PointerEvent) => {
      this.look = false;
      this.pressIds.delete(e.pointerId);
      if (e.pointerId === this.stickId) { this.stickId = -1; this.stick.on = false; this.sx = this.sy = 0; }
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    this.handle(el);
  }

  /** Turning something over in your hands. */
  private handle(el: HTMLElement) {
    const at = new Map<number, { x: number; y: number }>();
    let moved = 0, gap = 0;
    const spread = () => { const [a, b] = [...at.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    el.addEventListener("pointerdown", (e) => {
      if (!this.preview) return;
      if (!at.size) moved = 0;
      at.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (at.size === 2) gap = spread();
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events cannot be captured */ }
    });
    el.addEventListener("pointermove", (e) => {
      const p = at.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (at.size === 1) this.onTurn(dx, dy);
      else if (at.size === 2) { const g = spread(); if (gap > 0 && g > 0) this.onZoom(gap / g); gap = g; moved += 99; }
    });
    const up = (e: PointerEvent) => { if (at.delete(e.pointerId) && !at.size && moved < 7 && e.type === "pointerup" && this.preview) this.onTap(); };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", (e) => { if (!this.preview) return; e.preventDefault(); this.onZoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.002)); }, { passive: false });
  }

  private use(d: "keys" | "touch" | "pad") { if (this.device !== d) { this.device = d; this.onDevice(d); } }

  release() {
    this.keys.clear(); this.pressIds.clear();
    this.stickId = -1; this.stick.on = false; this.sx = this.sy = 0; this.look = false;
  }

  update(airborne: boolean): RiderInput {
    const k = this.keys, s = this.state;
    let steer = 0, pitch = 0, press = false;
    if (this.enabled) {
      if (k.has("KeyA") || k.has("ArrowLeft")) steer -= 1;
      if (k.has("KeyD") || k.has("ArrowRight")) steer += 1;
      if (k.has("KeyW") || k.has("ArrowUp")) pitch += 1;
      if (k.has("KeyS") || k.has("ArrowDown")) pitch -= 1;
      press = k.has("Space");
      if (this.stick.on) { steer += this.sx; pitch += Math.abs(this.sy) > 0.35 ? this.sy : 0; }
      if (this.pressIds.size) press = true;
      const pad = navigator.getGamepads?.().find((p) => p && p.connected);
      if (pad) {
        const ax = Math.abs(pad.axes[0]) > 0.14 ? pad.axes[0] : 0, ay = Math.abs(pad.axes[1]) > 0.25 ? -pad.axes[1] : 0;
        const b = pad.buttons.map((q) => q.pressed);
        if (ax || ay || b[0]) this.use("pad");
        steer += ax; pitch += ay;
        if (b[0]) press = true;
        const edge = (i: number, a: Action) => { if (b[i] && !this.padBtn[i]) this.onAction(a); };
        edge(2, "call"); edge(3, "home"); edge(8, "race"); edge(9, "menu");
        if (Math.hypot(pad.axes[2] ?? 0, pad.axes[3] ?? 0) > 0.2) this.onLook(pad.axes[2] * 9, pad.axes[3] * 7);
        this.padBtn = b;
      }
    }
    s.steer = clamp(steer, -1, 1);
    s.pitch = clamp(pitch, -1, 1);
    s.press = press;
    s.brake = !airborne && s.pitch < -0.4;
    this.stick.press = press;
    return s;
  }
}
