# Handover

For an agent with no context who will build the real game in a new repository. This repository is a disposable proof of concept; read it for what it proved and take what is marked reusable.

Read in this order: this file, `PRD.md` (what was asked for), `ARCHITECTURE.md` (where things are), `howto/collaboration.md` (how three people and their agents share one repository), then `INSTRUCTIONS.md` (the build procedure, with the corrections in section 8 below).

## 1. What this is

A 3v3 first-person hero shooter that runs in a browser tab.

- **Play link:** https://test-hero-shooter.web.app
- **Trailer:** `docs/media/trailer.mp4`
- **Stack:** TypeScript throughout. three.js client, Node server with `ws`, Rapier for collision, Vite, Vitest, Playwright. No game engine, no art files, no audio files.
- **Hosting:** client on Firebase Hosting, server on Cloud Run (scales to zero), project `test-hero-shooter`, region `us-east1`. Deployment is keyless through Workload Identity Federation; the repository holds no secrets.
- **People:** a parent and two sons, each directing an AI agent. None of them reads code for a living. Documents for them must be plain.

## 2. What was built

| Area | State |
|---|---|
| Netcode | Authoritative server at 60 ticks a second, snapshots at 30. Client prediction with reconciliation, interpolation of others, lag compensation with up to 400 ms of rewind, reliable events carried on snapshots, reconnect with a seat token |
| Simulation | One deterministic TypeScript library used by server, client and bots. Bit-identical in Node and Chromium (tested) |
| Abilities | Composed from data: hitscan, projectile, beam, melee, area, dash, leap, barrier, status, heal, zone and so on. A hero is one data file |
| Heroes | Six, two per role: Bulwark and Ravager (tank), Skirmisher and Longshot (damage), Mender and Hexer (support). Each has a primary, two cooldown abilities and a charged ultimate |
| Modes | Control (hold the point to 100%) and Team Deathmatch, on one mirrored map, Beacon Yard. A practice range. A short-match option |
| Bots | Fill empty seats. Three levels. They read a hero's data to decide how to use it, so a new hero built from existing primitives needs no bot code |
| Look | Cel shading, ink outlines, halftone and speed lines, lettered sound words. Articulated humanoid characters built and animated in code, with a distinct silhouette per hero. First-person arms and weapons |
| Sound | 72 synthesised sounds: weapons per hero, hits, abilities, ultimates (different for allies and enemies), footsteps, objective and announcer stingers |
| Interface | Landing page, lobby with room codes, hero select, HUD, scoreboard, results, settings, friendly error messages. Keyboard and mouse, and controller, at the same time |
| Art slots | Portraits, icons, emblems and posters load from PNG files; placeholders are rendered by the game itself |
| Tools | Balance simulator, benchmark, screenshot studio, trailer renderer |
| Tests | 415 unit, 60 integration (netcode, full matches, soak, resilience, fuzz), 25 browser. All green locally and in CI |

## 3. Acceptance criteria

| | Criterion | Result |
|---|---|---|
| D1 | Six humans join from a shared link | Built and tested with simulated and browser clients. Needs a human playtest on different networks (`PLAYTEST.md`) |
| D2 | A full match start to finish, and a rematch | Met (integration and browser tests) |
| D3 | Smooth own movement and fair hits at 100 ms with jitter | Met in tests: prediction error under 0.5 cm at the 99th percentile from 0 to 200 ms. Feel needs a playtest |
| D4 | Three heroes fully playable | Met |
| D5 | Six heroes | Met |
| D6 | Solo play with bots | Met |
| D7 | New hero from one data file | Met (a test hero in CI; the second trio added no engine code) |
| D8 | Articulated characters, effects and sound for everything | Met by review of screenshots and the trailer. Nobody has seen it running on a graphics card or heard the sound; see section 7 |
| D9 | 60 fps at 1080p on integrated graphics | Not measured: the build machine has no graphics card. Proxies are well inside budget (about 100 draw calls and 96,000 triangles mid-fight). Owner check in `PLAYTEST.md` |
| D10 | CI under 10 minutes | Just missed: the last full run was green in 10.5 minutes, of which the browser suite is about 6. See sections 6 and 7 |
| D11 | Under 1 USD a month, budget alerts | Scale-to-zero is configured. The cost and the alert are the owner's to check |
| D12 | Art slots work | Met (a test swaps an image) |

