# Build instructions: Hero Shooter PoC

This file is the complete, self-contained procedure for building the proof of concept described in `docs/PRD.md`. An agent starting with no other context must be able to follow it from start to finish.

**Kickoff prompt:** "Follow `docs/INSTRUCTIONS.md`."
**Loop prompt (for a Ralph loop or after any interruption):** "Read `docs/INSTRUCTIONS.md` and `docs/build/PROGRESS.md`, then continue from the first unfinished task."

---

## 1. Ground rules

1. **Source of truth.** `docs/PRD.md` defines what to build. This file defines how and in what order. Where they disagree, section 2 of this file wins; anything else, the PRD wins.
2. **Do not stop.** Work through every phase without waiting for the owner. The only permitted stops are listed in section 4.4.
3. **State lives in files.** Never rely on conversation memory. After every task, update `docs/build/PROGRESS.md` (section 4.2).
4. **Small verified steps.** One task, then its checks, then a commit and push. Never start a task while the previous one's checks are red.
5. **The central rule.** All gameplay logic lives in `packages/shared` as pure, deterministic functions. `client` and `server` contain no gameplay rules. No `Math.random`, `Date.now` or `performance.now` inside `shared`; time and randomness are passed in.
6. **All numbers are data.** No balance value is written inside logic code.
7. **Test before trust.** A task is done when its acceptance checks pass, not when the code is written. A gate is passed when its evidence is recorded.
8. **Never weaken a test to make it pass.** No skipping, deleting, loosening thresholds or marking as expected-fail. If a threshold in this file proves wrong, record the reasoning in `DECISIONS.md` and change it openly.
9. **Originality.** Heroes, map, names and look are original. Genre-standard systems and ability concepts are fine; do not copy a specific existing game's characters, names, maps or visual identity.
10. **Git.** Commit and push to the branch the session designates. No pull request unless the owner asks. No model identifiers in commits, code or docs.
11. **Dependencies.** Use the latest stable versions at install time and commit the lockfile. Add a dependency only when this file names it or a task clearly needs it; record additions in `DECISIONS.md`.
12. **Secrets.** Never write keys, tokens or the service-account JSON into the repository, logs or docs.

## 2. Clarifications to the PRD

These refine the PRD and take precedence over it.

| Topic | Clarification |
|---|---|
| Delta compression | Snapshots are quantised binary from the start. Delta compression is implemented only if measured bandwidth exceeds 10 kB/s per client in a full 3v3 |
| Control time cap | Control has an 8-minute hard cap; higher progress wins, a tie goes to the current point owner, else a draw |
| Capture rules | Capturing a neutral or enemy point takes 3 seconds of uncontested presence. Holding adds 1% every 0.9 seconds |
| Projectiles | Spawned at server time with no fast-forward. The firing client shows a cosmetic predicted projectile that is replaced by the server entity |
| Hero ids | Internal ids are the working names in lower case (`bulwark`, `skirmisher`, `mender`, `ravager`, `longshot`, `hexer`) and never change. Display names, ability names and colours are data fields filled from `docs/OWNER_INPUTS.md` |
| Frame-rate criterion D9 | Cannot be measured in a headless container. The build enforces the proxy budgets in section 8.4; the owner confirms D9 in the final playtest |
| Fiction | Invented for this test and already filled in `docs/OWNER_INPUTS.md`. Use it as written |
| Art slots (D12) | No owner art exists. Every slot is filled with a generated placeholder image, and a test proves a slot can be swapped |
| Deploy authentication | Keyless, through Workload Identity Federation. There is no deploy secret |
| Owner-verified criteria | D1, D9 and the subjective parts of D3 and D8 are confirmed by the owner using `docs/PLAYTEST.md`. Everything else is verified by automated checks |

## 3. Preflight

Run once at the very start, before phase 0.

1. Read `docs/PRD.md` fully, then this file fully.
2. Read `docs/OWNER_INPUTS.md`. Record in `PROGRESS.md` which inputs are present.
3. Confirm tooling: `node -v` is 22 or newer, `npm -v` works, `git status` is clean, and `gh api user` responds.
4. Confirm a headless browser can render WebGL (section 8.5). If not, record it and treat visual checks as owner-verified.
5. If the project ID or either deploy identity value is blank, ask the owner **once** now, in a single message listing exactly what is missing. This is the only question asked before the final report. Then proceed regardless of the answer: without those values, build and verify everything locally, skip tasks marked *deploy*, and list them in the final report.
6. Create `docs/build/PROGRESS.md` and `docs/build/DECISIONS.md` from the templates in section 4.2, commit, push.

## 4. Operating procedure

### 4.1 The main loop (Ralph loop)

Every iteration is identical and is safe to run from a fresh context:

```
1. ORIENT    Read docs/build/PROGRESS.md. Find the first task not marked done.
             If its phase section in this file is not in context, read it.
2. PLAN      State in one or two sentences what will be built and how it will be verified.
3. BUILD     Implement the task. Write its tests in the same step.
4. VERIFY    Run the task's acceptance checks, then `npm run check`.
             If red, enter the fix loop (4.3). Do not continue while red.
5. RECORD    Mark the task done in PROGRESS.md with a one-line note.
             Log any non-obvious choice in DECISIONS.md.
6. COMMIT    Commit and push. Message: "<phase>.<task>: <what changed>".
7. GATE      If that was the last task of a phase, run the phase gate (4.5).
8. REPEAT    Go to 1.
```

Run this loop until phase 9's gate passes, then produce the final report (section 9).

### 4.2 State files

`docs/build/PROGRESS.md`:

```markdown
# Build progress
Current phase: <n>   Last gate passed: <Gn or none>   Updated: <date>

## Inputs
Project ID: <present/absent>   Deploy identity: <present/absent>   Region: <value>

## Tasks
- [x] 0.1 Monorepo scaffold — note
- [ ] 0.2 ...

## Gates
- G0: passed <date> — evidence: <commit sha, CI run, numbers>

## Known issues
- <id> <severity> <description> <where recorded>

## Blocked on owner
- <item>
```

Copy every task id and title from section 7 into the Tasks list during preflight.

`docs/build/DECISIONS.md`: a dated list, one or two lines each, of choices that a future contributor would otherwise have to rediscover: a fallback taken, a threshold changed, a dependency added, a design deviation.

### 4.3 The fix loop

When any check fails:

