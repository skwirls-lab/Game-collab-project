import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks } from '../constants';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { Btn, statusMag } from '../sim/types';
import { HEROES, PLAYABLE_HEROES, heroIndex } from './registry';
import { sampler } from './sampler';
import { trainee } from './trainee';
import type { PrimitiveKind } from './types';

beforeAll(() => initPhysics());

const Z = 22;
const ALL_KINDS: PrimitiveKind[] = ['hitscan', 'projectile', 'melee', 'beam', 'dash', 'leap', 'barrier', 'zone', 'mine', 'selfBuff', 'allyBuff', 'areaBuff'];

describe('a hero is data only (criterion D7)', () => {
  it('the fixture uses one primitive of every kind', () => {
    const used = new Set<PrimitiveKind>([sampler.primary.primitive.kind]);
    for (const a of [sampler.ability1, sampler.ability2, sampler.ultimate]) for (const p of a.primitives) used.add(p.kind);
    expect([...used].sort()).toEqual([...ALL_KINDS].sort());
  });

  it('runs from its definition alone, with no registry entry', () => {
    // The engine is handed the definition directly; nothing else in the codebase is involved.
    const t = new TestWorld([sampler, trainee]);
    const a = t.add(0, 0, Z, { hero: 0 });
    const enemy = t.add(1, -3, Z, { hero: 1 });
    const ally = t.add(0, 4, Z, { hero: 1 });
    expect(a.health).toBe(250);

    // Primary: beam.
    t.aimAt(a, enemy);
    t.input(a).buttons = Btn.Primary;
    t.step(30);
    t.input(a).buttons = 0;
    expect(200 - enemy.health).toBeCloseTo(30, 3);

    // Ability 1: dash + melee + selfBuff.
    const x0 = a.pos.x;
    t.tap(a, Btn.Ability1);
    expect(enemy.health).toBeCloseTo(140, 3);
    expect(statusMag(a, 'damageReduction')).toBe(0.4);
    t.step(secToTicks(0.2));
    expect(x0 - a.pos.x).toBeGreaterThan(3);

    // Ability 2: hitscan + projectile + mine.
    a.pos = { x: 6, y: 0, z: Z };
    t.step(1);
    t.aimAt(a, enemy);
    t.tap(a, Btn.Ability2);
    expect(enemy.health).toBeLessThan(140); // the hitscan part landed at once
    expect(t.w.entities.map((e) => e.kind).sort()).toEqual(['mine', 'projectile']);
    const afterScan = enemy.health;
    t.step(60);
    expect(enemy.health).toBeLessThan(afterScan); // the bolt, and the trap it was standing near

    // Ultimate: leap + barrier + zone + areaBuff + allyBuff, after a short cast.
    t.drain();
    a.ult = sampler.ultimate.chargeCost;
    ally.health = 100;
    ally.pos = { x: 9, y: 0, z: Z };
    t.aimAt(a, ally);
    t.tap(a, Btn.Ultimate);
    t.step(secToTicks(0.25));
    expect(t.events('cast')).toHaveLength(1);
    expect(a.grounded).toBe(false);
    expect(t.w.entities.some((e) => e.kind === 'wall')).toBe(true);
    expect(t.w.entities.some((e) => e.kind === 'zone')).toBe(true);
    expect(statusMag(a, 'haste')).toBe(0.2);
    expect(statusMag(ally, 'haste')).toBe(0.2);
    expect(ally.bonusHealth).toBe(50);
    t.step(90);
    expect(t.events('land')).toHaveLength(1);
    expect(ally.health).toBeGreaterThan(100);
  });

  it('registering it is one line, and test heroes are never offered to players', () => {
    expect(HEROES[heroIndex('sampler')]).toBe(sampler);
    expect(PLAYABLE_HEROES.some((h) => h.id === 'sampler' || h.id === 'trainee')).toBe(false);
  });
});