## 4. Measured numbers

| What | Value | Budget |
|---|---|---|
| Server tick, full 3v3 with bots | mean 0.15 ms, 99th percentile 0.45 ms | 1.5 ms, 4 ms |
| Bandwidth per client, full 3v3 | 9.5 kB/s down, 2.8 kB/s up | 10, 3 |
| Prediction error, 0 to 200 ms round trip | mean 0.01 cm, 99th percentile 0.25 to 0.5 cm | no visible correction |
| Draw calls, medium quality, mid-fight | about 100 | 300 |
| Triangles, medium quality | about 96,000 | 250,000 |
| Heap over 25 s of fighting | flat (30.2 to 31.0 MB) | no steady growth |
| Client bundle | 1.9 MB compressed, including Rapier | 3 MB |
| Cold load to menu, local build | 1.3 s | 3 s |
| Bot match simulation | about 1.5 s of one core per match | |
| Trailer render | about 10 minutes for 57 s at 720p | |

Bandwidth has almost no headroom. Snapshots are full state, not deltas; a seventh player or more entities will need delta compression.

Balance (medium bots, 480 matches per mode, intervals about ±6 points): every hero wins 43 to 57% in both modes. Full tables are in section 9.

## 5. What worked, and should be reused as it is

- **The central rule.** All gameplay in one pure, deterministic library shared by server, client, bots and tools; time in ticks, randomness from a seeded generator; lint enforcing the import boundaries. Everything else here rests on it: prediction, the balance simulator, virtual-time tests, the trailer.
- **Deterministic trigonometry.** Node and Chrome disagree in the last bit of `Math.sin`, `cos`, `atan2` and `exp`. `shared/math/trig.ts` replaces them and lint forbids the originals. Without this, prediction drifts.
- **Inputs tagged with their tick, client running slightly ahead.** Late input costs one repeated input instead of a correction. The lead controller waits for clock sync before adapting.
- **Lag compensation to what the shooter drew.** The server rewinds targets to the interpolated position the client would have shown, not to a simulation tick.
- **Abilities as data over a fixed set of primitives.** Three heroes were added with no engine change, and bots played them unaided.
- **Bots that are just an input source.** A bot produces the same input a client sends. The same brain drives seats on the server, the offline match simulator and scripted browser clients.
- **The in-process network harness** (`packages/headless`). Real client and server code over simulated links in virtual time: a three-minute match with lag and loss runs in seconds. It found most netcode bugs.
- **`window.__game` for browser tests.** Tests wait on game state, never on time.
- **Keyless deployment**, including the fallback for organisations that block public Cloud Run invokers (the workflow disables the invoker check instead of granting `allUsers`).
- **Characters and art built in code.** One skinned mesh and one outline mesh per character, rigid one-bone skinning, procedural animation. No asset pipeline, and three hero looks were added by an agent in an afternoon.
- **The screenshot studio and the review loop.** An agent cannot see the game running; fixed review scenes and a rubric made visual work checkable. The same scenes generate the placeholder art.
- **The balance simulator with honest statistics.** Paired sides, confidence intervals and a side check. An earlier version without them pointed the wrong way.

## 6. What to do differently

