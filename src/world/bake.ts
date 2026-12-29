/**
 * Dune shadows. The height field around the player is rendered into a texture, then every texel looks
 * toward the sun and finds its horizon. That gives long soft shadows across whole valleys for the price of
 * one small full-screen pass.
 */
import { FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat, RGBAFormat, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget, type WebGLRenderer } from "three";
import { drawQuad, FSQ_VERT } from "../gfx/fsq.ts";
import { U } from "../gfx/shared.ts";
import { TERRAIN_GLSL, type TerrainUniforms } from "./terrainGLSL.ts";

export class DuneBake {
  private height: WebGLRenderTarget;
  private vis: WebGLRenderTarget;
  private mHeight: ShaderMaterial;
  private mVis: ShaderMaterial;
  private cx = Infinity;
  private cz = Infinity;
  private frame = 0;
  readonly size: number;
  readonly res: number;
  readonly every: number;

  constructor(tu: TerrainUniforms, res = 512, size = 2048, every = 1) {
    this.size = size; this.res = res; this.every = every;
    this.height = new WebGLRenderTarget(res, res, { type: HalfFloatType, format: RedFormat, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, depthBuffer: false });
    this.vis = new WebGLRenderTarget(res, res, { type: UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    this.mHeight = new ShaderMaterial({
      vertexShader: FSQ_VERT,
      fragmentShader: /* glsl */ `${TERRAIN_GLSL}
        varying vec2 vUv; uniform vec2 uC; uniform float uSize;
        void main() { vec2 w = uC + (vUv - 0.5) * uSize; gl_FragColor = vec4(ground(vec2(w.x, -w.y)).h.x, 0.0, 0.0, 1.0); }`,
      uniforms: { ...tu.all, uC: { value: new Vector2() }, uSize: { value: size } },
      depthTest: false, depthWrite: false,
    });
    this.mVis = new ShaderMaterial({
      vertexShader: FSQ_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D uH; uniform vec3 uL; uniform float uSize;
        void main() {
          float h = textureLod(uH, vUv, 0.0).r;
          vec2 dir = normalize(uL.xz + 1e-5);
          // Heights are measured from the tilted plane, so tilt the sun with it.
          float tanSun = uL.y / max(length(uL.xz), 1e-3) - ${(0.165).toFixed(3)} * dir.y;
          float top = -10.0, d = 5.0;
          for (int i = 0; i < 26; i++) {
            vec2 uv = vUv + dir * d / uSize;
            if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
            float q = textureLod(uH, uv, min(2.0, d / 140.0)).r;
            top = max(top, (q - h) / d);
            d *= 1.19;
          }
          float v = smoothstep(-0.035, 0.05, tanSun - top);
          float ao = clamp(0.5 + (h - textureLod(uH, vUv, 4.6).r) / 26.0 * 0.6 + (h - textureLod(uH, vUv, 3.0).r) / 9.0 * 0.4, 0.0, 1.0);
          gl_FragColor = vec4(v, ao, 0.0, 1.0);
        }`,
      uniforms: { uH: { value: this.height.texture }, uL: { value: new Vector3() }, uSize: { value: size } },
      depthTest: false, depthWrite: false,
    });
    U.uBake.value = this.vis.texture;
    U.uBakeH.value = this.height.texture;
  }

  invalidate() { this.cx = Infinity; }
  dispose() { this.height.dispose(); this.vis.dispose(); this.mHeight.dispose(); this.mVis.dispose(); }

  /** Centre is in scene (origin-relative) space. */
  update(r: WebGLRenderer, x: number, z: number, light: Vector3, strength: number) {
    const texel = this.size / this.res, snap = texel * 16;
    // Bias the window downhill: that is where you look.
    const cx = Math.round(x / snap) * snap, cz = Math.round((z - this.size * 0.16) / snap) * snap;
    let moved = false;
    if (cx !== this.cx || cz !== this.cz) {
      this.cx = cx; this.cz = cz;
      (this.mHeight.uniforms.uC.value as Vector2).set(cx, cz);
      drawQuad(r, this.mHeight, this.height);
      moved = true;
    }
    if (moved || this.frame++ % this.every === 0) {
      (this.mVis.uniforms.uL.value as Vector3).copy(light);
      drawQuad(r, this.mVis, this.vis);
      U.uBakeRect.value.set(cx, cz, 1 / this.size, strength);
    }
    U.uBakeRect.value.w = strength;
  }

  /** Test hook: the GPU's own answer for an n x n grid of heights, `size` metres across, centred in scene space. */
  probe(r: WebGLRenderer, x: number, z: number, n: number, size: number) {
    const rt = new WebGLRenderTarget(n, n, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false }), u = this.mHeight.uniforms, buf = new Float32Array(n * n * 4);
    const c = (u.uC.value as Vector2).clone();
    (u.uC.value as Vector2).set(x, z); u.uSize.value = size;
    drawQuad(r, this.mHeight, rt);
    r.readRenderTargetPixels(rt, 0, 0, n, n, buf);
    (u.uC.value as Vector2).copy(c); u.uSize.value = this.size;
    rt.dispose();
    return Float32Array.from({ length: n * n }, (_, i) => buf[i * 4]);
  }
}
