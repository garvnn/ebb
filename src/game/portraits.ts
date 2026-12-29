/** Little pictures of every rider and board, taken once with the game's own models and renderer. */
import { Color, HalfFloatType, PerspectiveCamera, Quaternion, Scene, ShaderMaterial, Vector3, Vector4, WebGLRenderTarget, type WebGLRenderer } from "three";
import { drawQuad, FSQ_VERT } from "../gfx/fsq.ts";
import { U } from "../gfx/shared.ts";
import { BOARDS, boardById } from "../rider/boards.ts";
import { CAST, riderById } from "../rider/cast.ts";
import { RiderModel, type RiderState } from "../rider/model.ts";
import { BoardStand } from "../rider/stand.ts";

export type Sitter = "rider" | "board";
const W = 168, H = 204;

/** Studio light: lent to the shared uniforms for one picture, then given back. */
const STUDIO: Partial<Record<keyof typeof U, unknown>> = {
  uSunDir: new Vector3(-0.42, 0.62, 0.66).normalize(), uLight: new Color(1.5, 1.32, 1.12), uAmb: new Color(0.42, 0.4, 0.5), uSky: new Color(0.55, 0.6, 0.8), uHorizon: new Color(0.9, 0.66, 0.52), uZenith: new Color(0.3, 0.4, 0.62),
  uGlow: new Color(1, 0.72, 0.5), uFogNear: new Color(0, 0, 0), uSandLit: new Color(0.9, 0.6, 0.4), uSandShade: new Color(0.35, 0.22, 0.3), uFog: new Vector4(1e-7, 26, 1, 0), uBakeRect: new Vector4(1e6, 1e6, 1, 1), uShadowP: new Vector4(0, 1 / 1024, 0.002, 0), uEye: new Vector3(),
};
type Slot = { value: { clone(): unknown; copy(v: never): unknown } };

export class Portraits {
  private queue: [Sitter, string, number][] = [];
  private scene = new Scene();
  private cam = new PerspectiveCamera(20, W / H, 0.1, 50);
  private hdr: WebGLRenderTarget | null = null;
  private out: WebGLRenderTarget | null = null;
  private develop = new ShaderMaterial({
    vertexShader: FSQ_VERT, depthTest: false, depthWrite: false, uniforms: { uT: { value: null } },
    fragmentShader: /* glsl */ `varying vec2 vUv; uniform sampler2D uT;
      void main() {
        vec4 t = texture2D(uT, vUv); vec3 c = t.rgb / max(t.a, 1e-3);
        c = mix(c, 0.72 + 0.28 * (1.0 - exp(-(c - 0.72) / 0.28)), step(0.72, c));
        gl_FragColor = vec4(mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), t.a);
      }`,
  });
  private done = new Set<string>();
  private ready: (kind: Sitter, id: string, c: HTMLCanvasElement) => void;
  constructor(ready: (kind: Sitter, id: string, c: HTMLCanvasElement) => void) { this.ready = ready; }

  /** Asks for a full set, the one being worn first. */
  want(rider: string, paints: Record<string, number>) {
    const ask = (k: Sitter, id: string, p: number) => { const key = `${k}:${id}:${p}`; if (!this.done.has(key)) { this.done.add(key); this.queue.push([k, id, p]); } };
    for (const r of [...CAST].sort((a, b) => Number(b.id === rider) - Number(a.id === rider))) ask("rider", r.id, 0);
    for (const b of BOARDS) ask("board", b.id, paints[b.id] ?? 0);
  }
  again(board: string, paint: number) { this.queue.unshift(["board", board, paint]); }

  /** Takes at most one picture. Call once a frame, after the frame is drawn. */
  step(gl: WebGLRenderer) {
    const next = this.queue.shift();
    if (!next) { if (this.hdr) { this.hdr.dispose(); this.out!.dispose(); this.hdr = this.out = null; } return; }
    const [kind, id, paint] = next, { scene, cam } = this;
    this.hdr ??= new WebGLRenderTarget(W, H, { type: HalfFloatType, samples: 4 });
    this.out ??= new WebGLRenderTarget(W, H, { depthBuffer: false });
    const put = kind === "rider" ? this.sit(id) : this.lean(id, paint);
    const kept = Object.keys(STUDIO).map((k) => [k, (U[k as keyof typeof U] as unknown as Slot).value.clone()] as const);
    const lend = (k: string, v: unknown) => (U[k as keyof typeof U] as unknown as Slot).value.copy(v as never);
    for (const [k, v] of Object.entries(STUDIO)) lend(k, v);
    const lamps = U.uLamps.value.map((l) => l.w), fill = U.uFill.value;
    for (const l of U.uLamps.value) l.w = 0;
    U.uFill.value = 0;
    U.uEye.value.copy(cam.position);
    cam.updateMatrixWorld();
    const alpha = gl.getClearAlpha();
    gl.setClearAlpha(0);
    gl.setRenderTarget(this.hdr);
    gl.clear();
    gl.render(scene, cam);
    this.develop.uniforms.uT.value = this.hdr.texture;
    drawQuad(gl, this.develop, this.out);
    const px = new Uint8Array(W * H * 4);
    gl.readRenderTargetPixels(this.out!, 0, 0, W, H, px);
    gl.setRenderTarget(null);
    gl.setClearAlpha(alpha);
    for (const [k, v] of kept) lend(k, v);
    U.uLamps.value.forEach((l, i) => { l.w = lamps[i]; });
    U.uFill.value = fill;
    put();
    const c = document.createElement("canvas"), g = c.getContext("2d")!, im = g.createImageData((c.width = W), (c.height = H));
    for (let y = 0; y < H; y++) im.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    g.putImageData(im, 0, 0);
    this.ready(kind, id, c);
  }

  /** Head and shoulders, three-quarter view, with a breeze for the scarf. */
  private sit(id: string) {
    const def = riderById(id), m = new RiderModel(def, boardById("drift"), 0);
    const s: RiderState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -7, q: new Quaternion(), mode: "ground", lean: 0, crouch: 0, sail: 0, slip: 0, brake: 0, flow: 0.4, flipV: 0, spinV: 0, time: 3, pivot: 0, nx: 0, ny: 1, nz: 0 };
    for (let i = 0; i < 44; i++) m.update(s, 1 / 40, i / 40, 0, 0, 0, -50);
    this.scene.add(m.root);
    const h = m.headPos, a = 0.72;
    this.cam.position.set(h.x + Math.sin(a) * 3.1, h.y - 0.22, h.z - Math.cos(a) * 3.1);
    this.cam.lookAt(h.x, h.y - 0.16, h.z);
    return () => m.dispose();
  }
  /** Leaning on nothing, nose up, turned a little to show its edge. */
  private lean(id: string, paint: number) {
    const b = boardById(id), st = new BoardStand();
    st.set(b, paint);
    st.root.rotation.set(Math.PI / 2 - 0.12, 0, 0);
    const spin = new Scene();
    spin.add(st.root);
    spin.rotation.set(0, 0.5, 0.3);
    this.scene.add(spin);
    this.cam.position.set(0, 0.15, 3.1 + b.shape.length * 1.5);
    this.cam.lookAt(0, 0, 0);
    return () => { spin.removeFromParent(); st.dispose(); };
  }
}
