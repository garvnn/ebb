---
name: add-landmark
description: Add a new landmark, prop or point of interest to Ebb's desert, or change where existing ones appear. Use for requests like "add a sunken statue" or "make arches rarer".
---

# Add a landmark

Everything in the desert was once in the sea or beside it. If a new thing does not belong to that story, change the thing. It should also do something to a rider: ring, launch, carry, shelter or reveal.

1. **Shape.** In `src/world/props.ts`, build the geometry in `buildProps()` from the helpers there and add its key. Colour goes in vertex colours; alpha is glow, and below -0.5 means stone shading. Add levels of detail to `LOD` if it has more than about 1,500 triangles. `node tests/browser/props.mjs` lists every prop's triangles at each level.
2. **Capacity.** In `src/world/places.ts`, add the key to `CAP`. It is the most that can be drawn at once. Small things that come in crowds also go in `SMALL`, with the distance at which they stop being drawn.
3. **Kind.** Add it to `PlaceKind` and give it a branch in `make()`. Use `this.add` to draw, `cap(...)` for something solid, `p.gates.push` for something to ride through, and `makeRail` for something to grind.
4. **Rarity.** Add it to the tables in the cell builder. There is one table for each region: coral, salt pan and open dunes. Keep each table's total under 0.8, because empty sand is what makes landmarks matter.
5. **Name.** If finding it should feel like a discovery, add names to `NAMES`. Plain, a little sad, never a joke.

Use the `r` that is passed in, never `Math.random()`. Everyone in a room must get the same desert. Adding draws from `r` before existing ones reshuffles every world, so put new draws last where you can, and raise `PROTOCOL` in `shared/protocol.ts` when the layout changes.

Then look at it from riding height, near and far, at sunset and at night:

`node tests/browser/tour.mjs OUT 0.75 newkind:25 newkind:60 newkind:200`
