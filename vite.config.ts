import { defineConfig, type Plugin } from "vite";

/** In dev the game server lives inside Vite, so `npm run dev` is the whole game on one port. */
const gameServer = (): Plugin => ({
  name: "ebb-game-server",
  async configureServer(server) {
    if (!server.httpServer) return;
    const { attachGameServer, Rooms } = await import("./server/rooms.ts");
    attachGameServer(server.httpServer as import("node:http").Server, new Rooms(), true);
  },
});

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [gameServer()],
  server: { port: 5173 },
  build: isSsrBuild
    ? { target: "node20", emptyOutDir: true, copyPublicDir: false }
    : { target: "es2022", outDir: "dist/client", emptyOutDir: true, chunkSizeWarningLimit: 900 },
  ssr: { noExternal: true },
}));
