import "./ui/style.css";
import { cleanCode, validCode } from "../shared/protocol.ts";
import { Game } from "./game/game.ts";
import { lodReady } from "./gfx/lod.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!, root = document.querySelector<HTMLElement>("#ui")!;
const m = /^\/r\/([^/?#]+)/.exec(location.pathname), code = cleanCode(m?.[1] ?? "");

const supported = (() => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } })();
if (!supported) {
  root.innerHTML = `<div class="boot"><p>Ebb needs WebGL 2 to draw the desert. A current version of Chrome, Edge, Firefox or Safari has it, with hardware acceleration turned on.</p></div>`;
} else {
  // Let the boot screen paint before the heavy work of sculpting the world starts.
  requestAnimationFrame(() => setTimeout(async () => {
    await lodReady;
    const game = new Game(canvas, root, validCode(code) ? code : "");
    if (new URLSearchParams(location.search).has("debug")) (window as unknown as { ebb: Game }).ebb = game;
    game.start();
  }, 0));
}