```
1. Read the full failure output. Reproduce it with the narrowest command.
2. Form one hypothesis. Make one change. Re-run the narrow command.
3. If fixed, run the full check set for the task. If green, exit the loop.
4. If not fixed, revert the change if it did not help, and repeat from 1.
```

Escalation, counted per failing check:

| Attempt | Action |
|---|---|
| 1–3 | Normal hypotheses |
| 4 | Re-read the relevant PRD and instructions sections; write a minimal reproducing test |
| 5–6 | Simplify the implementation or take the fallback named in the task |
| 7 | **Soft task:** record a known issue with severity and move on. **Hard gate item:** try one fundamentally different design. If that fails, stop (4.4) |

Flaky tests are failures. Find the nondeterminism (real timers, unseeded randomness, ordering) and remove it.

### 4.4 Permitted stops

Stop and report to the owner only when:

1. A **hard gate** (G1, G2, G3, G5) cannot be passed after the full escalation in 4.3.
2. An action would be destructive or outward-facing beyond this file's scope: deleting cloud resources, changing billing, making the repository public, force-pushing.
3. Cloud costs appear to exceed the PRD's target.
4. A required credential is rejected in a way only the owner can fix, **and** no local work remains. If local work remains, keep working and list the item under "Blocked on owner".

Missing owner inputs, deploy failures and art-quality doubts are not reasons to stop.

### 4.5 Phase gates

At the end of each phase:

1. Run `npm run verify` (everything: lint, typecheck, unit, integration, browser).
2. Run the gate's specific checks from section 7 and capture the numbers.
3. Confirm CI is green for the pushed commit: `gh api repos/{owner}/{repo}/commits/{sha}/check-runs`. A red CI is a failed gate even if local runs are green.
4. From phase 1 onward, if deploy inputs are present, confirm the deploy workflow succeeded and the deployed build passes the remote smoke check (task 1.9).
5. Write the gate entry in `PROGRESS.md` with evidence: commit sha, CI run, measured values.
6. Commit with message "Gate G<n> passed" and push.

### 4.6 Delegation

Sub-agents may be used for tasks marked **∥** in section 7, which are independent of each other. Rules:

- Give each sub-agent the task text, the relevant how-to doc and the files it may touch.
- Integrate results one at a time, running `npm run check` after each.
- Never delegate phases 1–3 in parallel; the netcode and framework need one consistent author.

### 4.7 Context hygiene

- Keep long outputs out of context: pipe test output to files under the scratchpad and read only failures.
- After a gate, the loop can safely restart from a fresh context; `PROGRESS.md` is sufficient to resume.

---

## 5. Technical specification

### 5.1 Repository

```
package.json                 npm workspaces root, shared scripts
tsconfig.base.json           strict TypeScript, project references
eslint.config.js             includes import-boundary rules
CLAUDE.md
.github/workflows/ci.yml
.github/workflows/deploy.yml
firebase.json  .firebaserc
packages/
  shared/src/
    math/        vectors, quantisation, seeded PRNG
    sim/         state types, movement, combat, statuses, entities, step functions
    abilities/   primitives and their handlers
    heroes/      one data file per hero, registry
    modes/       control, teamDeathmatch
    maps/        arena data: colliders, spawns, point, pickups, waypoints
    net/         protocol messages, binary codec
    bots/        bot brain (pure: state in, input out)
  server/src/
    main.ts      http + ws bootstrap
    room/        Room, RoomManager, input buffers, snapshots
    lagcomp/     hitbox history and rewind
    Dockerfile
  client/src/
    core/        DOM-free: connection, clock sync, prediction, interpolation, lag simulator
    render/      scene, cel shading, outlines, post-processing
    characters/  procedural builder, animator, first-person view model
    vfx/         pooled effects, decals, comic lettering
    audio/       Web Audio synthesis
    ui/          HUD and menus (DOM and CSS)
    input/       pointer lock, bindings
    main.ts
  headless/src/  Node client built on client/core, plus the in-process network harness
assets/
  art/           images for the art slots (generated placeholders in this PoC)
docs/
  PRD.md  INSTRUCTIONS.md  OWNER_INPUTS.md  ARCHITECTURE.md  PLAYTEST.md
  howto/  add-a-hero.md  add-a-primitive.md  add-art.md  collaboration.md
  build/  PROGRESS.md  DECISIONS.md
```

**Import boundaries, enforced by lint:**

| Package | May import |
|---|---|
| `shared` | nothing from other packages; no DOM, no Node APIs, no three.js |
| `server` | `shared` |
| `client/core` | `shared`; no DOM globals beyond an injected WebSocket-like interface; no three.js |
| `client` (rest) | `shared`, `client/core` |
| `headless` | `shared`, `client/core`, `server` (tests only) |

### 5.2 Root scripts

| Script | Does |
|---|---|
| `npm run dev` | Server with reload plus Vite dev server |
| `npm run build` | Builds all packages; client to `packages/client/dist`, server to a single bundle |
| `npm run lint` / `typecheck` | As named, whole repo |
| `npm run test` | Vitest unit and hero tests |
| `npm run test:int` | Integration: in-process harness matches and netcode tests |
| `npm run test:e2e` | Playwright browser tests against a locally started server and built client |
| `npm run check` | `lint` + `typecheck` + `test` (fast; run after every task) |
| `npm run verify` | `check` + `test:int` + `test:e2e` (run at gates) |
| `npm run shots` | Captures the visual review screenshots (section 8.5) |
| `npm run bench` | Server tick and bandwidth measurements (section 8.4) |
| `npm run sim:balance` | Runs batches of headless bot matches and prints balance statistics |

### 5.3 Constants

| Name | Value |
|---|---|
| Simulation tick | 60 Hz, `dt = 1/60` |
| Snapshot rate | 30 Hz (every second tick) |
| Interpolation delay | 100 ms |
| Lag compensation window | 250 ms maximum rewind; history kept for 1 second |
| Input redundancy | Each packet carries the newest input plus the previous 3 |
| Server input buffer | Target depth 2 ticks; repeats the last input when empty; drops oldest above 8 |
| Reconnect grace | 30 seconds |
| Rooms | 4-letter codes; at most 6 humans per room; at most 20 rooms per process |

### 5.4 Simulation model

