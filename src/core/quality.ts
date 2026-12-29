/** Picks a starting quality, then quietly trades resolution for frame rate. */
export interface Quality {
  name: "low" | "medium" | "high";
  maxDpr: number; samples: number; shafts: boolean; bloom: number;
  node: number; grid: number; range: number; ripples: boolean;
  bake: number; bakeEvery: number; shadow: number; motes: number; particles: number; spray: number;
}
export const PRESETS: Record<Quality["name"], Quality> = {
  low: { name: "low", maxDpr: 1.35, samples: 2, shafts: false, bloom: 4, node: 16, grid: 16, range: 78, ripples: true, bake: 256, bakeEvery: 4, shadow: 1024, motes: 160, particles: 1400, spray: 0.5 },
  medium: { name: "medium", maxDpr: 1.6, samples: 4, shafts: true, bloom: 5, node: 32, grid: 32, range: 130, ripples: true, bake: 512, bakeEvery: 2, shadow: 1536, motes: 320, particles: 2600, spray: 0.8 },
  high: { name: "high", maxDpr: 2, samples: 4, shafts: true, bloom: 6, node: 32, grid: 32, range: 170, ripples: true, bake: 768, bakeEvery: 1, shadow: 2048, motes: 520, particles: 4200, spray: 1 },
};
export type QualitySetting = "auto" | Quality["name"];

export const detect = (gl: WebGL2RenderingContext): Quality["name"] => {
  const touch = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 1100;
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
  if (/swiftshader|llvmpipe|software/i.test(gpu)) return "low";
  if (touch) return /apple/i.test(gpu) || (navigator.hardwareConcurrency ?? 4) >= 8 ? "medium" : "low";
  if (/apple m|rtx|radeon (rx|pro)|geforce|arc/i.test(gpu)) return "high";
  return "medium";
};

export class ResolutionGovernor {
  scale = 1;
  private avg = 1 / 60;
  private hold = 2;
  private slowFor = 0;
  /** Fires when resolution alone cannot save the frame rate. */
  onStruggle: () => void = () => {};

  /** `dt` is the real frame time. Returns true when the render size should change. */
  update(dt: number): boolean {
    if (dt > 0.2) return false; // tab switch, not a slow frame
    this.avg += (dt - this.avg) * 0.05;
    this.hold -= dt;
    if (this.hold > 0) return false;
    if (this.avg > 1 / 50 && this.scale > 0.56) { this.scale = Math.max(0.55, this.scale * 0.88); this.hold = 1.2; return true; }
    if (this.avg > 1 / 42 && this.scale <= 0.56) { this.slowFor += dt; if (this.slowFor > 3) { this.slowFor = -20; this.onStruggle(); } }
    else this.slowFor = Math.max(0, this.slowFor - dt);
    if (this.avg < 1 / 57 && this.scale < 1) { this.scale = Math.min(1, this.scale * 1.06); this.hold = 4; return true; }
    return false;
  }
  get fps() { return 1 / this.avg; }
}
