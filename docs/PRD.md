# PRD: Hero Shooter Proof of Concept

**Status:** Draft 1, awaiting review
**Working title:** TBD (set in the user's fiction world)

## 1. Purpose

Prove that a three.js browser game with an authoritative server can deliver a competitive hero shooter that *feels fair* over the real internet, and that the codebase is shaped so three people's AI agents can extend it in parallel.

The proof of concept (PoC) answers four questions:

1. **Feel:** does shooting and moving feel responsive and fair at 80–100 ms of latency?
2. **Framework:** can a new hero be added as data plus composed ability primitives, without touching netcode?
3. **Cost:** can it be hosted for $0 a month at family-playtest scale?
4. **Workflow:** do CI and automated tests catch regressions well enough that agent PRs can merge without human review?

### Non-goals for the PoC

- Final art, animation, audio or the fiction's real names
- Accounts, matchmaking, progression, stats, cosmetics
- More than one map or one game mode
- Mobile, gamepad or console support
- Anti-cheat beyond server authority
- Public release

## 2. Definition of done

The PoC is done when all of these hold:

| # | Criterion | How it is verified |
|---|---|---|
| D1 | Two to four humans join the same match from a shared link, on different networks | Manual playtest on the deployed build |
| D2 | A full match plays start to finish: pick hero, fight, respawn, win screen, rematch | Manual playtest; automated headless match |
| D3 | With 100 ms simulated round-trip latency and 2% packet delay spikes, own movement has no visible rubber-banding and hits register on what the shooter saw | Automated netcode tests; manual playtest using the built-in lag simulator |
| D4 | Three heroes with distinct play styles are selectable, each with a primary weapon and one ability | Automated ability tests; manual playtest |
| D5 | One person can test alone by filling empty slots with bots | Manual; automated bot match |
| D6 | A fourth hero can be added by creating one data file and no changes to netcode or server loop | Demonstrated by a scripted test hero in CI |
| D7 | Client holds 60 fps at 1080p on a mid-range laptop with integrated graphics | Manual check with the in-game perf overlay |
| D8 | CI runs lint, typecheck, unit tests, a headless multi-client match and a browser smoke test on every PR, in under 10 minutes | GitHub Actions |
| D9 | Deployed cost is $0 a month at about 20 hours of play, with billing alerts in place | Cloud billing report |
| D10 | At least one piece of hand-drawn art from the youngest team member appears in the game | Visible in the build |

## 3. Game scope

### 3.1 Format

- **Perspective:** first-person
- **Match size:** 1v1 up to 2v2, with bots filling empty slots
- **Mode:** team deathmatch, first team to 15 eliminations or the lead after 5 minutes
- **Map:** one small symmetric grey-box arena with cover, two height levels and two spawn areas
- **Flow:** landing page, create or join room by code or link, hero select, match, results, rematch

### 3.2 Core mechanics

- Walk, jump, mouse look with pointer lock; no sprint, crouch or wall mechanics
- Health, death, 3-second respawn at a team spawn with brief spawn protection
- Hero swap allowed on respawn
- Ability cooldowns; no ultimates in the PoC
- Hit feedback: hit marker, damage numbers, elimination feed, directional damage indicator

### 3.3 Heroes

Placeholder archetypes with working names. Each borrows a familiar play style only; names, looks and exact kits will come from the fiction world.

| Working name | Role | Primary | Ability | Primitives exercised |
|---|---|---|---|---|
| Skirmisher | Mobile damage | Automatic hitscan rifle | Short directional dash | hitscan, dash |
| Bulwark | Tank | Close-range spread shot | Deployable barrier that blocks enemy shots | hitscan (multi-ray), barrier |
| Mender | Support | Slow projectile bolt | Heal burst on self and nearby allies | projectile, area effect, heal |

Together the three cover every netcode-relevant category: instant hits, travelling projectiles, movement abilities, spawned world objects and ally-targeted effects.

### 3.4 Bots

Server-side bots that move between waypoints, aim with imperfect accuracy, shoot visible enemies and use their ability on cooldown. They exist to make solo testing and automated matches possible, not to be good opponents.

## 4. Technical architecture

### 4.1 Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode | One language on client and server |
| Rendering | three.js | Decided |
| Build | Vite | Fast dev loop, static output for hosting |
| Collision | Rapier (WASM) used for static-world queries only | Runs identically in browser and Node |
| Server | Node 22 with `ws` | Minimal, long-lived WebSocket process |
| Transport | WebSocket (WSS), binary messages | Works everywhere; revisit only if playtests show stalls |
| Tests | Vitest for unit and integration, Playwright for browser smoke | Both run headless in CI |
| Repo | npm workspaces monorepo | No extra tooling |

### 4.2 Repository layout

```
packages/
  shared/    simulation, hero data, ability primitives, protocol, math
  server/    rooms, tick loop, lag compensation, bots
  client/    rendering, input, prediction, interpolation, HUD, menus
assets/      drawings, icons, textures (drop-in folder for hand-made art)
docs/        PRD, architecture, instructions
```

**The central rule:** all gameplay logic lives in `shared` as pure functions of `(state, input, dt)`. The server runs it with authority; the client runs the same code to predict. Neither `client` nor `server` may contain gameplay rules.

### 4.3 Netcode

| Element | Specification |
|---|---|
| Simulation tick | Fixed 60 Hz on client and server |
| Snapshots | Server sends world state at 30 Hz |
| Inputs | Client sends each tick's input with a sequence number, plus the previous few for redundancy |
| Prediction | Client applies own inputs immediately |
| Reconciliation | On each snapshot, client rewinds to the server state and replays unacknowledged inputs; small errors are smoothed visually |
| Interpolation | Other players are rendered about 100 ms in the past, between two snapshots |
| Lag compensation | Server keeps 1 second of player hitbox history and rewinds to the shooter's view time for hitscan, capped at 250 ms |
| Projectiles | Simulated on the server; the firing client shows a predicted visual immediately |
| Clock sync | Ping exchange on join and periodically |
| Validation | Server clamps input rates, movement and fire rates; malformed messages drop the connection |

### 4.4 Hero and ability framework

- A hero is one data file: stats, primary weapon, ability, cooldowns, display info.
- Weapons and abilities are compositions of primitives: `hitscan`, `projectile`, `dash`, `barrier`, `areaEffect`, `heal`.
- Each primitive is implemented once in `shared`, already predicted and lag-compensated.
- All balance numbers live in data, never in code.

### 4.5 Rooms

One server process hosts many rooms, each keyed by a short code. A room is created on demand, runs its own tick loop and is destroyed when empty. Reconnecting within 30 seconds restores the player's slot.

### 4.6 Developer tooling built into the PoC

- **Lag simulator:** adjustable artificial latency, jitter and loss, on the client
- **Net overlay:** ping, snapshot rate, prediction error, bandwidth
- **Perf overlay:** frame time, draw calls
- **Headless client:** a Node client that speaks the real protocol, used by tests and for load checks

## 5. Hosting and cost

### 5.1 Why not Firebase alone

Firebase Hosting is ideal for the static client. Firebase has no product for a long-running, tick-based game server: Cloud Functions are short-lived and the realtime databases are far too slow and costly per message for 60 Hz simulation. The server therefore runs on Google Cloud Run, which lives in the same Google Cloud project as Firebase, so it is one account, one bill and one console.

### 5.2 PoC hosting

| Component | Service | Expected cost |
|---|---|---|
| Client (static files) | Firebase Hosting | Free tier |
| Game server | Cloud Run, one container, min instances 0, max instances 1 | Free tier at playtest scale |
| TLS and domain | Provided by both services (`web.app` and `run.app` addresses) | Free |
| CI | GitHub Actions | Free tier |

Why Cloud Run for the PoC:

- **Scales to zero:** it costs nothing when nobody is playing. The price is a cold start of a few seconds for the first player.
- **Free secure WebSockets:** a browser page served over HTTPS can only open secure WebSockets, and Cloud Run supplies the certificate. A bare VM would need a domain and certificate setup.
- **Max instances 1:** guarantees everyone lands on the same process, so rooms work without extra infrastructure.

Constraints to design around:

- **Connection limit:** Cloud Run closes any connection after at most 60 minutes. Matches are 5 minutes, and the client reconnects automatically.
- **Free allowance:** roughly 50 hours a month of one always-busy vCPU, based on pricing as last known. Verify current numbers before deploying.
- **Billing account required:** Cloud Run needs the project on the pay-as-you-go Blaze plan, even when usage stays free. Budget alerts at $1 and $5 are part of setup.
- **Region:** choose the region nearest the players; it directly sets everyone's ping.
- **Bandwidth:** target at most 15 kB/s per player, so four players use about 200 MB an hour. Outbound data beyond the small free allowance costs cents per GB.

### 5.3 Outlook for the full project

| Stage | Server option | Approximate cost |
|---|---|---|
| Family and friends playtests | Cloud Run, as above | $0 |
| Regular play, no cold starts | Google Compute Engine free-tier micro VM, or Oracle Cloud always-free VM | $0, with setup effort for certificates |
| Larger matches or several regions | Small VPS per region (Hetzner, Fly.io or similar) | About $4–6 a month each |
| Accounts, stats, unlocks | Firebase Auth and Firestore | Free tier covers a small community |
| Custom domain | Any registrar | About $12 a year |

The server is a plain Node container with no Cloud Run-specific code, so moving between these options is a deployment change only.

## 6. Art and asset pipeline

- All 3D content in the PoC is primitive shapes with flat colours, generated in code.
- `assets/` accepts PNG drawings. The PoC wires up four slots: hero portraits, ability icons, team emblem and wall posters or decals in the arena.
- Adding a drawing means dropping a file in the folder and referencing it by name in a data file.
- Image-to-3D models, rigging and animation are deferred until after the PoC.

## 7. Collaboration infrastructure

Included in the PoC because the workflow is part of what is being proved:

- `CLAUDE.md` with the architecture rule, commands, conventions and the definition of a mergeable PR
- `docs/ARCHITECTURE.md` describing where each kind of change goes
- GitHub Actions workflow implementing criterion D8
- A how-to for adding a hero and for adding art
- Branch protection and auto-merge are documented as setup steps, since they are repository settings the owner must enable

## 8. Testing and quality gates

| Level | What it covers |
|---|---|
| Unit | Movement, each ability primitive, damage and healing, cooldowns, match rules, protocol encode and decode |
| Determinism | Same inputs produce identical state in Node and in the browser build |
| Netcode | Prediction and reconciliation converge under simulated latency, jitter and loss; lag-compensated hits match the shooter's view |
| Integration | Server plus headless clients play a complete bot match to a win condition |
| Browser smoke | Page loads, joins a room, renders frames, no console errors |
| Performance | Server tick stays within budget with four players and bots; bandwidth per client stays under target |

Every phase ends with a gate: all tests green, plus a recorded check against the relevant definition-of-done criteria.

## 9. Phases

| Phase | Outcome |
|---|---|
| 0. Foundation | Monorepo, tooling, CI, `CLAUDE.md`, empty client and server that connect |
| 1. Netcode core | One capsule player per client moving in the arena with prediction, reconciliation and interpolation; lag simulator and net overlay |
| 2. Combat | Hitscan with lag compensation, health, death, respawn, hit feedback |
| 3. Hero framework | Primitives, three heroes as data, hero select, scripted fourth-hero test |
| 4. Match and bots | Rooms, teams, team deathmatch rules, results, rematch, bots |
| 5. Presentation | HUD, menus, art slots, basic sound effects, perf overlay |
| 6. Deploy | Firebase Hosting and Cloud Run, billing alerts, deployed playtest checklist |

Phases 0–5 can be built and fully verified locally. Phase 6 needs access listed in section 11.

## 10. Risks

| Risk | Mitigation |
|---|---|
| Netcode feel is not good enough over WebSocket | Lag simulator and automated netcode tests from phase 1; transport sits behind an interface so WebRTC can replace it |
| Collision results differ between browser and Node | Determinism test in CI; static-world queries only, no dynamic physics |
| Cloud Run cold starts or the 60-minute limit annoy players | Warm-up ping from the landing page; auto-reconnect; free VM as the fallback |
| Unexpected cloud charges | Max instances 1, budget alerts, scale to zero |
| Scope creep in heroes and abilities | Three heroes, one ability each, no ultimates, fixed by this PRD |
| Parallel agents erode the architecture | The `shared`-only gameplay rule is enforced by lint import boundaries in CI |

## 11. Needed from the project owner

Before phase 6:

1. A Firebase project, upgraded to the Blaze plan, with its project ID
2. A way for the build session to deploy: either a service-account key supplied as a secret, or the owner runs two documented deploy commands
3. Preferred server region (nearest to the players)

Any time before the build starts:

4. Confirmation of mode (team deathmatch), perspective (first-person) and match size (up to 2v2)
5. Approval of the three hero archetypes, or substitutions
6. Whether to enable branch protection and auto-merge on this repository now or after the PoC

## 12. Open questions

- Should the PoC include a control-point mode instead of deathmatch? Deathmatch is simpler; control points are closer to the genre.
- Is 2v2 with bots enough, or should the server be sized for 3v3 from the start?
- Should the fiction's names and visual identity appear in the PoC, or stay as placeholders until the art pass?
