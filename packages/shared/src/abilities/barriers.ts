import type { Primitive } from '../heroes/types';
import { forwardXZ, rightXZ, type Vec3 } from '../math/vec';
import { primitiveOf } from '../sim/player';
import type { Entity, SimCtx } from '../sim/world';

export type BarrierPrim = Extract<Primitive, { kind: 'barrier' }>;

export const barrierPrimOf = (ctx: SimCtx, e: Entity): BarrierPrim => primitiveOf(ctx.env.heroes[e.hero]!, e.slot, e.prim) as BarrierPrim;

/** Distance along a ray to where it crosses a barrier's surface, or -1. */
export const rayBarrier = (e: Entity, prim: BarrierPrim, o: Vec3, d: Vec3, maxDist: number): number => {
  if (prim.shape === 'wall') {
    const n = forwardXZ(e.yaw);
    const denom = d.x * n.x + d.z * n.z;
    if (denom > -1e-6 && denom < 1e-6) return -1;
    const t = ((e.pos.x - o.x) * n.x + (e.pos.z - o.z) * n.z) / denom;
    if (t <= 0 || t > maxDist) return -1;
    const hx = o.x + d.x * t - e.pos.x, hy = o.y + d.y * t - e.pos.y, hz = o.z + d.z * t - e.pos.z;
    const r = rightXZ(e.yaw);
    const lat = hx * r.x + hz * r.z;
    const half = (prim.width ?? 4) / 2;
    if (lat < -half || lat > half || hy < 0 || hy > (prim.height ?? 3)) return -1;
    return t;
  }
  // Dome: a shot is stopped where it crosses the shell, from either side.
  const R = prim.radius ?? 5;
  const mx = o.x - e.pos.x, my = o.y - e.pos.y, mz = o.z - e.pos.z;
  const b = mx * d.x + my * d.y + mz * d.z;
  const c = mx * mx + my * my + mz * mz - R * R;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const root = Math.sqrt(disc);
  const t0 = -b - root;
  if (t0 > 1e-4) return t0 <= maxDist ? t0 : -1;
  const t1 = -b + root;
  return t1 > 1e-4 && t1 <= maxDist ? t1 : -1;
};

export interface BarrierHit {
  entity: Entity;
  dist: number;
}

/** The nearest barrier hostile to `team` that a ray crosses. Allied barriers never block. */
export const rayBarriers = (ctx: SimCtx, team: number, o: Vec3, d: Vec3, maxDist: number): BarrierHit | null => {
  let best: BarrierHit | null = null;
  for (const e of ctx.w.entities) {
    if ((e.kind !== 'wall' && e.kind !== 'dome') || e.team === team || e.ttl <= 0) continue;
    const t = rayBarrier(e, barrierPrimOf(ctx, e), o, d, best ? best.dist : maxDist);
    if (t >= 0) best = { entity: e, dist: t };
  }
  return best;
};

/** Damage a barrier. Indestructible barriers (health 0 in data) only report the hit. */
export const damageBarrier = (ctx: SimCtx, e: Entity, amount: number, pos: Vec3): void => {
  let broke = false;
  if (barrierPrimOf(ctx, e).health > 0 && amount > 0) {
    e.hp -= amount;
    if (e.hp <= 0) {
      e.hp = 0;
      e.ttl = 0;
      broke = true;
    }
  }
  for (const ev of ctx.w.events) {
    if (ev.kind === 'barrierHit' && ev.entity === e.id) {
      ev.broke = ev.broke || broke;
      return;
    }
  }
  ctx.w.events.push({ kind: 'barrierHit', entity: e.id, pos: { ...pos }, broke });
};
