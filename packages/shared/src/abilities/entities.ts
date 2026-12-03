import { DT, secToTicks } from '../constants';
import type { Effect, Primitive } from '../heroes/types';
import type { Vec3 } from '../math/vec';
import { addStatus, applyEffects, applyHeal } from '../sim/combat';
import { rayPlayer } from '../sim/hitbox';
import { primitiveOf } from '../sim/player';
import type { PlayerState } from '../sim/types';
import { findPlayer, type Entity, type EntityKind, type SimCtx } from '../sim/world';
import { barrierPrimOf, damageBarrier, rayBarriers } from './barriers';
import { distToBody, hitboxScaleOf } from './targeting';

type ProjectilePrim = Extract<Primitive, { kind: 'projectile' }>;
type ZonePrim = Extract<Primitive, { kind: 'zone' }>;
type MinePrim = Extract<Primitive, { kind: 'mine' }>;

export const spawnEntity = (
  ctx: SimCtx, kind: EntityKind, owner: PlayerState, slot: number, prim: number, pos: Vec3, init: Partial<Entity> = {},
): Entity => {
  const e: Entity = {
    id: ctx.w.nextEntityId++,
    kind,
    owner: owner.id,
    team: owner.team,
    hero: owner.hero,
    slot,
    prim,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    ttl: 1,
    hp: 0,
    age: 0,
    power: 1,
    ...init,
  };
  if (ctx.w.nextEntityId > 65000) ctx.w.nextEntityId = 1;
  ctx.w.entities.push(e);
  return e;
};

/** How far a body extends from its axis for area effects. */
const BODY_REACH = 0.6;

const sumDamage = (effects: readonly Effect[]): number => {
  let d = 0;
  for (const e of effects) if (e.kind === 'damage') d += e.amount;
  return d;
};

/**
 * Apply effects to everyone within a radius of a point, scaled linearly from full at the centre
 * to nothing at the edge when `falloff` is set. World geometry blocks it.
 */
export const applyArea = (
  ctx: SimCtx, ownerId: number, team: number, pos: Vec3, radius: number, effects: readonly Effect[],
  opts: { affects: 'enemies' | 'allies'; falloff: boolean; slot: number; selfMult?: number; mult?: number; skip?: number },
): void => {
  for (const t of ctx.w.players) {
    if (!t.alive || t.id === opts.skip) continue;
    const self = t.id === ownerId;
    if (self) {
      if (opts.affects === 'enemies' && !(opts.selfMult && opts.selfMult > 0)) continue;
    } else if ((t.team === team) !== (opts.affects === 'allies')) continue;
    const scale = hitboxScaleOf(ctx, t);
    // Measured to the body's surface, so a direct hit counts as the centre of the blast.
    const d = Math.max(0, distToBody(pos, t.pos, scale) - BODY_REACH * scale);
    if (d > radius) continue;
    const chest = { x: t.pos.x, y: t.pos.y + 1.0 * scale, z: t.pos.z };
    if (!ctx.env.col.lineOfSight(pos, chest)) continue;
    let k = opts.falloff ? 1 - d / radius : 1;
    if (self && opts.affects === 'enemies') k *= opts.selfMult!;
    applyEffects(ctx, ownerId, t, effects, { amountMult: k, mult: opts.mult, origin: pos, from: pos, slot: opts.slot, allowSelf: self });
  }
};

const explode = (ctx: SimCtx, e: Entity, prim: ProjectilePrim, pos: Vec3): void => {
  ctx.w.events.push({ kind: 'explode', pos: { ...pos }, hero: e.hero, slot: e.slot, team: e.team });
  if (prim.splash) {
    applyArea(ctx, e.owner, e.team, pos, prim.splash.radius, prim.splash.effects, {
      affects: 'enemies', falloff: true, slot: e.slot, selfMult: prim.splash.selfMult, mult: e.power,
    });
  }
};

const allyWants = (ctx: SimCtx, t: PlayerState, effects: readonly Effect[]): boolean => {
  for (const e of effects) if (e.kind !== 'heal') return true;
  return t.health < ctx.env.heroes[t.hero]!.stats.health;
};

