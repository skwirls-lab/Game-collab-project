import { DT, secToTicks } from '../constants';
import type { Effect, HeroDef, Primitive } from '../heroes/types';
import { dcos } from '../math/trig';
import { aimDir, forwardXZ, type Vec3 } from '../math/vec';
import { applyEffects } from '../sim/combat';
import { SLOT_PRIMARY } from '../sim/events';
import { eyeOf } from '../sim/hitbox';
import { abilityOf, groundPointAlongAim, type Intent } from '../sim/player';
import type { PlayerState } from '../sim/types';
import type { SimCtx } from '../sim/world';
import { damageBarrier, rayBarriers } from './barriers';
import { applyArea, spawnEntity } from './entities';
import { falloffMult, hitboxScaleOf, rayPlayers, seenPos, shotDir } from './targeting';

const DEG = Math.PI / 180;

const sumDamage = (effects: readonly Effect[]): number => {
  let d = 0;
  for (const e of effects) if (e.kind === 'damage') d += e.amount;
  return d;
};

type Of<K extends Primitive['kind']> = Extract<Primitive, { kind: K }>;

const fireHitscan = (ctx: SimCtx, p: PlayerState, prim: Of<'hitscan'>, slot: number, it: Intent): void => {
  const eye = eyeOf(p.pos);
  const enemy = (t: PlayerState): boolean => t.team !== p.team;
  const pad = prim.radius ?? 0;
  for (let r = 0; r < prim.rays; r++) {
    const d = shotDir(p.yaw, p.pitch, prim.spreadDeg, p.id, it.seq, r);
    const wall = ctx.env.col.raycast(eye, d, prim.range);
    let maxDist = wall ? wall.dist : prim.range;
    const barrier = rayBarriers(ctx, p.team, eye, d, maxDist);
    if (barrier && !prim.pierce) maxDist = barrier.dist;
    const hits = rayPlayers(ctx, eye, d, maxDist, pad, it.viewTick, enemy);
    if (prim.pierce) {
      if (barrier) damageBarrier(ctx, barrier.entity, sumDamage(prim.onHit) * it.mult, at(eye, d, barrier.dist));
      for (const h of hits) {
        applyEffects(ctx, p.id, h.target, prim.onHit, { mult: it.mult * falloffMult(prim.falloff, h.dist), crit: h.crit && prim.critMult > 1, critMult: prim.critMult, slot, from: eye, origin: eye });
      }
    } else if (hits.length > 0) {
      const h = hits[0]!;
      applyEffects(ctx, p.id, h.target, prim.onHit, { mult: it.mult * falloffMult(prim.falloff, h.dist), crit: h.crit && prim.critMult > 1, critMult: prim.critMult, slot, from: eye, origin: eye });
    } else if (barrier) {
      damageBarrier(ctx, barrier.entity, sumDamage(prim.onHit) * it.mult * falloffMult(prim.falloff, barrier.dist), at(eye, d, barrier.dist));
    }
  }
};

const at = (o: Vec3, d: Vec3, t: number): Vec3 => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });

const fireBeam = (ctx: SimCtx, p: PlayerState, prim: Of<'beam'>, slot: number, it: Intent): void => {
  const eye = eyeOf(p.pos);
  const d = aimDir(p.yaw, p.pitch);
  const wall = ctx.env.col.raycast(eye, d, prim.range);
  let maxDist = wall ? wall.dist : prim.range;
  const barrier = rayBarriers(ctx, p.team, eye, d, maxDist);
  if (barrier) maxDist = barrier.dist;
  const hits = rayPlayers(ctx, eye, d, maxDist, prim.radius, it.viewTick, (t) => t.team !== p.team);
  if (hits.length > 0) applyEffects(ctx, p.id, hits[0]!.target, prim.onHit, { amountMult: DT, slot, from: eye, origin: eye, quiet: true });
  else if (barrier) damageBarrier(ctx, barrier.entity, sumDamage(prim.onHit) * DT, at(eye, d, barrier.dist));
};

