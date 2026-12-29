/**
 * All sound is synthesised. The score is generative and slow; everything the player touches (glass, ribs, bells,
 * calls) is tuned to whatever chord is sounding, so playing the desert plays the music.
 */
import { clamp, lerp, mulberry, sat, smooth } from "../core/math.ts";

/** The score sits just under the wind at full speed and above it everywhere else. */
const SCORE = 1.55;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface Mood { chords: number[][]; scale: number[]; root: number }
/** D is home. Each part of the day leans on a different corner of it. */
const MOODS: Record<"dawn" | "day" | "dusk" | "night", Mood> = {
  dawn: { root: 50, scale: [0, 2, 4, 6, 9], chords: [[50, 57, 61, 64, 66], [52, 56, 62, 64, 71], [47, 57, 59, 61, 66], [43, 54, 57, 61, 66]] },
  day: { root: 55, scale: [0, 2, 4, 7, 9], chords: [[43, 55, 59, 62, 69], [42, 57, 62, 64, 69], [40, 55, 59, 66, 67], [48, 55, 59, 62, 64]] },
  dusk: { root: 47, scale: [0, 3, 5, 7, 10], chords: [[47, 54, 57, 61, 62], [43, 54, 57, 59, 66], [50, 54, 57, 61, 64], [45, 52, 57, 59, 64]] },
  night: { root: 52, scale: [0, 3, 5, 7, 10], chords: [[40, 55, 59, 62, 66], [48, 55, 59, 64, 66], [45, 52, 60, 62, 67], [47, 54, 57, 62, 64]] },
};
type MoodKey = keyof typeof MOODS;

export interface RideSound {
  speed: number; slip: number; brake: number; mode: "ground" | "air" | "rail" | "tumble"; sail: number; wet: number; flow: number;
  dust: number; tod: number; night: number; tide: number; kelp: number; height: number;
  /** How hard the edge is set, 0..1. */
  lean: number;
  /** What is underfoot, 0..1 each. */
  soft: number; crust: number; coral: number;
  /** Board length and rider weight, -1..1. A long board rumbles, a short one hisses. */
  size: number;
  /** The nearest friend's board: how close, 0..1, and on which side. */
  beside: number; side: number;
}
/** What a landing or a jump was made on. */
export interface Ground { soft: number; crust: number; coral: number; wet: number }
const DRY: Ground = { soft: 0, crust: 0, coral: 0, wet: 0 };

export class Sound {
  ctx: AudioContext | OfflineAudioContext | null = null;
  music = 0.7;
  effects = 0.85;
  muted = false;
  private master!: GainNode;
  private mus!: GainNode;
  private fx!: GainNode;
  private wet!: GainNode;
  private echo!: DelayNode;
  private noise!: AudioBuffer;
  /** Scattered ticks, for anything brittle. */
  private grit!: AudioBuffer;
  private loops: Record<"windL" | "windR" | "whistle" | "sand" | "spray" | "water" | "rail" | "cloth" | "storm" | "leaves" | "crust" | "coral" | "song" | "beside", { g: GainNode; f: BiquadFilterNode; p: StereoPannerNode; s: AudioBufferSourceNode }> = {} as never;
  private railLfo!: OscillatorNode;
  private padF!: BiquadFilterNode;
  private mood: MoodKey = "dusk";
  private chord = 0;
  private chordAt = 0;
  private stepAt = 0;
  private stepN = 0;
  private walk = 5;
  private whaleAt = 40;
  private r = mulberry(9);
  private flow = 0;
  private idle = 1;

