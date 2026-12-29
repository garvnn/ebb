/** Levels of detail for sculpted meshes. All levels share one vertex buffer; only the index lists differ. */
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { BufferAttribute, BufferGeometry } from "three";

export const lodReady = MeshoptSimplifier.ready;

/** `keep` is the share of triangles at each further level. Falls back to the previous level if nothing can be removed. */
export const levels = (g: BufferGeometry, keep: readonly number[]): BufferGeometry[] => {
  const out = [g], pos = g.attributes.position.array as Float32Array, src = new Uint32Array(g.index!.array);
  for (const k of keep) {
    const want = Math.max(24, Math.floor((src.length * k) / 3) * 3);
    let [idx] = MeshoptSimplifier.simplify(src, pos, 3, want, 0.25);
    // Bundles of thin tubes cannot collapse edge by edge; merge by position instead.
    if (idx.length > want * 1.6) { const [rough] = MeshoptSimplifier.simplifySloppy(src, pos, 3, null, want, 0.5); if (rough.length >= 12) idx = rough; }
    const m = new BufferGeometry();
    for (const n of Object.keys(g.attributes)) m.setAttribute(n, g.attributes[n]);
    m.setIndex(new BufferAttribute(pos.length / 3 > 65535 ? idx : new Uint16Array(idx), 1));
    out.push(idx.length < out[out.length - 1].index!.count ? m : out[out.length - 1]);
  }
  return out;
};
