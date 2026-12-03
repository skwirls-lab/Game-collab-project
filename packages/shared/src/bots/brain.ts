import type { PlayerState } from '../sim/types';
import type { SimEnv, WorldState } from '../sim/world';

/** What a brain decides each tick. The room stamps the tick onto it. */
export interface BotInput {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

/**
 * Something that plays a hero: reads the world, returns this tick's input. A brain may keep
 * state between ticks but must be deterministic (its own seeded `Prng`, no clocks).
 */
export interface Brain {
  think(w: WorldState, env: SimEnv, self: PlayerState): BotInput;
}

const still = (yaw: number): BotInput => ({ moveX: 0, moveZ: 0, yaw, pitch: 0, buttons: 0 });

/** Stands where it is, facing the way it spawned. */
export const idleBrain = (): Brain => ({ think: (_w, _env, self) => still(self.yaw) });

/** Paces from side to side across its spawn point: a moving target. */
export const strafeBrain = (halfWidth: number, periodTicks: number): Brain => {
  let t = 0;
  return {
    think: (_w, _env, self) => {
      t++;
      const phase = t % periodTicks;
      const dir = phase < periodTicks / 2 ? 1 : -1;
      // Slow enough to cover `halfWidth` each way in half a period.
      return { ...still(self.yaw), moveX: dir * Math.min(1, (halfWidth * 4) / (periodTicks / 60) / 5.5) };
    },
  };
};