const fireMelee = (ctx: SimCtx, p: PlayerState, prim: Of<'melee'>, slot: number, it: Intent): void => {
  const eye = eyeOf(p.pos);
  const d = aimDir(p.yaw, p.pitch);
  const minDot = dcos((prim.coneDeg / 2) * DEG);
  for (const t of ctx.w.players) {
    if (!t.alive || t.team === p.team) continue;
    const scale = hitboxScaleOf(ctx, t);
    const feet = seenPos(ctx, t, it.viewTick);
    const cx = feet.x - eye.x, cy = feet.y + 1.0 * scale - eye.y, cz = feet.z - eye.z;
    const dist = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (dist - 0.42 * scale > prim.range) continue;
    // Anything this close is in reach whatever the angle; otherwise it must be inside the cone.
    if (dist > 1.0 && (cx * d.x + cy * d.y + cz * d.z) / dist < minDot) continue;
    if (!ctx.env.col.lineOfSight(eye, { x: feet.x, y: feet.y + 1.0 * scale, z: feet.z })) continue;
    const b = dist > 1e-6 ? rayBarriers(ctx, p.team, eye, { x: cx / dist, y: cy / dist, z: cz / dist }, dist) : null;
    if (b) {
      damageBarrier(ctx, b.entity, sumDamage(prim.onHit) * it.mult, b.entity.pos);
      continue;
    }
    applyEffects(ctx, p.id, t, prim.onHit, { mult: it.mult, slot, from: eye, origin: p.pos });
  }
};

const fireProjectile = (ctx: SimCtx, p: PlayerState, prim: Of<'projectile'>, slot: number, primIdx: number, it: Intent): void => {
  const eye = eyeOf(p.pos);
  const d = aimDir(p.yaw, Math.min(Math.PI / 2 - 0.01, p.pitch + (prim.loftDeg ?? 0) * DEG));
  // Start a little ahead of the eye unless a wall is right there.
  const lead = ctx.env.col.raycast(eye, d, 0.6) ? 0 : 0.5;
  spawnEntity(ctx, 'projectile', p, slot, primIdx, at(eye, d, lead), {
    vel: { x: d.x * prim.speed, y: d.y * prim.speed, z: d.z * prim.speed },
    yaw: p.yaw,
    ttl: Math.max(1, secToTicks(prim.lifetime)),
    power: it.mult,
  });
};

const placeBarrier = (ctx: SimCtx, p: PlayerState, prim: Of<'barrier'>, slot: number, primIdx: number): void => {
  // One of each barrier per owner: a new one replaces the old.
  for (const e of ctx.w.entities) if (e.owner === p.id && e.slot === slot && e.prim === primIdx && (e.kind === 'wall' || e.kind === 'dome')) e.ttl = 0;
  if (prim.shape === 'wall') {
    const f = forwardXZ(p.yaw);
    const dist = prim.distance ?? 3;
    const pos = { x: p.pos.x + f.x * dist, y: p.pos.y, z: p.pos.z + f.z * dist };
    const ground = ctx.env.col.groundBelow({ x: pos.x, y: pos.y + 1, z: pos.z }, 4);
    if (ground !== null) pos.y = ground;
    spawnEntity(ctx, 'wall', p, slot, primIdx, pos, { yaw: p.yaw, ttl: secToTicks(prim.duration), hp: prim.health });
  } else {
    spawnEntity(ctx, 'dome', p, slot, primIdx, p.pos, { ttl: secToTicks(prim.duration), hp: prim.health });
  }
};

