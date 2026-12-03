import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks } from '../constants';
import { trainee } from '../heroes/trainee';
import type { HeroDef } from '../heroes/types';
import { aimDir } from '../math/vec';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { Btn } from '../sim/types';
import { falloffMult, shotDir } from './targeting';

beforeAll(() => initPhysics());

const shotgun: HeroDef = {
  ...trainee,
  id: 'test-shotgun',
  primary: {
    name: 'Test Scatter',
    mode: 'auto',
    fireInterval: 1,
    ammo: 6,
    ammoPerShot: 1,
    reloadTime: 1.8,
    primitive: { kind: 'hitscan', rays: 8, spreadDeg: 6, range: 40, critMult: 1, falloff: { start: 8, end: 18, minMult: 0.3 }, onHit: [{ kind: 'damage', amount: 7 }] },
  },
};
const HEROES = [trainee, shotgun];

describe('hitscan primary', () => {
  it('hits what the crosshair is on, for the data-defined damage', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 10);
    const b = t.add(1, 0, -5);
    t.aimAt(a, b);
    t.tap(a, Btn.Primary);
    expect(b.health).toBe(180);
    expect(a.ammo).toBe(29);
    expect(a.shotSeq).toBe(1);
  });

  it('a head shot is critical', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 10);
    const b = t.add(1, 0, -5);
    t.aimAt(a, b, 1.62);
    t.tap(a, Btn.Primary);
    expect(b.health).toBe(160);
    expect(t.events('hit')[0]!.crit).toBe(true);
  });

  it('misses when aimed away, and the world blocks shots', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 20);
    const b = t.add(1, 0, 5); // the thin wall at z = 12 stands between them
    t.aimAt(a, b);
    t.tap(a, Btn.Primary);
    expect(b.health).toBe(200);
    const c = t.add(1, 10, 20);
    t.aimAt(a, { x: 10, y: 5, z: 20 });
    t.step(10);
    t.tap(a, Btn.Primary);
    expect(c.health).toBe(200);
  });

  it('the nearest enemy takes the shot; allies do not block', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 10);
    const ally = t.add(0, 0, 6);
    const near = t.add(1, 0, 0);
    const far = t.add(1, 0, -6);
    t.aimAt(a, far);
    t.tap(a, Btn.Primary);
    expect(ally.health).toBe(200);
    expect(near.health).toBe(180);
    expect(far.health).toBe(200);
  });

  it('fires at the weapon rate while held', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 10);
    t.input(a).buttons = Btn.Primary;
    t.step(60);
    expect(a.shotSeq).toBe(10); // 0.1 s interval
    expect(a.ammo).toBe(20);
  });

  it('reloads automatically when empty and on request, and cannot fire while reloading', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, 0, 10);
    a.ammo = 1;
    t.input(a).buttons = Btn.Primary;
    t.step(1);
    expect(a.ammo).toBe(0);
    expect(a.reloadTicks).toBe(secToTicks(1.5));
    t.step(secToTicks(1.5) - 1);
    expect(a.shotSeq).toBe(1);
    t.input(a).buttons = 0;
    t.step(1);
    expect(a.ammo).toBe(30);
    a.ammo = 12;
    t.tap(a, Btn.Reload);
    expect(a.reloadTicks).toBe(secToTicks(1.5));
    t.step(secToTicks(1.5));
    expect(a.ammo).toBe(30);
    // A full magazine does not reload.
    t.tap(a, Btn.Reload);
    expect(a.reloadTicks).toBe(0);
  });

  it('firing ends spawn protection', () => {
    const t = new TestWorld(HEROES);
    const a = t.add(0, -25, 0);
    a.statuses.push({ type: 'spawnProtection', mag: 1, ticks: 999, src: a.id });
    t.step(1);
    expect(a.statuses).toHaveLength(1);
    t.tap(a, Btn.Primary);
    expect(a.statuses).toHaveLength(0);
  });
});

describe('spread and falloff', () => {
  it('the pattern depends only on player, shot and ray: client and server agree', () => {
    for (let seq = 0; seq < 50; seq++) {
      for (let r = 0; r < 8; r++) {
        expect(shotDir(0.7, -0.2, 6, 3, seq, r)).toEqual(shotDir(0.7, -0.2, 6, 3, seq, r));
      }
    }
    expect(shotDir(0.7, -0.2, 6, 3, 1, 0)).not.toEqual(shotDir(0.7, -0.2, 6, 3, 2, 0));
    expect(shotDir(0.7, -0.2, 6, 3, 1, 0)).not.toEqual(shotDir(0.7, -0.2, 6, 4, 1, 0));
    expect(shotDir(0.7, -0.2, 6, 3, 1, 0)).not.toEqual(shotDir(0.7, -0.2, 6, 3, 1, 1));
  });

  it('every ray is a unit vector within the spread angle, and the cone gets filled', () => {
    const aim = aimDir(1.1, 0.3);
    let widest = 0;
    for (let seq = 0; seq < 400; seq++) {
      const d = shotDir(1.1, 0.3, 6, 1, seq, seq % 8);
      expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1, 12);
      const angle = (Math.acos(Math.min(1, d.x * aim.x + d.y * aim.y + d.z * aim.z)) * 180) / Math.PI;
      expect(angle).toBeLessThanOrEqual(6.01);
      widest = Math.max(widest, angle);
    }
    expect(widest).toBeGreaterThan(5);
    expect(shotDir(1.1, 0.3, 0, 1, 5, 0)).toEqual(aim);
  });

  it('falloff is full up to the start, minimum from the end, linear between', () => {
    const f = { start: 8, end: 18, minMult: 0.3 };
    expect(falloffMult(f, 3)).toBe(1);
    expect(falloffMult(f, 8)).toBe(1);
    expect(falloffMult(f, 13)).toBeCloseTo(0.65, 10);
    expect(falloffMult(f, 18)).toBe(0.3);
    expect(falloffMult(f, 30)).toBe(0.3);
    expect(falloffMult(undefined, 30)).toBe(1);
  });

  it('a scatter shot lands all pellets up close and loses damage with range', () => {
    const near = new TestWorld(HEROES);
    const a = near.add(0, 0, 3, { hero: 1 });
    const b = near.add(1, 0, 0);
    near.aimAt(a, b);
    near.tap(a, Btn.Primary);
    expect(b.health).toBe(200 - 56);
    expect(near.events('hit')).toHaveLength(1);

    const far = new TestWorld(HEROES);
    const c = far.add(0, 0, 25, { hero: 1 });
    const d = far.add(1, 0, 0);
    far.aimAt(c, d);
    far.tap(c, Btn.Primary);
    const lost = 200 - d.health;
    expect(lost).toBeLessThan(56 * 0.3 + 1e-9);
    // Whatever landed did 30% damage per pellet.
    expect((lost / (7 * 0.3)) % 1).toBeCloseTo(0, 6);
  });
});
