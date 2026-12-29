/** Things that move or shine: sea glass, moon jellies, lighthouse beams and the sky rays. */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ConeGeometry, CustomBlending, DoubleSide, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, LatheGeometry, Matrix4, Mesh, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, Quaternion, type Scene, ShaderMaterial, Vector2, Vector3 } from "three";
import { clamp, damp, lerp, smooth, wrapPi } from "../core/math.ts";
import { hex, merge, tint, tube, type V3 } from "../gfx/sdf.ts";
import { COMMON_GLSL, U } from "../gfx/shared.ts";
import type { Jelly, Place, Places, Shard } from "./places.ts";

const PREMUL = { transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor } as const;
const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _e = new Vector3();

// -- sea glass --------------------------------------------------------------------------------------------------

const GLASS = ["#6fe3c4", "#8fd0ff", "#ffd27a", "#ff9fb0", "#b7f07f"].map((c) => new Color(c));
const MAX_GLASS = 180;

export class SeaGlass {
  readonly mesh: InstancedMesh;
  private col: InstancedBufferAttribute;
  constructor() {
    const g = new IcosahedronGeometry(0.34, 0).scale(1, 1.35, 0.55);
    g.computeVertexNormals();
    this.col = new InstancedBufferAttribute(new Float32Array(MAX_GLASS * 4), 4);
    g.setAttribute("aG", this.col);
    const m = new ShaderMaterial({
      ...PREMUL, side: DoubleSide, uniforms: { ...U },
      vertexShader: /* glsl */ `attribute vec4 aG; varying vec4 vG; varying vec3 vN, vPos;
        void main() { vec4 w = instanceMatrix * vec4(position, 1.0); vN = normalize(mat3(instanceMatrix) * normal); vPos = w.xyz; vG = aG; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} varying vec4 vG; varying vec3 vN, vPos;
        void main() { vec3 V = normalize(uEye - vPos); vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
          float f = pow(1.0 - abs(dot(N, V)), 2.0), s = pow(max(dot(reflect(-V, N), uSunDir), 0.0), 24.0);
          vec3 c = vG.rgb * (0.34 + 0.5 * uSkyMix.x + 0.9 * f) + vec3(1.0) * s * 1.5 + skyGrad(reflect(-V, N)) * 0.22;
          float a = 0.62 + 0.3 * f; vec4 fg = fogAt(vPos); gl_FragColor = vec4(mix(c, fg.rgb, fg.a * 0.6), a) * vG.a; }`,
    });
    this.mesh = new InstancedMesh(g, m, MAX_GLASS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** Draws shards near the rider and reports any that were just picked up. */
  update(places: Places, rx: number, ry: number, rz: number, ox: number, oy: number, oz: number, time: number, dt: number, onTake: (s: Shard) => void) {
    let n = 0;
    for (const c of places.cells.values()) for (const s of c.shards) {
      const dx = s.x - rx, dz = s.z - rz, d2 = dx * dx + dz * dz;
      if (d2 > 300 * 300) continue;
      const dy = s.y - (ry + 0.8);
      if (!s.taken && d2 + dy * dy < 7.8) { s.taken = true; s.t = 0; onTake(s); }
      if (s.taken) { s.t += dt; if (s.t > 0.3) continue; }
      if (n >= MAX_GLASS) continue;
      const k = s.taken ? s.t / 0.3 : 0, e = k * k;
      const x = lerp(s.x, rx, e), y = lerp(s.y + Math.sin(time * 1.8 + s.ph) * 0.12, ry + 1, e), z = lerp(s.z, rz, e);
      _m.compose(_p.set(x - ox, y - oy, z - oz), _q.setFromEuler(_eu.set(0.25, time * 1.6 + s.ph + s.n * 0.35, 0.2)), _s.setScalar((1 - k * 0.8) * (0.9 + 0.1 * Math.sin(s.ph))));
      this.mesh.setMatrixAt(n, _m);
      const col = GLASS[s.run % GLASS.length];
      this.col.setXYZW(n, col.r, col.g, col.b, 1 - smooth(200 * 200, 300 * 300, d2));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.col.needsUpdate = true;
  }
  static color(run: number): [number, number, number] { const c = GLASS[run % GLASS.length]; return [c.r, c.g, c.b]; }
}
import { Euler } from "three";
const _eu = new Euler();

// -- moon jellies -------------------------------------------------------------------------------------------------

const MAX_JELLY = 48;
export class MoonJellies {
  readonly mesh: InstancedMesh;
  private at: InstancedBufferAttribute;
  constructor() {
    const pts: Vector2[] = [];
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * 1.75; pts.push(new Vector2(Math.sin(a) * 1.55 + 0.001, Math.cos(a) * 1.05)); }
    for (let i = 1; i <= 6; i++) pts.push(new Vector2(1.52 - i * 0.22, -0.2 + i * 0.06));
    const bell = new LatheGeometry(pts.reverse(), 36);
    bell.computeVertexNormals();
    const L = [tint(bell, [1, 1, 1], 0)];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, inner = i % 2, r = inner ? 0.45 : 1.25, len = inner ? 3.4 : 2.4, p: V3[] = [], w: number[] = [];
      for (let k = 0; k <= 9; k++) { const t = k / 9; p.push([Math.cos(a) * r * (1 - t * 0.35), -0.15 - t * len, Math.sin(a) * r * (1 - t * 0.35)]); w.push((inner ? 0.11 : 0.035) * (1 - t * 0.85)); }
      L.push(tube(p, w, 5, [1, 1, 1]));
    }
    const g = merge(L);
    this.at = new InstancedBufferAttribute(new Float32Array(MAX_JELLY * 2), 2);
    g.setAttribute("aJ", this.at);
    const m = new ShaderMaterial({
      ...PREMUL, side: DoubleSide, uniforms: { ...U },
      vertexShader: /* glsl */ `attribute vec2 aJ; uniform float uTime; varying vec3 vN, vPos; varying float vY, vHit;
        void main() { vec3 p = position; float t = uTime * 1.7 + aJ.x, pulse = sin(t + p.y * 0.8);
          float hit = exp(-aJ.y * 5.0) * cos(aJ.y * 22.0);
          p.xz *= 1.0 + 0.09 * pulse * smoothstep(0.9, -0.3, p.y) + hit * 0.5; p.y *= 1.0 - 0.06 * pulse - hit * 0.55;
          float tail = max(-p.y - 0.2, 0.0); p.x += sin(t * 0.8 + p.y * 1.3) * 0.16 * tail; p.z += cos(t * 0.7 + p.y * 1.1) * 0.16 * tail + tail * 0.12;
          vec4 w = instanceMatrix * vec4(p, 1.0); vN = normalize(mat3(instanceMatrix) * normal); vPos = w.xyz; vY = position.y; vHit = exp(-aJ.y * 3.0); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} varying vec3 vN, vPos; varying float vY, vHit;
        void main() { vec3 V = normalize(uEye - vPos), N = normalize(vN); float f = pow(1.0 - abs(dot(N, V)), 1.8);
          float h = clamp(vY * 0.5 + 0.5, 0.0, 1.0); vec3 a = h < 0.45 ? mix(vec3(1.0, 0.34, 0.42), vec3(0.78, 0.42, 1.0), h / 0.45) : mix(vec3(0.78, 0.42, 1.0), vec3(0.16, 0.95, 0.86), (h - 0.45) / 0.55);
          float night = uSkyMix.x; float back = pow(max(dot(-V, uSunDir), 0.0), 2.0) * (1.0 - night);
          vec3 c = a * (0.30 + f * 0.95) * (0.85 + night * 0.8) + uGlow * back * 0.30 + a * vHit * 1.6;
          float al = clamp(0.24 + f * 0.62, 0.0, 1.0) * smoothstep(-3.6, -1.2, vY);
          vec4 fg = fogAt(vPos); gl_FragColor = vec4(mix(c * al * 1.35, fg.rgb * al, fg.a), al * 0.8); }`,
    });
    this.mesh = new InstancedMesh(g, m, MAX_JELLY);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }
  update(places: Places, rx: number, rz: number, ox: number, oy: number, oz: number, time: number, dt: number) {
    let n = 0;
    for (const c of places.cells.values()) for (const j of c.jellies) {
      j.hit += dt;
      if (n >= MAX_JELLY || Math.hypot(j.x - rx, j.z - rz) > 700) continue;
      _m.compose(_p.set(j.x - ox, places.jellyY(j) - oy, j.z - oz), _q.setFromEuler(_eu.set(Math.sin(time * 0.5 + j.ph) * 0.12, j.ph, Math.cos(time * 0.4 + j.ph) * 0.12)), _s.setScalar(j.s));
      this.mesh.setMatrixAt(n, _m);
      this.at.setXY(n, j.ph, Math.min(9, j.hit));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.at.needsUpdate = true;
  }
}

// -- lighthouse light -----------------------------------------------------------------------------------------------

export interface LightView { id: number; x: number; y: number; z: number; lit: boolean; next: boolean; chorus: number }

export class Lamps {
  readonly group = new Group();
  private units: { beam: Mesh; halo: Mesh; glow: number; id: number }[] = [];
  constructor(scene: Scene) {
    const beamGeo = new ConeGeometry(1, 1, 24, 12, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2); // apex at origin, opens toward -z... then +z
    const beamMat = () => new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      uniforms: { ...U, uK: { value: 0 } },
      vertexShader: /* glsl */ `varying float vL; varying vec3 vN, vPos; void main() { vL = length(position.z); vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * vec3(normal.xy, 0.0)); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} uniform float uK; varying float vL; varying vec3 vN, vPos;
        void main() { vec3 V = normalize(uEye - vPos); float e = pow(abs(dot(normalize(vN), V)), 1.6); float a = e * pow(max(1.0 - vL, 0.0), 1.7) * uK;
          a *= 0.8 + 0.4 * texture2D(uNoise, vPos.xz * 0.008 + uTime * 0.02).r; gl_FragColor = vec4(uLampCol * a, 1.0); }`,
    });
    const haloMat = () => new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { ...U, uK: { value: 0 }, uS: { value: 1 } },
      vertexShader: /* glsl */ `uniform float uS; varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; vec4 c = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0); vec4 v = viewMatrix * c; v.xy += position.xy * uS * (6.0 + length(v.xyz) * 0.034); v.xyz *= 0.985; gl_Position = projectionMatrix * v; }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} uniform float uK; varying vec2 vUv;
        void main() { float r = length(vUv); float g = exp(-r * r * 9.0) * 0.42 + exp(-r * r * 90.0) * 1.7; float st = exp(-abs(vUv.y) * 26.0) * exp(-abs(vUv.x) * 3.2) * 0.35; gl_FragColor = vec4(uLampCol * (g + st) * uK * smoothstep(1.0, 0.75, r), 1.0); }`,
    });
    for (let i = 0; i < 4; i++) {
      const beam = new Mesh(beamGeo, beamMat()), halo = new Mesh(new PlaneGeometry(2, 2), haloMat());
      beam.frustumCulled = halo.frustumCulled = false;
      beam.renderOrder = 8; halo.renderOrder = 9;
      this.group.add(beam, halo);
      this.units.push({ beam, halo, glow: 0, id: 0 });
    }
    scene.add(this.group);
  }
  update(views: LightView[], ox: number, oy: number, oz: number, time: number, night: number, dust: number, dt: number) {
    this.units.forEach((u, i) => {
      const v = views[i];
      u.beam.visible = u.halo.visible = !!v;
      const L = U.uLamps.value[i];
      if (!v) { L.w = 0; return; }
      if (u.id !== v.id) { u.id = v.id; u.glow = v.lit ? 1 : 0; }
      u.glow = damp(u.glow, v.lit ? 1 : 0, 1.2, dt);
      const g = u.glow, dark = Math.max(night, dust * 0.8), y = v.y + 23.6;
      u.beam.position.set(v.x - ox, y - oy, v.z - oz);
      u.halo.position.copy(u.beam.position);
      const len = lerp(110, 260, dark) * smooth(0, 1, g) + 0.01;
      u.beam.scale.set(len * 0.075, len * 0.05, len);
      u.beam.rotation.set(0.05, time * 0.5 + (v.id % 7), 0);
      (u.beam.material as ShaderMaterial).uniforms.uK.value = g * (0.20 + 0.75 * dark) * (1 + v.chorus);
      const blink = 0.55 + 0.45 * Math.sin(time * 1.6);
      const facing = Math.max(0, Math.cos(wrapPi(time * 0.5 + (v.id % 7))));
      const hm = (u.halo.material as ShaderMaterial).uniforms;
      hm.uK.value = g * (0.5 + 0.7 * dark + facing * 0.2) * (1 + v.chorus) + (1 - g) * (v.next ? 0.34 + 0.22 * blink : 0.08);
      hm.uS.value = lerp(0.62, 1, g) * (1 + v.chorus * 0.5);
      L.set(v.x - ox, y - oy, v.z - oz, g * (0.25 + 1.6 * dark) * (1 + v.chorus));
    });
  }
}

