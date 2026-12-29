# How it works

```
shared/protocol.ts   messages and packed motion, used by both sides
server/rooms.ts      rooms, clock, relay, races, reconnection
server/index.ts      production web server
src/main.ts          starts the game
src/game/            the loop, camera, friends, hints
src/rider/           physics, riders, boards, cloth, tracks
src/world/           dunes, landmarks, sky, weather, tide, creatures
src/gfx/             shared shader code, shadows, particles, final image
src/net/             connection, clock sync, prediction of other riders
src/audio/           synthesised sound and music
src/ui/              everything written on screen
```

## Ground

`world/terrain.ts` is the height function: three trains of asymmetric waves (430 m, 131 m and 43 m), long knife-edged ridges and channels that run downhill, all bent and faded by noise, on a plane that falls 16.5 cm per metre. `world/terrainGLSL.ts` is the same function for the GPU. Both read their numbers from `SHAPE`, `WAVES` and `LAYERS`, so **change constants there, never in one copy only**, then run `npm run test:parity`.

The world is drawn relative to an origin that moves with you in steps of 1024 m. Without that, positions lose precision and the ground starts to shiver after a few kilometres.

What the sand looks like up close is in `gfx/sand.ts`: grains, and ripples grown from random waves of nearly one length, so their crests fork and end the way wind ripples do. The dunes and the tracks cut into them share it. `rider/wake.ts` lays the tracks as real raised and sunken geometry.

## Riding

`rider/body.ts` has no drawing in it, so it also runs in tests and bots. `TUNE` at the top holds every number that affects feel. Modes are `ground`, `air`, `rail` and `tumble`.

`rider/model.ts` poses the rider from the physics each frame. There are no animation clips.

## Riders and boards

| File | Holds |
|---|---|
| `rider/cast.ts` | Each rider: seven stats, weight, build, stance, clothes |
| `rider/boards.ts` | Each board: six stats, four kinds of ground, shape, finishes, trail |
| `rider/loadout.ts` | `combine()`, which turns a rider and a board into the `Tune` the body rides on |
| `rider/figure.ts`, `rider/deck.ts` | Sculpt the riders and the boards |
| `ui/picker.ts` | The choosing screen. Its bars are read back from the `Tune`, never from the cards |
| `game/portraits.ts` | Takes the little pictures with the game's own renderer |

Every rider's stats add up to 36, every board's to 30, and every board's footing to 20. `npm run test:balance` checks that no pairing beats another at everything and that each stat shows up on the sand.

A choice is three short fields (`Loadout`). It is saved in the browser, sent when joining, and sent again when it changes. An unknown rider or board falls back to the first one.

## Weather and wind

`world/weather.ts` works out the weather from the seed and the room's clock. Wind drives the streams of sand over the crests and the drifting grains. Cloth answers to the rider's own speed instead, so it always shows how fast you are going. `world/devils.ts` places dust devils from the seed and the clock alone, so friends meet the same one.

## Playing together

1. The room code gives everyone the same world.
2. The server keeps one clock. Weather, day and tide are functions of it.
3. Clients send their motion 20 times a second in 57 bytes. The server forwards the latest from each rider and never queues old ones.
4. Each client predicts friends forward to the present and eases out the error.

Measured with real browsers and a simulated 121 ms round trip, friends were drawn a median of 2 cm from where they really were. The 95th percentile varies from run to run, between about 0.4 m and 1.2 m.

When a connection drops, the rider is marked away and keeps their seat for 60 seconds. A client reconnects with its seat token. If the server itself restarts, the first player back restores the time of day.

## Speed

Quality starts from a guess about the device, and then `ResolutionGovernor` lowers render resolution before anything else if frames run late. On an Apple laptop at medium the game's own code uses about 2.5 ms of each frame, and drawing one costs the graphics chip about 3 ms at 1280×720. `node tests/browser/perf.mjs medium` and `npm run test:gpu` measure both again.

The three settings (`core/quality.ts`) differ in sharpness, shadow detail, light shafts, number of particles, and how far away the finest dunes are drawn. Low is meant for older phones.

## Tools for looking at things

Add `?debug` to the address to get `window.ebb`:

```js
ebb.debug.time(0.75)              // sunset; null lets time run again
ebb.debug.weather({ dust: 1 })    // sandstorm; null lets it change again
ebb.debug.go(0, -5000)            // go somewhere; downhill is negative z
ebb.debug.find("ribs")            // nearest landmarks of a kind
ebb.auto = true                   // let the autopilot ride
```
