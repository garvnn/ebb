/** One tight shadow map around the rider for figures and landmarks. Dunes shade themselves through the bake. */
import { DepthTexture, DoubleSide, HalfFloatType, LessEqualCompare, LinearFilter, MeshBasicMaterial, NearestFilter, OrthographicCamera, type Scene, UnsignedIntType, Vector3, WebGLRenderTarget, type WebGLRenderer } from "three";
import { U } from "./shared.ts";

export class PropShadow {
  private rt: WebGLRenderTarget;
  private cam: OrthographicCamera;
  private mat = new MeshBasicMaterial({ side: DoubleSide, colorWrite: false });
  private half: number;
  private res: number;
  private r = new Vector3(); private u = new Vector3(); private p = new Vector3();

  constructor(res: number, half = 52) {
    this.res = res; this.half = half;
    this.rt = new WebGLRenderTarget(res, res, { minFilter: NearestFilter, magFilter: NearestFilter });
    const d = new DepthTexture(res, res, UnsignedIntType);
    d.minFilter = d.magFilter = LinearFilter;
    d.compareFunction = LessEqualCompare;
    this.rt.depthTexture = d;
    this.cam = new OrthographicCamera(-half, half, half, -half, 1, 420);
    this.cam.layers.set(1);
    U.uShadowTex.value = d;
    U.uShadowP.value.set(1, 1.35 / res, 0.0006, 0);
  }

  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); this.mat.dispose(); }

  render(gl: WebGLRenderer, scene: Scene, focus: Vector3, light: Vector3, strength: number) {
    U.uShadowP.value.x = strength > 0.02 ? 1 : 0;
    if (strength <= 0.02) return;
    const c = this.cam;
    // Snap to texels in light space, otherwise edges crawl.
    c.up.set(0, 1, 0);
    c.position.copy(light).multiplyScalar(200);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    this.r.setFromMatrixColumn(c.matrixWorld, 0); this.u.setFromMatrixColumn(c.matrixWorld, 1);
    const texel = (this.half * 2) / this.res;
    const a = Math.round(focus.dot(this.r) / texel) * texel, b = Math.round(focus.dot(this.u) / texel) * texel;
    this.p.copy(this.r).multiplyScalar(a).addScaledVector(this.u, b).addScaledVector(light, focus.dot(light) + 200);
    c.position.copy(this.p);
    c.updateMatrixWorld();
    c.updateProjectionMatrix();
    U.uShadowMat.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    const prev = scene.overrideMaterial;
    scene.overrideMaterial = this.mat;
    gl.setRenderTarget(this.rt);
    gl.clear();
    gl.render(scene, c);
    scene.overrideMaterial = prev;
  }
}
