---
name: tune-ride
description: Change how riding feels in Ebb (speed, jumps, air time, carving, tricks, crashes, dune size) without breaking the balance. Use when a request mentions physics, handling, difficulty, flow, airtime or terrain shape.
---

# Tune the ride

The ride everyone shares lives in two tables: `TUNE` in `src/rider/body.ts` and `SHAPE` / `WAVES` in `src/world/terrain.ts`.

How riders and boards differ from it lives in `src/rider/cast.ts` and `src/rider/boards.ts`. `combine()` in `src/rider/loadout.ts` decides how much a point is worth. See the last section.

1. Run `npm run test:sim` first and keep the output. It takes about a second.
2. Change one number.
3. Run it again and compare.

## What good looks like

| | With the button | Steering only |
|---|---|---|
| Median speed | 34 to 36 m/s | 28 to 31 m/s |
| Time in the air | 31 to 43% | 15 to 19% |
| Hops over 1 s, per minute | 8 to 13 | 3 to 5 |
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

## Riders and boards

Budgets are fixed: a rider's stats add up to 36, a board's to 30, and a board's footing to 20. Take a point from somewhere to add one.

1. Change `cast.ts`, `boards.ts` or `combine()`.
2. Run `npm run test:balance`. It rides all 42 pairings and fails if one beats another at everything, if one cannot be ridden, or if a stat does not show up on the sand.
3. Run `npm run test:pairs` with the dev server up if you changed a shape or added someone.

The bars on the choosing screen are read back from the `Tune`, so they follow by themselves.

A new rider needs a silhouette you can tell apart at 100 m, a stance of their own and one gift. A new board needs a job no other board does.
