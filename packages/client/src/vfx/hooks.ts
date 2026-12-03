import { TUNING, aimDir, groundPointAlongAim, shotRays, type HeroDef, type Primitive, type PrimitiveKind, type SimEnv, type Vec3 } from '@game/shared';
import type { Cues } from '../audio/cues';
import type { Tracers } from '../render/tracers';
import type { Effects } from './effects';

/** Everything a presentation hook may use. */
export interface PresentCtx {
  env: SimEnv;
  effects: Effects;
  tracers: Tracers;
  cues: Cues;
  now: number;
}

/** One use of a primitive, as seen on this client. */
export interface PrimitiveUse {
  hero: HeroDef;
  /** Ability slot 0..2, or SLOT_PRIMARY. */
  slot: number;
  prim: Primitive;
  playerId: number;
  team: number;
  /** The user's feet, yaw and pitch at the time. */
  pos: Vec3;
  yaw: number;
  pitch: number;
  shotSeq: number;
  /** True for the local player (shown instantly from prediction). */
  own: boolean;
}

export type Hook = (ctx: PresentCtx, use: PrimitiveUse) => void;

const TEAM_COLORS = [0x5ce1ff, 0xff9a3c];
const teamColor = (team: number): number => TEAM_COLORS[team] ?? 0xffffff;
const eyeOf = (u: PrimitiveUse): Vec3 => ({ x: u.pos.x, y: u.pos.y + TUNING.eyeHeight, z: u.pos.z });
/** Where a weapon's muzzle is, roughly: ahead of the eye, lower, and to the right for the local player. */
const muzzleOf = (u: PrimitiveUse): Vec3 => {
  const eye = eyeOf(u);
  const f = aimDir(u.yaw, 0);
  const side = u.own ? 0.25 : 0;
  return { x: eye.x + f.x * 0.5 - f.z * side, y: eye.y - 0.2, z: eye.z + f.z * 0.5 + f.x * side };
};
const along = (o: Vec3, d: Vec3, t: number): Vec3 => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });
const asPlayer = (u: PrimitiveUse) => ({ pos: u.pos, yaw: u.yaw, pitch: u.pitch }) as Parameters<typeof groundPointAlongAim>[0];

/**
 * The default look and sound of each primitive. Every primitive has one, so a new hero built from
 * existing primitives is presentable with no client code at all.
 */
export const primitiveHooks: Record<PrimitiveKind, Hook> = {
  hitscan: (ctx, u) => {
    if (u.prim.kind !== 'hitscan') return;
    const eye = eyeOf(u);
    const from = muzzleOf(u);
    for (const r of shotRays(ctx.env.col, eye, u.yaw, u.pitch, u.prim, u.playerId, u.shotSeq)) ctx.tracers.add(from, along(eye, r.dir, r.dist), ctx.now);
    ctx.cues.play('primitive.hitscan', from, u.own);
  },
  beam: (ctx, u) => {
    if (u.prim.kind !== 'beam') return;
    const eye = eyeOf(u);
    const d = aimDir(u.yaw, u.pitch);
    const dist = ctx.env.col.raycast(eye, d, u.prim.range)?.dist ?? u.prim.range;
    ctx.tracers.add(muzzleOf(u), along(eye, d, dist), ctx.now);
    if (u.shotSeq % 8 === 0) ctx.cues.play('primitive.beam', eye, u.own);
  },
  projectile: (ctx, u) => {
    ctx.effects.burst(muzzleOf(u), teamColor(u.team), 0.35, ctx.now, 120);
    ctx.cues.play('primitive.projectile', u.pos, u.own);
  },
  melee: (ctx, u) => {
    if (u.prim.kind !== 'melee') return;
    ctx.effects.burst(along(eyeOf(u), aimDir(u.yaw, u.pitch), Math.min(1.6, u.prim.range * 0.6)), 0xfff2b0, 0.9, ctx.now, 160);
    ctx.cues.play('primitive.melee', u.pos, u.own);
  },
  dash: (ctx, u) => {
    ctx.effects.ring(u.pos, teamColor(u.team), 1.4, ctx.now, 260);
    ctx.cues.play('primitive.dash', u.pos, u.own);
  },
  leap: (ctx, u) => {
    ctx.effects.ring(u.pos, teamColor(u.team), 1.8, ctx.now);
    ctx.cues.play('primitive.leap', u.pos, u.own);
  },
  barrier: (ctx, u) => {
    ctx.effects.ring(u.pos, teamColor(u.team), 2.2, ctx.now);
    ctx.cues.play('primitive.barrier', u.pos, u.own);
  },
  zone: (ctx, u) => {
    if (u.prim.kind !== 'zone') return;
    const at = u.prim.placement === 'self' ? u.pos : groundPointAlongAim(asPlayer(u), u.prim.range ?? 15, ctx.env);
    ctx.effects.ring(at, teamColor(u.team), u.prim.radius, ctx.now, 600);
    ctx.cues.play('primitive.zone', at, u.own);
  },
  mine: (ctx, u) => {
    ctx.effects.burst(muzzleOf(u), teamColor(u.team), 0.3, ctx.now, 120);
    ctx.cues.play('primitive.mine', u.pos, u.own);
  },
  selfBuff: (ctx, u) => {
    ctx.effects.ring(u.pos, 0xffc83d, 1.2, ctx.now);
    ctx.cues.play('primitive.selfBuff', u.pos, u.own);
  },
  allyBuff: (ctx, u) => {
    ctx.effects.burst(muzzleOf(u), 0x7fe3c0, 0.5, ctx.now);
    ctx.cues.play('primitive.allyBuff', u.pos, u.own);
  },
  areaBuff: (ctx, u) => {
    if (u.prim.kind !== 'areaBuff') return;
    ctx.effects.ring(u.pos, u.prim.affects === 'allies' ? 0x7fe3c0 : 0xe5352b, u.prim.radius, ctx.now, 500);
    ctx.cues.play('primitive.areaBuff', u.pos, u.own);
  },
};

/**
 * Per-ability overrides, keyed `heroId:slot` (slot 0..2, or 3 for the primary weapon). An override
 * replaces the default hooks of every primitive in that ability; it may call them itself.
 */
export const abilityHooks = new Map<string, Hook>();

/** How many times each primitive kind has been presented, for tests. */
export const presented: Partial<Record<PrimitiveKind, number>> = {};

export const present = (ctx: PresentCtx, use: PrimitiveUse): void => {
  presented[use.prim.kind] = (presented[use.prim.kind] ?? 0) + 1;
  const custom = abilityHooks.get(`${use.hero.id}:${use.slot}`);
  if (custom) custom(ctx, use);
  else primitiveHooks[use.prim.kind](ctx, use);
};
