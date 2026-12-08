# Handover

For an agent with no context who will build the real game in a new repository. This repository is a disposable proof of concept; read it for what it proved and take what is marked reusable.

**Direction, decided 8 December 2026:** the real game will be a traditional hero shooter, most likely first-person, built in the Godot engine for Steam first and consoles perhaps later. It will not be the browser stack used here, and it will not use the arena view of section 12. Section 13 says what that means and is the place to start; section 14 outlines how character models are expected to be made; sections 5 to 9 are the lessons to carry over; section 11 only applies if the browser stack is kept.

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

This section was written before the move to Godot was decided. It applies only if the TypeScript and browser stack is kept. For Godot, use section 13.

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

## 13. The decision: a first-person hero shooter in Godot

Written from the owner's decision and from general knowledge of Godot and the libraries named. Nothing in this section was built or tested here. Items marked "check" should be confirmed against current documentation before anyone relies on them.

### What was decided

- **Genre and camera:** a traditional hero shooter. Probably first-person; third-person over the shoulder is still possible. The arena view was tried, liked less, and is dropped.
- **Engine:** Godot 4, not a browser.
- **Platforms:** Steam first. Consoles later, perhaps.
- **Still open:** first-person or third-person; GDScript or C#; where the game servers run; the art style.

### What carries over, and how

The code here is TypeScript and will not be copied. The designs will.

| From this repository | In Godot |
|---|---|
| The central rule: gameplay is separate from drawing, runs in fixed ticks, and uses seeded randomness | Keep it. Put the simulation in plain scripts that touch no nodes for drawing, sound or interface. Run it at 60 ticks a second from the physics step. The server and the client run the same scripts |
| Authoritative server, prediction with reconciliation, interpolation, lag compensation (sections 2 and 5) | Keep the design. Godot's built-in multiplayer gives transport, remote calls and spawning, but not prediction or lag compensation. Build them, or adopt an addon such as netfox (check that it suits a shooter and is maintained) |
| Abilities composed from a fixed set of primitives; a hero is one data file | Keep. Godot `Resource` files or JSON. `packages/shared/src/heroes/` is the reference for the six heroes and every number |
| Bots as an input source | Keep. A bot fills the same input structure a player's client sends |
| Balance simulator and the balance record (section 9) | Keep the method. It needs the simulation to run without a window, many matches at a time. Carry the numbers over as a starting point, not as truth; they were tuned against bots |
| Tests in virtual time | Keep. GUT or gdUnit4 for unit tests, run from the command line with `--headless` (check) |
| Art and characters built in code, the screenshot studio | Do not carry over. Godot has an editor, an importer and an animation system. Keep the idea of fixed review scenes so an agent can check visual work from screenshots |
| Deterministic trigonometry | Probably not needed. It existed because Node and Chrome disagree. With one engine build on both sides, prediction with reconciliation tolerates small differences. It matters again only if PC and console players share servers and the simulation must match exactly |
| Keyless deployment to Cloud Run and Firebase | The method (Workload Identity Federation, no keys) carries over. The hosting choice may not; see below |
| `howto/collaboration.md` | Keep, and add rules for Godot scenes (below) |

### Decisions to make first, in this order

1. **How player movement is predicted.** Prediction re-runs several ticks of movement inside one frame. A physics engine that only steps the whole world once per frame cannot do that directly. The usual answer is a character controller written in the simulation code that moves with shape casts against the map, and uses the physics engine only for collision queries. Decide this before any hero work; it shapes everything. Rigid bodies (debris, ragdolls) can stay unpredicted and cosmetic.
2. **Transport and server hosting.** Godot's default transport (ENet) uses UDP. Cloud Run, used here, carries HTTP and WebSocket traffic, not UDP (check). The choices are: keep WebSocket and Cloud Run (works, but head-of-line blocking under packet loss); run dedicated servers on virtual machines or a game-server host with UDP; or use Steam's networking and relay through the GodotSteam addon. Pick one before writing netcode.
3. **GDScript or C#.** GDScript is the default, has the most examples, and exports everywhere Godot does. C# is faster for heavy simulation and has better tooling, but check its console and web export support at the time. One language for the simulation, used by server and client alike.
4. **First-person or third-person.** Third-person needs full character animation seen by the player, a camera that avoids walls, and a rule for the gap between where the camera looks and where the gun points. First-person needs arms and weapon models instead. The simulation does not care, as the arena-view experiment showed.

### The ten libraries the owner asked about