- **Coordinates:** metres, Y up, right-handed. Player collision shape: capsule, radius 0.4, height 1.8; eye height 1.6.
- **Hitboxes:** body capsule (radius 0.42, from feet to shoulder height 1.45) and head sphere (radius 0.22, centre at 1.62). Tanks scale both by 1.2.
- **World collision:** `@dimforge/rapier3d-compat`, static colliders only, with its kinematic character controller for player movement and ray and shape casts for world queries. Player hitbox tests and barrier tests use in-house ray and capsule maths so they can run against historical positions.
  - *Fallback:* if the determinism gate fails because of Rapier, or resimulation cost is too high, replace it with an in-house capsule-versus-box sweep. The map is boxes and ramps only, to keep this fallback cheap.
- **Movement:** ground acceleration with friction, air control at 30%, gravity 20 m/s², jump velocity 7 m/s, step height 0.3 m, slope limit 50°. Base speed is per hero. Movement is one pure function `stepMovement(player, input, world, dt)`.
- **Input command:** `{ seq, moveX, moveZ, yaw, pitch, buttons, viewTick }`. Buttons: jump, primary, ability1, ability2, ultimate, reload. `viewTick` is the fractional server tick the client was rendering, used for lag compensation.
- **State:** `PlayerState` holds position, velocity, aim, grounded flag, health, bonus health, ammo, reload timer, two cooldown timers, ultimate charge and active timer, status list, alive flag, respawn timer, hero id, team. `WorldState` holds the tick, players, entities (projectiles, barriers, zones, mines), pickups and mode state.
- **Randomness:** weapon spread uses a PRNG seeded from player id and input sequence number, so client and server compute the same pattern.
- **Statuses:** `slow`, `haste`, `damageBoost`, `damageReduction`, `vulnerable`, `stun`, `spawnProtection`. Same-type statuses do not stack: the strongest applies and duration refreshes. Stun zeroes input.
- **Damage pipeline:** base × falloff × critical × attacker boost × target vulnerability × target reduction, applied to bonus health first. Healing never exceeds maximum health. Friendly fire is off; self-damage applies only where data says so.
- **Ultimate charge:** +1 per point of damage dealt to enemy heroes, +1 per point of effective healing on allies, +5 per second passive. No gain while the hero's own ultimate is active. Kept through death.

### 5.5 Netcode

- **Server loop:** a drift-corrected fixed step. `Room.step()` is callable directly with no timers, so tests drive virtual time.
- **Per tick:** consume one buffered input per player, run `stepWorld`, record hitbox history, and every second tick send each client a snapshot containing the world state and that client's last processed input `seq`.
- **Client prediction:** predict the local player only: movement including own dash, leap and vault, ammo, reload and cooldown timers, and weapon fire visuals. Never predict damage, health, eliminations or other players.
- **Reconciliation:** on each snapshot, set the local player to the server state, replay all inputs after the acknowledged `seq`, and blend any visual offset to zero over about 100 ms. Snap if the error exceeds 2 m.
- **Interpolation:** remote players and entities render at `serverTime − 100 ms`, interpolated between buffered snapshots; extrapolate at most 100 ms when starved, then hold.
- **Clock sync:** ping every second; estimate offset from the lowest-latency recent samples.
- **Lag compensation:** for hitscan, melee and beam, the server rewinds other players' hitboxes to the shooter's `viewTick`, clamped to the 250 ms window, and tests the ray from the shooter's current authoritative eye position.
- **Barriers:** a ray tests enemy barriers before players. Projectiles collide with enemy barriers. Allies' shots pass through.
- **Protocol:** binary via `DataView`. Positions quantised to 1 cm in 16 bits per axis within map bounds, angles to 16 bits, health to 16 bits. Message types: `hello`, `welcome`, `input`, `snapshot`, `event` (reliable game events: hits, eliminations, ability casts, mode changes), `ping`, `pong`, `lobby`, `chat` is not included.
- **Validation:** drop the connection on malformed data; clamp input rate to 70 per second; the server alone decides cooldowns, ammo, hits and damage. Check the `Origin` header against the hosting domain and localhost.
- **Lag simulator:** wraps the client connection and delays, jitters and drops messages in both directions. Controlled by the debug menu and by URL parameters.

### 5.6 Ability framework

A hero file exports a `HeroDef`:

```ts
{ id, role, display: { name, tagline, colors, look },
  stats: { health, speed, hitboxScale },
  primary: WeaponDef, ability1: AbilityDef, ability2: AbilityDef,
  ultimate: AbilityDef & { chargeCost } }
```

An `AbilityDef` has a cooldown, an optional cast time, a targeting mode (`none`, `aim`, `groundPoint`, `allyUnderCrosshair`) and a list of primitives with parameters.

| Primitive | Behaviour |
|---|---|
| `hitscan` | One or more rays with spread, falloff, critical multiplier; lag-compensated |
| `projectile` | Server entity with speed, gravity, radius, lifetime; effects on impact; optional splash |
| `melee` | Cone test at short range; lag-compensated |
| `beam` | Per-tick short ray with a small radius; lag-compensated |
| `dash` | Fixed displacement over a short time in the movement or aim direction; predicted |
| `leap` | Ballistic jump to a ground point or an upward impulse; effects on landing; predicted |
| `barrier` | Team-owned blocking entity (wall or dome) with health and lifetime |
| `zone` | Ground area with radius and lifetime that applies effects each tick to allies or enemies inside |
| `mine` | Armed entity with a trigger radius that applies effects, then expires |
| `selfBuff` / `allyBuff` / `areaBuff` | Applies statuses, healing over time or bonus health to self, a targeted ally or everyone in a radius |
| `chargedShot` | Hold to scale damage between a minimum and maximum before firing a hitscan or beam |

Effects carried by primitives: `damage`, `heal`, `bonusHealth`, `status`, `knockback`.

Each primitive has: a handler in `shared/abilities`, unit tests, a client presentation hook (visual and sound, registered by primitive and overridable per ability), and a bot usage hint.

### 5.7 Starting balance

These are starting values, tuned in phase 9. All live in hero data files.

| Hero | Health | Speed (m/s) | Ult cost |
|---|---|---|---|
| Bulwark | 450 | 5.0 | 1600 |
| Ravager | 400 | 5.5 | 1700 |
| Skirmisher | 200 | 5.5 | 1500 |
| Longshot | 200 | 5.5 | 1800 |
| Mender | 200 | 5.5 | 1700 |
| Hexer | 200 | 5.5 | 1900 |