- **Budget for software rendering in tests from the start.** The visual overhaul made every browser test slow and several flaky, because the test browser draws on the processor and starved the test server. The cure was drawing at half resolution and every third frame under automation. Decide this before the art, and keep one cheap scene for netcode browser tests.
- **Split CI.** One `verify` job runs everything in sequence. Run lint and unit tests, integration tests and browser tests as parallel jobs, and the ten-minute target is easy.
- **Give one agent one area at a time.** Parallel agents on HUD, heroes and server work collided in `game.ts` and left the tree failing checks mid-edit. Small pull requests per the collaboration guide avoid this.
- **Split `game.ts`.** It is the frame loop, the effects dispatcher, the camera and the test surface in one 700-line file.
- **Send delta snapshots.** See section 4.
- **Let players collide, or decide not to on purpose.** Players pass through each other and barriers do not block movement. That kept prediction simple; it will feel wrong in a melee-heavy game.
- **Tune with people.** Bots are a rough proxy. The support and tank numbers moved a long way to balance bot matches (Mender healing down 30%, Ravager health 400 to 500) and may be wrong for humans.
- **Run CI browser tests on full Chromium.** Playwright's default headless shell grants a pointer lock but reports no mouse movement under it, so mouse look could not be tested there. The config now sets `channel: 'chromium'`.
- **Self-host a display font.** The interface asks for Bangers and falls back to Impact; no font file is shipped.
- **Add aim assist for controllers** if controller players are to compete with mouse players.
- **Match rules before balance.** Control matches average 2.8 minutes against a 3 to 7 minute target, and ultimates come once or twice a match. Fix match length first (`MATCH_RULES.control.secPerPercent`, about 1.1), then retune ultimate costs.

## 7. Known issues

- **Never seen on a graphics card, never heard.** All visual checks were screenshots from software rendering; frame rate on real hardware is unmeasured; sound was checked by level meters only. A controller has only been tested through a simulated one.
- **CI is slow and was flaky.** The last run is green (10.5 minutes, against a job limit of 15). Getting there took six rounds: the runner draws about one frame a second at medium quality, which exposed two real input bugs (a key pressed just after a panel closed, or during a slow frame, was lost) and several test races. One run also hung downloading the browser. Expect an occasional red run until CI is split and has more headroom.
- **Balance** is inside the target band only as point estimates. Mender is probably still ahead of Hexer in Control. Deathmatch may slightly favour the west side (51 to 55%).
- **Control matches are short** and ultimates rare (see section 6).
- **A self-cast regeneration is one tick short** (Catch Breath heals 149.2, not 150).
- **Same-tick trades** go to the lower player id.
- **Bots do not use the gantry** and never jump between levels.
- **Ability icons are muddy** at HUD size.
- **Missing art files log a 404** in the console before the placeholder appears.
- **The trailer** washes out for about a second at the first ultimate, and its footage depends on hero numbers, so re-rendering after a balance change picks different moments.
- **The repository holds a 24 MB video.** Keep media out of the real repository or use release assets.

## 8. Corrections to `INSTRUCTIONS.md`

| Section | It says | What was done, and why |
|---|---|---|
| 5.3 | A plain input queue on the server | Inputs carry the tick they are for and the client runs ahead; see section 5 |
| 5.3 | A separate `lobby` message | One `command` message for all lobby and match requests, a `roster` message on change, and a match block on every snapshot (protocol version 3) |
| 5.3 | A separate reliable channel | Reliable events ride on snapshots with ids and are acknowledged by inputs |
| 5.5 | Rewind limit 250 ms | 400 ms. The shooter's view trails by interpolation delay plus round trip plus input lead; 250 ms cannot cover the 200 ms test the same document requires |
| 5.7 | Hero numbers | Changed by the balance loop; section 9 lists every change |
| 5 (map) | Beacon Yard about 56 by 36 m | 72 by 40 m, to keep the 8 to 10 second walk from spawn to point |
| 5 (modes) | Two modes | Added `range` and `free` room modes and a short-match option |
| 0.6 | Dockerfile under `packages/server` | At the repository root: the image build needs `packages/shared` |
| 0.7 | `gcloud run deploy --source` | The image is built in GitHub Actions and pushed to Artifact Registry, to avoid Cloud Build's default service account |
| 6 | Health check at `/healthz` | `/health`. Cloud Run reserves `/healthz` |
| 6 | Grant `allUsers` the invoker role | Blocked by organisation policy here; the workflow falls back to disabling the invoker check |
| 8.4 | Bundle under 3 MB excluding Rapier | Met including Rapier |
| 8.5 | Review from screenshots | Also needs first-person and mid-fight captures from a live match, and effects must be checked from the player's own view: the first tracer and muzzle flash filled the screen |
| 9 | Practice range charges ultimates at a fixed rate | It fills any ultimate in 10 s, so cost changes do not slow the range |
| Not covered | | Controller support, the trailer, and seat takeover on reconnect were added on request |

