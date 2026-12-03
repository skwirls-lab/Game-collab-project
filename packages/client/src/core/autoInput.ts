import { Btn, Prng, type Vec3 } from '@game/shared';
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
