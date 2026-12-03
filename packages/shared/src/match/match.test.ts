import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks, TICK_RATE } from '../constants';
import { applyDamage } from '../sim/combat';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { hasStatus } from '../sim/types';
import { beginCountdown, beginHeroSelect } from './flow';
import { DRAW, MATCH_RULES, NO_WINNER, newMatch, resetMatch, stepControl, stepTdm, type MatchState } from './match';

beforeAll(() => initPhysics());

const playing = (mode: 'control' | 'tdm'): MatchState => ({ ...newMatch(mode), phase: 'playing' });
const run = (m: MatchState, present: [number, number], ticks: number): string[] => {
  const codes: string[] = [];
  for (let i = 0; i < ticks && m.winner === NO_WINNER; i++) {
    m.playTicks++;
    for (const e of stepControl(m, present)) codes.push(e.code);
  }
  return codes;
};
const CAP = secToTicks(MATCH_RULES.control.captureSec);
const PCT = secToTicks(MATCH_RULES.control.secPerPercent);

describe('Control', () => {
  it('a neutral point is captured after 3 seconds of uncontested presence', () => {
    const m = playing('control');
    expect(run(m, [1, 0], CAP - 1)).toEqual([]);
    expect(m.owner).toBe(-1);
    expect(m.capTeam).toBe(0);
    expect(m.capProgress).toBeGreaterThan(0.99);
    expect(run(m, [1, 0], 1)).toEqual(['pointCaptured']);
    expect(m.owner).toBe(0);
    expect(m.capProgress).toBe(0);
  });

  it('holding adds 1% every 0.9 seconds, whether or not the owner stands on the point', () => {
    const m = playing('control');
    run(m, [0, 1], CAP);
    expect(m.owner).toBe(1);
    run(m, [0, 0], PCT * 10);
    expect(m.score[1]).toBeCloseTo(10, 6);
    expect(m.score[0]).toBe(0);
  });

  it('a contested capture is frozen, and drains when the capturers leave', () => {
    const m = playing('control');
    run(m, [1, 0], 90);
    const half = m.capProgress;
    expect(half).toBeCloseTo(0.5, 6);
    expect(run(m, [1, 1], 60)).toEqual(['pointContested']);
    expect(m.contested).toBe(true);
    expect(m.capProgress).toBe(half);
    run(m, [0, 0], 30);
    expect(m.contested).toBe(false);
    expect(m.capProgress).toBeCloseTo(half - (30 / CAP) * MATCH_RULES.control.decayRate, 6);
    run(m, [0, 0], 200);
    expect(m.capProgress).toBe(0);
    expect(m.capTeam).toBe(-1);
  });

  it('the other team takes an owned point the same way, and progress already earned is kept', () => {
    const m = playing('control');
    run(m, [1, 0], CAP + PCT * 20);
    expect(m.score[0]).toBeCloseTo(20, 1);
    const codes = run(m, [0, 1], CAP);
    expect(codes).toEqual(['pointCaptured']);
    expect(m.owner).toBe(1);
    run(m, [0, 1], PCT * 5);
    expect(m.score[0]).toBeGreaterThan(20); // it kept ticking while team 1 was still capturing
    expect(m.score[0]).toBeLessThan(24.5);
    expect(m.score[1]).toBeCloseTo(5, 6);
  });

  it('first to 100% wins', () => {
    const m = playing('control');
    const codes = run(m, [1, 0], CAP + PCT * 100 + 5);
    expect(m.winner).toBe(0);
    expect(m.score[0]).toBe(100);
    expect(codes.at(-1)).toBe('matchEnd');
    expect(m.playTicks).toBe(CAP + PCT * 100);
  });

  it('overtime: progress holds at 99% while the other team is on the point, and finishes once they are cleared', () => {
    const m = playing('control');
    run(m, [1, 0], CAP + PCT * 98);
    const codes = run(m, [1, 1], PCT * 20);
    expect(codes).toContain('overtime');
    expect(m.overtime).toBe(true);
    expect(m.score[0]).toBe(99);
    expect(m.winner).toBe(NO_WINNER);
    run(m, [1, 0], PCT + 1);
    expect(m.winner).toBe(0);
  });

  it('overtime: the other team can take the point back and play on', () => {
    const m = playing('control');
    run(m, [1, 0], CAP + PCT * 99);
    run(m, [1, 1], 60);
    expect(m.overtime).toBe(true);
    run(m, [0, 1], CAP);
    expect(m.owner).toBe(1);
    expect(m.overtime).toBe(false);
    expect(m.winner).toBe(NO_WINNER);
    expect(m.score[0]).toBeCloseTo(99, 6);
  });

  it('time cap at 8 minutes: higher progress wins; a tie goes to the owner; no owner is a draw', () => {
    const cap = secToTicks(MATCH_RULES.control.timeCapSec);
    const ahead = playing('control');
    ahead.score = [40, 55];
    ahead.playTicks = cap - 1;
    run(ahead, [0, 0], 1);
    expect(ahead.winner).toBe(1);

    const tied = playing('control');
    tied.score = [50, 50];
    tied.owner = -1;
    tied.playTicks = cap - 1;
    run(tied, [0, 0], 1);
    expect(tied.winner).toBe(DRAW);

    const owned = playing('control');
    // The owner's score moves this very tick, so set the other side level with where it will be.
    owned.owner = 0;
    owned.score = [50, 50 + 1 / PCT];
    owned.playTicks = cap - 1;
    run(owned, [0, 0], 1);
    expect(owned.score[0]).toBeCloseTo(owned.score[1], 9);
    expect(owned.winner).toBe(0);
  });
});

