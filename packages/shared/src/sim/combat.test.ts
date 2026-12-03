import { beforeAll, describe, expect, it } from 'vitest';
import { TICK_RATE } from '../constants';
import { addStatus, applyDamage, applyEffects, applyHeal, RESPAWN_TICKS } from './combat';
import { initPhysics } from './collision';
import { TestWorld } from './testkit';
import { statsOf } from './world';

beforeAll(() => initPhysics());

const duel = () => {
  const t = new TestWorld();
  const a = t.add(0, 0, 5);
  const b = t.add(1, 0, -5);
  return { t, a, b };
};

describe('damage pipeline', () => {
  it('applies plain damage and reports it once', () => {
    const { t, a, b } = duel();
    expect(applyDamage(t.ctx, a.id, b, 30)).toBe(30);
    expect(b.health).toBe(170);
    const hits = t.events('hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attacker: a.id, victim: b.id, amount: 30, crit: false, killed: false });
    expect(hits[0]!.to).toEqual([a.id, b.id]);
  });

  it('multiplies base x falloff x critical x attacker boost x vulnerability x reduction', () => {
    const { t, a, b } = duel();
    addStatus(a, 'damageBoost', 0.3, 60, a.id);
    addStatus(b, 'vulnerable', 0.25, 60, a.id);
    addStatus(b, 'damageReduction', 0.5, 60, b.id);
    const dealt = applyDamage(t.ctx, a.id, b, 20, { mult: 0.5, crit: true, critMult: 2 });
    expect(dealt).toBeCloseTo(20 * 0.5 * 2 * 1.3 * 1.25 * 0.5, 10);
    expect(b.health).toBeCloseTo(200 - dealt, 10);
  });

  it('each multiplier works alone', () => {
    const cases: [string, (x: ReturnType<typeof duel>) => number, number][] = [
      ['falloff', ({ t, a, b }) => applyDamage(t.ctx, a.id, b, 40, { mult: 0.3 }), 12],
      ['critical', ({ t, a, b }) => applyDamage(t.ctx, a.id, b, 40, { crit: true, critMult: 2 }), 80],
      ['critical flag without a multiplier', ({ t, a, b }) => applyDamage(t.ctx, a.id, b, 40, { crit: true }), 40],
      ['boost', ({ t, a, b }) => (addStatus(a, 'damageBoost', 0.3, 9, a.id), applyDamage(t.ctx, a.id, b, 40)), 52],
      ['vulnerable', ({ t, a, b }) => (addStatus(b, 'vulnerable', 0.25, 9, a.id), applyDamage(t.ctx, a.id, b, 40)), 50],
      ['reduction', ({ t, a, b }) => (addStatus(b, 'damageReduction', 0.5, 9, b.id), applyDamage(t.ctx, a.id, b, 40)), 20],
    ];
    for (const [name, run, want] of cases) expect(run(duel()), name).toBeCloseTo(want, 10);
  });

  it('takes bonus health before health', () => {
    const { t, a, b } = duel();
    applyEffects(t.ctx, b.id, b, [{ kind: 'bonusHealth', amount: 75, duration: 5 }]);
    applyDamage(t.ctx, a.id, b, 50);
    expect(b.bonusHealth).toBe(25);
    expect(b.health).toBe(200);
    applyDamage(t.ctx, a.id, b, 50);
    expect(b.bonusHealth).toBe(0);
    expect(b.health).toBe(175);
  });

  it('bonus health expires after its duration', () => {
    const { t, b } = duel();
    applyEffects(t.ctx, b.id, b, [{ kind: 'bonusHealth', amount: 75, duration: 1 }]);
    t.step(TICK_RATE - 1);
    expect(b.bonusHealth).toBe(75);
    t.step(1);
    expect(b.bonusHealth).toBe(0);
  });

  it('has no friendly fire and no self-damage unless allowed', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, 0);
    const ally = t.add(0, 2, 0);
    expect(applyDamage(t.ctx, a.id, ally, 50)).toBe(0);
    expect(applyDamage(t.ctx, a.id, a, 50)).toBe(0);
    expect(applyDamage(t.ctx, a.id, a, 50, { allowSelf: true })).toBe(50);
    expect(a.health).toBe(150);
  });

  it('spawn protection blocks damage', () => {
    const { t, a, b } = duel();
    addStatus(b, 'spawnProtection', 1, 600, b.id);
    expect(applyDamage(t.ctx, a.id, b, 50)).toBe(0);
    expect(b.health).toBe(200);
  });

  it('merges several hits on one victim in a tick into one event', () => {
    const { t, a, b } = duel();
    for (let i = 0; i < 8; i++) applyDamage(t.ctx, a.id, b, 7, { crit: i === 3, critMult: 1 });
    const hits = t.events('hit');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.amount).toBe(56);
    expect(hits[0]!.crit).toBe(true);
  });
});

