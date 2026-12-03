# Build progress
Current phase: 3   Last gate passed: G2   Updated: 2026-12-03

## Inputs
Project ID: present (test-hero-shooter)   Deploy identity: present (keyless, probe verified)   Region: us-east1
Headless WebGL: works (Chromium 1243 at /opt/pw-browsers/chromium, swiftshader flags)
Docker: available locally

## Tasks
- [x] 0.1 Monorepo scaffold — workspaces, strict TS per package, ESLint boundaries verified with a scratch violation
- [x] 0.2 `shared` — vec, Prng, quantisation, ByteWriter/Reader; 15 tests
- [x] 0.3 `server` — http /health + /ws with origin check; Vite + three.js client with status pill
- [x] 0.4 Playwright set up with WebGL rendering — Playwright with swiftshader; smoke test green
- [x] 0.5 CI workflow — ci.yml on push and PR
- [x] 0.6 Server Dockerfile — Dockerfile at repo root (needs shared in context); Docker daemon unavailable locally, proven by deploy workflow
- [x] 0.7 Deploy workflow — deploy.yml keyless; builds image in Actions and pushes to Artifact Registry
- [x] 0.8 `CLAUDE — CLAUDE.md and first ARCHITECTURE.md
- [x] 1.1 Collision world from map data using Rapier — Rapier static world + kinematic controller; 15 movement tests incl. purity under interleaving
- [x] 1.2 Determinism harness — hash identical in Node and Chromium after replacing Math.sin/cos/atan2 with deterministic versions
- [x] 1.3 Protocol and binary codec for `hello`, `welcome`, `input`, `snapshot`, `ping`, `pong` — binary codec, round-trip and 20k-case fuzz tests
- [x] 1.4 `Room` with manual `step — Room with manual step, tick-tagged inputs, redundancy recovery; RoomManager with codes
- [x] 1.5 `client/core` — NetClient: clock sync, adaptive lead, prediction, reconciliation, interpolation
- [x] 1.6 `headless` — virtual-time Harness with datagram and ordered link models; 13 netcode tests
- [x] 1.7 Lag simulator in the client connection — LagQueue in Connection, F3 overlay with lag controls, URL params
- [x] 1.8 Browser client renders the test arena, a capsule for each remote player and a first-person — two-page browser test passes; capsule remotes, first-person camera
- [x] 1.9 First deployment, plus a remote smoke script — deploy workflow green for 2f45bf5 including the remote smoke step; live at https://test-hero-shooter.web.app
- [x] 2.1 Health, damage pipeline, death, respawn timer, spawn points — `sim/combat.ts`; 20 tests covering each multiplier, ordering, bonus health, friendly fire, respawn, ultimate charge
- [x] 2.2 Hitbox history and rewind — `sim/history.ts` rewinds to what the client drew (interpolating between snapshot ticks); ray/capsule/sphere tests
- [x] 2.3 `hitscan` with spread, falloff, critical hits, ammo and reload — seeded spread shared by client and server; events ride in snapshots until acknowledged (exactly-once test under 5% loss)
- [x] 2.4 Client fire prediction — predicted tracers and ammo, hit marker, health, elimination feed, respawn timer; browser duel test
- [x] 2.5 Lag compensation test suite — 8 tests: 100 ms, control, 200 ms, 600 ms clamp, head hits, cover fairness (honest shooter and aimbot)
- [ ] 3.1 `HeroDef` and `AbilityDef` types, hero registry, cooldowns, cast times, targeting modes
- [ ] 3.2 Status system and effects
- [ ] 3.3 Entity system
- [ ] 3.4 Primitives
- [ ] 3.5 Primitives
- [ ] 3.6 Primitives
- [ ] 3.7 Ultimate charge and activation
- [ ] 3.8 Test hero defined purely as data in a test fixture, exercising one primitive of each kind
- [ ] 3.9 Presentation hooks
- [ ] 3.10 `docs/howto/add-a-primitive
- [ ] 4.1 Bulwark as data, with hero tests
- [ ] 4.2 Skirmisher
- [ ] 4.3 Mender, including ally targeting under the crosshair
- [ ] 4.4 Hero select screen
- [ ] 4.5 Practice range room with target dummies, a moving dummy and an ally dummy
- [ ] 4.6 Apply fiction names, ability names and colours from `OWNER_INPUTS
- [ ] 5.1 The arena as data per 5
- [ ] 5.2 Control mode state machine
- [ ] 5.3 Team Deathmatch state machine
- [ ] 5.4 Match flow of 5
- [ ] 5.5 Spawn rooms
- [ ] 5.6 Reconnect within the grace period
- [ ] 5.7 Functional HUD
- [ ] 6.1 Bot brain as a pure function in `shared/bots`
- [ ] 6.2 Combat
- [ ] 6.3 Role behaviours
- [ ] 6.4 Ability and ultimate usage from per-primitive hints, with conditions
- [ ] 6.5 Objective play in both modes
- [ ] 6.6 Bot fill and takeover wired into the room
- [ ] 6.7 `sim
- [ ] 7.1 Render pipeline
- [ ] 7.2 Character builder and skeleton
- [ ] 7.3 Animator
- [ ] 7.4 Hero looks for Bulwark, Skirmisher, Mender
- [ ] 7.5 First-person arms and weapons with animation
- [ ] 7.6 Effects for every primitive, then a distinct identity for each ability and ultimate of the
- [ ] 7.7 Arena art pass per 5
- [ ] 7.8 Audio library and all sounds for the three heroes and shared events
- [ ] 7.9 HUD and menus restyled per 5
- [ ] 7.10 Art slots
- [ ] 8.1 Ravager
- [ ] 8.2 Longshot
- [ ] 8.3 Hexer
- [ ] 8.4 Roster integration
- [ ] 9.1 Balance loop
- [ ] 9.2 Performance pass
- [ ] 9.3 Soak
- [ ] 9.4 Resilience
- [ ] 9.5 First-run experience
- [ ] 9.6 Docs
- [ ] 9.7 `docs/PLAYTEST
- [ ] 9.8 Final deployment and remote smoke
- [ ] 9.9 Fold `docs/build/` into `docs/HANDOVER

## Gates
- G0 passed 2026-12-03: verify green locally and in CI, fresh clone builds.
- G1 passed 2026-12-03 (hard): netcode suite green; two-browser test green; deployed build passes the remote smoke.
- G2 passed 2026-12-03 (hard): lag compensation suite green; scripted duel plays in the browser.

## Known issues
(none)

## Blocked on owner
(none)