describe('Team Deathmatch', () => {
  it('first to 20 eliminations wins', () => {
    const m = playing('tdm');
    for (let i = 0; i < 19; i++) expect(stepTdm(m, [1, 0])).toEqual([]);
    expect(m.score).toEqual([19, 0]);
    expect(stepTdm(m, [1, 0])).toEqual([{ code: 'matchEnd', team: 0 }]);
    expect(m.winner).toBe(0);
  });
  it('at 6 minutes the lead wins, and level scores are a draw', () => {
    const cap = secToTicks(MATCH_RULES.tdm.timeCapSec);
    const m = playing('tdm');
    m.score = [7, 9];
    m.playTicks = cap - 1;
    expect(stepTdm(m, [0, 0])).toEqual([]);
    m.playTicks = cap;
    stepTdm(m, [0, 0]);
    expect(m.winner).toBe(1);
    const d = playing('tdm');
    d.score = [5, 5];
    d.playTicks = cap;
    stepTdm(d, [0, 0]);
    expect(d.winner).toBe(DRAW);
  });
});

describe('short matches', () => {
  it('Control fills four times as fast and Deathmatch ends at 6', () => {
    const m: MatchState = { ...newMatch('control', true), phase: 'playing' };
    run(m, [1, 0], CAP + secToTicks(MATCH_RULES.short.secPerPercent) * 100);
    expect(m.winner).toBe(0);
    expect(m.playTicks).toBe(CAP + 1500);
    const d: MatchState = { ...newMatch('tdm', true), phase: 'playing' };
    for (let i = 0; i < 5; i++) stepTdm(d, [0, 1]);
    expect(d.winner).toBe(NO_WINNER);
    stepTdm(d, [0, 1]);
    expect(d.winner).toBe(1);
  });
  it('the choice survives a rematch', () => {
    const m = newMatch('tdm', true);
    resetMatch(m);
    expect(m).toMatchObject({ short: true, phase: 'heroSelect', mode: 'tdm' });
  });
});

