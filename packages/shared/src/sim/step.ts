import { stepPlayer } from './player';
import type { InputSource, SimEnv, WorldState } from './world';

/** Advance the whole world by one tick. Server-side entry point. */
export const stepWorld = (w: WorldState, env: SimEnv, inputs: InputSource): void => {
  w.tick++;
  for (const p of w.players) stepPlayer(p, inputs(p.id, w.tick), env);
};