**Bulwark**
- *Primary:* 8 pellets × 7 damage, 6° spread, 1 shot per second, falloff from 8 m to 30% at 18 m, 6 ammo, 1.8 s reload.
- *Barrier Wall:* 5 m × 3 m wall placed 3 m ahead, 500 health, 6 s, 10 s cooldown.
- *Brace:* 50% damage reduction for 3 s, 9 s cooldown.
- *Sanctuary (ultimate):* dome of radius 6 m at own position for 7 s; blocks enemy shots crossing its surface; heals allies inside 30 per second.

**Skirmisher**
- *Primary:* 18 damage, 9 shots per second, ×2 critical, falloff from 25 m to 50% at 45 m, 30 ammo, 1.5 s reload.
- *Dash:* 7 m in 0.2 s, 6 s cooldown.
- *Frag:* arcing grenade, explodes on a hero or after 1.2 s; 90 damage at centre falling to 0 at 4 m; 50% self-damage; 8 s cooldown.
- *Overdrive (ultimate):* 8 s of ×1.4 fire rate, ×1.25 speed, no ammo use.

**Mender**
- *Primary:* bolt at 45 m/s, 45 damage to an enemy or 50 healing to an ally, 2 per second, 12 ammo, 1.5 s reload.
- *Heal Burst:* 70 healing to self and allies within 7 m, 10 s cooldown.
- *Ward:* 75 bonus health for 5 s on the ally under the crosshair within 20 m, else self; 9 s cooldown.
- *Renewal Field (ultimate):* zone of radius 8 m at own position for 6 s, healing allies 90 per second.

**Ravager**
- *Primary:* melee, 40 damage, 2 swings per second, 3 m range, 60° cone, no ammo.
- *Pounce:* leap to a ground point within 14 m; 50 damage within 3 m on landing; 7 s cooldown.
- *Second Wind:* heal self 150 over 3 s, 11 s cooldown.
- *Shockwave (ultimate):* 7 m radius, 60 damage, knockback, 1.5 s stun.

**Longshot**
- *Primary:* hold up to 1 s to charge from 20 to 120 damage, ×2 critical, 5 ammo, 2 s reload.
- *Vault:* upward impulse of 11 m/s, 8 s cooldown.
- *Snare:* mine, arms in 0.5 s, 2.5 m trigger, 40 damage and 50% slow for 2.5 s, lasts 20 s, one active, 12 s cooldown.
- *Rail Lance (ultimate):* 1 s charge at half speed, then a beam of radius 0.6 m and length 60 m dealing 250 damage through heroes and barriers but not world geometry.

**Hexer**
- *Primary:* beam, 14 m range, 75 damage per second, 100 ammo draining 20 per second, 1.5 s reload.
- *Mend Orb:* 35 healing per second for 5 s on the ally under the crosshair, else self; 8 s cooldown.
- *Weakening Field:* zone of radius 5 m at a ground point within 20 m for 6 s; enemies inside are slowed 30% and take 25% more damage; 12 s cooldown.
- *Rally (ultimate):* allies within 10 m at cast, including self, gain 30% damage and 25% speed for 8 s.

**Shared rules:** respawn 6 s; health packs heal 75 and return after 15 s; spawn protection ends on leaving the spawn room or firing; enemies cannot enter a spawn room.

**Tuning targets for phase 9:** first ultimate at 90–120 s of active play; time to eliminate a 200-health hero with the Skirmisher primary at mid range 1.0–1.6 s for a bot of medium accuracy; no hero with a bot-match win-rate contribution outside 40–60%.

### 5.8 Match flow

`lobby → heroSelect (20 s, or all humans ready) → countdown (5 s) → playing → results (15 s) → heroSelect`

- Humans are auto-balanced across teams and may switch teams in the lobby.
- Bots fill to 3v3 at countdown. A human joining mid-match takes over a bot's slot, keeping its hero until the next respawn.
- Hero swap is allowed in the spawn room. One of each hero per team.
- A disconnected human's slot is driven by a bot for the 30 s grace period, then becomes a bot permanently.

### 5.9 Map

One arena, defined as data in `shared/maps`: boxes and ramps with material tags, plus two spawn rooms, the control point volume, two health pack positions and a bot waypoint graph.

- Footprint about 56 m × 36 m, mirror-symmetric between teams.
- Three lanes: a central lane through the point and two flanks, one with high ground overlooking the point.
- The control point is a raised platform about 10 m across with partial cover.
- Sight lines from spawn to point are broken by cover; the longest open sight line is under 40 m.
- Walking from spawn to point takes 8–10 seconds.
- A symmetry test asserts that team B's layout is the mirror of team A's.

### 5.10 Controls

| Action | Key |
|---|---|
| Move | W A S D |
| Jump | Space |
| Primary fire | Left mouse |
| Ability 1 | Left Shift |
| Ability 2 | E |
| Ultimate | Q |
| Reload | R |
| Scoreboard | Tab (hold) |
| Change hero (in spawn room) | H |
| Menu | Esc |
| Debug overlays | F3 |

### 5.11 URL parameters

`room`, `name`, `hero`, `team`, `mode` (`control` or `tdm`), `bots` (difficulty), `quality` (`low`, `medium`, `high`), `lag`, `jitter`, `loss`, `debug=1`, `autoplay=1` (a bot brain drives the local client, for smoke tests), `range=1` (practice range), `shot=<scene>` (visual capture scenes).

With `debug=1`, `window.__game` exposes read-only state and counters for browser tests.

### 5.12 Presentation specification

**Rendering**
- Cel shading: a custom toon material with 2–3 tone bands, rim light and team-tint support.
- Outlines: inverted-hull outlines on characters, weapons and key props; an edge-detection post pass on the high setting.
- Halftone: screen-space dot pattern in shadow bands and on bloom highlights.
- Post-processing: bloom on emissive effects; tone mapping; anti-aliasing.
- Quality tiers: low (no post-processing, no shadows), medium (bloom, hull outlines, blob shadows), high (all passes, shadow maps).

**Characters**
- Built by a procedural builder from a `look` description in hero data: proportions, part shapes, armour pieces, accessories, palette.
- A fixed skeleton: pelvis, spine, chest, head, two-segment arms with hands, two-segment legs with feet. Parts are lathe, capsule, rounded-box and extruded shapes, not bare cubes.
- Silhouette rule: each hero must be identifiable from a black silhouette alone.
- Animator: layered procedural animation with locomotion (walk and strafe cycles scaled by velocity, foot placement), idle, aim pitch through spine and arms, jump and fall, recoil, reload, per-ability and ultimate poses, hit flinch, stun, and a death collapse with dissolve.
- First-person view: arms and a hero-specific weapon with sway, bob, recoil, reload and ability animations.

