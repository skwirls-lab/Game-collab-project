import { secToTicks } from '../constants';
import type { MapDef } from '../maps/types';
import type { PlayerState } from '../sim/types';

/**
 * `range` is the practice range and `free` is the same without its fast ultimate charge (used by
 * engine tests): neither has an objective or an end.
 */
export type ModeId = 'control' | 'tdm' | 'range' | 'free';
export const MODES: readonly ModeId[] = ['control', 'tdm', 'range', 'free'];
export const isOpenEnded = (mode: ModeId): boolean => mode === 'range' || mode === 'free';
export type MatchPhase = 'lobby' | 'heroSelect' | 'countdown' | 'playing' | 'results';
export const PHASES: readonly MatchPhase[] = ['lobby', 'heroSelect', 'countdown', 'playing', 'results'];

/** Every number that shapes a match. Data, like hero balance. */
export const MATCH_RULES = {
  heroSelectSec: 20,
  countdownSec: 5,
  resultsSec: 15,
  control: {
    /** Seconds of uncontested presence to take a neutral or enemy point. */
    captureSec: 3,
    /** Seconds of holding per 1% of progress. */
    secPerPercent: 0.9,
    /** Capture progress drains this many times faster than it builds when the capturers step off. */
    decayRate: 2,
    timeCapSec: 8 * 60,
    /** Progress is held here while the other team contests the point. */
    overtimeAt: 99,
  },
  tdm: { target: 20, timeCapSec: 6 * 60 },
  /** A short match, chosen in the lobby: quicker to a result with the same rules. */
  short: { secPerPercent: 0.25, tdmTarget: 6 },
  pack: { heal: 75, respawnSec: 15, radius: 1.1 },
} as const;

/** `winner` values beyond a team index. */
export const NO_WINNER = -1;
export const DRAW = 2;

export interface MatchState {
  mode: ModeId;
  phase: MatchPhase;
  /** Ticks left in the current phase; 0 when the phase is untimed or its time is up. */
  phaseTicks: number;
  /** Short match (see `MATCH_RULES.short`). */
  short: boolean;
  /** Ticks played in the current match. */
  playTicks: number;
  /** Per team. Control: progress 0..100. Deathmatch: eliminations. */
  score: [number, number];
  winner: number;
  // --- Control ---
  /** Team holding the point, or -1. */
  owner: number;
  /** Team currently taking the point, or -1. */
  capTeam: number;
  /** 0..1 */
  capProgress: number;
  /** Both teams are on the point. */
  contested: boolean;
  overtime: boolean;
}

export const newMatch = (mode: ModeId = 'control', short = false): MatchState => ({
  mode,
  short,
  phase: isOpenEnded(mode) ? 'playing' : 'lobby',
  phaseTicks: 0,
  playTicks: 0,
  score: [0, 0],
  winner: NO_WINNER,
  owner: -1,
  capTeam: -1,
  capProgress: 0,
  contested: false,
  overtime: false,
});

/** Start a fresh match in the same mode, back at hero select. */
export const resetMatch = (m: MatchState): void => {
  const fresh = newMatch(m.mode, m.short);
  Object.assign(m, fresh, { phase: isOpenEnded(m.mode) ? 'playing' : 'heroSelect', phaseTicks: isOpenEnded(m.mode) ? 0 : secToTicks(MATCH_RULES.heroSelectSec) });
};

export const onPoint = (map: MapDef, p: PlayerState): boolean => {
  const c = map.point.center;
  const dx = p.pos.x - c.x, dz = p.pos.z - c.z;
  return dx * dx + dz * dz <= map.point.radius * map.point.radius && p.pos.y >= c.y - 0.5 && p.pos.y <= c.y + map.point.height;
};

export interface ModeEvent {
  code: 'pointCaptured' | 'pointContested' | 'overtime' | 'matchEnd';
  team: number;
}

/**
 * Advance the Control objective by one tick. `present` is how many living players of each team
 * stand on the point. Returns announcements raised this tick.
 */
export const stepControl = (m: MatchState, present: readonly [number, number]): ModeEvent[] => {
  const out: ModeEvent[] = [];
  const R = MATCH_RULES.control;
  const a = present[0] > 0, b = present[1] > 0;
  const wasContested = m.contested;
  m.contested = a && b;
  if (m.contested && !wasContested) out.push({ code: 'pointContested', team: m.owner });
  const sole = a && !b ? 0 : b && !a ? 1 : -1;
  const capStep = 1 / secToTicks(R.captureSec);
  let captured = false;

  if (sole >= 0 && sole !== m.owner) {
    // One team alone on a point it does not hold: it captures.
    if (m.capTeam !== sole) {
      m.capTeam = sole;
      m.capProgress = 0;
    }
    m.capProgress += capStep;
    if (m.capProgress >= 1 - 1e-9) {
      m.owner = sole;
      m.capTeam = -1;
      m.capProgress = 0;
      captured = true;
      out.push({ code: 'pointCaptured', team: sole });
    }
  } else if (!m.contested && m.capProgress > 0) {
    // Nobody is pressing the capture: it drains. (While contested it is frozen.)
    m.capProgress = Math.max(0, m.capProgress - capStep * R.decayRate);
    if (m.capProgress === 0) m.capTeam = -1;
  }

  if (captured) {
    // Holding starts to count on the tick after the capture.
    m.overtime = false;
  } else if (m.owner >= 0) {
    const enemyOn = present[1 - m.owner]! > 0;
    const next = m.score[m.owner]! + 1 / secToTicks(m.short ? MATCH_RULES.short.secPerPercent : R.secPerPercent);
    if (next >= R.overtimeAt && enemyOn) {
      // The match stays open for as long as the other team keeps a foot on the point.
      m.score[m.owner] = Math.max(m.score[m.owner]!, R.overtimeAt);
      if (!m.overtime) {
        m.overtime = true;
        out.push({ code: 'overtime', team: m.owner });
      }
    } else {
      m.overtime = false;
      m.score[m.owner] = Math.min(100, next);
      if (m.score[m.owner]! >= 100 - 1e-9) {
        m.score[m.owner] = 100;
        m.winner = m.owner;
      }
    }
  } else {
    m.overtime = false;
  }

  if (m.winner === NO_WINNER && m.playTicks >= secToTicks(R.timeCapSec)) {
    // Time cap: higher progress wins; a tie goes to whoever holds the point; otherwise a draw.
    m.winner = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : m.owner >= 0 ? m.owner : DRAW;
  }
  if (m.winner !== NO_WINNER) out.push({ code: 'matchEnd', team: m.winner });
  return out;
};

/** Advance Team Deathmatch by one tick. `kills` is this tick's eliminations of the other team, per team. */
export const stepTdm = (m: MatchState, kills: readonly [number, number]): ModeEvent[] => {
  const R = MATCH_RULES.tdm;
  const target = m.short ? MATCH_RULES.short.tdmTarget : R.target;
  m.score[0] += kills[0];
  m.score[1] += kills[1];
  if (m.score[0] >= target || m.score[1] >= target) {
    // Both reaching the target on the same tick: the higher score wins, level scores draw.
    m.winner = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : DRAW;
  } else if (m.playTicks >= secToTicks(R.timeCapSec)) {
    m.winner = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : DRAW;
  }
  return m.winner !== NO_WINNER ? [{ code: 'matchEnd', team: m.winner }] : [];
};
