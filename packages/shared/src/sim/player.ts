import { stepMovement } from './movement';
import type { InputCmd, PlayerState } from './types';
import type { SimEnv } from './world';

/**
 * Advance one player by one tick from their input. This is the function the client predicts with:
 * it only touches state the player owns (movement, timers, ammo, cooldowns, self-applied statuses).
 * Anything that affects the wider world is returned as an intent for the server to resolve.
 */
export const stepPlayer = (p: PlayerState, input: InputCmd, env: SimEnv): void => {
  if (!p.alive) {
    p.prevButtons = input.buttons;
    return;
  }
  const hero = env.heroes[p.hero]!;
  stepMovement(p, input, env.col, hero.stats.speed);
  p.prevButtons = input.buttons;
};
