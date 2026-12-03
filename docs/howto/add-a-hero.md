# How to add a hero

A hero is one data file. If its kit can be built from the existing primitives, no engine, server or client code changes.

## 1. Write the data file

Create `packages/shared/src/heroes/<id>.ts` exporting a `HeroDef` (the type is in `heroes/types.ts`). `heroes/sampler.ts` is a working example that uses every primitive once.

```ts
import type { HeroDef } from './types';

export const myhero: HeroDef = {
  id: 'myhero',                       // permanent; never rename
  role: 'damage',                     // 'tank' | 'damage' | 'support'
  display: { name: 'Display Name', tagline: '...', look: { /* build and colours, used by the character builder */ } },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },   // tanks use hitboxScale 1.2
  primary: { /* WeaponDef: mode 'auto' | 'charge' | 'beam', timings, ammo, one primitive */ },
  ability1: { name, description, cooldown, primitives: [ /* ... */ ] },
  ability2: { /* ... */ },
  ultimate: { name, description, cooldown: 0, chargeCost: 1500, activeTime: 8, primitives: [ /* ... */ ] },
};
```

Rules for the numbers:

- Durations and cooldowns are in seconds. The engine converts them to ticks.
- Damage and healing on `beam` and `zone` effects are per second.
- Every balance number lives here. Do not add a number to engine code to make a hero work.

## 2. Choose primitives

| Primitive | What it does | Notes |
|---|---|---|
| `hitscan` | Instant rays with spread, falloff and critical hits | `pierce` passes heroes and barriers; `radius` makes it thick |
| `projectile` | A flying object with speed, gravity and lifetime | `onHitAlly` makes it affect allies; `splash`, `bounce`, `explodeOnExpire`, `loftDeg` |
| `melee` | Everyone in a cone within reach | |
| `beam` | A short continuous ray | Use with weapon mode `beam` |
| `dash` | Fixed distance in a short time | Predicted on the client |
| `leap` | Jump to the aimed ground point, or straight up | Optional `landing` effects; predicted |
| `barrier` | A wall ahead, or a dome around the caster | `health: 0` is indestructible; `healInside` for domes |
| `zone` | A ground area that affects allies or enemies inside | `placement: 'self' | 'groundPoint'` |
| `mine` | An armed trap with a trigger radius | `maxActive` limits how many exist |
| `selfBuff` | Effects on the caster | |
| `allyBuff` | Effects on the ally under the crosshair, else the caster | |
| `areaBuff` | Effects on allies (or enemies) within a radius | |

An ability may list several primitives; they all happen on activation. A charged weapon is a `hitscan` primary with `mode: 'charge'` and a `charge` block.

Effects are `damage`, `heal`, `bonusHealth`, `status` and `knockback`. Statuses: `slow`, `haste`, `damageBoost`, `damageReduction`, `vulnerable`, `stun`, `regen` (health per second), `rapidFire`, `freeAmmo`.

## 3. Register it

Append one line to `HEROES` in `heroes/registry.ts` and export the file from `shared/src/index.ts`. A hero's position in `HEROES` is its number on the wire, so only ever append.

## 4. Test it

Add `heroes/<id>.test.ts` next to the data. Use `TestWorld` from `sim/testkit.ts`:

```ts
const t = new TestWorld();                       // the real registry
const me = t.add(0, 0, 22, { hero: heroIndex('myhero') });
const enemy = t.add(1, -10, 22);
t.aimAt(me, enemy);
t.tap(me, Btn.Ability1);
t.step(30);
expect(enemy.health).toBe(/* the number in the data */);
```

Drive every part of the kit and assert the numbers from the design. Run `npx vitest run packages/shared/src/heroes/<id>.test.ts`, then `npm run verify`.

## 5. Presentation (optional)

Every primitive already has a default visual and sound cue, so the hero is playable immediately. To give one ability its own look, register an override in `packages/client/src/vfx/hooks.ts`:

```ts
abilityHooks.set('myhero:0', (ctx, use) => { /* slot 0 = ability 1, 1 = ability 2, 2 = ultimate, 3 = primary */ });
```

The character's body comes from `display.look`; see the character builder in `packages/client/src/characters/` once the presentation phase has added it.

## If the kit needs something no primitive does

Add a primitive first: see `add-a-primitive.md`. Do not special-case a hero id in engine code.