// -- sky rays -----------------------------------------------------------------------------------------------------

const RAYS = 6;
export class SkyRays {
  readonly mesh: InstancedMesh;
  private cx = 0; private cz = 0; private cy = 60;
  private pos: Vector3[] = [];
  private vel: Vector3[] = [];
  private fresh = true;
  /** 0 far and high, 1 flying beside the riders. */
  join = 0;
  constructor() {
    const pos: number[] = [], idx: number[] = [], nor: number[] = [], A = 24, B = 8;
    for (let v = 0; v <= B; v++) for (let u = 0; u <= A; u++) {
      const a = (u / A) * 2 - 1, e = Math.abs(a), t = v / B, lead = -1.5 + 2.3 * e ** 1.7 - 0.3 * Math.exp(-(((e - 0.12) / 0.06) ** 2)), trail = 1.2 + 0.6 * e - 1.5 * e * (1 - e);
      const thick = 0.28 * (1 - e) ** 1.5 * Math.sin(Math.PI * t);
      pos.push(a * 4.2, thick, lerp(lead, trail, t)); nor.push(0, 1, 0);
      if (u < A && v < B) { const k = v * (A + 1) + u; idx.push(k, k + A + 1, k + 1, k + 1, k + A + 1, k + A + 2); }
    }
    const body = new BufferGeometry();
    body.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3)); body.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3)); body.setIndex(idx);
    tint(body, (x, _y, z, _n, o) => { const s = Math.sin(x * 5 + 1) * Math.sin(z * 6 + 2) > 0.72 ? 1 : 0; const c = s ? hex("#bff5ea") : hex("#3a5a78"); o.r = c[0]; o.g = c[1]; o.b = c[2]; o.glow = s; });
    const g = merge([body, tube([[0, 0.05, 1.1], [0, 0.05, 2.6], [0.1, 0.05, 4.2], [0, 0.05, 5.6]], [0.09, 0.05, 0.03, 0.01], 5, hex("#3a5a78"))]);
    const m = new ShaderMaterial({
      side: DoubleSide, uniforms: { ...U },
      vertexShader: /* glsl */ `attribute vec4 aCol; uniform float uTime; varying vec4 vC; varying vec3 vPos, vN;
        void main() { vec3 p = position; float ph = float(gl_InstanceID) * 1.7, t = uTime * 1.5 + ph; float e = abs(p.x) / 4.2;
          float glide = 0.45 + 0.55 * smoothstep(-0.2, 0.6, sin(uTime * 0.23 + ph)); p.y += (sin(t - e * 1.5) * 1.5 * e * e + 0.25 * e) * glide; p.x *= 1.0 - 0.1 * e * abs(sin(t)); p.x += sin(t * 0.7 + p.z) * 0.12 * smoothstep(1.2, 5.0, p.z);
          vec4 w = instanceMatrix * vec4(p, 1.0); vPos = w.xyz; vC = aCol; vN = normalize(mat3(instanceMatrix) * vec3(-cos(t) * p.x * 0.12, 1.0, 0.0)); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `${COMMON_GLSL} varying vec4 vC; varying vec3 vPos, vN;
        void main() { vec3 V = normalize(uEye - vPos), N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0); float l = smoothstep(-0.1, 0.6, dot(N, uSunDir)), th = smoothstep(0.0, 0.8, dot(-N, uSunDir));
          vec3 c = vC.rgb * (uAmb * 0.9 + uLight * (l * 0.9 + th * 0.35)) + vC.rgb * vC.a * uSkyMix.x * 1.6 + uGlow * pow(max(dot(-V, uSunDir), 0.0), 4.0) * 0.3; gl_FragColor = vec4(applyFog(c, mix(uEye, vPos, 0.7)), 1.0); }`,
    });
    this.mesh = new InstancedMesh(g, m, RAYS);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < RAYS; i++) { this.pos.push(new Vector3()); this.vel.push(new Vector3()); }
  }
  update(rx: number, ry: number, rz: number, vx: number, vz: number, ox: number, oy: number, oz: number, time: number, dt: number) {
    if (dt <= 0) return;
    if (this.fresh || Math.hypot(this.cx - rx, this.cz - rz) > 900) { this.cx = rx; this.cz = rz - 200; this.cy = ry + 60; }
    this.cx = damp(this.cx, rx + vx * 2, 0.5, dt); this.cz = damp(this.cz, rz + vz * 2 - 90, 0.5, dt); this.cy = damp(this.cy, ry, 0.8, dt);
    for (let i = 0; i < RAYS; i++) {
      const a = time * 0.11 + i * 1.05, j = smooth(0, 1, this.join), wide = 120 + i * 16, hi = 46 + (i % 3) * 11;
      const side = i % 2 ? 1 : -1;
      _p.set(lerp(this.cx + Math.cos(a) * wide, rx + side * (9 + i * 4) + vx * 0.7, j), lerp(this.cy + hi + Math.sin(time * 0.3 + i) * 7, ry + 7 + (i % 3) * 3.5 + Math.sin(time * 0.8 + i * 2) * 1.5, j), lerp(this.cz + Math.sin(a) * wide * 1.4, rz + vz * 0.9 - 12 - i * 6, j));
      const P = this.pos[i], V = this.vel[i];
      if (this.fresh) P.copy(_p);
      const px = P.x, py = P.y, pz = P.z, k = lerp(0.9, 2.4, j);
      P.x = damp(P.x, _p.x, k, dt); P.y = damp(P.y, _p.y, k * 0.8, dt); P.z = damp(P.z, _p.z, k, dt);
      _e.set((P.x - px) / dt, (P.y - py) / dt, (P.z - pz) / dt);
      const turn = Math.atan2(V.x, -V.z);
      V.lerp(_e, 1 - Math.exp(-2.5 * dt));
      const yaw = Math.atan2(V.x, -V.z), h = Math.max(1, Math.hypot(V.x, V.z)), bank = clamp(wrapPi(yaw - turn) / dt, -1, 1) * 0.7;
      _q.setFromEuler(_eu.set(Math.atan2(V.y, h) * 0.7, -yaw, -bank, "YXZ"));
      _m.compose(_e.set(P.x - ox, P.y - oy, P.z - oz), _q, _s.setScalar(0.85 + (i % 3) * 0.28));
      this.mesh.setMatrixAt(i, _m);
    }
    this.fresh = false;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  reset() { this.fresh = true; }
}
