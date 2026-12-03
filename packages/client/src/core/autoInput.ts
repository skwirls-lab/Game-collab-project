import {
  Btn, Prng, TUNING, newPlayerState, newWorld, pitchFromDir, yawFromDir,
  type Brain, type MatchView, type PlayerState, type PlayerView, type SimEnv, type Vec3,
} from '@game/shared';
import type { RawInput } from './netClient';

/**
 * A seeded wandering input: changes direction, turns, strafes and jumps like an erratic player.
 * Used by tests and by `?autoplay=1` until real bots exist.
 */
export const wanderInput = (seed: number, opts: { jump?: boolean; arenaRadius?: number } = {}): ((tick: number, pos: Vec3 | null) => RawInput) => {
  const rng = new Prng(seed);
  let moveX = 0;
  let moveZ = 1;
  let yaw = rng.range(-3, 3);
  let turn = 0;
  let until = 0;
  const radius = opts.arenaRadius ?? 24;
  return (tick, pos) => {
    if (tick >= until) {
      until = tick + 10 + rng.int(50);
      moveX = rng.pick([-1, 0, 0, 1]);
      moveZ = rng.pick([1, 1, 1, 0, -1]);
      turn = rng.range(-0.06, 0.06);
    }
    yaw += turn;
    // Steer back toward the middle when near the edge, so the walk keeps exercising movement.
    if (pos && Math.hypot(pos.x, pos.z) > radius) yaw = Math.atan2(pos.x, pos.z);
    const jump = opts.jump !== false && rng.next() < 0.02;
    return { moveX, moveZ, yaw, pitch: Math.sin(tick / 50) * 0.5, buttons: jump ? Btn.Jump : 0 };
  };
};

/**
 * A simple hunter: walks at the nearest living enemy it can see drawn, aims at the chest and holds fire.
 * Used by `?autoplay=duel` and browser tests until real bots exist.
 */
export const hunterInput = (seed: number): ((tick: number, self: PlayerState | null, others: PlayerView[]) => RawInput) => {
  const wander = wanderInput(seed, { jump: false });
  return (tick, self, others) => {
    if (!self || !self.alive) return { moveX: 0, moveZ: 0, yaw: self?.yaw ?? 0, pitch: 0, buttons: 0 };
    let best: PlayerView | null = null;
    let bestD = Infinity;
    for (const o of others) {
      if (!o.alive || o.team === self.team) continue;
      const d = Math.hypot(o.pos.x - self.pos.x, o.pos.z - self.pos.z);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (!best) return wander(tick, self.pos);
    const d = { x: best.pos.x - self.pos.x, y: best.pos.y + 1.0 - (self.pos.y + TUNING.eyeHeight), z: best.pos.z - self.pos.z };
    // Strafe from side to side so obstacles between the two get walked around.
    const strafe = Math.floor(tick / 75) % 2 === 0 ? 1 : -1;
    return { moveX: strafe, moveZ: bestD > 9 ? 1 : 0, yaw: yawFromDir(d.x, d.z), pitch: pitchFromDir(d), buttons: Btn.Primary };
  };
};

/** Stands still and uses the whole kit on a loop. Used by `?autoplay=kit` to exercise every ability. */
export const kitInput = (): ((tick: number, self: PlayerState | null) => RawInput) => (tick, self) => {
  const phase = tick % 150;
  let buttons: number = Btn.Primary;
  if (phase === 0) buttons |= Btn.Ability1;
  if (phase === 50) buttons |= Btn.Ability2;
  if (phase === 100) buttons |= Btn.Ultimate;
  if (phase > 120) buttons = 0; // let a charge weapon release
  return { moveX: 0, moveZ: 0, yaw: self?.yaw ?? 0, pitch: -0.15, buttons };
};

/**
 * Plays the local hero with a bot brain, fed from what the client knows: its own predicted state
 * and the other players as last drawn. Used by `?autoplay=bot`.
 */
export const botInput = (brain: Brain, env: SimEnv): ((self: PlayerState | null, others: PlayerView[], match: MatchView | null) => RawInput) => {
  const world = newWorld('control');
  return (self, others, match) => {
    if (!self) return { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
    if (match) world.match.mode = match.mode;
    // The brain only reads positions, teams and liveness of the others.
    world.players = [self, ...others.filter((o) => o.id !== self.id).map((o) => ({ ...newPlayerState(o.id, o.team, o.hero), alive: o.alive, pos: o.pos, yaw: o.yaw, health: o.health }))];
    return brain.think(world, env, self);
  };
};
