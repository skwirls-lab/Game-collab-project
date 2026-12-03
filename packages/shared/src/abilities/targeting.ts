import type { Falloff } from '../heroes/types';
import { Prng, hashCombine } from '../math/prng';
import { dcos, dsin } from '../math/trig';
import { aimDir, type Vec3 } from '../math/vec';
import { rayPlayer } from '../sim/hitbox';
import { TUNING } from '../sim/tuning';
import type { PlayerState } from '../sim/types';
import type { CollisionWorld } from '../sim/collision';
import type { SimCtx } from '../sim/world';

const DEG = Math.PI / 180;

/**
 * Direction of one ray of a shot. The pattern depends only on who fired, which shot it was and
 * which ray, so the client draws exactly the tracers the server tests.
 */
export const shotDir = (yaw: number, pitch: number, spreadDeg: number, playerId: number, shotSeq: number, ray: number): Vec3 => {
  const aim = aimDir(yaw, pitch);
  if (spreadDeg <= 0) return aim;
  const rng = new Prng(hashCombine(playerId, shotSeq, ray));
  const r = spreadDeg * DEG * Math.sqrt(rng.next());
  const th = rng.next() * Math.PI * 2;
  const ox = r * dcos(th);
  const oy = r * dsin(th);
  // Basis around the aim direction: right is flat, up completes it.
  const right = { x: dcos(yaw), y: 0, z: -dsin(yaw) };
  const up = { x: aim.y * right.z - aim.z * right.y, y: aim.z * right.x - aim.x * right.z, z: aim.x * right.y - aim.y * right.x };
  // up = aim x right points down for this handedness; the sign does not matter for a symmetric pattern.
  const x = aim.x + right.x * ox + up.x * oy;
  const y = aim.y + right.y * ox + up.y * oy;
  const z = aim.z + right.z * ox + up.z * oy;
  const l = Math.sqrt(x * x + y * y + z * z);
  return { x: x / l, y: y / l, z: z / l };
};

export const falloffMult = (f: Falloff | undefined, dist: number): number => {
  if (!f || dist <= f.start) return 1;
  if (dist >= f.end) return f.minMult;
  return 1 + ((f.minMult - 1) * (dist - f.start)) / (f.end - f.start);
};

/** Where a target is for a hit test: where the attacker saw it, if history is available. */
export const seenPos = (ctx: SimCtx, target: PlayerState, viewTick: number): Vec3 => ctx.rewind?.(target.id, viewTick) ?? target.pos;

export const hitboxScaleOf = (ctx: SimCtx, p: PlayerState): number => ctx.env.heroes[p.hero]!.stats.hitboxScale;

export interface PlayerHit {
  target: PlayerState;
  dist: number;
  crit: boolean;
}

/** Every living player matching `want` that a ray touches within `maxDist`, nearest first. */
export const rayPlayers = (
  ctx: SimCtx, o: Vec3, d: Vec3, maxDist: number, pad: number, viewTick: number, want: (p: PlayerState) => boolean,
): PlayerHit[] => {
  const hits: PlayerHit[] = [];
  for (const t of ctx.w.players) {
    if (!t.alive || !want(t)) continue;
    const h = rayPlayer(o, d, seenPos(ctx, t, viewTick), hitboxScaleOf(ctx, t), maxDist, pad);
    if (h) hits.push({ target: t, dist: h.dist, crit: h.crit });
  }
  if (hits.length > 1) hits.sort((a, b) => a.dist - b.dist || a.target.id - b.target.id);
  return hits;
};

/** Distance from a point to the nearest point of a player's body axis. */
export const distToBody = (pt: Vec3, feet: Vec3, scale: number): number => {
  const lo = feet.y + 0.3 * scale;
  const hi = feet.y + TUNING.bodyTop * scale;
  const y = pt.y < lo ? lo : pt.y > hi ? hi : pt.y;
  const dx = pt.x - feet.x, dy = pt.y - y, dz = pt.z - feet.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/**
 * The rays of one shot and how far each travels before the world stops it. Used by clients to
 * draw tracers that match what the server tests; says nothing about which players were hit.
 */
export const shotRays = (
  col: CollisionWorld, eye: Vec3, yaw: number, pitch: number, shot: { rays: number; spreadDeg: number; range: number }, playerId: number, shotSeq: number,
): { dir: Vec3; dist: number }[] => {
  const out: { dir: Vec3; dist: number }[] = [];
  for (let r = 0; r < shot.rays; r++) {
    const dir = shotDir(yaw, pitch, shot.spreadDeg, playerId, shotSeq, r);
    out.push({ dir, dist: col.raycast(eye, dir, shot.range)?.dist ?? shot.range });
  }
  return out;
};
