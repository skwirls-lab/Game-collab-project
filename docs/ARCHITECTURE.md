# Architecture

This document is updated as the build proceeds. It describes where each kind of change goes.

## Packages

| Package | Role | May import |
|---|---|---|
| `packages/shared` | The simulation: movement, combat, abilities, heroes, modes, maps, bots, wire protocol | nothing |
| `packages/server` | Rooms, the tick loop, input buffering, lag compensation, snapshots | `shared` |
| `packages/client/src/core` | DOM-free networking: connection, clock sync, prediction, interpolation, lag simulator | `shared` |
| `packages/client` (rest) | Rendering, characters, effects, audio, input, HUD, menus | `shared`, `client/core` |
| `packages/headless` | A Node client built on `client/core`, the in-process network harness, integration tests, benchmarks | all of the above |

## Where changes go

| Change | Location |
|---|---|
| A balance number | The hero, map or mode data file in `shared` |
| A new hero | One file in `shared/src/heroes`, plus a look and effects in `client` |
| A new kind of ability behaviour | A primitive in `shared/src/abilities` with tests, plus a presentation hook in `client` |
| A new game mode | A state machine in `shared/src/modes` |
| Map layout | Data in `shared/src/maps` |
| How something looks or sounds | `client/src/render`, `characters`, `vfx`, `audio`, `ui` |
| Network behaviour | `shared/src/net` (protocol), `server/src/room`, `client/src/core` |