**Effects**
- Pooled particles and meshes; no allocation during play.
- Every primitive has a default effect; every ability and ultimate has its own identity through colour, shape and sound.
- Comic lettering: canvas-rendered words such as hits and eliminations, as camera-facing sprites with a pop-in animation.
- Ultimates: a world effect, a screen-edge flash in the hero's colour and a distinct sound for allies and for enemies.

**Arena art**
- Procedural materials by tag (floor, wall, trim, metal, accent), team-coloured spawn areas, signage and poster quads that use owner art when present, light accents, a painted sky gradient and distance fog.
- The control point shows neutral, capturing, owned and contested states through colour, a rising ring and the HUD.

**Audio**
- A small synthesis library (oscillators, noise, envelopes, filters) and a sound per: each weapon, hit, critical, elimination, each ability and ultimate (ally and enemy variants), footsteps, jump and land, pickups, point captured or lost, countdown, victory and defeat.
- 3D positioning through panner nodes; a limiter on the master bus; a volume setting.

**HUD and menus** (DOM and CSS over the canvas)
- Health and bonus health, ammo, ability icons with cooldown sweep and key hints, ultimate meter with a ready pulse, crosshair per weapon, hit and critical markers, directional damage arcs, elimination feed, objective bar, timer, respawn countdown, ally name plates and health bars, enemy health bars when damaged, scoreboard.
- Landing, lobby, hero select with role groups and kit descriptions, results with per-player damage, healing and eliminations, settings (sensitivity, field of view, volume, quality).
- Comic styling: panel borders, skewed headers, halftone backgrounds, bold display lettering using system fonts or a self-hosted open-licence font.

---

## 6. Owner setup guide

These are the owner's steps (PRD section 11). The build does not perform them. Console layouts change; the Cloud Shell commands are the reliable route.

**A. Create the project**
1. Go to the Firebase console, add a project, and note the project ID.
2. In the project's settings, upgrade to the Blaze plan and attach a billing account.

**B. Enable services and set up keyless deploys.** Open Cloud Shell in the Google Cloud console for that project and run, replacing `PROJECT_ID`:

```bash
PROJECT_ID=PROJECT_ID
REPO=skwirls-lab/Game-collab-project

gcloud config set project "$PROJECT_ID"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com firebasehosting.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com

gcloud iam service-accounts create game-deployer --display-name "Game deployer"
SA="game-deployer@$PROJECT_ID.iam.gserviceaccount.com"
sleep 30   # a new service account takes a moment to become visible to IAM
for ROLE in roles/run.admin roles/iam.serviceAccountUser roles/cloudbuild.builds.editor \
  roles/artifactregistry.admin roles/storage.admin roles/firebasehosting.admin \
  roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member "serviceAccount:$SA" --role "$ROLE" --condition None
done

gcloud iam workload-identity-pools create github \
  --location global --display-name "GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc github-repo \
  --location global --workload-identity-pool github \
  --issuer-uri "https://token.actions.githubusercontent.com" \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition "assertion.repository=='$REPO'"

gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"

echo "Workload identity provider: projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github-repo"
echo "Service account: $SA"
```

No key is created. The provider only accepts tokens from this one repository. The role list is from memory; if a deploy fails on permissions, the workflow log names the missing role.

**C. Record the values.** Copy the two `echo` lines, the project ID and the region into `docs/OWNER_INPUTS.md`, or paste them in chat. None of them is secret.

**Organisation policy note.** A public game server needs Cloud Run to accept unauthenticated visitors. Organisations that forbid service-account keys often also restrict public access. If the deployed server answers 403, the build tries the alternative setting (task 1.9); if that is blocked too, the owner needs a policy exception for this project.

**D. Budget alerts.** Google Cloud console → Billing → Budgets & alerts → create a budget for the project with alerts at $1 and $5.

---

## 7. Phases and tasks

Legend: **∥** may be delegated in parallel. *deploy* needs deploy inputs. **Hard gate** cannot be waived.

### Phase 0: Foundation

| Task | Work | Acceptance |
|---|---|---|
| 0.1 | Monorepo scaffold: workspaces, strict TypeScript with project references, ESLint with the import boundaries of 5.1, Prettier, Vitest, root scripts of 5.2 | `npm run check` passes on an empty skeleton; a deliberate boundary violation in a scratch file fails lint, then is removed |
| 0.2 | `shared`: maths, seeded PRNG, quantisation helpers, constants | Unit tests including PRNG repeatability and quantise round-trips |
| 0.3 | `server`: HTTP server with `/healthz`, WebSocket endpoint, listens on `PORT`; `client`: Vite app with a three.js canvas showing a lit test scene and a connection status | Client connects to the local server and shows "connected"; unit test for server bootstrap |
| 0.4 | Playwright set up with WebGL rendering (8.5); first smoke test | `npm run test:e2e` passes: page loads, canvas renders non-blank pixels, no console errors |
| 0.5 | CI workflow: on every push and pull request; caches npm; runs `verify`; uploads screenshots as artifacts | CI green on GitHub for the pushed commit |
| 0.6 | Server Dockerfile (multi-stage, production dependencies only, non-root user) and `firebase.json` for hosting the client build | `docker build` succeeds if Docker is available; otherwise the bundle starts with `node` and the Dockerfile is linted by inspection and proven in task 1.9 |
| 0.7 | Deploy workflow (5.3 of the PRD): runs on push when the branch is `main` or the head commit message contains `[deploy]`, and on manual dispatch. Steps: authenticate keylessly with `google-github-actions/auth` using the workload identity provider and service account from `OWNER_INPUTS.md` (the job needs `id-token: write` permission; the values are not secret and are written into the workflow); deploy the server to Cloud Run from source with min 0, max 1 instances, 1 CPU, 512 MB, timeout 3600 s, session affinity, unauthenticated access; read the service URL; build the client with that URL; deploy to Firebase Hosting. Skips cleanly with a notice when the identity values are absent. *Fallback:* if the Firebase CLI rejects federated credentials, serve the client's static files from the Cloud Run container and record the change | Workflow file passes a syntax check; skip path verified by a run without `[deploy]` |
| 0.8 | `CLAUDE.md` (commands, the central rule, conventions, definition of a mergeable PR, pointers to docs) and a first `docs/ARCHITECTURE.md` | Files exist and match the repository as built |