| Library | Verdict | Reason |
|---|---|---|
| Jolt Physics | Use, already included | Godot 4.4 and later ship Jolt as a built-in 3D physics choice in project settings (check the version in use). No separate download |
| Material Maker | Use | A separate program for making textures. It is not part of the game, so it adds no risk. Suits stylised, procedural textures |
| Effekseer | Maybe later | A particle-effect editor with a Godot runtime. Godot's own particles and shaders cover a great deal. Worth it only if someone wants a dedicated effects editor; it is a native plugin to carry to every platform |
| Terrain3D | Probably not | Excellent for large outdoor landscapes. Hero shooter maps are mostly built structures: rooms, corridors, cover. Useful only if a map has open natural ground |
| Recast Navigation | Already inside Godot | Godot's navigation-mesh baking is built on it. Navigation is only needed for bots |
| meshoptimizer | Already inside Godot | Godot uses it on import to make levels of detail |
| Godot Voxel | Skip | For voxel worlds and destructible terrain. Heavy. Reconsider only if destruction becomes a core mechanic |
| ozz-animation | Skip | An animation runtime for people writing their own engine. Godot has its own |
| TerraForge3D | Skip | A separate terrain generator. No terrain is needed, and its maintenance state is unknown (check) |
| bgfx | Skip | A renderer for building your own engine. It replaces Godot; it does not add to it |

Start with stock Godot, Jolt switched on, and Material Maker. Add anything else only when a specific need appears.

### Things none of those libraries solve

- **Netcode.** The hard part of a hero shooter. See the table above and sections 2, 4 and 5.
- **Consoles.** Godot has no official console export; ports go through a third-party company (check current options and cost). Every native plugin must also be built for each console, so each one added makes a port harder. Steam on Windows and Linux is straightforward.
- **Steam.** Needs a Steamworks account and a one-time fee per game. GodotSteam is the usual addon for lobbies, invites, achievements and Steam networking (check).
- **Cheating.** The authoritative server stays the only source of truth. Never trust a client's word for a hit, a position or a cooldown.

### Working in Godot with AI agents and three people

- Scenes (`.tscn`), resources (`.tres`) and project settings are text files, so agents can read and edit them. They are also easy to break and hard to merge. One person or agent edits a given scene at a time; keep scenes small and compose them.
- Commit `.import` settings and `.uid` files as the Godot documentation says for the version in use (check); do not commit the `.godot/` cache folder.
- An agent cannot see the editor. Give it a command that runs the game or a review scene and saves screenshots, as `npm run shots` does here. Rendering usually needs a display, so a cloud agent may need a virtual one (check).
- Pin one exact Godot version for everyone and for CI.
- Keep the rule that tests wait on game state, never on time (section 5).

### A first milestone for the new repository

One map of grey boxes, one hero with a rifle and one ability, two players in a room over the chosen transport, with prediction, reconciliation and lag compensation working under 100 ms of simulated lag. Reaching that proves decisions 1 to 3. This proof of concept reached the same point in its first phase; `INSTRUCTIONS.md` and section 8 show the order that worked.

## 14. Making 3D character models: the intended workflow

This proof of concept has no model pipeline: its characters are built in code (`packages/client/src/characters/`). The real game needs one. This section is the owner's plan with the gaps filled in. None of it was run here. Facts about tools were looked up on 8 December 2026 and are marked "check" where sources disagreed or were thin. Treat the whole section as a first draft to correct after the first character has been through it.

### The owner's plan

Generate concept images of each hero (front, side and back), turn them into a 3D model with a free image-to-3D model run on the owner's own computer (TRELLIS.2 was named), and repeat until the model is liked. Then rig and animate it. The aim is a workflow that can be repeated for every hero and every revision.

### The steps

| Step | What happens | Tool | Comes out |
|---|---|---|---|
| 1. Brief | One paragraph per hero: role, silhouette, three colours, one prop. The six heroes here already have this in `OWNER_INPUTS.md` and the hero data | A text file | `brief.md` |
| 2. Concept | Image generation until the family likes one design | Any image generator | One approved concept image |
| 3. Turnaround | The same character from the front, side and back, standing in a T-pose or A-pose (arms away from the body, legs apart, fingers spread), neutral face, plain background, flat even lighting, no props in hand | Image generator, using the concept as reference | `front.png`, `side.png`, `back.png` |
| 4. Image to 3D | Generate a mesh with textures. Make several and pick one | TRELLIS.2, or another model (see below) | A raw `.glb` |
| 5. Clean-up | Fix scale (metres, feet on the ground, facing the right way), remove loose pieces, reduce the triangle count, check the texture | Blender | A clean `.glb` |
| 6. Rig | Give the mesh a skeleton and bind the mesh to it | See "Rigging" | A rigged `.glb` |
| 7. Animate | Idle, run, jump, fire, ability, ultimate, hit, knocked out | A shared animation set, retargeted | Animations |
| 8. Import | Bring it into Godot and map its bones to Godot's standard humanoid skeleton | Godot's import settings | A character scene |
| 9. Review | Fixed screenshots: front, side, back, in a pose, in the game's lighting, next to the other heroes | A review scene, as `npm run shots` does here | Pass, or back to an earlier step |

