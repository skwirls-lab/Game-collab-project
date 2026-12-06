# Architecture

Where each kind of change goes, and how the pieces fit. For why things are the way they are, see `HANDOVER.md`.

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

`client/src/game.ts` owns the frame loop: poll input, pump the connection, run the network client (prediction and interpolation), move the camera, update characters, effects and HUD, draw. `core/netClient.ts` is the DOM-free network client that the headless tests also use. `window.__game` exposes read-only state for browser tests.

| Folder | What is in it |
|---|---|
| `app/` | Address parameters (`params.ts`), including `view` |
| `core/` | Connection, lag simulator, clock sync, prediction, interpolation. No DOM |
| `input/` | Keyboard and mouse (`input.ts`), controller (`gamepad.ts`). Both feed one input state; the last device touched sets the on-screen hints |
| `render/` | Toon shader and ink outlines (`toon.ts`), arena (`arena.ts`), other players (`remotePlayers.ts`), projectiles and barriers (`entities.ts`), control point (`objective.ts`), first-person arms (`viewModel.ts`), tracers, post-processing and quality tiers (`post.ts`) |
| `characters/` | The skeleton and proportions (`rig.ts`), costume pieces and weapons (`build.ts`), and the animated character (`character.ts`). A hero's look is the `look` block in its data file |
| `vfx/` | Pooled effects (`effects.ts`) and the table from ability primitive to effect and sound (`hooks.ts`) |
| `audio/` | A synthesiser (`synth.ts`), the sound library (`sounds.ts`) and the engine that plays it (`engine.ts`). No audio files |
| `ui/` | HUD (`hud.ts`), lobby, hero select, scoreboard and results (`matchUi.ts`), landing page, settings, controller menu navigation (`padNav.ts`) |
| `shots/` | Review scenes with no server (`studio.ts`), art-slot pictures (`art.ts`), and the trailer (`trailer.ts`, `trailerMatch.ts`) |

Characters are one skinned mesh plus one outline mesh each, built in code from boxes, cylinders and lathes bound rigidly to one bone apiece, and animated procedurally (no animation files). The outline is an inverted hull whose width is set in view space.

Quality tiers (`QUALITY` in `render/post.ts`): low draws straight to the screen; medium and high add bloom, the halftone and speed-line pass and shadows. Under browser automation at low quality the client draws at half resolution and only every third frame, because software rendering otherwise starves the test server.

## Arena view

The default view for people is an angled camera above the hero (`?view=arena`); first person is `?view=fp`, and stays the default under browser automation. It is a client-only layer. The simulation, server and protocol are the same in both views.

| File | Role |
|---|---|
| `arenaView.ts` | Ties the view together: aim, input conversion, camera, own body, reticle, cutout, bars |
| `input/aim.ts` | Pure maths, unit tested: cursor point to yaw and pitch, screen-relative movement to the hero-relative movement the simulation wants, twin-stick direction |
| `render/arenaCamera.ts` | The camera. All its numbers are in `ARENA_CAM` |
| `render/ownBody.ts` | The player's own full character at the predicted position |
| `render/reticle.ts` | The ring on the ground at the aim point |
| `render/cutout.ts` | The dither that fades arena geometry between the camera and the hero |
| `render/arenaTrim.ts` | Leaves out scenery that is only ever in the way (spawn-room roofs, the wall nearest the camera). Rendering only; collision still uses the map |
| `ui/worldBars.ts` | Health bars and names over heads, floating damage and heal numbers |

Each tick the client works out yaw and pitch from the aim point and the predicted position, turns W A S D from screen directions into hero-relative movement, and drops the jump button. The server receives an ordinary input and cannot tell which view sent it.

## Art slots

Portraits, ability icons, team emblems and posters are PNG files in `assets/art/`, served at `/art/...`. `npm run art` regenerates the placeholders from the game's own renderer. A missing file falls back to a drawn placeholder. See `howto/add-art.md`.

## Connections and restarts

- A player who disconnects mid-match is played by a bot for 30 s and can take the seat back with the token from their welcome message. A second connection with the same token takes the seat over from the first.
- When the server is told to stop it closes every room with the reason "server restarting", which the client shows as a message with a way back to the menu.
- Messages from a connection that was rejected (bad code, full room, wrong version) are ignored.

## Tools

| Command | What it does |
|---|---|
| `npm run sim:balance` | Batches of bot matches with win rates and confidence intervals. Designs: `mixed`, `split`, `swap`, `trios` |
| `npm run bench` | Prediction error, server tick time and bandwidth against their budgets |
| `npm run shots [filter]` | Review screenshots into `artifacts/shots/` |
| `npm run art` | Regenerates placeholder art into `assets/art/` |
| `npm run trailer` | Renders `docs/media/trailer.mp4` frame by frame from a recorded bot match (needs `ffmpeg`) |
| `npm run montage` | Renders `docs/media/arena-montage.mp4`: the same recorded match seen as a player sees it, through the arena view's own camera and interface (`shots/montage.ts`, cut chosen by `shots/montagePlan.ts`) |
