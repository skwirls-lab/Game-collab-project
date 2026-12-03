import { DT } from '../constants';
import { stepEntities } from '../abilities/entities';
import { resolveIntent } from '../abilities/resolve';
import { stepMatch } from '../match/flow';
import { stepVitals, ultCostOf } from './combat';
import { stepPlayer } from './player';
import type { InputSource, RewindFn, SimCtx, SimEnv, WorldState } from './world';

/** Ultimate charge gained per second without doing anything. */
export const PASSIVE_ULT_PER_SEC = 5;
/** In the practice range, charge per second. */
export const RANGE_ULT_PER_SEC = 150;

/**
 * Advance the whole world by one tick. Server-side entry point.
 * `rewind` supplies historical hitbox positions for lag compensation; without it shots are judged
 * against where players are now.
 */
export const stepWorld = (w: WorldState, env: SimEnv, inputs: InputSource, rewind: RewindFn | null = null): void => {
  w.tick++;
  const ctx: SimCtx = { w, env, rewind };
  const firstEvent = w.events.length;
  const phase = w.match.phase;
  if (phase === 'lobby' || phase === 'heroSelect') {
    // Nobody is in the arena yet: only the match clock runs.
    stepMatch(ctx);
    return;
  }
  const charging = phase === 'playing';
  for (const p of w.players) {
    const intents = stepPlayer(p, inputs(p.id, w.tick), env);
    for (const it of intents) resolveIntent(ctx, p, it);
  }
  stepEntities(ctx);
  for (const p of w.players) {
    stepVitals(ctx, p);
    if (charging && p.ultActiveTicks === 0) {
      const cost = ultCostOf(env, p);
      // The practice range charges quickly so ultimates can be tried.
      if (p.ult < cost) p.ult = Math.min(cost, p.ult + (w.match.mode === 'range' ? RANGE_ULT_PER_SEC : PASSIVE_ULT_PER_SEC) * DT);
    }
  }
  stepMatch(ctx, firstEvent);
};