### What each step has to get right

- **The pose in step 3 decides whether step 6 works.** Automatic rigging fails on arms held against the body, hands in pockets, long coats and capes fused to legs, and weapons in hand. Generate the character bare-handed in a T-pose or A-pose. Model weapons, capes and other props as separate objects and attach them to a bone later.
- **TRELLIS.2 takes one image, not three.** Every source found describes it as single-image-to-3D. So the front view (or a three-quarter view) drives the model, and the side and back views are used to judge the result, not to make it. The first TRELLIS had an experimental several-image mode, and other open models (Hunyuan3D has a multi-view variant) accept front, side and back together (check). If backs keep coming out wrong, try one of those.
- **Hardware.** TRELLIS.2 is a 4-billion-parameter model. One source says it needs 24 GB of graphics memory on Linux; another says a community ComfyUI version runs in 8 GB (check on the owner's machine).
- **Licence.** The TRELLIS.2 model and code are MIT-licensed, but it depends on NVIDIA libraries (nvdiffrast and nvdiffrec) whose own licence is reported as research and evaluation only. Read those licences before selling a game that uses its output (check). The same goes for any image generator and any other model used: record the tool, version and licence for every asset.
- **Generated meshes are not game-ready.** Expect hundreds of thousands of triangles in one fused lump, messy texture layout, lighting baked into the colours, and poor hands and faces. Step 5 exists for this. A stylised look with simple shapes and flat colours hides these faults far better than a realistic one; the comic look of this proof of concept would suit.
- **Budgets.** Set them before the first model and test them in the review step. A starting point: about 15,000 to 30,000 triangles per hero, one 2K texture set, one material, under 80 bones. This proof of concept kept a whole frame under 250,000 triangles and 300 draw calls (section 4).
- **One skeleton for every hero.** If all heroes map to Godot's standard humanoid skeleton (`SkeletonProfileHumanoid`, through a `BoneMap` in the import settings), one animation set drives all of them. Godot's documentation covers this under "Retargeting 3D Skeletons". It expects a T-pose facing +Z; A-pose models need the pose-fixing option switched on. Bone names in plain English help the automatic mapping.
- **First-person needs a second model.** The player sees arms and a weapon, not their own body. Those are a separate, more detailed model per hero with their own animations. Everyone else sees the full body. Third-person needs only the full body, but its animations are seen up close all the time.

### Rigging

Not yet chosen. The options found, easiest first:

| Option | What it is | Note |
|---|---|---|
| Mixamo | Adobe's free web service: upload a humanoid mesh, mark a few joints, get a rig and a large library of animations | Needs an Adobe account and an upload. Humanoids only. The usual first choice for a project this size. Check its licence terms and that it is still offered |
| An image-to-3D service's own rigging | Some hosted services rig what they generate | Not local, usually paid |
| UniRig | An open-source model that predicts a skeleton and binding for any mesh, run locally (8 GB of graphics memory) | Released in stages during 2025. Check that the binding (skinning) part is published and works |
| Blender Rigify | Blender's built-in rig builder | Reliable and local, but someone must place the bones and fix the binding by hand |

Whichever is used, test it early with one character: bend the elbows, knees and shoulders in the review scene and look for stretched or torn mesh. Fixing the binding by hand in Blender ("weight painting") is the usual remedy and is the step most likely to need a person.

Animations can come from Mixamo's library, from free CC0 animation packs, or be made in Blender. Hero-specific moves (an ability, an ultimate) will probably need making by hand.

### Making it repeatable

- One folder per hero under `assets/characters/<hero-id>/`: the brief, the approved concept and turnaround, the prompts used, the tool versions and seeds, the raw mesh, the clean mesh and the rigged mesh. A change of mind then restarts from the right step, not from nothing.
- Script steps 5 and 8. Blender runs without a window (`blender --background --python script.py`), so an agent can write and run the clean-up: scale, orient, reduce, export. An agent can also write Godot's import settings, which are text.
- Steps 2 to 4 run on the owner's computer, not in a cloud agent session. An agent can write the prompts and the checklist, and judge the screenshots.
- The owner expects that agent skills for rigging exist. None was found or tested here. Look for one, and for a Blender connection for agents, before building anything by hand; if neither exists, a scripted Blender step that an agent drives is the fallback.
- Write the workflow up as `howto/add-a-character.md` in the new repository once one hero has been through every step, with what went wrong.

### First test

Take one hero (Skirmisher is the simplest shape) from brief to running around a grey-box map in Godot with an idle and a run animation. Time each step and note where a person had to step in. That one pass will show whether TRELLIS.2 on the owner's hardware, and the chosen rigging route, are good enough, before five more heroes depend on them.

