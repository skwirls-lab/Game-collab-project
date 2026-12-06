import { SLOT_PRIMARY, TUNING, aimDir, groundPointAlongAim, shotRays, type HeroDef, type Primitive, type PrimitiveKind, type SimEnv, type Vec3 } from '@game/shared';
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
  /** True when the local player's effects are seen from the eye (first person): drawn small, and starting a little way out. */
  near?: boolean;
  /** Where the weapon's muzzle is on screen, when a character is being drawn for this player. */
  muzzle?: Vec3;
}

export type Hook = (ctx: PresentCtx, use: PrimitiveUse) => void;

const TEAM_COLORS = [0x5ce1ff, 0xff9a3c];
const teamColor = (team: number): number => TEAM_COLORS[team] ?? 0xffffff;
/** A hero's primary weapon has its own sound; abilities use the primitive's. */
const soundOf = (u: PrimitiveUse, fallback: string): string => (u.slot === SLOT_PRIMARY ? `weapon.${u.hero.id}` : fallback);
/** Your own shots are a warm white; everyone else's carry their team colour. */
const shotColor = (u: PrimitiveUse): number => (u.own ? 0xfff2b0 : teamColor(u.team));
const eyeOf = (u: PrimitiveUse): Vec3 => ({ x: u.pos.x, y: u.pos.y + TUNING.eyeHeight, z: u.pos.z });
/** Where a weapon's muzzle is, roughly: ahead of the eye, lower, and to the right for the local player. */
const muzzleOf = (u: PrimitiveUse): Vec3 => {
  if (u.muzzle) return u.muzzle;
  const eye = eyeOf(u);
  const f = aimDir(u.yaw, 0);
  const side = u.near ? 0.25 : 0;
  return { x: eye.x + f.x * 0.5 - f.z * side, y: eye.y - 0.2, z: eye.z + f.z * 0.5 + f.x * side };
};
const along = (o: Vec3, d: Vec3, t: number): Vec3 => ({ x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t });
/** A point `d` metres from `a` toward `b`, or `b` if it is nearer than that. */
const toward = (a: Vec3, b: Vec3, d: number): Vec3 => {
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const t = len > d ? d / len : 1;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
};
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
    const color = shotColor(u);
    for (const r of shotRays(ctx.env.col, eye, u.yaw, u.pitch, u.prim, u.playerId, u.shotSeq)) {
      const end = along(eye, r.dir, r.dist);
      // Your own streak starts a little way out, so it does not fill the screen.
      ctx.tracers.add(u.near ? toward(from, end, 1.4) : from, end, ctx.now, color, 0.05);
      // A shot that stopped short of its range hit something: mark the spot.
      if (r.dist < u.prim.range - 0.01) {
        ctx.effects.star(along(eye, r.dir, r.dist - 0.08), 0xfff2b0, 0.22, ctx.now, 110);
        ctx.effects.sparks(end, color, 2, 3, ctx.now, 240);
      }
    }
    ctx.effects.star(from, 0xfff2b0, u.near ? 0.035 : 0.3, ctx.now, 70);
    ctx.cues.play('primitive.hitscan', from, u.own, soundOf(u, 'primitive.hitscan'));
  },
  beam: (ctx, u) => {
    if (u.prim.kind !== 'beam') return;
    const eye = eyeOf(u);
    const d = aimDir(u.yaw, u.pitch);
    const dist = ctx.env.col.raycast(eye, d, u.prim.range)?.dist ?? u.prim.range;
    const end = along(eye, d, dist);
    const start = u.near ? toward(muzzleOf(u), end, 1.2) : muzzleOf(u);
    ctx.tracers.add(start, end, ctx.now, teamColor(u.team), 0.11, 90);
    ctx.tracers.add(start, end, ctx.now, 0xffffff, 0.035, 90);
    if (u.shotSeq % 3 === 0) ctx.effects.sparks(end, teamColor(u.team), 1, 2.5, ctx.now, 220);
    if (u.shotSeq % 8 === 0) ctx.cues.play('primitive.beam', eye, u.own, soundOf(u, 'primitive.beam'));
  },
  projectile: (ctx, u) => {
    ctx.effects.star(muzzleOf(u), teamColor(u.team), u.near ? 0.045 : 0.4, ctx.now, 110);
    ctx.cues.play('primitive.projectile', u.pos, u.own, soundOf(u, 'primitive.projectile'));
  },
  melee: (ctx, u) => {
    if (u.prim.kind !== 'melee') return;
    const at = along(eyeOf(u), aimDir(u.yaw, u.pitch), Math.min(1.6, u.prim.range * 0.6));
    ctx.effects.star(at, 0xfff2b0, 0.75, ctx.now, 170);
    ctx.effects.sparks(at, 0xffc83d, 4, 4, ctx.now);
    ctx.cues.play('primitive.melee', u.pos, u.own, soundOf(u, 'primitive.melee'));
  },
  dash: (ctx, u) => {
    ctx.effects.ring(u.pos, teamColor(u.team), 1.4, ctx.now, 260);
    ctx.effects.sparks({ x: u.pos.x, y: u.pos.y + 0.2, z: u.pos.z }, 0xffffff, 6, 3, ctx.now, 260);
    if (!u.own) ctx.effects.word({ x: u.pos.x, y: u.pos.y + 2.2, z: u.pos.z }, 'ZIP!', teamColor(u.team), 0.7, ctx.now, 500);
    ctx.cues.play('primitive.dash', u.pos, u.own);
  },
  leap: (ctx, u) => {
    ctx.effects.ring(u.pos, teamColor(u.team), 1.8, ctx.now);
    ctx.effects.sparks({ x: u.pos.x, y: u.pos.y + 0.1, z: u.pos.z }, 0xf4ebd6, 8, 3.5, ctx.now);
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
    ctx.effects.pillar(at, teamColor(u.team), u.prim.radius * 0.5, 3, ctx.now, 450);
    ctx.cues.play('primitive.zone', at, u.own);
  },
  mine: (ctx, u) => {
    ctx.effects.burst(muzzleOf(u), teamColor(u.team), 0.3, ctx.now, 120);
    ctx.cues.play('primitive.mine', u.pos, u.own);
  },
  selfBuff: (ctx, u) => {
    ctx.effects.ring(u.pos, 0xffc83d, 1.2, ctx.now);
    ctx.effects.pillar(u.pos, 0xffc83d, 0.7, 2.4, ctx.now, 420);
    ctx.cues.play('primitive.selfBuff', u.pos, u.own);
  },
  allyBuff: (ctx, u) => {
    ctx.effects.burst(muzzleOf(u), 0x7fe3c0, 0.5, ctx.now);
    ctx.effects.sparks(muzzleOf(u), 0x7fe3c0, 4, 2, ctx.now);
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
