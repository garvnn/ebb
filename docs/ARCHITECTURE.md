# How it works

```
shared/protocol.ts   messages and packed motion, used by both sides
server/rooms.ts      rooms, clock, relay, races, reconnection
server/index.ts      production web server
src/main.ts          starts the game
src/game/            the loop, camera, friends, hints
src/rider/           physics, body, cloth, tracks
src/world/           dunes, landmarks, sky, weather, tide, creatures
src/gfx/             shared shader code, shadows, particles, final image
src/net/             connection, clock sync, prediction of other riders
src/audio/           synthesised sound and music
src/ui/              everything written on screen
```

## Ground

`world/terrain.ts` is the height function: three trains of asymmetric waves (430 m, 131 m and 43 m), bent and faded by noise, on a plane that falls 16.5 cm per metre. `world/terrainGLSL.ts` is the same function for the GPU. Both read their numbers from `SHAPE`, `WAVES` and `LAYERS`, so **change constants there, never in one copy only**, then run `npm run test:parity`.

The world is drawn relative to an origin that moves with you in steps of 1024 m. Without that, positions lose precision and the ground starts to shiver after a few kilometres.

## Riding

`rider/body.ts` has no drawing in it, so it also runs in tests and bots. `TUNE` at the top holds every number that affects feel. Modes are `ground`, `air`, `rail` and `tumble`.

`rider/model.ts` poses the rider from the physics each frame. There are no animation clips.

## Playing together

1. The room code gives everyone the same world.
2. The server keeps one clock. Weather, day and tide are functions of it.
3. Clients send their motion 20 times a second in 57 bytes. The server forwards the latest from each rider and never queues old ones.
4. Each client predicts friends forward to the present and eases out the error.

Measured with real browsers and a simulated 113 ms round trip, friends were drawn a median of 3 cm from where they really were, and 23 cm at the 95th percentile.

When a connection drops, the rider is marked away and keeps their seat for 60 seconds. A client reconnects with its seat token. If the server itself restarts, the first player back restores the time of day.

## Speed

Quality starts from a guess about the device, and then `ResolutionGovernor` lowers render resolution before anything else if frames run late. The game's own code uses about 1.3 ms of each frame on an Apple laptop. `node tests/browser/perf.mjs medium` measures it again.

## Tools for looking at things

Add `?debug` to the address to get `window.ebb`:

```js
ebb.debug.time(0.75)              // sunset; null lets time run again
ebb.debug.weather({ dust: 1 })    // sandstorm; null lets it change again
ebb.debug.go(0, -5000)            // go somewhere; downhill is negative z
ebb.debug.find("ribs")            // nearest landmarks of a kind
ebb.auto = true                   // let the autopilot ride
```