**Gate G0:** `verify` green locally and in CI; a fresh clone builds with `npm ci && npm run build`.

### Phase 1: Netcode core — hard gate

| Task | Work | Acceptance |
|---|---|---|
| 1.1 | Collision world from map data using Rapier; a flat test arena with boxes and a ramp; `stepMovement` | Unit tests: walking, friction, jumping, gravity, steps, slope limit, wall sliding, no tunnelling at maximum speed |
| 1.2 | Determinism harness: a recorded input script run through the simulation produces a state hash | Same hash on repeated Node runs and in the browser via Playwright. If this cannot be achieved with Rapier, take the 5.4 fallback |
| 1.3 | Protocol and binary codec for `hello`, `welcome`, `input`, `snapshot`, `ping`, `pong` | Round-trip and fuzz tests; malformed input is rejected, never throws past the decoder |
| 1.4 | `Room` with manual `step()`, input buffers, snapshots with acknowledged `seq`; `RoomManager` with room codes | Unit tests for buffer behaviour: empty, overflow, redundancy recovery after loss |
| 1.5 | `client/core`: connection, clock sync, prediction, reconciliation with smoothing, snapshot buffer and interpolation | Unit tests with a scripted server |
| 1.6 | `headless`: in-process network harness with virtual time and configurable latency, jitter and loss between a real `Room` and real client cores | Netcode test suite (below) passes |
| 1.7 | Lag simulator in the client connection; net overlay; debug menu; URL parameters | Browser test: with `lag=100`, the overlay reports about 100 ms |
| 1.8 | Browser client renders the test arena, a capsule for each remote player and a first-person camera with pointer lock | Browser test with two pages in one room: each sees the other move (via `autoplay`) |
| 1.9 | *deploy* First deployment, plus a remote smoke script: fetch the hosted page, open a WebSocket to the server, complete `hello`/`welcome`, hold 10 seconds of snapshots | Remote smoke passes against the deployed URLs; URLs recorded in `PROGRESS.md`. If the service answers 403, an organisation policy is blocking public access: redeploy with the invoker IAM check disabled; if that is also blocked, list it under "Blocked on owner" and continue locally |

**Netcode test suite (all in virtual time):**

| Test | Conditions | Pass threshold |
|---|---|---|
| Prediction accuracy | 0, 50, 100, 200 ms round trip; random movement script, 60 s | Mean reconciliation error under 1 cm; 99th percentile under 5 cm |
| Jitter | 100 ms ± 30 ms | No snap corrections; 99th percentile error under 10 cm |
| Loss | 100 ms, 5% loss both ways | No lost movement thanks to input redundancy; error thresholds as for jitter |
| Burst loss | 300 ms outage | Recovers to under 5 cm error within 1 s |
| Interpolation | Remote player moving at full speed, 100 ms ± 30 ms | Rendered position continuous: no frame-to-frame jump above 1.5 × expected travel |
| Input buffer | Client clock 0.5% fast and 0.5% slow | Server buffer depth stays within 0–8 with no sustained starvation |

**Gate G1 (hard):** the whole suite passes; two browsers see each other; determinism test passes; CI green; deployed smoke passes if deploy inputs exist.

### Phase 2: Combat — hard gate

| Task | Work | Acceptance |
|---|---|---|
| 2.1 | Health, damage pipeline, death, respawn timer, spawn points | Unit tests for every multiplier and ordering rule in 5.4 |
| 2.2 | Hitbox history and rewind; ray-versus-capsule and ray-versus-sphere maths | Unit tests including interpolation between history ticks and the 250 ms clamp |
| 2.3 | `hitscan` with spread, falloff, critical hits, ammo and reload; reliable `event` messages for hits and eliminations | Unit tests; spread pattern identical on client and server for the same seed |
| 2.4 | Client fire prediction (muzzle, tracer, ammo) and server-confirmed hit feedback (marker, sound placeholder, health change) | Browser test: two autoplay clients; one eliminates the other; feed and respawn observed |
| 2.5 | Lag compensation test suite (below) | Passes |

**Lag compensation suite:**

| Test | Conditions | Pass threshold |
|---|---|---|
| Strafing target | Target strafes at full speed 15 m away; shooter aims at the interpolated position; 100 ms round trip | At least 95% of shots register |
| Control case | Same, with lag compensation disabled | Under 30% register (proves the test is meaningful) |
| High latency | 200 ms round trip | At least 90% register |
| Clamp | 600 ms round trip | Rewind clamps to 250 ms; no crash; registration is reported, not asserted |
| Head hits | Aim at head height on a strafing target, 100 ms | At least 85% of registered hits are critical |
| Cover fairness | Target moves behind cover | No hit is awarded for a shot fired after the target was hidden on the shooter's screen |

**Gate G2 (hard):** suite passes; a scripted duel plays in the browser; CI green.

### Phase 3: Ability framework — hard gate

| Task | Work | Acceptance |
|---|---|---|
| 3.1 | `HeroDef` and `AbilityDef` types, hero registry, cooldowns, cast times, targeting modes | Unit tests |
| 3.2 | Status system and effects (`damage`, `heal`, `bonusHealth`, `status`, `knockback`) | Unit tests for stacking, refresh, stun, and bonus-health ordering |
| 3.3 | Entity system: projectiles, barriers, zones, mines; snapshot encoding; interpolation on the client | Unit tests for lifetime, collision, team filtering |
| 3.4 | Primitives: `projectile` (with splash), `melee`, `beam`, `chargedShot` | Unit tests each; melee and beam covered by a lag compensation test |
| 3.5 | Primitives: `dash`, `leap` with client prediction | Netcode tests: prediction error thresholds of phase 1 hold while dashing and leaping at 100 ms ± 30 ms |
| 3.6 | Primitives: `barrier` (wall and dome), `zone`, `mine`, `selfBuff`, `allyBuff`, `areaBuff` | Unit tests including ray-versus-barrier ordering and ally pass-through |
| 3.7 | Ultimate charge and activation | Unit tests for every rule in 5.4 |
| 3.8 | Test hero defined purely as data in a test fixture, exercising one primitive of each kind | Hero test passes with no change outside the fixture: criterion D7 |
| 3.9 | Presentation hooks: default placeholder visual and sound cue per primitive | Browser test fires every primitive without console errors |
| 3.10 | `docs/howto/add-a-primitive.md` and `add-a-hero.md` | Written against the real code |

