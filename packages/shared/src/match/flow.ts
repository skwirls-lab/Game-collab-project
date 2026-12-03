import { secToTicks } from '../constants';
import { addStatus, applyHeal, maxHealthOf, spawnPlayer } from '../sim/combat';
import { SLOT_NONE } from '../sim/types';
import type { SimCtx } from '../sim/world';
import { stepRangeDummies } from './roster';
import { DRAW, MATCH_RULES, NO_WINNER, isOpenEnded, onPoint, resetMatch, stepControl, stepTdm, type ModeEvent } from './match';

/** Take every player out of play (lobby, hero select). */
export const benchPlayers = (ctx: SimCtx): void => {
  for (const p of ctx.w.players) {
    p.alive = false;
    p.respawnTicks = 0;
    p.statuses = [];
    p.vel = { x: 0, y: 0, z: 0 };
    p.castSlot = SLOT_NONE;
    p.ultActiveTicks = 0;
  }
  ctx.w.entities.length = 0;
};

/** Reset the world for a new match and open hero select. */
export const beginHeroSelect = (ctx: SimCtx): void => {
  resetMatch(ctx.w.match);
  benchPlayers(ctx);
  for (const p of ctx.w.players) p.ult = 0;
  ctx.w.stats = {};
  ctx.w.packs = ctx.env.map.healthPacks.map(() => 0);
};

/** Put everyone in their spawn room, held in place until the countdown ends. */
export const beginCountdown = (ctx: SimCtx): void => {
  const m = ctx.w.match;
  m.phase = 'countdown';
  m.phaseTicks = secToTicks(MATCH_RULES.countdownSec);
  ctx.w.entities.length = 0;
  for (const p of ctx.w.players) {
    spawnPlayer(ctx, p);
    addStatus(p, 'hold', 1, m.phaseTicks, p.id);
  }
};

const endMatch = (ctx: SimCtx): void => {
  const m = ctx.w.match;
  m.phase = 'results';
  m.phaseTicks = secToTicks(MATCH_RULES.resultsSec);
  ctx.w.entities.length = 0;
  for (const p of ctx.w.players) {
    if (p.alive) addStatus(p, 'hold', 1, m.phaseTicks, p.id);
    p.respawnTicks = 0; // nobody comes back during the results
  }
};

const stepPacks = (ctx: SimCtx): void => {
  const { w, env } = ctx;
  const R = MATCH_RULES.pack;
  const packs = env.map.healthPacks;
  if (w.packs.length !== packs.length) w.packs = packs.map(() => 0);
  for (let i = 0; i < packs.length; i++) {
    if (w.packs[i]! > 0) {
      w.packs[i]!--;
      continue;
    }
    const at = packs[i]!;
    for (const p of w.players) {
      if (!p.alive || p.health >= maxHealthOf(env, p)) continue;
      const dx = p.pos.x - at.x, dy = p.pos.y - at.y, dz = p.pos.z - at.z;
      if (dx * dx + dz * dz > R.radius * R.radius || dy < -1 || dy > 2) continue;
      applyHeal(ctx, p.id, p, R.heal);
      w.packs[i] = secToTicks(R.respawnSec);
      w.events.push({ kind: 'pickup', player: p.id, pack: i });
      break;
    }
  }
};

/**
 * Advance the match by one tick: phase timers, the objective, health packs, and the win check.
 * Runs at the end of the world step, so it sees this tick's events: those from index `firstEvent`
 * on (callers may leave earlier ticks' events in the list).
 */
export const stepMatch = (ctx: SimCtx, firstEvent = 0): void => {
  const { w, env } = ctx;
  const m = w.match;
  w.autoRespawn = m.phase === 'playing';
  if (m.phaseTicks > 0) m.phaseTicks--;

  if (m.phase === 'countdown') {
    if (m.phaseTicks === 0) {
      m.phase = 'playing';
      m.playTicks = 0;
      w.events.push({ kind: 'announce', code: 'matchStart', team: -1 });
    }
    return;
  }
  if (m.phase !== 'playing') return;

  m.playTicks++;
  stepPacks(ctx);
  if (m.mode === 'range') stepRangeDummies(ctx);
  if (isOpenEnded(m.mode)) return;

  let raised: ModeEvent[];
  if (m.mode === 'control') {
    const present: [number, number] = [0, 0];
    for (const p of w.players) if (p.alive && onPoint(env.map, p)) present[p.team === 1 ? 1 : 0]++;
    raised = stepControl(m, present);
  } else {
    const kills: [number, number] = [0, 0];
    for (let i = firstEvent; i < w.events.length; i++) {
      const e = w.events[i]!;
      if (e.kind !== 'kill' || e.killer === e.victim) continue;
      const killer = w.players.find((p) => p.id === e.killer);
      const victim = w.players.find((p) => p.id === e.victim);
      if (killer && victim && killer.team !== victim.team) kills[killer.team === 1 ? 1 : 0]++;
    }
    raised = stepTdm(m, kills);
  }
  for (const r of raised) w.events.push({ kind: 'announce', code: r.code, team: r.team === DRAW ? -1 : r.team });
  if (m.winner !== NO_WINNER) endMatch(ctx);
};
