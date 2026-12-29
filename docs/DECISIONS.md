# Why this stack

The game has to open from a link on a phone and be riding a few seconds later. That one requirement decided most of what follows.

**Chosen:** TypeScript, [Three.js](https://github.com/mrdoob/three.js) on WebGL2 with custom shaders, Vite, a small Node server using [ws](https://github.com/websockets/ws), and [meshoptimizer](https://github.com/zeux/meshoptimizer) for levels of detail. The script is about 270 kB compressed.

## The repositories in the brief

Checked in December 2026. Licences are as reported by GitHub.

| Project | Licence | Runs in a browser? | Verdict |
|---|---|---|---|
| [Godot](https://github.com/godotengine/godot) | MIT | Yes, as WebAssembly | **No.** Web export uses only the Compatibility renderer on WebGL2, so its better lighting is unavailable there, and players download an engine before the game. Threads need special server headers. Best choice if this were a desktop game. |
| [Jolt Physics](https://github.com/jrouwe/JoltPhysics) | MIT | Yes, through JoltPhysics.js | **No.** A board on a height function is one contact with an exact answer. A rigid-body solver would add a download and take away control over how the ride feels. |
| [Terrain3D](https://github.com/TokisanGames/Terrain3D) | MIT | Experimental, and its docs report problems on iOS | **No.** Needs Godot, and is built for authored maps of a fixed size. |
| [FastNoiseLite](https://github.com/Auburn/FastNoiseLite) | MIT | Yes, JS and GLSL | **No, narrowly.** The dunes need exact slopes from the same function on CPU and GPU. A custom gradient noise returns its derivative directly and costs about 40 lines. |
| [Material Maker](https://github.com/RodZill4/material-maker) | MIT | It is an authoring tool | **No.** It makes image files, and there are none here. The grain and ripples of the sand are generated when the game starts. |
| [Effekseer](https://github.com/effekseer/Effekseer) | MIT | Yes, through EffekseerForWebGL | **No.** Spray, sparks and dust are one instanced particle shader that shares the scene's light and fog. |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | MIT | Yes | **Yes.** Simplifies the generated landmarks at load. Together with casting shadows only from nearby props, it took a busy view from 4.9 million triangles to about 0.8 million. |
| [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | GitHub cannot classify the file; read it before use | Can be compiled | **No.** Plays back authored clips. Riders here are posed from physics every frame, so there are no clips. |
| [Voxel Tools](https://github.com/Zylann/godot_voxel) | MIT | Only inside a Godot web build | **No.** Dunes have no caves or overhangs, so voxels would cost a lot for nothing. |
| [Recast](https://github.com/recastnavigation/recastnavigation) | Zlib | Can be compiled | **No.** Nothing in the desert needs to find a path. |

Sources for the web export limits: [Godot, exporting for the web](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_web.html), [Terrain3D, mobile and web](https://terrain3d.readthedocs.io/en/latest/docs/mobile_web.html).

## The alternatives

| Project | Licence | Verdict |
|---|---|---|
| Three.js | MIT | **Yes.** A thin layer over WebGL2 that stays out of the way of custom shaders. |
| Babylon.js | Apache-2.0 | A good engine, but its strengths (materials, editor, built-in physics) are the parts this game replaces. |
| Rapier | Apache-2.0 | Same reasoning as Jolt. Worth adding if loose objects ever need to collide. |
| Colyseus | MIT | Synchronises shared state through a schema. This game has almost no shared state: the world comes from the room code, and riders are 57 bytes each. A purpose-built room server is about 350 lines and gives exact control over reconnection. |

## Choices worth knowing about

**The world is a function, not data.** `height(x, z)` depends only on the room code. Friends never exchange terrain, a room costs the server a few kilobytes, and nothing has to load as you ride.

**Each player simulates their own rider.** Your board answers your thumb immediately, whatever the connection. The cost is that a modified client could cheat. For a game about riding with friends that is the right trade. A public leaderboard would need server-side checks.

**Riders and boards change the physics, not a multiplier on top.** `combine()` returns the same table of numbers the body always used, so a stat cannot be shown without being felt. The cost is that a new rider or board has to be measured, which `npm run test:balance` does in a few seconds.

**Physics runs at a fixed 120 steps a second,** separate from the display, so the ride feels the same at 30, 60 or 144 frames.

**WebGL2, not WebGPU.** It works on every phone and laptop the game is aimed at.