  /** Must be called from a user gesture in browsers. */
  async unlock() {
    if (!this.ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!C) return;
      this.build(new C({ latencyHint: "interactive" }));
    }
    if (this.ctx instanceof AudioContext && this.ctx.state !== "running") await this.ctx.resume().catch(() => {});
  }
  suspend(v: boolean) { if (this.ctx instanceof AudioContext) void (v ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }

  build(ctx: AudioContext | OfflineAudioContext) {
    this.ctx = ctx;
    const g = (v: number, to: AudioNode) => { const n = ctx.createGain(); n.gain.value = v; n.connect(to); return n; };
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -10; lim.knee.value = 8; lim.ratio.value = 8; lim.attack.value = 0.004; lim.release.value = 0.22;
    lim.connect(ctx.destination);
    this.master = g(this.muted ? 0 : 0.85, lim);
    this.mus = g(this.music * SCORE, this.master);
    this.fx = g(this.effects, this.master);

    // A wide, dark hall: exponentially decaying noise that loses its highs first.
    const len = Math.floor(ctx.sampleRate * 3.4), ir = ctx.createBuffer(2, len, ctx.sampleRate), rr = mulberry(3);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) { const t = i / len, k = lerp(0.55, 0.06, Math.sqrt(t)); lp += ((rr() * 2 - 1) - lp) * k; d[i] = lp * (1 - t) ** 2.6 * Math.min(1, i / 700); }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const back = g(0.9, this.master);
    conv.connect(back);
    this.wet = g(1, conv);
    this.echo = ctx.createDelay(1.2);
    this.echo.delayTime.value = 0.68;
    const fb = g(0.36, this.echo), ef = ctx.createBiquadFilter();
    ef.type = "lowpass"; ef.frequency.value = 1900;
    this.echo.connect(ef); ef.connect(fb); ef.connect(g(0.4, this.mus)); ef.connect(g(0.35, this.wet));

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < nd.length; i++) { const w = rr() * 2 - 1; b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048; nd[i] = (b0 + b1 + b2 + w * 0.05) * 2.2; }
    // Crossfade the seam so the loop never ticks.
    for (let i = 0; i < 4000; i++) { const k = i / 4000; nd[i] = nd[i] * k + nd[nd.length - 4000 + i] * (1 - k); }

    this.grit = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const gd = this.grit.getChannelData(0);
    for (let i = 0; i < 1500; i++) {
      const at = Math.floor(rr() * (gd.length - 200)), a = rr() ** 3 * (rr() < 0.5 ? -1 : 1), n = 12 + Math.floor(rr() * 60);
      for (let k = 0; k < n; k++) gd[at + k] += a * (1 - k / n) ** 2 * (k % 5 < 2 ? 1 : -0.6);
    }

    const loop = (type: BiquadFilterType, f: number, q: number, pan: number, rate = 1, dest: AudioNode = this.fx, from = this.noise) => {
      const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), gn = ctx.createGain(), p = ctx.createStereoPanner();
      s.buffer = from; s.loop = true; if (from === this.noise) s.loopEnd = 4 - 4000 / ctx.sampleRate; s.playbackRate.value = rate;
      fl.type = type; fl.frequency.value = f; fl.Q.value = q; gn.gain.value = 0; p.pan.value = pan;
      s.connect(fl); fl.connect(gn); gn.connect(p); p.connect(dest);
      s.start(0, this.r() * 3);
      return { g: gn, f: fl, p, s };
    };
    this.loops = {
      windL: loop("lowpass", 400, 0.4, -0.75, 0.9), windR: loop("lowpass", 430, 0.4, 0.75, 1.07), whistle: loop("bandpass", 900, 7, 0.1, 1),
      sand: loop("bandpass", 1500, 0.6, 0, 1.6), spray: loop("highpass", 3400, 0.5, 0, 2), water: loop("bandpass", 520, 0.9, 0, 0.8),
      rail: loop("bandpass", 760, 3.2, 0, 1.4), cloth: loop("lowpass", 300, 1, 0, 0.7), storm: loop("lowpass", 190, 0.7, 0, 0.6), leaves: loop("bandpass", 2600, 0.8, 0, 1.2),
      crust: loop("highpass", 2400, 0.6, 0, 1, this.fx, this.grit), coral: loop("bandpass", 620, 1.6, 0, 0.5, this.fx, this.grit), song: loop("bandpass", 220, 26, 0, 1), beside: loop("bandpass", 1700, 0.7, 0, 1.5),
    };
    // Vertebrae pass under the board as a purr.
    this.railLfo = ctx.createOscillator();
    this.railLfo.type = "triangle"; this.railLfo.frequency.value = 24;
    const depth = ctx.createGain();
    depth.gain.value = 0;
    depth.connect(this.loops.rail.g.gain);
    this.railLfo.connect(depth); this.railLfo.start();
    this.railDepth = depth;

    this.padF = ctx.createBiquadFilter();
    this.padF.type = "lowpass"; this.padF.frequency.value = 800; this.padF.Q.value = 0.3;
    this.padF.connect(g(0.55, this.mus)); this.padF.connect(g(0.6, this.wet));
    this.chordAt = ctx.currentTime + 0.15;
    this.stepAt = ctx.currentTime + 3;
    this.whaleAt = ctx.currentTime + 45;
  }
  private railDepth!: GainNode;

  setVolumes(music: number, effects: number, muted: boolean) {
    this.music = music; this.effects = effects; this.muted = muted;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.mus.gain.setTargetAtTime(music * SCORE, t, 0.08); this.fx.gain.setTargetAtTime(effects, t, 0.08); this.master.gain.setTargetAtTime(muted ? 0 : 0.85, t, 0.05);
  }

  /** Scale degree to pitch in the current mood. Degrees wrap through octaves. */
  private note(d: number, oct = 0) { const m = MOODS[this.mood], n = m.scale.length, i = ((d % n) + n) % n; return m.root + m.scale[i] + 12 * (Math.floor(d / n) + oct); }

  // -- continuous -------------------------------------------------------------------------------------------------

  update(s: RideSound, playing: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime, set = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, t, k), L = this.loops;
    const v = sat(s.speed / 44), air = s.mode === "air" ? 1 : 0, ground = s.mode === "ground" || s.mode === "tumble" ? 1 : 0, dry = 1 - s.wet;
    this.idle = playing ? 1 : 0.45;
    const w = (0.022 + 0.115 * v ** 1.7 + air * 0.035 * v + s.dust * 0.05) * this.idle;
    set(L.windL.g.gain, w, 0.15); set(L.windR.g.gain, w, 0.15);
    set(L.windL.f.frequency, 260 + 1100 * v ** 1.4 + air * 380, 0.2); set(L.windR.f.frequency, 290 + 1180 * v ** 1.4 + air * 330, 0.2);
    set(L.whistle.g.gain, (smooth(0.55, 1, v) * 0.03 + air * 0.018 * v + s.dust * 0.03) * this.idle, 0.2); set(L.whistle.f.frequency, 620 + 700 * v + Math.sin(t * 0.7) * 90, 0.3);
    const cut = sat(s.slip + s.brake * 0.6), hard = Math.max(s.crust, s.coral), voice = 1 - 0.3 * s.size, roll = ground * dry * smooth(1, 20, s.speed) * this.idle;
    // Soft sand is a low plough, salt a bright skitter, coral a rattle. The board's length sets how deep any of it sounds.
    set(L.sand.g.gain, roll * (0.05 + 0.15 * cut) * (1 + 0.7 * s.soft - 0.35 * hard), 0.05); set(L.sand.f.frequency, (900 + 1500 * v - 420 * cut) * voice * (1 - 0.42 * s.soft + 0.35 * s.crust), 0.08);
    set(L.spray.g.gain, ground * dry * smooth(6, 26, s.speed) * (0.006 + 0.075 * cut ** 1.5) * (1 - 0.6 * hard) * this.idle, 0.05);
    set(L.crust.g.gain, roll * s.crust * (0.36 + 0.46 * cut), 0.06); set(L.crust.s.playbackRate, 0.5 + 1.1 * v, 0.1);
    set(L.coral.g.gain, roll * s.coral * (6 + 3.5 * cut), 0.06); set(L.coral.s.playbackRate, (0.32 + 0.75 * v) * voice, 0.1);
    // Dunes sing when an edge is held through them. This one sings in key.
    const held = ground * dry * smooth(0.35, 0.95, s.lean) * smooth(12, 34, s.speed) * (1 - 0.7 * s.slip) * (1 - hard);
    set(L.song.g.gain, held * (0.22 + 0.3 * s.flow) * this.idle, 0.22); set(L.song.f.frequency, hz(this.note(s.size > 0.3 ? 0 : s.size < -0.3 ? 4 : 2, 0)) * (1 + 0.03 * v), 0.12);
    set(L.beside.g.gain, s.beside * 0.12 * this.idle, 0.1); set(L.beside.p.pan, clamp(s.side, -1, 1), 0.1);
    set(L.water.g.gain, ground * s.wet * smooth(1, 20, s.speed) * (0.14 + 0.18 * cut) * this.idle, 0.07); set(L.water.f.frequency, 360 + 520 * v + Math.sin(t * 9) * 60, 0.05);
    const rail = s.mode === "rail" ? 1 : 0;
    set(L.rail.g.gain, rail * 0.10, 0.03); set(this.railDepth.gain, rail * 0.09, 0.03); set(this.railLfo.frequency, clamp(s.speed / 0.98, 8, 48), 0.05);
    set(L.cloth.g.gain, s.sail * (0.05 + 0.025 * Math.sin(t * 21)), 0.04); set(L.cloth.f.frequency, 240 + 260 * v, 0.1);
    set(L.storm.g.gain, s.dust * 0.2, 0.5);
    set(L.leaves.g.gain, s.kelp * (0.03 + 0.12 * v), 0.15);
    set(this.padF.frequency, 520 + 900 * s.flow + 260 * Math.sin(t * 0.11) + 250 * (1 - s.night), 0.6);
    this.flow = s.flow;
    this.score(s, t);
  }

  // -- score -----------------------------------------------------------------------------------------------------

  private score(s: RideSound, t: number) {
    const ahead = t + 0.25;
    if (this.chordAt < t - 2) { this.chordAt = t + 0.05; this.stepAt = t + 0.1; } // woke from a background tab
    if (ahead > this.chordAt) {
      const next: MoodKey = s.tod > 0.2 && s.tod < 0.34 ? "dawn" : s.tod >= 0.34 && s.tod < 0.62 ? "day" : s.tod >= 0.62 && s.tod < 0.82 ? "dusk" : "night";
      if (next !== this.mood) { this.mood = next; this.chord = 0; }
      const M = MOODS[this.mood], c = M.chords[this.chord % M.chords.length], dur = 14.5;
      this.pad(c, this.chordAt, dur);
      this.chord++;
      this.chordAt += dur - 3.4;
    }
    while (ahead > this.stepAt) {
      const beat = 60 / 69 / 2, n = this.stepN++;
      const strong = n % 4 === 0, p = (strong ? 0.42 : 0.13) + this.flow * (strong ? 0.4 : 0.3);
      // Phrases breathe: eight bars on, a few off.
      const breathing = (n % 96) < 68;
      if (breathing && this.r() < p) {
        const leap = this.r() < 0.12 ? (this.r() < 0.5 ? -4 : 4) : Math.floor(this.r() * 3) - 1;
        this.walk = clamp(this.walk + leap, 1, 13);
        this.pluck(this.note(this.walk, 1), this.stepAt + this.r() * 0.012, 0.085 + 0.05 * this.r() + (strong ? 0.03 : 0), (this.r() - 0.5) * 0.9);
        if (this.r() < 0.18) this.pluck(this.note(this.walk + 2, 1), this.stepAt + beat * 0.5, 0.05, (this.r() - 0.5) * 0.9);
      }
      // A pulse only joins when you are really moving.
      if (this.flow > 0.55 && s.speed > 18 && (n % 8 === 0 || n % 8 === 5)) this.tom(this.stepAt, (this.flow - 0.5) * (n % 8 === 0 ? 0.5 : 0.28));
      this.stepAt += beat;
    }
    if (t > this.whaleAt) {
      this.whaleAt = t + 38 + this.r() * 50 - s.tide * 18;
      if (s.night > 0.4 || this.r() < 0.12) this.whale(t + 0.1, 0.10 + s.tide * 0.09);
    }
  }

  private pad(notes: number[], at: number, dur: number) {
    const ctx = this.ctx!;
    notes.forEach((m, i) => {
      const g = ctx.createGain(), p = ctx.createStereoPanner(), peak = (i === 0 ? 0.085 : 0.05) * (m > 63 ? 0.75 : 1);
      p.pan.value = i === 0 ? 0 : (i % 2 ? -0.55 : 0.55) * (0.5 + i * 0.12);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(peak, at + 3.6 + i * 0.35);
      g.gain.setValueAtTime(peak, at + dur - 5);
      g.gain.linearRampToValueAtTime(0.0001, at + dur);
      g.connect(p); p.connect(this.padF);
      for (const [type, det, k] of [["triangle", -5, 1], ["sawtooth", 6, 0.22], ["sine", 0, 0.9]] as const) {
        const o = ctx.createOscillator(), og = ctx.createGain();
        o.type = type; o.frequency.value = hz(m); o.detune.value = det + (this.r() - 0.5) * 4; og.gain.value = k;
        o.connect(og); og.connect(g);
        o.start(at); o.stop(at + dur + 0.1);
      }
    });
  }

  private env(at: number, peak: number, attack: number, decay: number, to: AudioNode[], pan = 0) {
    const ctx = this.ctx!, g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    p.pan.value = clamp(pan, -1, 1);
    g.connect(p);
    for (const n of to) p.connect(n);
    return g;
  }
  private send(node: AudioNode, amount: number) { const g = this.ctx!.createGain(); g.gain.value = amount; g.connect(node); return g; }
  private osc(type: OscillatorType, f: number, at: number, dur: number, to: AudioNode, det = 0) { const o = this.ctx!.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, at); o.detune.value = det; o.connect(to); o.start(at); o.stop(at + dur); return o; }

  /** Glass kalimba: a sine with a quick, bright, slightly wrong overtone. */
  private pluck(m: number, at: number, vel: number, pan: number, bright = 1, bus: "music" | "fx" = "music") {
    const ctx = this.ctx!, f = hz(m), dec = lerp(2.4, 1.1, sat((m - 55) / 40));
    const out = this.env(at, vel, 0.004, dec, [bus === "music" ? this.mus : this.fx, this.send(this.wet, 0.55), this.send(this.echo, 0.5)], pan);
    const car = this.osc("sine", f, at, dec + 0.1, out), mg = ctx.createGain();
    mg.gain.setValueAtTime(f * 1.5 * bright, at); mg.gain.exponentialRampToValueAtTime(f * 0.01, at + 0.22);
    this.osc("sine", f * 3.01, at, 0.4, mg); mg.connect(car.frequency);
    const g2 = ctx.createGain(); g2.gain.value = 0.16 * bright; g2.connect(out); this.osc("sine", f * 2, at, dec, g2, 3);
  }
  private tom(at: number, vel: number) {
    const g = this.env(at, vel * 0.4, 0.005, 0.34, [this.mus, this.send(this.wet, 0.25)]), o = this.osc("sine", 96, at, 0.4, g);
    o.frequency.exponentialRampToValueAtTime(48, at + 0.16);
  }
  private whale(at: number, vel: number) {
    const ctx = this.ctx!, base = hz(this.note(0, 0)), dur = 4.5 + this.r() * 2;
    const g = ctx.createGain(), p = ctx.createStereoPanner(), f = ctx.createBiquadFilter();
    p.pan.value = (this.r() - 0.5) * 1.6; f.type = "bandpass"; f.frequency.value = 480; f.Q.value = 1.1;
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vel, at + dur * 0.35); g.gain.linearRampToValueAtTime(0.0001, at + dur);
    for (const [k, d] of [[1, 0], [2.01, 0.5], [3.02, 0.22]]) {
      const og = ctx.createGain(); og.gain.value = d || 1; og.connect(f);
      const o = this.osc("sine", base * k * 0.94, at, dur, og);
      o.frequency.linearRampToValueAtTime(base * k * 1.5, at + dur * 0.4); o.frequency.linearRampToValueAtTime(base * k * 1.12, at + dur * 0.68); o.frequency.linearRampToValueAtTime(base * k * 0.75, at + dur);
    }
    f.connect(g); g.connect(p); p.connect(this.send(this.wet, 1.5)); p.connect(this.send(this.echo, 0.35));
  }

  // -- one-shots --------------------------------------------------------------------------------------------------

  private hiss(at: number, dur: number, f0: number, f1: number, vel: number, type: BiquadFilterType = "bandpass", q = 0.8, attack = 0.01, pan = 0, wet = 0.15) {
    const ctx = this.ctx!, s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    s.buffer = this.noise; s.loop = true;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(f1, at + dur);
    s.connect(f); f.connect(this.env(at, vel, attack, dur, [this.fx, this.send(this.wet, wet)], pan));
    s.start(at, this.r() * 3); s.stop(at + dur + attack + 0.05);
  }
  private go(f: (t: number) => void) { const c = this.ctx; if (c && c.state !== "closed" && !(c instanceof AudioContext && c.state !== "running")) f(c.currentTime + 0.005); }

  jump(power: number, crest: boolean, on: Ground = DRY, size = 0) {
    this.go((t) => {
      const k = (1 - 0.35 * on.soft + 0.3 * on.crust) * (1 - 0.18 * size);
      this.hiss(t, 0.22 + power * 0.14, 700 * k, 2600 * k, 0.22 + power * 0.18, "bandpass", 0.7, 0.012);
      this.under(t, on, 0.35 + 0.3 * power, 0, 1);
      // A light board snaps off the sand, a long one heaves.
      const o = this.osc("sine", 150 * (1 - 0.3 * size), t, 0.2, this.env(t, 0.10 + 0.12 * power, 0.004, 0.12, [this.fx])); o.frequency.exponentialRampToValueAtTime(230 * (1 - 0.3 * size), t + 0.1);
      if (crest) this.pluck(this.note(7, 1), t, 0.10, 0.1, 0.6, "fx");
    });
  }
  land(impact: number, clean: boolean, pan = 0, vol = 1, on: Ground = DRY, weight = 0) {
    this.go((t) => {
      const k = sat(impact / 20) * vol, deep = 1 - 0.2 * weight, g = this.env(t, (0.14 + 0.5 * k) * (1 - 0.25 * on.soft), 0.004, 0.22 + 0.16 * k + 0.1 * on.soft, [this.fx], pan), o = this.osc("sine", 120 * deep, t, 0.6, g);
      o.frequency.exponentialRampToValueAtTime(42 * deep, t + 0.14);
      this.hiss(t, 0.28 + k * 0.35 + 0.25 * on.soft, 1900 * (1 - 0.4 * on.soft), 480 * (1 - 0.3 * on.soft), (0.18 + 0.36 * k) * vol * (1 - 0.5 * on.wet), "bandpass", 0.5, 0.006, pan);
      this.under(t, on, (0.4 + 0.8 * k) * vol, pan, 1 + k);
      if (clean && impact > 5) this.pluck(this.note(3, 1), t + 0.03, 0.07 * vol, pan, 0.4, "fx");
    });
  }
  /** What the ground itself says when a board hits it: salt cracks, coral knocks, water splashes. */
  private under(t: number, on: Ground, vel: number, pan: number, long: number) {
    const ctx = this.ctx!;
    if (on.crust > 0.2) {
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
      s.buffer = this.grit; s.playbackRate.value = 1.3; f.type = "highpass"; f.frequency.value = 1700;
      s.connect(f); f.connect(this.env(t, 0.5 * vel * on.crust, 0.003, 0.2 * long, [this.fx, this.send(this.wet, 0.15)], pan));
      s.start(t, this.r() * 2); s.stop(t + 0.7);
    }
    if (on.coral > 0.2) for (let i = 0; i < 3; i++) { const at = t + i * (0.03 + 0.03 * this.r()); this.osc("triangle", 380 + 420 * this.r(), at, 0.1, this.env(at, 0.17 * vel * on.coral, 0.002, 0.05, [this.fx, this.send(this.wet, 0.3)], pan + (this.r() - 0.5) * 0.5)); }
    if (on.wet > 0.2) { this.hiss(t, 0.3 * long, 2600, 700, 0.34 * vel * on.wet, "bandpass", 0.6, 0.02, pan, 0.4); this.hiss(t + 0.05, 0.4 * long, 420, 900, 0.22 * vel * on.wet, "bandpass", 1.6, 0.05, pan, 0.4); }
  }
  trick(n: number) { this.go((t) => { for (let i = 0; i < Math.min(5, 1 + n); i++) this.pluck(this.note(5 + i * 2, 1), t + 0.05 + i * 0.075, 0.11, (i % 2 ? 0.4 : -0.4), 0.9, "fx"); }); }
  tumble() { this.go((t) => { for (let i = 0; i < 4; i++) { this.hiss(t + i * 0.17, 0.26, 1300 - i * 180, 340, 0.34 - i * 0.06, "bandpass", 0.5, 0.008); const o = this.osc("sine", 100 - i * 12, t + i * 0.17, 0.25, this.env(t + i * 0.17, 0.32 - i * 0.06, 0.004, 0.18, [this.fx])); o.frequency.exponentialRampToValueAtTime(40, t + i * 0.17 + 0.12); } }); }
  sail(open: boolean) { this.go((t) => { this.hiss(t, open ? 0.34 : 0.2, open ? 260 : 900, open ? 1100 : 240, open ? 0.42 : 0.2, "lowpass", 1.2, 0.03); }); }
  glass(n: number, last: boolean) { this.go((t) => { this.pluck(this.note(4 + (n % 12), 1), t, 0.15, Math.sin(n * 1.3) * 0.5, 1.25, "fx"); if (last && n > 3) for (let i = 0; i < 3; i++) this.pluck(this.note(9 + i * 2, 1), t + 0.12 + i * 0.09, 0.10, 0, 1, "fx"); }); }
  rib(i: number, pan: number) {
    this.go((t) => {
      const m = this.note(i % 11, 0), f = hz(m), g = this.env(t, 0.34, 0.003, 0.9, [this.fx, this.send(this.wet, 0.7)], pan);
      this.osc("sine", f, t, 1, g);
      const h = this.ctx!.createGain(); h.gain.setValueAtTime(0.35, t); h.gain.exponentialRampToValueAtTime(0.001, t + 0.12); h.connect(g); this.osc("sine", f * 3.93, t, 0.2, h);
      this.hiss(t, 0.06, 900, 400, 0.1, "bandpass", 1, 0.002, pan, 0.3);
    });
  }
  bell(vel: number, pan: number) {
    this.go((t) => {
      const f = hz(this.note(0, 1));
      [[0.5, 0.5, 6], [1, 0.8, 4.6], [1.19, 0.4, 3.4], [1.5, 0.28, 2.8], [2, 0.45, 2.4], [2.74, 0.24, 1.5], [3.76, 0.16, 0.9], [5.4, 0.1, 0.5]].forEach(([r, a, d]) => { this.osc("sine", f * r, t, d + 0.1, this.env(t, a * 0.17 * vel, 0.003, d, [this.fx, this.send(this.wet, 0.6)], pan), (this.r() - 0.5) * 6); });
    });
  }
  jelly() { this.go((t) => { const g = this.env(t, 0.36, 0.01, 0.6, [this.fx, this.send(this.wet, 0.5)]), o = this.osc("sine", 150, t, 0.7, g); o.frequency.exponentialRampToValueAtTime(420, t + 0.12); o.frequency.exponentialRampToValueAtTime(300, t + 0.5); [0, 2, 4].forEach((d, i) => this.pluck(this.note(5 + d, 1), t + 0.05 + i * 0.05, 0.1, i * 0.3 - 0.3, 0.5, "fx")); }); }
  gate() { this.go((t) => { this.hiss(t, 0.7, 320, 900, 0.34, "bandpass", 1.4, 0.16, 0, 0.6); this.pluck(this.note(2, 1), t + 0.14, 0.11, -0.3, 0.6, "fx"); this.pluck(this.note(6, 1), t + 0.26, 0.11, 0.3, 0.6, "fx"); }); }
  lamp() {
    this.go((t) => {
      const o = this.osc("sine", hz(this.note(0, -1)), t, 5, this.env(t, 0.42, 0.05, 4.2, [this.fx, this.send(this.wet, 0.5)])); o.detune.value = -4;
      [0, 2, 4, 5, 7, 9].forEach((d, i) => this.pluck(this.note(d, 1), t + 0.1 + i * 0.13, 0.15 - i * 0.008, (i % 2 ? 0.5 : -0.5), 0.8, "fx"));
      this.choir([0, 2, 4], t + 0.2, 3.6, 0.05);
    });
  }
  chorus() { this.go((t) => { this.choir([0, 2, 4, 5, 7], t, 8, 0.075); this.bell(0.8, 0); [0, 5, 7, 9, 10, 12].forEach((d, i) => this.pluck(this.note(d, 1), t + 0.2 + i * 0.16, 0.13, (i % 2 ? 0.6 : -0.6), 0.7, "fx")); }); }
  private choir(deg: number[], at: number, dur: number, vel: number) {
    const ctx = this.ctx!;
    deg.forEach((d, i) => {
      const f = hz(this.note(d, 0)), g = ctx.createGain(), p = ctx.createStereoPanner();
      p.pan.value = (i / Math.max(1, deg.length - 1) - 0.5) * 1.3;
      g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vel, at + dur * 0.35); g.gain.linearRampToValueAtTime(0.0001, at + dur);
      for (const [ff, q, a] of [[620, 5, 1], [1080, 7, 0.55], [2500, 9, 0.18]]) {
        const b = ctx.createBiquadFilter(), a2 = ctx.createGain(); b.type = "bandpass"; b.frequency.value = ff; b.Q.value = q; a2.gain.value = a * 2.2; b.connect(a2); a2.connect(g);
        for (const dt of [-7, 6]) this.osc("sawtooth", f, at, dur, b, dt + (this.r() - 0.5) * 5);
      }
      g.connect(p); p.connect(this.fx); p.connect(this.send(this.wet, 0.9));
    });
  }
  /** Three sung notes. Every rider has their own. */
  call(deg: readonly number[], pan = 0, near = 1) {
    this.go((t) => {
      const ctx = this.ctx!, g = ctx.createGain(), p = ctx.createStereoPanner(), f = ctx.createBiquadFilter(), v = 0.30 * near + 0.03;
      p.pan.value = clamp(pan, -1, 1); f.type = "lowpass"; f.frequency.value = 900 + 2200 * near;
      const st = 0.21, end = st * deg.length + 0.45;
      g.gain.setValueAtTime(0.0001, t);
      const a = this.osc("triangle", hz(this.note(deg[0], 1)), t, end + 0.1, g), b = this.osc("sine", hz(this.note(deg[0], 2)), t, end + 0.1, this.send(g, 0.3));
      const vib = ctx.createGain(); vib.gain.value = 7; this.osc("sine", 5.4, t, end, vib); vib.connect(a.detune); vib.connect(b.detune);
      deg.forEach((d, i) => { const at = t + i * st; g.gain.linearRampToValueAtTime(v, at + 0.05); g.gain.linearRampToValueAtTime(v * 0.55, at + st * 0.92); a.frequency.setTargetAtTime(hz(this.note(d, 1)), at, 0.022); b.frequency.setTargetAtTime(hz(this.note(d, 2)), at, 0.022); });
      g.gain.linearRampToValueAtTime(0.0001, t + end);
      g.connect(f); f.connect(p); p.connect(this.fx); p.connect(this.send(this.wet, 0.5 + 0.7 * (1 - near))); p.connect(this.send(this.echo, 0.4));
    });
  }
  count(n: number) { this.go((t) => this.pluck(this.note(n === 0 ? 10 : 5, 1), t, n === 0 ? 0.24 : 0.16, 0, 0.7, "fx")); }
  finish(place: number) { this.go((t) => { (place === 0 ? [0, 2, 4, 5, 7, 9, 10] : [0, 2, 4, 5]).forEach((d, i) => this.pluck(this.note(d + 3, 1), t + i * 0.09, 0.17, (i % 2 ? 0.4 : -0.4), 0.9, "fx")); this.choir(place === 0 ? [0, 2, 4, 7] : [0, 4], t, 3, 0.055); }); }
  tick(up = true) { this.go((t) => this.pluck(this.note(up ? 7 : 5, 1), t, 0.05, 0, 0.3, "fx")); }
}