Decisions the document left open:

- Players do not collide with each other; barriers block shots, not movement.
- One of each hero per team applies in matches only.
- A human joining mid-match takes a bot seat on the side with fewer humans. A disconnected human is played by a bot for 30 s.
- Area effects measure to the body's surface, so a direct hit counts as the centre of the blast.
- A status of N ticks affects exactly N steps of its holder.
- Holding the point starts to count on the tick after capture. In deathmatch, level scores on the same tick draw.
- Bots weight waypoints in the enemy half 15% dearer. Without it, equal routes were tie-broken by index and one team won 61% of mirrored matches.
- Two engine test heroes (`trainee`, `sampler`) are registered but never offered; the determinism check plays both.

## 9. Balance record

All figures: medium bots, seeded, 95% intervals in brackets. Reproduce with `npm run sim:balance -- --design mixed --seed 7 --matches 480` and `--design swap --seed 7 --matches 240`. Differences under about 8 points between two runs are noise.

Before tuning (Control / deathmatch win rate): Bulwark 66 / 63, Skirmisher 62 / 63, Mender 80 / 87, Ravager 34 / 38, Longshot 38 / 38, Hexer 20 / 14.

Changes from the numbers in `INSTRUCTIONS.md` 5.7:

| Hero | Change |
|---|---|
| Bulwark | None |
| Ravager | Health 400 → 500; speed 5.5 → 6.0 m/s; Breaker Fists 40 → 45; Catch Breath cooldown 11 → 8 s |
| Skirmisher | Special Delivery cooldown 8 → 10 s; Rush Hour cost 1500 → 2600 |
| Longshot | Full charge 1.0 → 0.7 s; shot interval 0.5 → 0.4 s; Horizon Line cost 1800 → 2200 |
| Mender | Lantern Bolt healing 50 → 35; Guiding Light cost 1700 → 2400 |
| Hexer | Shard Song 75 → 90 damage a second, range 14 → 16 m; Hum 35 → 55 healing a second; Discord 25% → 35% and cooldown 12 → 10 s; Crescendo cost 1900 → 2600 |

After tuning:

| Hero | Control | Deathmatch | First ultimate (Control / deathmatch) |
|---|---|---|---|
| Bulwark | 57% [51–64] | 55% [49–61] | 104 / 111 s |
| Skirmisher | 47% [40–53] | 48% [41–54] | 92 / 102 s |
| Mender | 56% [50–63] | 49% [42–55] | 90 / 99 s |
| Ravager | 43% [36–49] | 45% [39–51] | 93 / 92 s |
| Longshot | 53% [47–60] | 52% [46–59] | 83 / 101 s |
| Hexer | 44% [37–50] | 51% [45–58] | 96 / 101 s |

Head to head with the rest of both teams identical: Bulwark over Ravager 54% / 54%; Skirmisher over Longshot 53% / 54%; Mender over Hexer 61% / 47%.

Targets missed: Control match length (mean 2.8 min, target 3 to 7); ultimate uses per player per match (0.9 to 2.0, target 2 to 5); Longshot's first ultimate in Control (83 s, target 90 to 120).

Bot behaviour found and fixed along the way: a melee bot walked past enemies it could not reach; a support gave its self-or-ally ability to a healthy tank in front of it; a cornered bot walked backward into the wall; bots with charged weapons fired uncharged.

## 10. Costs and shutting down

