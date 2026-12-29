/** A board on its own, to be looked at: on the choosing screen and in its little pictures. */
import { Group, Mesh, type ShaderMaterial } from "three";
import { surface } from "../gfx/surface.ts";
import { type BoardDef, paintOf } from "./boards.ts";
import { buildDeck } from "./deck.ts";

/** What each kind of deck is made of. */
export const deckMaterials = () => ({ lacquer: surface({ gloss: 0.8, art: true }), wood: surface({ gloss: 0.3, art: true }), glass: surface({ gloss: 0.9, glass: true, art: true }) });
export const materialFor = (b: BoardDef, m: ReturnType<typeof deckMaterials>): ShaderMaterial => (b.deck === "glass" ? m.glass : b.deck === "planks" || b.deck === "tread" ? m.wood : m.lacquer);

export class BoardStand {
  readonly root = new Group();
  private mats = deckMaterials();
  private solid = surface();
  private slab = new Mesh();
  private fittings = new Mesh();
  private key = "";

  constructor() {
    this.fittings.material = this.solid;
    this.root.add(this.slab, this.fittings);
    this.root.traverse((o) => { o.layers.enable(1); o.frustumCulled = false; });
  }
  set(b: BoardDef, paint: number) {
    const key = `${b.id}:${paint}`;
    if (key === this.key) return false;
    this.key = key;
    const { slab, fittings, art } = buildDeck(b, paintOf(b, paint)), m = materialFor(b, this.mats);
    this.slab.geometry = slab; this.fittings.geometry = fittings;
    this.slab.material = m;
    m.uniforms.uArt.value = art;
    return true;
  }
  dispose() { this.root.removeFromParent(); this.solid.dispose(); for (const m of Object.values(this.mats)) m.dispose(); }
}