/** The ally a targeted buff lands on: the one under the crosshair within range, else the caster. */
export const allyUnderCrosshair = (ctx: SimCtx, p: PlayerState, range: number, viewTick: number): PlayerState => {
  const eye = eyeOf(p.pos);
  const d = aimDir(p.yaw, p.pitch);
  const wall = ctx.env.col.raycast(eye, d, range);
  const hits = rayPlayers(ctx, eye, d, wall ? wall.dist : range, 0.6, viewTick, (t) => t.team === p.team && t.id !== p.id);
  return hits.length > 0 ? hits[0]!.target : p;
};

const firePrimitive = (ctx: SimCtx, p: PlayerState, hero: HeroDef, prim: Primitive, slot: number, primIdx: number, it: Intent): void => {
  switch (prim.kind) {
    case 'hitscan':
      fireHitscan(ctx, p, prim, slot, it);
      break;
    case 'beam':
      fireBeam(ctx, p, prim, slot, it);
      break;
    case 'melee':
      fireMelee(ctx, p, prim, slot, it);
      break;
    case 'projectile':
      fireProjectile(ctx, p, prim, slot, primIdx, it);
      break;
    case 'barrier':
      placeBarrier(ctx, p, prim, slot, primIdx);
      break;
    case 'zone': {
      const pos = prim.placement === 'self' ? p.pos : groundPointAlongAim(p, prim.range ?? 15, ctx.env);
      spawnEntity(ctx, 'zone', p, slot, primIdx, pos, { ttl: secToTicks(prim.duration) });
      break;
    }
    case 'mine': {
      const mine = ctx.w.entities.filter((e) => e.kind === 'mine' && e.owner === p.id && e.slot === slot && e.ttl > 0);
      for (let i = 0; i <= mine.length - prim.maxActive; i++) mine[i]!.ttl = 0;
      spawnEntity(ctx, 'mine', p, slot, primIdx, groundPointAlongAim(p, prim.range, ctx.env), { ttl: secToTicks(prim.lifetime) });
      break;
    }
    case 'selfBuff':
      // Statuses were applied by the caster's own (predicted) step; the rest is the server's to give.
      applyEffects(ctx, p.id, p, prim.effects, { skipStatuses: true, slot });
      break;
    case 'allyBuff':
      applyEffects(ctx, p.id, allyUnderCrosshair(ctx, p, prim.range, it.viewTick), prim.effects, { slot });
      break;
    case 'areaBuff': {
      const centre = { x: p.pos.x, y: p.pos.y + 1, z: p.pos.z };
      applyArea(ctx, p.id, p.team, centre, prim.radius, prim.effects, { affects: prim.affects, falloff: false, slot, skip: p.id });
      if (prim.includeSelf && prim.affects === 'allies') applyEffects(ctx, p.id, p, prim.effects, { skipStatuses: true, slot });
      break;
    }
    case 'dash':
    case 'leap':
      break; // movement only; done in the caster's step
  }
};

/** Carry out, with authority, what a player's step said they did. */
export const resolveIntent = (ctx: SimCtx, p: PlayerState, it: Intent): void => {
  const hero = ctx.env.heroes[p.hero]!;
  if (it.kind === 'primary') {
    firePrimitive(ctx, p, hero, hero.primary.primitive, SLOT_PRIMARY, 0, it);
    return;
  }
  const def = abilityOf(hero, it.slot);
  if (it.kind === 'ability') {
    ctx.w.events.push({ kind: 'cast', player: p.id, slot: it.slot });
    for (let i = 0; i < def.primitives.length; i++) firePrimitive(ctx, p, hero, def.primitives[i]!, it.slot, i, it);
    return;
  }
  // Landing from a leap.
  ctx.w.events.push({ kind: 'land', player: p.id, slot: it.slot });
  for (const prim of def.primitives) {
    if (prim.kind === 'leap' && prim.landing) {
      applyArea(ctx, p.id, p.team, { x: p.pos.x, y: p.pos.y + 0.5, z: p.pos.z }, prim.landing.radius, prim.landing.effects, { affects: 'enemies', falloff: false, slot: it.slot });
    }
  }
};