The server scales to zero and the site is static, so an idle month should cost cents. Create a budget alert if there is none (Google Cloud console → Billing → Budgets & alerts). To stop everything, delete the `test-hero-shooter` project; `PLAYTEST.md` has the smaller steps.

## 11. Starting the real project

1. New repository. Copy `packages/shared`, `packages/server`, `packages/headless` and `packages/client/src/core` as the foundation; they are the tested part.
2. Copy the client presentation if the comic look stays; otherwise keep `render/toon.ts`, `characters/` and `vfx/effects.ts` as references.
3. Set up branch protection and auto-merge on day one (`howto/collaboration.md`), and split CI into parallel jobs.
4. Replace the fiction in `OWNER_INPUTS.md` with the family's own, and the placeholder art slot by slot (`howto/add-art.md`).
5. First engine work, in order: delta snapshots, match length, aim assist for controllers, a second map.
6. Hold a human playtest before any further balance work.

## 12. The arena-view experiment

A design test added after the proof of concept was finished: the same game seen from an angled camera above the hero instead of through its eyes. The owner expects to move to a game engine, so this was built to answer "does the game work from up here?", not to last. `ARCHITECTURE.md` lists the files.

### What changed

- A fixed camera: 46 degrees down, 11 m from the hero (first tried at 55 degrees and 15.5 m, which the owner found too far and too steep), 36 degree field of view, always facing the same way. It follows the hero and leans up to 0.9 m toward the cursor. The numbers are `ARENA_CAM` in `render/arenaCamera.ts`.
- You see your own hero, fully animated, instead of first-person arms.
- Aiming is a visible cursor. The hero turns to face it and the shot passes at chest height over the spot. A cursor on or near an enemy locks to their chest. Supports can lock to allies.
- W A S D moves relative to the screen, not to the way the hero faces.
- A controller is twin-stick: the right stick sets a direction, with a small pull toward enemies.
- No jump.
- Walls between the camera and the hero fade with a dither. Spawn-room roofs, the boundary wall nearest the camera, the posters that face away and the skyline are not drawn at all. Characters behind tall scenery show as a flat coloured outline.
- Health bars and names over every head, floating damage and heal numbers, and one bar at the bottom centre with health, abilities and ammo.
- `?view=fp` gives the old view back. Browser tests still default to it.

### What carried over untouched

The simulation, the netcode, the server, the bots, the six heroes and every balance number. Nothing in `packages/shared` or `packages/server` changed. The client turns the cursor into the same yaw, pitch, movement and buttons a first-person player would send, so prediction, lag compensation and reconnection work as before. This is the main result: the central rule made a new camera and control scheme a client-only change.

### What does not fit yet

- **Hitscan rifles and head shots.** Weapons reach 40 to 100 m but the screen shows about 9 m ahead and 5 m behind. Enemies shoot you from off screen. The aim goes through the chest, so nobody can choose a head shot; critical hits now happen by luck.
- **Maps built for first-person sight lines.** Beacon Yard uses tall walls and long lanes to control who sees whom. From above those walls are mostly something to fade out, and the lanes are longer than the screen. A map for this view wants low cover, shorter distances and nothing overhead.
- **Vertical play.** The platform, the gantry and Updraft still work, but height is hard to read from above and the cursor cannot say "aim at the one upstairs" clearly. With no jump, the tops of the two crates on the point and the practice block cannot be reached. No route needs a jump: the map test walks every waypoint link holding forward only.
- **Lobbed shots.** The grenade is aimed like a bullet, so it does not land under the ring.
- **Team colours.** Bars are blue for allies and red for enemies, but costumes and rooms keep fixed team colours, so a team B player sees red-suited allies under blue bars.
- **The cutout.** It also fades nearby crates that are not really in the way.
- **Bots.** They still play as first-person players and fight at ranges the camera does not show.

### If the game stays in this view

Rebuild the map for it, shorten weapon ranges or turn rifles into visible projectiles, decide what a critical hit means without head shots, and give bots the same view distance as players.
