import { beforeAll, describe, expect, it } from 'vitest';
import { PLAYABLE_HEROES, TICK_RATE, initPhysics, simulateBotMatch, type BotMatchResult, type ModeId } from '@game/shared';

beforeAll(() => initPhysics());

const MATCHES = 20;

/** Gate G6: bots alone play twenty matches in a row in each mode, and every one ends properly. */
describe.each(['control', 'tdm'] as const)('twenty bot matches of %s', (mode: ModeId) => {
  let results: BotMatchResult[] = [];
  beforeAll(() => {
    results = [];
    for (let m = 0; m < MATCHES; m++) results.push(simulateBotMatch({ mode, seed: 100 + m, swapSeats: m % 2 === 1, levels: [m % 3, m % 3] }));
  }, 240_000);

  it('every match finishes with a result', () => {
    for (const r of results) {
      expect(r.finished, `seed ${r.seed}`).toBe(true);
      expect(r.playTicks / TICK_RATE, `seed ${r.seed} was over too quickly`).toBeGreaterThan(60);
    }
    if (mode === 'control') for (const r of results) expect(Math.max(...r.score), `seed ${r.seed}`).toBe(100);
  });

  it('no bot stands stuck for ten seconds', () => {
    expect(results.flatMap((r) => r.stuck.map((s) => ({ seed: r.seed, ...s })))).toEqual([]);
  });

  it('every hero fights, and uses both abilities and the ultimate', () => {
    for (const h of PLAYABLE_HEROES) {
      const rows = results.flatMap((r) => r.players.filter((p) => p.hero === h.id));
      if (rows.length === 0) continue;
      const total = (f: (p: (typeof rows)[number]) => number): number => rows.reduce((n, p) => n + f(p), 0);
      expect(total((p) => p.damage), `${h.id} damage`).toBeGreaterThan(0);
      for (const slot of [0, 1, 2]) expect(total((p) => p.abilityUses[slot]!) / results.length, `${h.id} slot ${slot} uses per match`).toBeGreaterThan(0.5);
    }
  });

  it('neither side of the map wins nearly every time', () => {
    const a = results.filter((r) => r.winner === 0).length, b = results.filter((r) => r.winner === 1).length;
    expect(Math.min(a, b), `wins ${a}-${b}`).toBeGreaterThanOrEqual(3);
  });
});