**Gate G3 (hard):** all primitive tests pass; D7 demonstrated; phase 1 and 2 suites still pass; CI green.

### Phase 4: Core heroes

| Task | Work | Acceptance |
|---|---|---|
| 4.1 ∥ | Bulwark as data, with hero tests | Scripted test drives every part of the kit and asserts the numbers in 5.7 |
| 4.2 ∥ | Skirmisher | Same |
| 4.3 ∥ | Mender, including ally targeting under the crosshair | Same |
| 4.4 | Hero select screen (functional styling), hero swap in spawn | Browser test selects each hero and uses each ability |
| 4.5 | Practice range room with target dummies, a moving dummy and an ally dummy | Browser test loads it for each hero |
| 4.6 | Apply fiction names, ability names and colours from `OWNER_INPUTS.md` to hero, team and map data | Display names appear in hero select; ids unchanged |

**Gate G4:** all three kits pass hero tests; each is playable in the practice range; CI green; deployed build updated.

### Phase 5: Match — hard gate

| Task | Work | Acceptance |
|---|---|---|
| 5.1 | The arena as data per 5.9, with spawn rooms, point, pickups and waypoints | Symmetry test; reachability test (every waypoint reachable; spawn to point in 8–10 s) |
| 5.2 | Control mode state machine | Unit tests: capture, contest, progress, overtime, time cap, tie rules |
| 5.3 | Team Deathmatch state machine | Unit tests |
| 5.4 | Match flow of 5.8: lobby, hero select, countdown, play, results, rematch; team balance; one hero per team | Unit tests on the flow; integration test with scripted clients |
| 5.5 | Spawn rooms (team-only entry, protection), health packs | Unit tests |
| 5.6 | Reconnect within the grace period; mid-match join takes a bot slot | Integration tests |
| 5.7 | Functional HUD: objective bar, timer, health, ammo, cooldowns, ultimate meter, feed, scoreboard, results | Browser test reads values through `window.__game` and the DOM |

**Gate G5 (hard):** an integration test plays a full Control match and a full Team Deathmatch to a win with scripted clients; CI green.

### Phase 6: Bots

| Task | Work | Acceptance |
|---|---|---|
| 6.1 | Bot brain as a pure function in `shared/bots`: perception with line of sight, waypoint pathfinding, steering | Unit tests: reaches any waypoint; never stuck more than 3 s in a 10-minute soak |
| 6.2 | Combat: target selection, aim with reaction delay and error scaled by difficulty, weapon-appropriate range keeping, reload discipline | Unit tests; a medium bot beats an idle dummy and loses to a perfect-aim script |
| 6.3 | Role behaviours: tank leads onto the point and uses defensive abilities under fire; damage flanks and uses mobility; support follows allies, heals the most injured, retreats when focused | Scenario tests per role |
| 6.4 | Ability and ultimate usage from per-primitive hints, with conditions (enemies in radius, allies injured, charge full) | Scenario tests; in bot matches every ability of every hero is used at least once per match on average |
| 6.5 | Objective play in both modes; hero pick that fills missing roles | Integration: bots finish matches in both modes |
| 6.6 | Bot fill and takeover wired into the room; difficulty parameter | Browser test: one human page with five bots plays to a result under `autoplay` |
| 6.7 | `sim:balance` batch runner with per-hero and per-team statistics | Runs 20 matches and prints a table |

**Gate G6:** 20 consecutive headless bot matches per mode complete with no errors, no stuck bots and no match ending by timeout without progress; server tick benchmark within budget (8.4); CI green.

### Phase 7: Presentation

Gameplay is frozen during this phase apart from bug fixes. Visual work uses the review loop in 8.5.

| Task | Work | Acceptance |
|---|---|---|
| 7.1 | Render pipeline: toon material, hull outlines, halftone, bloom, quality tiers | Shots at each tier; budgets of 8.4 met on medium |
| 7.2 | Character builder and skeleton | Unit test builds every hero without errors; silhouette shots |
| 7.3 | Animator: locomotion, idle, aim, jump, fall, recoil, reload, flinch, stun, death | Shot sequences per state |
| 7.4 ∥ | Hero looks for Bulwark, Skirmisher, Mender: models, palettes, weapons, ability and ultimate poses | Review loop passes per hero |
| 7.5 | First-person arms and weapons with animation | Shots per hero |
| 7.6 ∥ | Effects for every primitive, then a distinct identity for each ability and ultimate of the three heroes; comic lettering; decals | Shots per ability; no allocations during a 60 s profile |
| 7.7 | Arena art pass per 5.12, control point states | Shots from six fixed viewpoints |
| 7.8 ∥ | Audio library and all sounds for the three heroes and shared events | A test renders each sound offline and asserts it is non-silent and not clipping |
| 7.9 | HUD and menus restyled per 5.12; settings | Shots of every screen; browser tests still pass |
| 7.10 | Art slots: generate comic-styled placeholder PNGs in code (portraits rendered from the hero models, icons, emblems, posters), commit them to `assets/art/`, and load every slot from those files; write `docs/howto/add-art.md` | Every slot shows an image in the shots; a test swaps one file for a fixture and sees it in the build: criterion D12 |

**Gate G7:** the review rubric (8.5) scores at least 4 on every line for every hero, the arena and the HUD; budgets met; all earlier suites pass; CI green; deployed build updated.

### Phase 8: Second heroes

| Task | Work | Acceptance |
|---|---|---|
| 8.1 ∥ | Ravager: data, hero tests, look, effects, sounds, bot hints | Hero tests and review loop pass |
| 8.2 ∥ | Longshot | Same |
| 8.3 ∥ | Hexer | Same |
| 8.4 | Roster integration: hero select with two per role, bot hero picking, fiction names and colours | Browser test selects all six; bot matches use all six |

If this phase cannot be completed after the escalation in 4.3, cut the unfinished heroes cleanly (remove them from the registry, keep the branch green), record it, and continue. This is the only permitted scope cut.

**Gate G8:** all six kits pass hero tests; 20 bot matches per mode complete; CI green.

### Phase 9: Polish and handover

