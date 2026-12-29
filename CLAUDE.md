# Ebb

A browser sandboarding game. Read `docs/ARCHITECTURE.md` before a first change.

- The world must be identical for everyone in a room: use the seeded generators, never `Math.random()`, for anything placed in it.
- Terrain exists twice, in `terrain.ts` and `terrainGLSL.ts`. Change both or neither, then run `npm run test:parity`.
- `src/rider/body.ts` stays free of drawing and browser code. Tests and bots run it in Node.
- No image, model or audio files. Everything is generated.
- Words on screen are few, plain and calm.
- Before saying a visible change works, look at it (`playtest` skill).
- `npm run typecheck && npm test` should pass before finishing.
