# Hero shooter proof of concept

A 3v3 browser hero shooter: three.js client, authoritative Node server, shared TypeScript simulation.
Product scope is in `docs/PRD.md`. The build procedure is in `docs/INSTRUCTIONS.md`. Code layout and data flow are in `docs/ARCHITECTURE.md`. What was learned building it is in `docs/HANDOVER.md`.

## Commands

| Command | Use |
|---|---|
| `npm run dev` | Server on :8080 with reload, client on :5173 |
| `npm run check` | Lint, typecheck, unit tests. Run after every change |
| `npm run test:int` | Netcode and full-match tests in virtual time |
| `npm run test:e2e` | Builds, then runs browser tests in headless Chromium |
| `npm run verify` | All of the above. Must be green before a PR merges |
| `npm run shots` | Captures review screenshots to `artifacts/shots/` |
| `npm run bench` | Server tick time and bandwidth |
| `npm run sim:balance` | Batches of bot matches with balance statistics |
| `npm run art` | Regenerates the placeholder art in `assets/art/` |
| `npm run trailer` | Renders the gameplay trailer to `docs/media/` (needs `ffmpeg`, about ten minutes) |
| `npm run montage` | Renders the arena-view gameplay montage to `docs/media/` (needs `ffmpeg`, about fifteen minutes) |

Run one test file with `npx vitest run path/to/file.test.ts`.

## The central rule

All gameplay logic lives in `packages/shared` as pure, deterministic functions. The server runs it with authority; the client runs the same code to predict.

- `client` and `server` contain no gameplay rules.
- `shared` uses no DOM, no Node APIs, no three.js, no `Math.random`, no `Date.now`. Time is counted in ticks and randomness comes from a seeded `Prng`.
- Every balance number is data in a hero, map or mode file. Never write one into logic.
- Lint enforces the import boundaries. Do not disable those rules.

## Conventions

- TypeScript strict. No `any` in `shared` public types.
- Timers are whole ticks (60 per second). Convert design values with `secToTicks`.
- Angles: yaw 0 faces -Z, positive yaw turns left, positive pitch looks up. Y is up. Units are metres.
- Hero ids (`bulwark`, `skirmisher`, `mender`, `ravager`, `longshot`, `hexer`) are permanent. Display names are data.
- Tests sit next to the code as `*.test.ts`. Integration tests are `*.int.test.ts` in `packages/headless`. Browser tests are in `packages/client/e2e`.
- Tests use virtual time and seeded randomness. No sleeps, no real timers, no fixed waits in browser tests.
- Never weaken or skip a test to make it pass.

## A mergeable change

1. `npm run verify` is green locally and in CI.
2. New behaviour has tests at the lowest level that can prove it.
3. Gameplay changes touch `shared` only, plus presentation hooks in `client` if they need a new visual or sound.
4. No new dependency without a note in the PR description.

## Deployment

`.github/workflows/deploy.yml` deploys the server to Cloud Run and the client to Firebase Hosting. It runs on `main`, on manual dispatch, and on any commit whose message contains `[deploy]`. Authentication is keyless; there are no secrets.