| Task | Work | Acceptance |
|---|---|---|
| 9.1 | Balance loop (8.6) | Tuning targets of 5.7 met, or deviations recorded |
| 9.2 | Performance pass: server tick, bandwidth, client budgets; add delta compression only if bandwidth exceeds target | `npm run bench` within every budget |
| 9.3 | Soak: a 30-minute virtual-time session of back-to-back bot matches with clients joining and leaving | No errors, no memory growth beyond 10% after the first match |
| 9.4 | Resilience: reconnect, server restart with clients connected, malformed-message fuzz against a live room | Clients recover or fail with a clear message; server never crashes |
| 9.5 | First-run experience: landing page explains controls; a short how-to-play panel; friendly errors for full rooms and lost connections | Browser tests |
| 9.6 | Docs: final `ARCHITECTURE.md`, how-tos, `docs/howto/collaboration.md` (branch protection, auto-merge, issue workflow, splitting work between three people's agents), updated `CLAUDE.md` | Accurate to the code |
| 9.7 | `docs/PLAYTEST.md`: the owner's checklist covering D1–D12, with the deployed link, a solo script and a group script | Written |
| 9.8 | *deploy* Final deployment and remote smoke | Passes |
| 9.9 | Fold `docs/build/` into `docs/HANDOVER.md` and remove the build folder. Write it for a new agent with no context who will build the real project in a new repository: what was built, what worked, what to reuse as-is, what to redo differently, decisions and their reasons, known issues, measured numbers, and corrections to this instructions file | Done |

**Gate G9:** `verify` green locally and in CI; every definition-of-done criterion is marked verified, owner-verified or cut, with evidence.

---

## 8. Verification reference

### 8.1 Test layers

| Layer | Location | Runs in |
|---|---|---|
| Unit and hero | Next to the code, `*.test.ts` | `check` |
| Netcode, lag compensation, integration, soak | `packages/headless` | `test:int` |
| Browser | `packages/client/e2e` | `test:e2e` |
| Remote smoke | `packages/headless/src/remoteSmoke.ts` | Gates, after deploy |

### 8.2 Rules for tests

- Virtual time only in unit and integration tests. No sleeps, no real timers, no real sockets in the in-process harness.
- Every random source is seeded and the seed is printed on failure.
- Browser tests wait on state exposed by `window.__game`, never on fixed delays.
- The whole CI run stays under 10 minutes. If it grows past that, shard or move long soaks to a manual script; record the change.

### 8.3 Hard gates

G1 (netcode), G2 (lag compensation), G3 (ability framework) and G5 (full match). Nothing after a hard gate may start until it passes.

### 8.4 Budgets

| Budget | Limit | Measured by |
|---|---|---|
| Server tick, full 3v3 with bots | Mean under 1.5 ms, 99th percentile under 4 ms | `bench` |
| Bandwidth per client, full 3v3 | Under 10 kB/s down, under 3 kB/s up | `bench` with headless clients |
| Draw calls, medium quality, mid-fight | Under 300 | `window.__game` counters in a browser test |
| Triangles, medium quality | Under 250,000 | Same |
| Per-frame allocations during play | No steady growth over a 60 s profile | Browser test |
| Client bundle | Under 3 MB compressed, excluding Rapier's WASM | Build output |
| Cold load to menu on a local build | Under 3 s | Browser test |

### 8.5 Visual review loop

**Rendering in a headless container.** Launch Chromium through Playwright with software WebGL (`--use-angle=swiftshader`, `--enable-unsafe-swiftshader`, `--ignore-gpu-blocklist`). If a project-pinned Playwright cannot find the browser, pass the pre-installed Chromium's executable path. Frame rate under software rendering is not meaningful; only correctness and appearance are judged.

**Capture.** `npm run shots` loads `?shot=<scene>` scenes that pose deterministic set-ups and writes PNGs to the scratchpad or a git-ignored `artifacts/shots/`:

- Per hero: front, side and back turnaround; black silhouette; mid-stride; firing; each ability; ultimate; first-person view
- Arena: six fixed viewpoints; the control point in each state
- UI: landing, lobby, hero select, in-match HUD mid-fight, scoreboard, results, settings
- One mid-fight composite with all six heroes and several effects active

**Review.** Open each image and score it against the rubric, 1 to 5:

| Line | Question |
|---|---|
| Silhouette | Is each hero identifiable from shape alone, and is role readable (bulk, gear)? |
| Anatomy | Does it read as a character with joints and proportions, not stacked boxes? |
| Style | Are cel bands, ink outlines and halftone visible and consistent across characters, effects and arena? |
| Colour | Do hero palettes match the brief, and are teams distinguishable at a glance? |
| Motion | Do pose sequences read as walking, aiming, firing, casting and dying? |
| Effects | Is each ability recognisable and each ultimate clearly a bigger event? |
| Readability | Mid-fight, can allies, enemies, the objective and one's own status be read immediately? |
| Polish | Any z-fighting, clipping, missing outlines, unstyled text or default-looking elements? |

**Loop.**

```
1. Capture.  2. Score every line and note the weakest three.
3. Improve those three.  4. Re-capture.
Exit when every line scores at least 4, after a minimum of 3 passes.
After 8 passes without reaching 4 on a line, record a known issue and move on.
```

Commit a small curated set of final shots to `docs/screens/` for the handover.

### 8.6 Balance loop

```
1. Run `npm run sim:balance` (at least 40 matches per mode, mixed team compositions).
2. Compare against the tuning targets in 5.7 and check: match length 3–7 minutes for Control,
   each ultimate used 2–5 times per player per match, no ability unused, no team side advantage
   beyond 55%.
3. Adjust data values only, changing the smallest number of values that addresses the largest
   deviation. Log each change in DECISIONS.md.
4. Re-run. Exit when all targets are met, or after 6 rounds with the remaining deviations recorded.
```

Bots are a rough proxy for humans. Record that final balance needs human playtests.

---

## 9. Final report

When G9 passes, send the owner one message containing:

1. **Play link** and room-creation steps, or how to run locally if not deployed.
2. **What was built**, in a few lines, with the curated screenshots.
3. **Definition-of-done table:** each criterion marked verified, owner-verified or cut, with evidence.
4. **Owner actions:** the `docs/PLAYTEST.md` checklist and any setup items still blocked.
5. **Known issues**, by severity.
6. **Costs:** what is running, the expected monthly cost and how to shut it down.
7. **Suggested next steps** for the three-person collaboration, pointing to `docs/howto/collaboration.md`.

Report failures and cuts as plainly as successes.
