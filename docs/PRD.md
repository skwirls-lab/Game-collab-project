# PRD: Hero Shooter Proof of Concept

**Status:** Draft 4, approved for build
**Working title:** TBD (set in the owner's fiction world)

## 1. Purpose

Build a small but real-feeling 3v3 hero shooter in the browser, to show the family team what this project can be. It is a proof of three things at once:

1. **Proof of feel:** movement and shooting are responsive and fair at 80–100 ms of latency, and the match plays like the genre: roles, ability kits, ultimates, an objective.
2. **Proof of viability:** the codebase is shaped so three people's AI agents can extend it in parallel, a new hero is mostly data, and hosting costs about nothing.
3. **Proof of fun:** it looks and sounds good enough that the first reaction is "let's make this".

### Nature of this build

This repository and its Firebase project are a disposable test. The fiction is invented for the test (see `docs/OWNER_INPUTS.md`) and no family-made art is used. If the PoC works, its lessons and handover notes go to a new agent building the real project in a new repository and a new Firebase project.

### Originality

The game uses the genre's standard systems: three roles, cooldown abilities, charge-based ultimates, a control-point mode. Heroes, kits, map and visual style are original compositions of common archetypes. No specific hero, map, name or look is copied from an existing game.

### Non-goals for the PoC

- The fiction's story, lore text and final art direction beyond names and colours
- Accounts, matchmaking, progression, stats, cosmetics
- More than one map
- Mobile, gamepad or console support
- Anti-cheat beyond server authority
- Public release

## 2. Definition of done

| # | Criterion | How it is verified |
|---|---|---|
| D1 | Up to six humans join one match from a shared link, on different networks | Playtest on the deployed build |
| D2 | A full match plays start to finish: join, pick hero, fight over the objective, respawn, win screen, rematch | Playtest; automated headless match |
| D3 | With 100 ms simulated round-trip latency and jitter, own movement shows no visible rubber-banding and hits register on what the shooter saw | Automated netcode tests; playtest with the built-in lag simulator |
| D4 | Three heroes, one per role, are fully playable: primary weapon, two cooldown abilities, one charge-based ultimate | Automated ability tests; playtest |
| D5 | Three further heroes bring the roster to six, two per role | Same as D4. This is the only criterion that may be cut without failing the PoC |
| D6 | One person can play a full 3v3 alone, with bots that fight, use abilities and ultimates, and contest the objective | Playtest; automated bot match |
| D7 | A new hero can be added with one data file and no changes to netcode or the server loop | Scripted test hero in CI |
| D8 | Characters are articulated, animated humanoids with distinct silhouettes per hero; abilities and ultimates have visual and sound effects | Visual review against section 6 |
| D9 | Client holds 60 fps at 1080p on a mid-range laptop with integrated graphics, on the default quality setting | In-game perf overlay |
| D10 | CI runs lint, typecheck, unit tests, a headless multi-client match and a browser smoke test on every PR, in under 10 minutes | GitHub Actions |
| D11 | Hosting costs under $1 a month at about 20 hours of play, with budget alerts in place | Cloud billing report |
| D12 | The art slots work: portraits, icons, emblems and posters load from image files, shown here with generated placeholders | Visible in the build; a test swaps one image |

## 3. Game scope

### 3.1 Format

- **Perspective:** first-person
- **Match size:** 3v3; any empty slot is filled by a bot
- **Roles:** Tank, Damage, Support
- **Hero picks:** open pick, one of each hero per team, swap allowed in the spawn room
- **Flow:** landing page, create or join a room by code or link, hero select, match, results, rematch

### 3.2 Game modes

Hero shooters are built around objective modes; team deathmatch exists in the genre but as a side mode.

| Mode | Rules | Status |
|---|---|---|
| **Control** (primary) | One capture point at the map's centre. A team captures it by standing on it uncontested, then accrues progress while holding it. First to 100% wins. If the losing team is on the point when the leader reaches 99%, overtime holds the match open until they are cleared off | Required |
| **Team Deathmatch** | Same map. First team to 20 eliminations, or the lead after 6 minutes | Required; it reuses everything and is the simplest mode for quick tests |

Control is the default because it gives tanks and supports a job. In deathmatch, roles matter much less.

### 3.3 Core mechanics

- **Movement:** walk, jump, mouse look with pointer lock; hero-specific mobility comes from abilities
- **Weapons:** ammo and reload; head hitboxes with a critical multiplier on precision weapons
- **Health:** base health plus temporary bonus health granted by abilities; no passive regeneration
- **Health packs:** two small pickups on the map with a respawn timer
- **Respawn:** 6 seconds, in a protected team spawn room
- **Status effects:** slow, speed boost, damage boost, damage reduction, stun, knockback
- **Feedback:** hit marker, critical-hit marker, elimination feed, directional damage indicator, ally and enemy health bars

### 3.4 Abilities and ultimates

Each hero has a primary weapon, two abilities and an ultimate.

- **Abilities** run on individual cooldowns, typically 5–12 seconds.
- **Ultimates** use the charge model common to team hero shooters:
  - A meter fills from 0 to 100%.
  - It fills mainly by dealing damage and healing allies, plus a slow passive trickle.
  - Each hero has its own charge cost, so stronger ultimates come up less often.
  - Charge is kept through death. Using the ultimate resets it to zero.
  - Charge does not build while the hero's own ultimate is active.
  - Tuning target: a first ultimate after roughly 90–120 seconds of active play.
- Every number is data: cooldowns, damage, charge costs, durations.

For comparison: MOBAs gate the ultimate behind a level and a long cooldown, and tactical shooters use points earned per round. The charge model is the one that fits a continuous team fight.

### 3.5 Heroes

The names below are working names. The fiction's hero names, ability names and colour palettes replace them during the build, as data (see section 11). Ability concepts follow familiar genre archetypes so balance starts from known ground; names, effects and presentation are the project's own.

**Core three (D4):**

| Hero | Role | Primary | Ability 1 | Ability 2 | Ultimate |
|---|---|---|---|---|---|
| Bulwark | Tank | Close-range scatter blast | **Barrier Wall:** place a wall with its own health that blocks enemy shots | **Brace:** take half damage for 3 seconds | **Sanctuary:** a large dome that blocks enemy fire and slowly heals allies inside |
| Skirmisher | Damage | Automatic rifle, hitscan | **Dash:** quick burst in the movement direction | **Frag:** arcing grenade with splash damage | **Overdrive:** 8 seconds of faster fire, faster movement and no reloads |
| Mender | Support | Bolt that damages enemies and heals allies it hits | **Heal Burst:** instant area heal around self | **Ward:** grant an ally bonus health for a few seconds | **Renewal Field:** a large zone that rapidly heals allies for 6 seconds |

**Second three (D5):**

| Hero | Role | Primary | Ability 1 | Ability 2 | Ultimate |
|---|---|---|---|---|---|
| Ravager | Tank | Fast melee swipes | **Pounce:** leap to a target spot, damaging on landing | **Second Wind:** heal self over time | **Shockwave:** slam that knocks back and stuns nearby enemies |
| Longshot | Damage | Charged precision shot with a high critical multiplier | **Vault:** launch upward to reach high ground | **Snare:** place a mine that slows and damages | **Rail Lance:** after a short charge, a piercing beam that passes through players and barriers |
| Hexer | Support | Short-range beam | **Mend Orb:** attach a heal-over-time orb to an ally | **Weakening Field:** zone that slows enemies and raises the damage they take | **Rally:** nearby allies gain a damage and speed boost for 8 seconds |

### 3.6 Bots

Server-side bots, one behaviour set per role:

- Navigate by waypoint graph, move to and contest the objective
- Aim with imperfect accuracy and reaction delay
- Use abilities on sensible triggers and ultimates when charged and enemies are near
- Supports prioritise healing injured allies
- A difficulty setting scales aim and reaction time

They exist so one person can experience a full match, and so CI can play one.

## 4. Technical architecture

### 4.1 Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode | One language on client and server |
| Rendering | three.js | Decided |
| Build | Vite | Fast dev loop, static output for hosting |
| Collision | Rapier (WASM), static-world queries only | Runs identically in browser and Node |
| Server | Node 22 with `ws` | Minimal long-lived WebSocket process |
| Transport | WebSocket (WSS), binary quantised messages | Works everywhere; sits behind an interface |
| Audio | Web Audio API, sounds synthesised in code | No asset files or licences |
| Tests | Vitest for unit and integration, Playwright for browser smoke | Both run headless in CI |
| Repo | npm workspaces monorepo | No extra tooling |

### 4.2 Repository layout

```
packages/
  shared/    simulation, hero data, ability primitives, status effects, modes, protocol
  server/    rooms, tick loop, lag compensation, bots
  client/    rendering, characters, effects, audio, input, prediction, HUD, menus
assets/      drawings, icons, textures (drop-in folder for hand-made art)
docs/        PRD, architecture, instructions
```

**The central rule:** all gameplay logic lives in `shared` as pure functions of `(state, input, dt)`. The server runs it with authority; the client runs the same code to predict. Neither `client` nor `server` may contain gameplay rules. Lint import boundaries enforce this in CI.

### 4.3 Netcode

| Element | Specification |
|---|---|
| Simulation tick | Fixed 60 Hz on client and server |
| Snapshots | 30 Hz, delta-compressed and quantised |
| Inputs | Each tick's input with a sequence number, plus the previous few for redundancy |
| Prediction | Client applies own movement and own ability activations immediately |
| Reconciliation | On each snapshot the client rewinds to server state and replays unacknowledged inputs; small errors are smoothed visually |
| Interpolation | Other players are rendered about 100 ms in the past |
| Lag compensation | Server keeps 1 second of hitbox history and rewinds to the shooter's view time for hitscan, capped at 250 ms |
| Projectiles and zones | Simulated on the server; the acting client shows a predicted visual immediately |
| Hitboxes | Head and body volumes, separate from the visual model |
| Clock sync | Ping exchange on join and periodically |
| Validation | Server clamps input rate, movement, fire rate and cooldowns; malformed messages drop the connection |
| Bandwidth target | At most 10 kB/s per client in a full 3v3 |

### 4.4 Hero and ability framework

- A hero is one data file: stats, weapon, two abilities, ultimate, charge cost, appearance parameters.
- Weapons and abilities are compositions of primitives implemented once in `shared`:
  - **Attacks:** `hitscan`, `projectile`, `melee`, `beam`
  - **Movement:** `dash`, `leap`
  - **World objects:** `barrier`, `zone`, `mine`
  - **Effects:** `damage`, `heal`, `bonusHealth`, `status`, `knockback`
- Every primitive is predicted and lag-compensated by the framework, so hero authors never touch netcode.

### 4.5 Rooms

One server process hosts many rooms keyed by short codes. A room is created on demand, runs its own tick loop and is destroyed when empty. Reconnecting within 30 seconds restores the player's slot; a bot covers the slot meanwhile.

### 4.6 Built-in developer tooling

- **Lag simulator:** adjustable latency, jitter and loss
- **Net overlay:** ping, snapshot rate, prediction error, bandwidth
- **Perf overlay:** frame time, draw calls
- **Headless client:** a Node client speaking the real protocol, for tests and load checks
- **Practice range:** a solo room with target dummies for trying heroes

## 5. Hosting and cost

### 5.1 Layout

Firebase Hosting serves the client. Firebase has no product for a long-running, tick-based game server, so the server runs on Cloud Run in the same Google Cloud project: one account, one bill, one console.

| Component | Service | Expected cost |
|---|---|---|
| Client (static files) | Firebase Hosting | Free tier |
| Game server | Cloud Run, one container, min instances 0, max instances 1 | Compute within the free allowance |
| Data transfer | Cloud Run outbound traffic | Cents per GB beyond a small free allowance; roughly 200 MB an hour for six human players |
| TLS and addresses | `web.app` and `run.app` | Free |
| CI and deploys | GitHub Actions | Free tier |

Pricing figures are from memory and must be checked against current pricing during setup.

### 5.2 Design consequences

- **Scale to zero:** nothing runs when nobody plays. The first player after an idle period waits a few seconds; the landing page pings the server to start it early.
- **Max instances 1:** everyone lands on the same process, so rooms need no extra infrastructure.
- **60-minute connection limit:** the client reconnects automatically; matches are well under the limit.
- **Budget alerts:** at $1 and $5.
- **Portability:** the server is a plain Node container with nothing Cloud Run-specific.

### 5.3 Deployment

Deployment is automated and happens from phase 1 onward, so every phase is tested over the real internet.

- A GitHub Actions workflow builds and deploys the client to Firebase Hosting and the server to Cloud Run.
- It runs on merge to `main` and on manual trigger for any branch.
- It authenticates without keys, using Workload Identity Federation: GitHub Actions presents a short-lived identity token that Google Cloud trusts for this repository only. No service-account key exists anywhere.

### 5.4 Outlook for the full project

| Stage | Server option | Approximate cost |
|---|---|---|
| Family and friends playtests | Cloud Run, as above | Under $1 a month |
| Regular play, no cold starts | Google Compute Engine free-tier micro VM, or Oracle Cloud always-free VM | $0, with certificate setup effort |
| Larger matches or several regions | Small VPS per region | About $4–6 a month each |
| Accounts, stats, unlocks | Firebase Auth and Firestore | Free tier covers a small community |
| Custom domain | Any registrar | About $12 a year |

## 6. Look, sound and assets

Everything is generated in code. The art direction is **comic book**: cel shading, bold ink outlines and punchy flat colour. The target is clearly a real game, not a blockout.

### 6.1 Characters

- **Articulated humanoids** assembled from shaped primitives: head, torso, pelvis, upper and lower arms, hands, upper and lower legs, feet.
- **Distinct silhouettes:** tanks are broad and armoured, damage heroes lean, supports lighter with a visible device or pack. Each hero adds its own accessories, proportions and palette.
- **Procedural animation:** walk and strafe cycles tied to speed, idle breathing, torso pitch following aim, jump and fall poses, recoil, reload, ability and ultimate poses, hit flinch, and a collapse on death.
- **First-person view:** arms and a hero-specific weapon model with sway, bob, recoil and reload animation.
- **Team readability:** enemy outline colour and team-tinted accents.

### 6.2 Effects and environment

- **Combat effects:** muzzle flashes, tracers, impact sparks and decals, projectile trails, explosions
- **Ability effects:** shader-based barriers and domes, ground zones, heal and buff auras, a distinct full-screen cue and world effect for each ultimate
- **Rendering:** cel shading with two or three tone bands, bold ink outlines on characters and props, halftone-dot shadows and highlights, bloom on energy effects, fog and a painted sky gradient
- **Comic touches:** drawn-style impact bursts and speed lines, lettered sound-effect words on big hits and eliminations, panel-style framing on the hero select and results screens
- **Arena:** a themed symmetric map with procedural materials, trim, props, lighting accents and a clearly marked control point that shows its owner's colour
- **Quality setting:** low, medium and high, so D9 holds on integrated graphics

### 6.3 Audio

Synthesised in code: distinct weapon sounds per hero, hit and critical confirms, ability and ultimate cues that differ for allies and enemies, footsteps, objective and announcer stingers. Sounds are positioned in 3D.

### 6.4 HUD and menus

- Health and bonus health, ammo, two ability icons with cooldown sweep, ultimate meter with a ready state
- Objective bar, match timer, elimination feed, scoreboard on Tab
- Hero select with role grouping, portraits and kit descriptions
- Settings: mouse sensitivity, field of view, volume, quality

### 6.5 Hand-made art

`assets/art/` holds PNG images for these slots: hero portraits, ability and ultimate icons, team emblems, and posters or banners in the arena. This PoC fills every slot with generated placeholder images. In the real project, adding a drawing means dropping in a file and naming it in a data file.

### 6.6 Fallback

If procedural characters fall short of D8, the documented upgrade is free public-domain (CC0) rigged low-poly character packs loaded as glTF. This is not planned work.

## 7. Collaboration infrastructure

- `CLAUDE.md` with the architecture rule, commands, conventions and the definition of a mergeable PR
- `docs/ARCHITECTURE.md` describing where each kind of change goes
- GitHub Actions workflows for CI (D10) and deployment (5.3)
- How-to guides for adding a hero, adding an ability primitive and adding art
- Branch protection and auto-merge documented as owner setup steps

## 8. Testing and quality gates

| Level | What it covers |
|---|---|
| Unit | Movement, every primitive, status effects, damage and healing, cooldowns, ultimate charge, mode rules, protocol encode and decode |
| Hero | Each hero's full kit behaves to its data, driven by scripted inputs |
| Determinism | Same inputs produce identical state in Node and in the browser build |
| Netcode | Prediction and reconciliation converge under latency, jitter and loss; lag-compensated hits match the shooter's view |
| Integration | Server plus headless clients and bots play complete Control and Team Deathmatch matches to a win |
| Browser smoke | Page loads, joins a room, renders frames, no console errors |
| Visual | Screenshots of each hero, each ultimate and the HUD captured in CI for review |
| Performance | Server tick within budget for a full 3v3; bandwidth per client under target |

Every phase ends with a gate: all tests green, plus a recorded check against the relevant definition-of-done criteria.

## 9. Phases

| Phase | Outcome |
|---|---|
| 0. Foundation | Monorepo, tooling, CI, `CLAUDE.md`, deploy workflow, empty client and server that connect |
| 1. Netcode core | Players moving in a test arena with prediction, reconciliation and interpolation; lag simulator and net overlay; first deployed build |
| 2. Combat | Hitscan with lag compensation, head and body hitboxes, ammo, health, death, respawn, hit feedback |
| 3. Ability framework | All primitives, status effects, cooldowns, ultimate charge; test-hero criterion D7 |
| 4. Core heroes | Bulwark, Skirmisher and Mender complete; hero select; practice range |
| 5. Match | Rooms, teams, Control and Team Deathmatch, spawn rooms, health packs, results, rematch |
| 6. Bots | Role behaviours, objective play, difficulty setting, full automated matches |
| 7. Presentation | Character models and animation, first-person view, effects, arena art, audio, HUD, menus, art slots |
| 8. Second heroes | Ravager, Longshot and Hexer |
| 9. Polish and playtest | Balance pass, performance pass, deployed playtest checklist, handover notes |

Placeholder visuals are used through phase 6 so gameplay is settled before art effort is spent.

## 10. Risks

| Risk | Mitigation |
|---|---|
| Scope is now large for a PoC | Phase gates; core three heroes are complete before the second three begin; D5 is the designated cut |
| Netcode feel is not good enough over WebSocket | Lag simulator and automated netcode tests from phase 1; transport behind an interface |
| Abilities that spawn objects or move players break prediction | Primitives are built and tested against the netcode in phase 3, before any hero uses them |
| Procedural characters look crude | Dedicated presentation phase with visual review; CC0 model fallback |
| Effects and post-processing cost too much on integrated graphics | Quality setting; perf overlay; D9 checked at each gate from phase 7 |
| Bots are too weak to show the game off | Role behaviours and a difficulty setting; bot matches reviewed in CI recordings |
| Collision results differ between browser and Node | Determinism test in CI; static-world queries only |
| Unexpected cloud charges | Max instances 1, scale to zero, budget alerts, bandwidth target |
| Parallel agents erode the architecture | Lint import boundaries in CI |

## 11. Owner setup checklist

To be completed before the build starts:

1. Create a Firebase project and upgrade it to the Blaze plan
2. Enable the Cloud Run, Cloud Build and Artifact Registry APIs in that project
3. Create a deploy service account and a Workload Identity Federation provider that lets this repository's GitHub Actions act as it, with no key
4. Set budget alerts at $1 and $5
5. Provide the project ID, region and the two deploy identity values printed by the setup commands, in `docs/OWNER_INPUTS.md` or in chat

Copy-paste commands for items 2–3 are in the instructions file, section 6.

## 12. Decisions made

- The fiction is invented for this test and recorded in `docs/OWNER_INPUTS.md`; its names and colours go in during the build.
- Deployment is keyless, because the owner's organisation forbids service-account keys.
- No family-made art is used in this test.
- Branch protection and auto-merge stay off until the PoC is merged, because the PoC is built in one continuous run on one branch. They are enabled when the three collaborators start working in parallel; setup steps will be in the collaboration docs.
