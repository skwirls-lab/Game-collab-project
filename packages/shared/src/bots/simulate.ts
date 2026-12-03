import { TICK_RATE } from '../constants';
import { HEROES } from '../heroes/registry';
import type { HeroDef } from '../heroes/types';
import { mapForMode } from '../maps/registry';
import type { MapDef } from '../maps/types';
import { beginCountdown, beginHeroSelect } from '../match/flow';
import { MATCH_RULES, type ModeId } from '../match/match';
import { hashCombine } from '../math/prng';
import { isTestHero } from '../match/roster';
import { stepWorld } from '../sim/step';
import { emptyInput, hasStatus, newPlayerState } from '../sim/types';
import { createEnv, newWorld, statsOf, type SimCtx, type SimEnv, type WorldState } from '../sim/world';
import { createBot, type Bot } from './bot';

export interface BotMatchOptions {
  mode: ModeId;
  seed: number;
  /** Bot level for each team (index into `BOT_LEVELS`). Default medium for both. */
  levels?: [number, number];
  /** Hero ids for each team. Default: the first three playable heroes, the same on both sides. */
  teams?: [string[], string[]];
  heroes?: readonly HeroDef[];
  /** Map to play on. Default: the map for the mode. */
  map?: MapDef;
  short?: boolean;
  /** Give team B the even player ids (players act in id order within a tick). */
  swapSeats?: boolean;
  /** Called after every tick, for tests that watch a match. */
  onTick?: (w: WorldState, bots: Bot[]) => void;
}

export interface BotMatchPlayer {
  id: number;
  team: number;
  hero: string;
  kills: number;
  deaths: number;
  damage: number;
  healing: number;
  abilityUses: [number, number, number];
  /** Metres walked. */
  walked: number;
}

export interface BotMatchResult {
  mode: ModeId;
  seed: number;
  winner: number;
  score: [number, number];
  /** Ticks of play, from the end of the countdown to the results. */
  playTicks: number;
  finished: boolean;
  players: BotMatchPlayer[];
  /** Ten-second stretches in which a living bot walked less than two metres. */
  stuck: { id: number; hero: string; tick: number; x: number; y: number; z: number; intent: string; target: number }[];
  captures: number;
}

const STUCK_WINDOW = 3 * TICK_RATE;
const STUCK_METRES = 0.75;

/**
 * Play one whole match with a bot in every seat, as fast as the machine allows.
 * Deterministic: the same options give the same result on any machine.
 */
export const simulateBotMatch = (opts: BotMatchOptions): BotMatchResult => {
  const heroes = opts.heroes ?? HEROES;
  const playable = heroes.filter((h) => !isTestHero(h)).map((h) => h.id);
  const trio = playable.slice(0, 3);
  const teams = opts.teams ?? [trio, trio];
  const levels = opts.levels ?? [1, 1];
  const env: SimEnv = createEnv(opts.map ?? mapForMode(opts.mode), heroes);
  const w = newWorld(opts.mode);
  w.match.short = opts.short ?? false;
  const ctx: SimCtx = { w, env, rewind: null };
  const bots: Bot[] = [];
  for (let k = 0; k < 3; k++) {
    for (const team of opts.swapSeats ? [1, 0] : [0, 1]) {
      const id = w.players.length;
      const hero = heroes.findIndex((h) => h.id === teams[team]![k]);
      if (hero < 0) throw new Error(`unknown hero ${teams[team]![k]}`);
      w.players.push(newPlayerState(id, team, hero));
      bots.push(createBot(levels[team]!, hashCombine(opts.seed, id)));
    }
  }
  beginHeroSelect(ctx);
  beginCountdown(ctx);

  const walked = w.players.map(() => 0);
  const last = w.players.map((p) => ({ x: p.pos.x, z: p.pos.z }));
  const windowStart = w.players.map(() => 0);
  const windowWalk = w.players.map(() => 0);
  const stuck: BotMatchResult['stuck'] = [];
  let captures = 0;
  const cap = (MATCH_RULES.countdownSec + MATCH_RULES.control.timeCapSec + MATCH_RULES.tdm.timeCapSec + 120) * TICK_RATE;
  let ticks = 0;
  while (w.match.phase !== 'results' && ticks < cap) {
    const inputs = w.players.map((p, i) => bots[i]!.think(w, env, p));
    stepWorld(w, env, (id, tick) => ({ ...emptyInput(), ...inputs[id]!, tick, viewTick: tick }));
    ticks++;
    for (const e of w.events) if (e.kind === 'announce' && e.code === 'pointCaptured') captures++;
    w.events.length = 0;
    for (const p of w.players) {
      const i = p.id;
      const dx = p.pos.x - last[i]!.x, dz = p.pos.z - last[i]!.z;
      const step = Math.sqrt(dx * dx + dz * dz);
      last[i] = { x: p.pos.x, z: p.pos.z };
      const free = p.alive && w.match.phase === 'playing' && !hasStatus(p, 'hold');
      if (!free || step > 3) {
        // Dead, held or just respawned: start the window again.
        windowStart[i] = ticks;
        windowWalk[i] = 0;
        continue;
      }
      walked[i]! += step;
      windowWalk[i]! += step;
      if (ticks - windowStart[i]! >= STUCK_WINDOW) {
        if (windowWalk[i]! < STUCK_METRES) stuck.push({ id: i, hero: heroes[p.hero]!.id, tick: ticks, x: p.pos.x, y: p.pos.y, z: p.pos.z, intent: bots[i]!.info.intent, target: bots[i]!.info.targetId });
        windowStart[i] = ticks;
        windowWalk[i] = 0;
      }
    }
    opts.onTick?.(w, bots);
  }
  return {
    mode: opts.mode,
    seed: opts.seed,
    winner: w.match.winner,
    score: [w.match.score[0]!, w.match.score[1]!],
    playTicks: w.match.playTicks,
    finished: w.match.phase === 'results',
    players: w.players.map((p, i) => {
      const s = statsOf(w, p.id);
      return { id: p.id, team: p.team, hero: heroes[p.hero]!.id, kills: s.kills, deaths: s.deaths, damage: s.damage, healing: s.healing, abilityUses: [...bots[i]!.info.abilityUses] as [number, number, number], walked: walked[i]! };
    }),
    stuck,
    captures,
  };
};
