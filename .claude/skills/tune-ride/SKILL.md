---
name: tune-ride
description: Change how riding feels in Ebb (speed, jumps, air time, carving, tricks, crashes, dune size) without breaking the balance. Use when a request mentions physics, handling, difficulty, flow, airtime or terrain shape.
---

# Tune the ride

All feel lives in two tables: `TUNE` in `src/rider/body.ts` and `SHAPE` / `WAVES` in `src/world/terrain.ts`.

1. Run `npm run test:sim` first and keep the output. It takes about a second.
2. Change one number.
3. Run it again and compare.

## What good looks like

| | With the button | Steering only |
|---|---|---|
| Median speed | 34 to 36 m/s | 28 to 29 m/s |
| Time in the air | 32 to 41% | 18 to 22% |
| Hops over 1 s, per minute | 9 to 12 | 4 to 6 |
| Tumbles, stalls | 0 | 0 |

The gap between the columns is the skill in the game. If a change closes it, the button has stopped mattering. The autopilot also never fails a trick on purpose, so real players tumble more than it does.

## What the numbers do

- `heavyDown`, `heavyUp`: reward and price of holding. Raise both or the button becomes "always hold".
- `popMin`, `popCharge`, `chargeTime`: jump height and how long you must hold for it.
- `gravity`, `airGravity`: lower air gravity gives floatier jumps and more time for tricks.
- `grip`, `carveKeep`: how sharply you turn and how much speed it costs.
- `megaAmp`, `medAmp`: big and medium dunes. More height means more speed and more air together.

After changing terrain, also run `npm run test:parity` and `npm run test:unit`. Then use the `playtest` skill, because camera and landings can look wrong while the numbers look fine.

Changing terrain changes every existing room code's world. Raise `PROTOCOL` in `shared/protocol.ts` so that old and new clients cannot share a room and see different ground.