const stepProjectile = (ctx: SimCtx, e: Entity, prim: ProjectilePrim): void => {
  e.vel.y -= prim.gravity * DT;
  const sx = e.vel.x * DT, sy = e.vel.y * DT, sz = e.vel.z * DT;
  const len = Math.sqrt(sx * sx + sy * sy + sz * sz);
  if (len > 1e-9) {
    const d = { x: sx / len, y: sy / len, z: sz / len };
    let maxDist = len;
    const wall = ctx.env.col.raycast(e.pos, d, maxDist);
    if (wall) maxDist = wall.dist;
    const barrier = rayBarriers(ctx, e.team, e.pos, d, maxDist);
    if (barrier) maxDist = barrier.dist;

    let hit: PlayerState | null = null;
    let hitDist = maxDist;
    for (const t of ctx.w.players) {
      if (!t.alive || t.id === e.owner) continue;
      if (t.team === e.team && !(prim.onHitAlly && allyWants(ctx, t, prim.onHitAlly))) continue;
      const h = rayPlayer(e.pos, d, t.pos, hitboxScaleOf(ctx, t), hitDist, prim.radius);
      if (h && (h.dist < hitDist || !hit)) {
        hit = t;
        hitDist = h.dist;
      }
    }
    const at = (t: number): Vec3 => ({ x: e.pos.x + d.x * t, y: e.pos.y + d.y * t, z: e.pos.z + d.z * t });

    if (hit) {
      const pos = at(Math.max(0, hitDist - 0.05));
      const enemy = hit.team !== e.team;
      applyEffects(ctx, e.owner, hit, enemy ? prim.onHitEnemy : prim.onHitAlly!, { mult: e.power, from: e.pos, origin: e.pos, slot: e.slot });
      explode(ctx, e, prim, pos);
      e.ttl = 0;
      return;
    }
    if (barrier) {
      const pos = at(Math.max(0, barrier.dist - 0.05));
      damageBarrier(ctx, barrier.entity, (sumDamage(prim.onHitEnemy) + (prim.splash ? sumDamage(prim.splash.effects) : 0)) * e.power, pos);
      ctx.w.events.push({ kind: 'explode', pos, hero: e.hero, slot: e.slot, team: e.team });
      e.ttl = 0;
      return;
    }
    if (wall) {
      const pos = at(Math.max(0, wall.dist - 0.05));
      if (prim.bounce !== undefined) {
        const n = wall.normal;
        const vn = e.vel.x * n.x + e.vel.y * n.y + e.vel.z * n.z;
        // Reflect the part going into the surface; lose a little speed along it.
        e.vel.x = (e.vel.x - vn * n.x) * 0.75 - vn * n.x * prim.bounce;
        e.vel.y = (e.vel.y - vn * n.y) * 0.75 - vn * n.y * prim.bounce;
        e.vel.z = (e.vel.z - vn * n.z) * 0.75 - vn * n.z * prim.bounce;
        e.pos = pos;
      } else {
        explode(ctx, e, prim, pos);
        e.ttl = 0;
        return;
      }
    } else {
      e.pos = at(len);
    }
  }
  if (--e.ttl <= 0) {
    e.ttl = 0;
    if (prim.explodeOnExpire) explode(ctx, e, prim, e.pos);
  }
};

/** Ticks a "while inside" status lasts after the last tick spent inside. */
const ZONE_LINGER = 6;

const applyZoneTick = (ctx: SimCtx, e: Entity, radius: number, affects: 'enemies' | 'allies', effects: readonly Effect[]): void => {
  for (const t of ctx.w.players) {
    if (!t.alive) continue;
    if ((t.team === e.team) !== (affects === 'allies')) continue;
    const dx = t.pos.x - e.pos.x, dz = t.pos.z - e.pos.z, dy = t.pos.y - e.pos.y;
    if (dx * dx + dz * dz > radius * radius || dy < -2 || dy > 4) continue;
    for (const fx of effects) {
      if (fx.kind === 'status') {
        if (affects === 'enemies' && t.statuses.some((s) => s.type === 'spawnProtection')) continue;
        addStatus(t, fx.status, fx.mag, Math.max(ZONE_LINGER, secToTicks(fx.duration)), e.owner);
      } else {
        applyEffects(ctx, e.owner, t, [fx], { amountMult: DT, quiet: true, slot: e.slot, from: e.pos, origin: e.pos });
      }
    }
  }
};

const stepMine = (ctx: SimCtx, e: Entity, prim: MinePrim): void => {
  if (e.age >= secToTicks(prim.armTime)) {
    for (const t of ctx.w.players) {
      if (!t.alive || t.team === e.team) continue;
      if (distToBody(e.pos, t.pos, hitboxScaleOf(ctx, t)) > prim.triggerRadius) continue;
      ctx.w.events.push({ kind: 'explode', pos: { ...e.pos }, hero: e.hero, slot: e.slot, team: e.team });
      applyArea(ctx, e.owner, e.team, { x: e.pos.x, y: e.pos.y + 0.3, z: e.pos.z }, prim.triggerRadius + 0.5, prim.effects, { affects: 'enemies', falloff: false, slot: e.slot });
      e.ttl = 0;
      return;
    }
  }
  if (--e.ttl < 0) e.ttl = 0;
};

/** Advance every ability-made object by one tick and remove the finished ones. */
export const stepEntities = (ctx: SimCtx): void => {
  const list = ctx.w.entities;
  if (list.length === 0) return;
  for (let i = 0; i < list.length; i++) {
    const e = list[i]!;
    if (e.ttl <= 0) continue;
    e.age++;
    const prim = primitiveOf(ctx.env.heroes[e.hero]!, e.slot, e.prim);
    switch (e.kind) {
      case 'projectile':
        stepProjectile(ctx, e, prim as ProjectilePrim);
        break;
      case 'zone': {
        const z = prim as ZonePrim;
        applyZoneTick(ctx, e, z.radius, z.affects, z.effects);
        e.ttl--;
        break;
      }
      case 'dome': {
        const b = barrierPrimOf(ctx, e);
        if (b.healInside) {
          const R = b.radius ?? 5;
          for (const t of ctx.w.players) {
            if (!t.alive || t.team !== e.team) continue;
            const dx = t.pos.x - e.pos.x, dy = t.pos.y + 1 - e.pos.y, dz = t.pos.z - e.pos.z;
            if (dx * dx + dy * dy + dz * dz <= R * R) applyHeal(ctx, findPlayer(ctx.w, e.owner) ? e.owner : t.id, t, b.healInside * DT, false);
          }
        }
        e.ttl--;
        break;
      }
      case 'wall':
        e.ttl--;
        break;
      case 'mine':
        stepMine(ctx, e, prim as MinePrim);
        break;
    }
  }
  let alive = 0;
  for (const e of list) if (e.ttl > 0) list[alive++] = e;
  list.length = alive;
};
