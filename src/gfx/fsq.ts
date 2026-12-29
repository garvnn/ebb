import { BufferAttribute, BufferGeometry, Mesh, OrthographicCamera, type ShaderMaterial, type WebGLRenderer, type WebGLRenderTarget } from "three";

const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
const geo = new BufferGeometry();
geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const mesh = new Mesh(geo);
mesh.frustumCulled = false;

export const FSQ_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const drawQuad = (r: WebGLRenderer, m: ShaderMaterial, target: WebGLRenderTarget | null) => {
  mesh.material = m;
  r.setRenderTarget(target);
  r.render(mesh, cam);
};