describe('death and respawn', () => {
  it('kills at zero health, credits the killer and never deals more than was left', () => {
    const { t, a, b } = duel();
    b.health = 30;
    expect(applyDamage(t.ctx, a.id, b, 100)).toBe(30);
    expect(b.alive).toBe(false);
    expect(b.respawnTicks).toBe(RESPAWN_TICKS);
    expect(statsOf(t.w, a.id)).toMatchObject({ kills: 1, damage: 30 });
    expect(statsOf(t.w, b.id).deaths).toBe(1);
    expect(t.events('kill')[0]).toMatchObject({ killer: a.id, victim: b.id });
    expect(t.events('hit')[0]!.killed).toBe(true);
    // The dead take no more damage.
    expect(applyDamage(t.ctx, a.id, b, 100)).toBe(0);
  });

  it('respawns after six seconds at a team spawn, at full health, protected', () => {
    const { t, a, b } = duel();
    applyDamage(t.ctx, a.id, b, 999);
    t.step(RESPAWN_TICKS - 1);
    expect(b.alive).toBe(false);
    t.step(1);
    expect(b.alive).toBe(true);
    expect(b.health).toBe(200);
    expect(t.env.map.spawns.some((s) => s.team === 1 && s.pos.x === b.pos.x && s.pos.z === b.pos.z)).toBe(true);
    expect(b.statuses.some((s) => s.type === 'spawnProtection')).toBe(true);
    expect(t.events('respawn')).toHaveLength(1);
  });

  it('spawn protection ends on leaving the spawn room', () => {
    const { t, a, b } = duel();
    applyDamage(t.ctx, a.id, b, 999);
    t.step(RESPAWN_TICKS);
    b.pos = { x: 0, y: 0, z: -5 }; // outside the room
    t.step(1);
    expect(b.statuses.some((s) => s.type === 'spawnProtection')).toBe(false);
  });

  it('falling out of the world is fatal', () => {
    const { t, b } = duel();
    b.pos.y = t.env.map.killY - 1;
    t.step(1);
    expect(b.alive).toBe(false);
    expect(t.events('kill')[0]).toMatchObject({ killer: b.id, victim: b.id });
  });
});

describe('healing', () => {
  it('never exceeds maximum health and reports only what landed', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, 0);
    const ally = t.add(0, 2, 0);
    ally.health = 180;
    expect(applyHeal(t.ctx, a.id, ally, 50)).toBe(20);
    expect(ally.health).toBe(200);
    expect(applyHeal(t.ctx, a.id, ally, 50)).toBe(0);
    expect(statsOf(t.w, a.id).healing).toBe(20);
  });
});

describe('ultimate charge', () => {
  it('gains one point per point of damage dealt to enemies', () => {
    const { t, a, b } = duel();
    applyDamage(t.ctx, a.id, b, 45);
    expect(a.ult).toBe(45);
  });
  it('gains one point per point of effective healing on allies, none for self-healing', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, 0);
    const ally = t.add(0, 2, 0);
    ally.health = 170;
    a.health = 100;
    applyHeal(t.ctx, a.id, ally, 50);
    expect(a.ult).toBe(30);
    applyHeal(t.ctx, a.id, a, 50);
    expect(a.ult).toBe(30);
  });
  it('gains five per second passively', () => {
    const { t, a } = duel();
    t.step(TICK_RATE * 2);
    expect(a.ult).toBeCloseTo(10, 6);
  });
  it('gains nothing while the ultimate is active, and never exceeds its cost', () => {
    const { t, a, b } = duel();
    a.ultActiveTicks = 120;
    applyDamage(t.ctx, a.id, b, 45);
    t.step(30);
    expect(a.ult).toBe(0);
    a.ultActiveTicks = 0;
    a.ult = 990;
    applyDamage(t.ctx, a.id, b, 45);
    expect(a.ult).toBe(1000);
  });
  it('is kept through death', () => {
    const { t, a, b } = duel();
    b.ult = 400;
    applyDamage(t.ctx, a.id, b, 999);
    t.step(RESPAWN_TICKS);
    expect(b.ult).toBeGreaterThanOrEqual(400);
  });
});
