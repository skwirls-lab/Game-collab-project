import { secToTicks } from '../constants';
import type { HeroDef, Role } from '../heroes/types';
import { addStatus, inSpawnRoom, maxHealthOf, spawnPlayer } from '../sim/combat';
import type { PlayerState } from '../sim/types';
import { findPlayer, type SimCtx } from '../sim/world';

/** Engine test heroes: never offered to players, and exempt from the one-per-team rule. */
export const isTestHero = (h: HeroDef): boolean => h.id === 'trainee' || h.id === 'sampler';

/** One of each hero per team. `teamPicks` are the hero indices already chosen on the team. */
export const heroAvailable = (heroes: readonly HeroDef[], teamPicks: readonly number[], hero: number): boolean => {
  const h = heroes[hero];
  if (!h) return false;
  return isTestHero(h) || !teamPicks.includes(hero);
};

const ROLE_ORDER: readonly Role[] = ['tank', 'damage', 'support'];

/**
 * Choose a hero for someone who did not pick: the first free hero of whichever role the team has
 * least of (tank, then damage, then support on ties). `offset` varies the choice within a role.
 * Returns -1 only when every playable hero is taken.
 */
export const autoPickHero = (heroes: readonly HeroDef[], teamPicks: readonly number[], offset = 0): number => {
  const count: Record<Role, number> = { tank: 0, damage: 0, support: 0 };
  for (const i of teamPicks) {
    const h = heroes[i];
    if (h) count[h.role]++;
  }
  const roles = [...ROLE_ORDER].sort((a, b) => count[a] - count[b] || ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
  for (const role of roles) {
    const free: number[] = [];
    heroes.forEach((h, i) => {
      if (h.role === role && !isTestHero(h) && !teamPicks.includes(i)) free.push(i);
    });
    if (free.length > 0) return free[offset % free.length]!;
  }
  return -1;
};

/** A hero can be changed while waiting to respawn or while standing in the team's spawn room. */
export const canSwapHero = (ctx: SimCtx, p: PlayerState): boolean => !p.alive || inSpawnRoom(ctx.env, p);

/** Change a player's hero. Ultimate charge is lost; a living player restarts at a spawn point. */
export const swapHero = (ctx: SimCtx, p: PlayerState, hero: number): void => {
  if (!ctx.env.heroes[hero] || p.hero === hero) return;
  p.hero = hero;
  p.ult = 0;
  p.ultActiveTicks = 0;
  if (!p.alive) return;
  spawnPlayer(ctx, p);
  const m = ctx.w.match;
  if (m.phase === 'countdown') addStatus(p, 'hold', 1, m.phaseTicks, p.id);
};

const WOUNDED_FRACTION = 0.4;
const WOUNDED_AFTER_SEC = 4;

/**
 * Practice range upkeep: the ally dummy is there to be healed, so a while after it reaches full
 * health it is wounded again.
 */
export const stepRangeDummies = (ctx: SimCtx): void => {
  const w = ctx.w;
  const p = w.woundedDummy >= 0 ? findPlayer(w, w.woundedDummy) : undefined;
  if (!p || !p.alive) return;
  const max = maxHealthOf(ctx.env, p);
  if (p.health < max) {
    w.woundedTicks = 0;
    return;
  }
  if (++w.woundedTicks >= secToTicks(WOUNDED_AFTER_SEC)) {
    p.health = max * WOUNDED_FRACTION;
    w.woundedTicks = 0;
  }
};
