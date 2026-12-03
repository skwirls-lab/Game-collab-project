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
| A new game mode | Rules in `shared/src/match/match.ts`, wired into `stepMatch` in `match/flow.ts` |
| Match length, capture time, respawn of packs | `MATCH_RULES` in `shared/src/match/match.ts` |
| How bots play | `shared/src/bots` |
| Map layout | Data in `shared/src/maps` |
| How something looks or sounds | `client/src/render`, `characters`, `vfx`, `audio`, `ui` |
| Network behaviour | `shared/src/net` (protocol), `server/src/room`, `client/src/core` |

## One server tick

`Room.step` in `server/src/room/room.ts`:

1. `stepWorld` (shared): each player's `stepPlayer` with that tick's input (from the network, or from a bot brain), which returns intents; `resolveIntent` turns intents into hits, projectiles and effects, rewinding other players to what the shooter saw; `stepEntities`; `stepVitals`; then `stepMatch` advances the phase timer, the objective and health packs.
2. The room's own flow, which is seating and nothing else: start the countdown when hero select ends, fill seats with bots, start the rematch after the results, expire reconnect grace.
3. Events raised this tick are queued for each connection; every second (or on change) a roster goes out; every second tick a snapshot.

The client runs the same `stepPlayer` for the local hero a few ticks ahead and corrects itself from each snapshot.

## Match flow

`lobby → heroSelect → countdown → playing → results → heroSelect`. The phase lives in `WorldState.match` and travels in every snapshot. Rules about who may do what (one of each hero per team, hero swap only in the spawn room, auto pick that fills roles) are in `shared/src/match/roster.ts`; the room applies them to its seats.

Room modes: `control` and `tdm` run that flow on Beacon Yard; `range` is the practice range; `free` is a no-rules room on the test arena used by netcode tests.

## Maps

A map is data (`shared/src/maps`): boxes with material tags, spawn points, spawn rooms, the control point, health packs and a waypoint graph. `maps/build.ts` builds one team's half and mirrors it. `maps/beaconYard.test.ts` walks every waypoint link and checks symmetry, walk time and sight lines, so a layout change that breaks play fails a test.

## Bots

A bot is a `Brain`: `think(world, env, self)` returns one tick of input, exactly what a client would send. `shared/src/bots/bot.ts` `createBot(level, seed)` is the real one; it is pure and seeded.

Each tick it: works out who it can see (range, field of view, line of sight); picks a target; decides whether a teammate needs healing; keeps or changes its plan (objective, follow, hunt, retreat) and the waypoint route for it (`bots/nav.ts`); notices if it is stuck and gets itself out; chooses how to move (close in, back off, strafe, hold the point); turns its aim at a limited rate with a wandering error; fires when the aim is good enough and its reaction time has passed; and every few ticks considers each ability by what that ability is for.

`BOT_LEVELS` is the difficulty table. `abilityUse` and `preferredRange` are everything a bot knows about a hero, and both read the hero's data. `bots/simulate.ts` plays whole bot matches without a network; `npm run sim:balance` prints statistics from batches of them.

## Client

`client/src/game.ts` owns the frame loop. `core/netClient.ts` is the DOM-free network client that the headless tests also use. `ui/hud.ts` is the hero's own HUD; `ui/matchUi.ts` is everything about the match (lobby, hero select, objective, scoreboard, results). `window.__game` exposes read-only state for browser tests.