describe('match flow in the world', () => {
  const setup = (mode: 'control' | 'tdm') => {
    const t = new TestWorld();
    t.w.match = newMatch(mode);
    const a = t.add(0, 0, 0);
    const b = t.add(1, 5, 0);
    beginHeroSelect(t.ctx);
    return { t, a, b };
  };

  it('hero select benches everyone; the countdown spawns them held in place; then play begins', () => {
    const { t, a, b } = setup('control');
    expect(t.w.match.phase).toBe('heroSelect');
    expect(t.w.match.phaseTicks).toBe(secToTicks(20));
    expect(a.alive || b.alive).toBe(false);
    t.step(30);
    expect(t.w.match.phaseTicks).toBe(secToTicks(20) - 30);
    expect(a.alive).toBe(false); // nothing respawns outside play

    beginCountdown(t.ctx);
    expect(a.alive && b.alive).toBe(true);
    expect(a.health).toBe(200);
    expect(hasStatus(a, 'hold')).toBe(true);
    const start = { ...a.pos };
    t.input(a).moveZ = 1;
    t.input(a).buttons = 2; // primary
    t.step(secToTicks(5) - 1);
    expect(t.w.match.phase).toBe('countdown');
    expect(Math.hypot(a.pos.x - start.x, a.pos.z - start.z)).toBeLessThan(0.05);
    expect(a.shotSeq).toBe(0);
    expect(a.ult).toBe(0); // no charge before the match starts
    t.drain();
    t.step(1);
    expect(t.w.match.phase).toBe('playing');
    expect(t.events('announce')[0]).toMatchObject({ code: 'matchStart' });
    t.step(30);
    expect(Math.hypot(a.pos.x - start.x, a.pos.z - start.z)).toBeGreaterThan(1);
    expect(a.shotSeq).toBeGreaterThan(0);
  });

  it('Control in the world: standing on the point captures it, and a win moves to results with everyone held', () => {
    const { t, a, b } = setup('control');
    beginCountdown(t.ctx);
    t.step(secToTicks(5));
    const c = t.env.map.point.center;
    a.pos = { x: c.x, y: c.y, z: c.z };
    a.statuses = [];
    t.step(CAP);
    expect(t.w.match.owner).toBe(0);
    expect(t.events('announce').some((e) => e.code === 'pointCaptured' && e.team === 0)).toBe(true);
    t.w.match.score[0] = 99.5;
    t.step(PCT / 2 - 1);
    expect(t.w.match.phase).toBe('playing');
    t.step(1);
    expect(t.w.match.winner).toBe(0);
    expect(t.w.match.phase).toBe('results');
    expect(t.w.match.phaseTicks).toBe(secToTicks(15));
    expect(hasStatus(a, 'hold') && hasStatus(b, 'hold')).toBe(true);
    expect(t.events('announce').some((e) => e.code === 'matchEnd' && e.team === 0)).toBe(true);
    t.step(secToTicks(15));
    expect(t.w.match.phaseTicks).toBe(0);
    expect(t.w.match.phase).toBe('results'); // the room decides what happens next
  });

  it('Deathmatch in the world: eliminations of the other team score; falling out of the world does not', () => {
    const { t, a, b } = setup('tdm');
    beginCountdown(t.ctx);
    t.step(secToTicks(5));
    // Out of the spawn rooms, face to face, one shot from an elimination.
    a.pos = { x: 0, y: 0, z: 0 };
    b.pos = { x: 0, y: 0, z: -6 };
    a.statuses = [];
    b.statuses = [];
    b.health = 1;
    t.aimAt(a, b);
    t.input(a).buttons = 2;
    for (let i = 0; i < 30 && b.alive; i++) t.step(1);
    t.input(a).buttons = 0;
    expect(b.alive).toBe(false);
    expect(t.w.match.score).toEqual([1, 0]);
    a.pos.y = -100;
    t.step(1);
    expect(a.alive).toBe(false);
    expect(t.w.match.score).toEqual([1, 0]);
    t.step(secToTicks(6));
    expect(a.alive && b.alive).toBe(true); // both respawned
  });
});

describe('health packs and spawn rooms', () => {
  it('a pack heals 75, only the injured can take it, and it returns after 15 seconds', () => {
    const t = new TestWorld();
    const pack = t.env.map.healthPacks[0]!;
    const a = t.add(0, pack.x, pack.z);
    t.step(1);
    expect(t.w.packs[0]).toBe(0); // at full health it is left alone
    a.health = 100;
    t.step(1);
    expect(a.health).toBe(175);
    expect(t.w.packs[0]).toBe(secToTicks(15));
    expect(t.events('pickup')).toHaveLength(1);
    a.health = 100;
    t.step(secToTicks(15) - 1);
    expect(a.health).toBe(100);
    t.step(2);
    expect(a.health).toBe(175);
  });

  it('heals no more than what is missing', () => {
    const t = new TestWorld();
    const pack = t.env.map.healthPacks[0]!;
    const a = t.add(0, pack.x, pack.z);
    a.health = 180;
    t.step(1);
    expect(a.health).toBe(200);
  });

  it('a spawned player is protected until leaving the room', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, 22);
    const b = t.add(1, 5, 22);
    b.alive = false;
    b.respawnTicks = 1;
    t.step(1);
    expect(b.alive).toBe(true);
    expect(applyDamage(t.ctx, a.id, b, 50)).toBe(0);
    t.step(TICK_RATE);
    expect(hasStatus(b, 'spawnProtection')).toBe(true);
    b.pos = { x: 0, y: 0, z: 22 };
    t.step(1);
    expect(applyDamage(t.ctx, a.id, b, 50)).toBe(50);
  });
});
