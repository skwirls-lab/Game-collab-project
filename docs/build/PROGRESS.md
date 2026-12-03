# Build progress
Current phase: 7   Last gate passed: G6   Updated: 2026-12-03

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
- [x] 3.1 `HeroDef` and `AbilityDef` types, hero registry, cooldowns, cast times, targeting modes — targeting is implied by the primitive (aim, ground point, ally under crosshair); tests for cooldown, hold, cast time, interruption
- [x] 3.2 Status system and effects — stacking, refresh, expiry, stun, slow/haste, regen, bonus health
- [x] 3.3 Entity system — projectiles, walls, domes, zones, mines; in snapshots; interpolated on the client (observer test)
- [x] 3.4 Primitives: projectile, melee, beam, charged shot — unit tests; beam and melee lag-compensation tests
- [x] 3.5 Primitives: dash, leap — predicted; error mean < 1 cm, p99 < 10 cm, no snaps at 100 +- 30 ms while dashing and vaulting
- [x] 3.6 Primitives: barrier, zone, mine, buffs — ray-versus-barrier order, ally pass-through, dome crossing, piercing
- [x] 3.7 Ultimate charge and activation — every rule of 5.4 tested
- [x] 3.8 Test hero defined purely as data, exercising one primitive of each kind — `heroes/sampler.ts`; runs from its definition alone (D7)
- [x] 3.9 Presentation hooks — `vfx/hooks.ts` default visual and cue per primitive, per-ability overrides; browser test fires all twelve on two pages
- [x] 3.10 `docs/howto/add-a-primitive.md` and `add-a-hero.md`
- [x] 4.1 Bulwark as data, with hero tests — `heroes/bulwark.ts` (Brakka Stonehull); hero tests in `heroes/coreHeroes.test.ts`
- [x] 4.2 Skirmisher — `heroes/skirmisher.ts` (Pip Quickwater); hero tests
- [x] 4.3 Mender, including ally targeting under the crosshair — `heroes/mender.ts` (Odalys Wren); ally under the crosshair tested, falls back to self
- [x] 4.4 Hero select screen — `ui/matchUi.ts` hero panel (also opened with H in the spawn room); browser tests pick heroes in the match flow and in the range
- [x] 4.5 Practice range room with target dummies, a moving dummy and an ally dummy — `maps/practiceRange.ts`, room mode `range`: two still targets, one pacing, a wounded ally, fast ultimate charge; browser test per hero uses both abilities and the ultimate
- [x] 4.6 Apply fiction names, ability names and colours from `OWNER_INPUTS — `data/fiction.ts`, hero `display` blocks, ability names; ids unchanged; names asserted in hero select
- [x] 5.1 The arena as data per 5 — `maps/beaconYard.ts` built from mirrored halves; symmetry, walk-every-link, 8–10 s spawn-to-point, sight lines under 40 m, platform not jumpable
- [x] 5.2 Control mode state machine — `match/match.ts` `stepControl`: capture, hold, contest, decay, overtime, time cap; 8 unit tests
- [x] 5.3 Team Deathmatch state machine — `stepTdm`: target, time cap, draw; unit tests
- [x] 5.4 Match flow of 5 — `match/flow.ts` + `Room` seats: lobby, hero select, countdown, play, results, rematch; team balance and switching; one hero per team with role-filling auto pick; 19 room flow tests
- [x] 5.5 Spawn rooms — Team-only doors, protection until leaving the room, health packs; unit tests on Beacon Yard
- [x] 5.6 Reconnect within the grace period — Bot covers a dropped human for 30 s, token reclaims the seat, late joiner takes a bot; unit and integration tests
- [x] 5.7 Functional HUD — Objective bar, timer, ability timers, ultimate meter, feed with names, scoreboard (Tab), results; browser tests read DOM and `window.__game`
- [x] 6.1 Bot brain as a pure function in `shared/bots` — `bots/bot.ts` `createBot(level, seed)`: line of sight and field of view, A* over waypoints, line-following steering, an unstick ladder; the simulator flags any living bot that walks under 0.75 m in 3 s, and 40 full matches show none
- [x] 6.2 Combat — Target choice, reaction delay, wandering aim error and turn rate by level, projectile lead and drop, range from the weapon, reloads when safe; duel tests per level
- [x] 6.3 Role behaviours — Tank takes and holds the point; damage may flank; support walks with a teammate and heals the most hurt; hurt bots go for a health pack or fall back; scenario tests
- [x] 6.4 Ability and ultimate usage from per-primitive hints, with conditions — `abilityUse` derives one of thirteen uses from an ability's primitives; in 20-match batches every ability is used 5 to 25 times a match and ultimates 1 to 4 times
- [x] 6.5 Objective play in both modes — `bots/simulate.ts` plays whole bot matches; integration test plays 20 per mode to a result
- [x] 6.6 Bot fill and takeover wired into the room — Room seats use `createBot` at the lobby's bot level, seeded per room; the autoplay browser test plays a bot match to the results and a rematch
- [x] 6.7 `sim:balance` — Per-hero table, match lengths, stall report and a west-against-east side check; options for mode, level, seed, count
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
- G6 passed 2026-12-03: 20 consecutive bot matches per mode finish with a result, no stalled bots (integration test); full 3v3 with bots measures tick mean 0.15 ms and 99th percentile 0.45 ms against budgets of 1.5 and 4, bandwidth 8.5 kB/s down and 2.8 kB/s up against 10 and 3; 234 unit, 37 integration, 11 browser tests green.
- G0 passed 2026-12-03: verify green locally and in CI, fresh clone builds.
- G1 passed 2026-12-03 (hard): netcode suite green; two-browser test green; deployed build passes the remote smoke.
- G2 passed 2026-12-03 (hard): lag compensation suite green; scripted duel plays in the browser.
- G5 passed 2026-12-03 (hard): integration tests play a full Control match (100 to 73 in about three minutes of game time) and a full Team Deathmatch from the lobby to the results over simulated links, plus a mid-match reconnect; 213 unit, 29 integration, 11 browser tests green.
- G4 passed 2026-12-03: three kits pass hero tests; each is selectable and fully usable in the practice range (browser test per hero); deployed build updated.
- G3 passed 2026-12-03 (hard): 144 unit, 26 integration, 6 browser tests green; D7 demonstrated; determinism hash (now including all combat) identical in Node and Chromium.

## Known issues
- Balance (for 9.1): in bot matches the Skirmisher takes about 11 eliminations a deathmatch to the Bulwark's 3, and the Bulwark dies most. Not tuned yet.
- Bandwidth per client in a full match is 8.5 kB/s down against a budget of 10: within budget, little headroom (9.2).
- Cosmetic (phase 7): the status pill overlaps the health box; bot names in the feed do not say which team.

## Blocked on owner
(none)
