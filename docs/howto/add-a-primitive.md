# How to add a primitive

A primitive is one reusable ability building block: hero data picks and parameterises it. Adding one touches a fixed set of places. Work through them in order; TypeScript will point at any you miss, because the primitive union is checked exhaustively.

## 1. Describe it as data

In `packages/shared/src/heroes/types.ts`, add a member to the `Primitive` union:

```ts
| { kind: 'pull'; range: number; speed: number; effects: Effect[] }
```

Parameters only. Seconds for durations, metres for distances.

## 2. Decide who runs it

Every primitive belongs to one of two groups.

**Changes only the caster** (movement, the caster's own statuses). The client must predict it, so it goes in `executeAbility` in `packages/shared/src/sim/player.ts`. That function may touch only the caster's `PlayerState` and read-only world geometry. `dash`, `leap` and the status part of `selfBuff` live there.

**Affects anyone or anything else.** The server alone resolves it, in `firePrimitive` in `packages/shared/src/abilities/resolve.ts`. Add a `case` for the new kind. Helpers already there:

- `rayPlayers(ctx, origin, dir, maxDist, pad, viewTick, filter)` — lag-compensated ray test against players. Always pass the intent's `viewTick`.
- `seenPos(ctx, target, viewTick)` — where the caster saw a target.
- `rayBarriers` / `damageBarrier` — enemy barriers block; test them before players.
- `applyEffects(ctx, sourceId, target, effects, opts)` — the only way to deal damage, heal or apply statuses. Never change `health` directly.
- `applyArea(...)` — effects on everyone within a radius, with line of sight.
- `groundPointAlongAim(player, range, env)` — where the crosshair meets the ground.
- `spawnEntity(ctx, kind, owner, slot, primIndex, pos, init)` — for anything that outlives the tick.

A primitive may do both: put the caster-only part in `executeAbility` and the rest in `firePrimitive` (see `areaBuff`).

## 3. If it creates a lasting object

Add the kind to `EntityKind` and `ENTITY_KINDS` in `sim/world.ts` (append; the index is on the wire, and the wire has room for eight kinds), and a `case` in `stepEntities` in `abilities/entities.ts` that advances it each tick and sets `ttl = 0` when it is finished. Add a shape for it in `packages/client/src/render/entities.ts`.

## 4. Rules that keep the netcode sound

- No `Math.random`, `Date.now`, `Math.sin` or other banned functions: lint will stop you. Randomness comes from `new Prng(hashCombine(playerId, shotSeq, ...))`; trigonometry from `math/trig.ts`.
- Timers are whole ticks: `secToTicks(seconds)`.
- Anything the caster's own step changes must depend only on the caster's state and input, or prediction will disagree with the server.
- Tell clients about one-off moments with an event (`ctx.w.events.push(...)`). New event kinds need an entry in `EVENT_KINDS` and an encoder and decoder in `net/protocol.ts`.

## 5. Tests

Add a `describe` block to `packages/shared/src/abilities/primitives.test.ts`. Define a small hero in the test that uses the primitive, build a `TestWorld`, and assert: the effect and its numbers, range and team filtering, world blocking, and expiry. If it tests rays against players, add a case to `packages/headless/src/abilities.int.test.ts` using `duel(...)` to show it registers on a strafing target at 100 ms and does not without lag compensation.

Add the primitive to `heroes/sampler.ts`, and its name to `ALL_KINDS` in `heroes/sampler.test.ts`, so the fixture keeps covering every kind and the determinism check exercises it in both Node and the browser.

## 6. Presentation hook

Add an entry to `primitiveHooks` in `packages/client/src/vfx/hooks.ts`. It receives the scene helpers (`effects`, `tracers`, `cues`) and one `PrimitiveUse`. Give it a visual and a cue named `primitive.<kind>`. The browser test "every primitive has a visual and a sound cue" lists the kinds; add yours.

## 7. Bots

Once bots exist (`packages/shared/src/bots`), add a usage hint for the new kind there so bots know when to use abilities built from it.

## 8. Document and verify

Add a row to the table in `add-a-hero.md`. Run `npm run verify`.
