---
name: playtest
description: Ride Ebb in a real browser and look at the result. Use after changing anything a player can see, hear or feel (rider, dunes, landmarks, sky, interface, sound, networking), or when asked to check, screenshot or playtest the game.
---

# Playtest

Numbers passing is not enough here. Take pictures, open them, and judge them.

Start the game with `npm run dev` if port 5173 is not already answering. Put output in a temporary folder, not the project.

## Look

| To see | Run |
|---|---|
| Landmarks at an hour | `node tests/browser/tour.mjs OUT 0.72 light:70:6 ribs:40 arch:50 jelly:20` |
| The riders | `node tests/browser/riders.mjs OUT 0.7 ground` (or `air`, `carve`), then distance and angle |
| The boards | the same, with `SET=boards` in front |
| Any sequence of input | `node tests/browser/play.mjs OUT script.json 1280x720 "/?debug"` |
| A phone | the same, with `TOUCH=1 DPR=2` in front and `390x844` or `844x390` |

`tour` and `riders` write `OUT/sheet.png`. For `play`, combine shots with `sh tests/browser/sheet.sh OUT columns width name name ...`.

A play script is a list of steps: `{"click":"Ride","exact":true}`, `{"down":"Space"}`, `{"up":"Space"}`, `{"wait":600}`, `{"eval":"ebb.auto=true;0"}`, `{"shot":"name"}`. The console's errors are printed at the end.

Useful evals: `ebb.stage.setSeed(777)` for a repeatable world (do this before clicking Ride), `ebb.debug.time(t)`, `ebb.debug.weather({dust:1})`, `ebb.debug.go(x,z)`, `ebb.debug.step(frames)`, `ebb.wear({rider:"nacre",board:"limpet",paint:2})`, `ebb.ui.show("riders")` for the choosing screen, `ebb.stage.setQuality("low")`.

Check at least: golden hour 0.7, sunset 0.75, night 0.9, noon 0.5. A change that flatters one hour often hurts another. After touching sand, light or fog, look at low quality and at a storm too.

## Judge

- Can you see the rider, and the next dune's shape, at a glance?
- Is any text on top of the rider, the light marker or other text?
- Does white text survive crossing the sun?
- Does anything look like a placeholder?

## Measure

- `npm run test:rooms`: several browsers sharing rooms. Required after touching `src/net`, `server` or `shared`.
- `npm run test:parity`: required after touching either terrain file.
- `npm run test:pairs`: every rider, board and finish in the real game. Required after touching `src/rider`.
- `npm run test:gpu`: what a frame costs the graphics chip at each setting. A new effect should not add more than about half a millisecond at medium.
- `node tests/browser/perf.mjs medium`: frame time by stage, also with the processor slowed five times.
- `node tests/browser/audio.mjs`: loudness of each soundscape. Music alone should sit within about 6 dB of cruising wind. Nothing should clip. Each kind of ground should stand apart from plain sand.
- `npm run bots -- CODE 7` fills a room. Labels and frame rate behave differently with eight riders than with two.

Headless Chrome on a computer cannot tell you how a real phone performs. Say so when reporting.
