/** HDR scene target, bloom, and one grading pass. */
import { DepthTexture, HalfFloatType, LinearFilter, NearestFilter, RGBAFormat, ShaderMaterial, UnsignedIntType, UnsignedShortType, Vector2, Vector4, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from "three";
import { drawQuad, FSQ_VERT } from "./fsq.ts";
import { U } from "./shared.ts";

const quad = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, extra: object = {}) =>
  new ShaderMaterial({ vertexShader: FSQ_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });

export class Pipeline {
  private main!: WebGLRenderTarget;
  private mips: WebGLRenderTarget[] = [];
  private shafts!: WebGLRenderTarget;
  private down: ShaderMaterial;
  private up: ShaderMaterial;
  private ray: ShaderMaterial;
  readonly final: ShaderMaterial;
  private w = 0;
  private h = 0;
  samples: number;
  levels: number;
  useShafts: boolean;

  constructor(samples: number, levels = 5, useShafts = true) {
    this.samples = samples;
    this.levels = levels;
    this.useShafts = useShafts;
    this.down = quad(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uT; uniform vec2 uPx; uniform float uFirst;
      // One broken pixel must not bloom over the whole screen.
      vec3 s(vec2 o) { vec3 c = texture2D(uT, vUv + o * uPx).rgb; return all(greaterThanEqual(c, vec3(0.0))) ? min(c, vec3(12.0)) : vec3(0.0); }
      void main() {
        vec3 c = s(vec2(0)) * 0.25;
        c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * 0.125;
        c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,2)) + s(vec2(0,-2))) * 0.0625;
        if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.82, 1.7, l); }
        gl_FragColor = vec4(c, 1.0);
      }`, { uT: { value: null }, uPx: { value: new Vector2() }, uFirst: { value: 0 } });
    this.up = quad(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uT; uniform vec2 uPx; uniform float uK;
      void main() {
        vec3 c = texture2D(uT, vUv).rgb * 4.0;
        c += (texture2D(uT, vUv + vec2(-1,0) * uPx).rgb + texture2D(uT, vUv + vec2(1,0) * uPx).rgb + texture2D(uT, vUv + vec2(0,1) * uPx).rgb + texture2D(uT, vUv + vec2(0,-1) * uPx).rgb) * 2.0;
        c += texture2D(uT, vUv + vec2(-1,-1) * uPx).rgb + texture2D(uT, vUv + vec2(1,-1) * uPx).rgb + texture2D(uT, vUv + vec2(-1,1) * uPx).rgb + texture2D(uT, vUv + vec2(1,1) * uPx).rgb;
        gl_FragColor = vec4(c / 16.0 * uK, 1.0);
      }`, { uT: { value: null }, uPx: { value: new Vector2() }, uK: { value: 1 } }, { transparent: true, blending: 2 });
    this.ray = quad(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uT, uD; uniform vec4 uSun; uniform float uAspect;
      void main() {
        vec2 d = (uSun.xy - vUv) / 22.0; vec2 p = vUv; float s = 0.0, w = 1.0;
        float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        p += d * j;
        for (int i = 0; i < 22; i++) {
          float sky = step(0.99999, texture2D(uD, p).r);
          float near = smoothstep(0.55, 0.0, length((p - uSun.xy) * vec2(uAspect, 1.0)));
          s += sky * near * w; w *= 0.94; p += d;
        }
        gl_FragColor = vec4(vec3(s / 14.0 * uSun.z), 1.0);
      }`, { uT: { value: null }, uD: { value: null }, uSun: { value: new Vector4() }, uAspect: { value: 1 } });
    this.final = quad(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uT, uB, uR; uniform vec2 uPx; uniform vec4 uP; uniform vec3 uGlow; uniform float uTime, uSpeed, uFlash, uAspect;
      vec3 shoulder(vec3 c) { const float a = 0.72; vec3 k = (c - a) / (1.0 - a); return mix(c, a + (1.0 - a) * (1.0 - exp(-k)), step(a, c)); }
      vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec2 q = vUv - 0.5; float r2 = dot(q * vec2(min(uAspect, 1.5) * 0.8, 1.0), q * vec2(min(uAspect, 1.5) * 0.8, 1.0));
        vec3 c;
        // Speed pulls the edges of the lens a little.
        float ca = uSpeed * r2 * 0.010;
        if (ca > 0.0004) { c = vec3(texture2D(uT, vUv - q * ca).r, texture2D(uT, vUv).g, texture2D(uT, vUv + q * ca).b); }
        else c = texture2D(uT, vUv).rgb;
        if (!all(greaterThanEqual(c, vec3(0.0)))) c = texture2D(uB, vUv).rgb;
        c += texture2D(uB, vUv).rgb * uP.x;
        c += texture2D(uR, vUv).r * uGlow * uP.y;
        c *= uP.z;
        c *= 1.0 - r2 * uP.w;
        c = shoulder(c);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // Split tone: shadows lean to the old sea, lights to the sand.
        c = mix(c * vec3(0.93, 1.0, 1.07), c * vec3(1.025, 1.0, 0.97), smoothstep(0.02, 0.5, l));
        c = mix(vec3(l), c, 1.07);
        vec3 s = toSrgb(c);
        s = mix(s, s * s * (3.0 - 2.0 * s), 0.16);
        s = mix(s, vec3(1.0), uFlash);
        float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        gl_FragColor = vec4(s + g * 0.018, 1.0);
      }`, { uT: { value: null }, uB: { value: null }, uR: { value: null }, uPx: { value: new Vector2() }, uP: { value: new Vector4(0.62, 0.3, 1.0, 0.62) }, uGlow: U.uGlow, uTime: U.uTime, uSpeed: { value: 0 }, uFlash: { value: 0 }, uAspect: { value: 1 } });
  }

  resize(w: number, h: number) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.main?.dispose();
    this.main?.depthTexture?.dispose();
    for (const m of this.mips) m.dispose();
    this.shafts?.dispose();
    const o = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false } as const;
    this.main = new WebGLRenderTarget(w, h, { ...o, depthBuffer: true, samples: this.samples });
    if (this.useShafts) {
      const d = new DepthTexture(w, h, UnsignedIntType);
      d.minFilter = d.magFilter = NearestFilter;
      this.main.depthTexture = d;
    }
    this.mips = [];
    for (let i = 0; i < this.levels; i++) this.mips.push(new WebGLRenderTarget(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)), o));
    this.shafts = new WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { ...o, type: undefined });
  }

  dispose() {
    this.main?.depthTexture?.dispose();
    for (const t of [this.main, this.shafts, ...this.mips]) t?.dispose();
    for (const m of [this.down, this.up, this.ray, this.final]) m.dispose();
  }

  render(r: WebGLRenderer, scene: Scene, cam: Camera, sun: Vector4) {
    r.setRenderTarget(this.main);
    r.clear();
    r.render(scene, cam);

    let src = this.main.texture, sw = this.w, sh = this.h;
    this.mips.forEach((m, i) => {
      this.down.uniforms.uT.value = src;
      (this.down.uniforms.uPx.value as Vector2).set(1 / sw, 1 / sh);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      drawQuad(r, this.down, m);
      src = m.texture; sw = m.width; sh = m.height;
    });
    r.autoClear = false;
    for (let i = this.mips.length - 1; i > 0; i--) {
      this.up.uniforms.uT.value = this.mips[i].texture;
      (this.up.uniforms.uPx.value as Vector2).set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.up.uniforms.uK.value = 0.85;
      drawQuad(r, this.up, this.mips[i - 1]);
    }
    if (this.useShafts) {
      this.ray.uniforms.uD.value = this.main.depthTexture;
      this.ray.uniforms.uSun.value = sun;
      this.ray.uniforms.uAspect.value = this.w / this.h;
      drawQuad(r, this.ray, this.shafts);
    }
    const f = this.final.uniforms;
    f.uT.value = this.main.texture;
    f.uB.value = this.mips[0].texture;
    f.uR.value = this.shafts.texture;
    f.uAspect.value = this.w / this.h;
    drawQuad(r, this.final, null);
    r.autoClear = true;
  }
}
