import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks, TICK_RATE } from '../constants';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { Btn, hasStatus, statusMag } from '../sim/types';
import { HEROES, PLAYABLE_HEROES, heroIndex } from './registry';

beforeAll(() => initPhysics());

const Z = 22;
const R = heroIndex('ravager');
const L = heroIndex('longshot');
const H = heroIndex('hexer');
const B = heroIndex('bulwark');
const DUMMY = heroIndex('trainee'); // 200 health, normal hitbox

const names = (i: number): string[] => {
  const h = HEROES[i]!;
  return [h.primary.name, h.ability1.name, h.ability2.name, h.ultimate.name];
};

describe('roster of six', () => {
  it('the second trio is appended after the first, so no wire id moved', () => {
    expect(HEROES.map((h) => h.id)).toEqual(['trainee', 'sampler', 'bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer']);
    expect(PLAYABLE_HEROES.map((h) => h.id)).toEqual(['bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer']);
  });

  it('display names and ability names come from the fiction', () => {
    expect(HEROES[R]!.display.name).toBe('Korrin Maul');
    expect(HEROES[L]!.display.name).toBe('Sable Finch');
    expect(HEROES[H]!.display.name).toBe('Thistle Marrow');
    expect(names(R)).toEqual(['Breaker Fists', 'Cannonball', 'Catch Breath', 'Hull Breaker']);
    expect(names(L)).toEqual(['Longglass', 'Updraft', 'Snag Buoy', 'Horizon Line']);
    expect(names(H)).toEqual(['Shard Song', 'Hum', 'Discord', 'Crescendo']);
  });

  it('there are two heroes of each role', () => {
    for (const role of ['tank', 'damage', 'support']) expect(PLAYABLE_HEROES.filter((h) => h.role === role)).toHaveLength(2);
  });

  it('every hero has its own colours and its own look', () => {
    const primaries = PLAYABLE_HEROES.map((h) => h.display.look.primary.toLowerCase());
    expect(new Set(primaries).size).toBe(PLAYABLE_HEROES.length);
    const weapons = PLAYABLE_HEROES.map((h) => h.display.look.weapon);
    expect(new Set(weapons).size).toBe(PLAYABLE_HEROES.length);
    for (const h of PLAYABLE_HEROES) {
      const { primary, secondary, accent, skin } = h.display.look;
      for (const c of [primary, secondary, accent, skin]) expect(c).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(HEROES[R]!.display.look).toMatchObject({ primary: '#B3262E', secondary: '#E9DFC9' });
    expect(HEROES[L]!.display.look).toMatchObject({ primary: '#5B2A6E', accent: '#C9A24B' });
    expect(HEROES[H]!.display.look).toMatchObject({ primary: '#D63FA6', secondary: '#12494F' });
  });
});

describe('Ravager (Korrin Maul)', () => {
  it('stats: 500 health, 6 m/s, tank hitbox, ultimate costs 1700', () => {
    const h = HEROES[R]!;
    expect(h.role).toBe('tank');
    expect(h.stats).toEqual({ health: 500, speed: 6, hitboxScale: 1.2 });
    expect(h.ultimate.chargeCost).toBe(1700);
    const t = new TestWorld();
    const a = t.add(0, -10, Z, { hero: R, yaw: -Math.PI / 2 });
    t.input(a).moveZ = 1;
    t.step(60);
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeCloseTo(6, 5);
  });

  it('Breaker Fists: 45 damage, 2 swings a second, 3 m reach in a 60 degree cone, no ammunition', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: R, yaw: Math.PI / 2 }); // facing -X
    const front = t.add(1, -2.5, Z, { hero: DUMMY });
    const tooFar = t.add(1, -4.2, Z, { hero: DUMMY });
    const beside = t.add(1, 0, Z + 2.5, { hero: DUMMY });
    expect(a.ammo).toBe(0);
    t.input(a).buttons = Btn.Primary;
    t.step(1);
    expect(front.health).toBe(155);
    expect(tooFar.health).toBe(200);
    expect(beside.health).toBe(200);
    t.step(secToTicks(0.5) - 1);
    expect(a.shotSeq).toBe(1);
    t.step(1);
    expect(a.shotSeq).toBe(2);
    expect(front.health).toBe(110);
    t.step(TICK_RATE * 4);
    expect(a.shotSeq).toBe(10); // still swinging: nothing to reload
    expect(a.reloadTicks).toBe(0);
  });

  it('Cannonball: leaps to a ground point within 14 m and deals 50 within 3 m of the landing; 7 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: R });
    const near = t.add(1, -9, Z + 1, { hero: DUMMY });
    const far = t.add(1, -9, Z - 5, { hero: DUMMY });
    t.aimAt(a, { x: -10, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    expect(a.cd[0]).toBe(secToTicks(7));
    expect(a.grounded).toBe(false);
    expect(near.health).toBe(200); // nothing until he lands
    t.step(secToTicks(0.7) + 6);
    expect(a.grounded).toBe(true);
    expect(Math.hypot(a.pos.x + 10, a.pos.z - Z)).toBeLessThan(0.6);
    expect(near.health).toBe(150);
    expect(far.health).toBe(200);

    const long = new TestWorld();
    const b = long.add(0, 20, Z, { hero: R });
    long.aimAt(b, { x: -20, y: 1.5, z: Z }); // nearly level: the ground point is far beyond range
    long.tap(b, Btn.Ability1);
    long.step(secToTicks(0.7) + 10);
    expect(20 - b.pos.x).toBeGreaterThan(12);
    expect(20 - b.pos.x).toBeLessThan(14.6);
  });

  it('Catch Breath: heals himself 150 over 3 s, on an 8 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: R });
    a.health = 100;
    t.tap(a, Btn.Ability2);
    expect(a.cd[1]).toBe(secToTicks(8));
    t.step(secToTicks(1) - 1);
    expect(a.health).toBeCloseTo(150, 4);
    t.step(secToTicks(2));
    // The tick of the cast is spent casting, so the last sixtieth of a second's healing is not given.
    expect(a.health).toBeGreaterThan(250 - 50 / TICK_RATE - 1e-6);
    expect(a.health).toBeLessThan(250 + 1e-6);
    const after = a.health;
    t.step(TICK_RATE);
    expect(a.health).toBe(after); // and no more
    expect(hasStatus(a, 'regen')).toBe(false);
  });

  it('Hull Breaker: 60 damage, knockback and a 1.5 s stun to enemies within 7 m', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: R });
    const enemy = t.add(1, -4, Z, { hero: DUMMY });
    const farEnemy = t.add(1, -9, Z, { hero: DUMMY });
    const ally = t.add(0, 3, Z, { hero: DUMMY });
    a.ult = 1699;
    t.tap(a, Btn.Ultimate);
    expect(enemy.health).toBe(200); // not charged yet
    t.step(1);
    a.ult = 1700;
    t.tap(a, Btn.Ultimate);
    expect(a.ult).toBe(0); // spent in full, and the slam's own damage does not count toward the next
    expect(a.ultActiveTicks).toBe(secToTicks(1.5));
    expect(enemy.health).toBe(140);
    expect(hasStatus(enemy, 'stun')).toBe(true);
    expect(farEnemy.health).toBe(200);
    expect(ally.health).toBe(200);
    expect(a.health).toBe(500);
    t.step(20);
    expect(enemy.pos.x).toBeLessThan(-5.5); // thrown back
    expect(hasStatus(enemy, 'stun')).toBe(true);
    t.step(secToTicks(1.5) - 20);
    expect(hasStatus(enemy, 'stun')).toBe(false);
  });
});

describe('Longshot (Sable Finch)', () => {
  it('stats: 200 health, 5.5 m/s, ultimate costs 2200', () => {
    const h = HEROES[L]!;
    expect(h.role).toBe('damage');
    expect(h.stats).toEqual({ health: 200, speed: 5.5, hitboxScale: 1 });
    expect(h.ultimate.chargeCost).toBe(2200);
  });

  const shoot = (holdTicks: number, height?: number): number => {
    const t = new TestWorld();
    const a = t.add(0, 15, Z, { hero: L });
    const b = t.add(1, -15, Z, { hero: B }); // 450 health: survives a head shot
    t.aimAt(a, b, height);
    t.input(a).buttons = Btn.Primary;
    t.step(holdTicks);
    expect(b.health).toBe(450); // nothing happens until release
    t.input(a).buttons = 0;
    t.step(1);
    expect(a.ammo).toBe(4);
    return 450 - b.health;
  };

  it('Longglass: a hold of up to 0.7 s charges the shot from 20 to 120 damage, with no loss over distance', () => {
    expect(shoot(1)).toBeCloseTo(20 + 100 / 42, 4);
    expect(shoot(21)).toBeCloseTo(70, 4);
    expect(shoot(41)).toBeLessThan(118);
    expect(shoot(42)).toBeCloseTo(120, 4);
    expect(shoot(200)).toBeCloseTo(120, 4); // holding longer adds nothing
  });

  it('Longglass: double damage on the head; 5 rounds and a 2 s reload', () => {
    expect(shoot(42, 1.62 * 1.2)).toBeCloseTo(240, 4);

    const t = new TestWorld();
    const a = t.add(0, 15, Z, { hero: L });
    expect(a.ammo).toBe(5);
    for (let i = 0; i < 5; i++) {
      t.input(a).buttons = Btn.Primary;
      t.step(5);
      t.input(a).buttons = 0;
      t.step(secToTicks(0.4) + 1);
    }
    expect(a.shotSeq).toBe(5);
    expect(a.ammo).toBe(0);
    expect(a.reloadTicks).toBeGreaterThan(0);
    expect(a.reloadTicks).toBeLessThanOrEqual(secToTicks(2));
    t.step(secToTicks(2));
    expect(a.ammo).toBe(5);
  });

  it('Updraft: an upward launch of 11 m/s, on an 8 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: L });
    t.tap(a, Btn.Ability1);
    expect(a.cd[0]).toBe(secToTicks(8));
    let top = 0;
    for (let i = 0; i < 120; i++) {
      t.step(1);
      top = Math.max(top, a.pos.y);
    }
    expect(top).toBeGreaterThan(2.8);
    expect(top).toBeLessThan(3.1); // v^2 / 2g = 3.025 m
    expect(a.grounded).toBe(true);
  });

  it('Snag Buoy: arms in 0.5 s, triggers within 2.5 m for 40 damage and a 50% slow for 2.5 s; one at a time, 20 s life, 12 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: L });
    const ally = t.add(0, -6, Z + 1, { hero: DUMMY });
    const enemy = t.add(1, -6, Z - 1, { hero: DUMMY });
    t.aimAt(a, { x: -6, y: 0, z: Z });
    t.tap(a, Btn.Ability2);
    expect(a.cd[1]).toBe(secToTicks(12));
    expect(t.w.entities[0]!.kind).toBe('mine');
    t.step(secToTicks(0.5) - 3);
    expect(enemy.health).toBe(200);
    let waited = 0;
    while (enemy.health === 200 && waited++ < 4) t.step(1);
    expect(enemy.health).toBe(160);
    expect(statusMag(enemy, 'slow')).toBe(0.5);
    expect(ally.health).toBe(200);
    expect(t.w.entities).toHaveLength(0);
    t.step(secToTicks(2.5) - 1);
    expect(hasStatus(enemy, 'slow')).toBe(true);
    t.step(1);
    expect(hasStatus(enemy, 'slow')).toBe(false);

    // A second buoy replaces the first, and an untouched one is gone after 20 s.
    const two = new TestWorld();
    const b = two.add(0, 0, Z, { hero: L });
    two.aimAt(b, { x: -6, y: 0, z: Z });
    two.tap(b, Btn.Ability2);
    const first = two.w.entities[0]!.id;
    two.step(secToTicks(12));
    two.aimAt(b, { x: 6, y: 0, z: Z });
    two.tap(b, Btn.Ability2);
    expect(two.w.entities).toHaveLength(1);
    expect(two.w.entities[0]!.id).not.toBe(first);
    two.step(secToTicks(20) - 2);
    expect(two.w.entities).toHaveLength(1);
    two.step(3);
    expect(two.w.entities).toHaveLength(0);
  });

  it('Horizon Line: a 1 s wind-up at half speed, then 250 damage through heroes and barriers along a 0.6 m wide, 60 m line', () => {
    const t = new TestWorld();
    const a = t.add(0, 10, Z, { hero: L, yaw: Math.PI / 2 });
    const first = t.add(1, 0, Z, { hero: B, yaw: -Math.PI / 2 }); // facing the shooter
    const second = t.add(1, -8, Z + 0.8, { hero: DUMMY }); // off the centre line but within the lance's width
    const third = t.add(1, -16, Z + 2, { hero: DUMMY });
    t.tap(first, Btn.Ability1); // Harbour Gate between them
    const wall = t.w.entities[0]!;
    expect(wall.hp).toBe(500);
    a.ult = 2200;
    t.aimAt(a, { x: -20, y: 1.0, z: Z });
    t.tap(a, Btn.Ultimate);
    expect(a.ult).toBe(0);
    expect(statusMag(a, 'castSlow')).toBe(0.5);
    t.input(a).moveZ = 1;
    t.step(secToTicks(1) - 1);
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeCloseTo(5.5 * 0.5, 5);
    expect(first.health).toBe(450);
    t.input(a).moveZ = 0;
    t.step(1);
    expect(450 - first.health).toBe(250);
    expect(second.alive).toBe(false);
    expect(third.health).toBe(200);
    expect(wall.hp).toBe(250);

    // The world still stops it.
    const t2 = new TestWorld();
    const c = t2.add(0, 0, 20, { hero: L });
    const d = t2.add(1, 0, 5, { hero: DUMMY }); // behind the thin wall
    c.ult = 2200;
    t2.aimAt(c, d);
    t2.tap(c, Btn.Ultimate);
    t2.step(secToTicks(1));
    expect(d.health).toBe(200);
  });
});

describe('Hexer (Thistle Marrow)', () => {
  it('stats: 200 health, 5.5 m/s, ultimate costs 2600', () => {
    const h = HEROES[H]!;
    expect(h.role).toBe('support');
    expect(h.stats).toEqual({ health: 200, speed: 5.5, hitboxScale: 1 });
    expect(h.ultimate.chargeCost).toBe(2600);
  });

  it('Shard Song: a 16 m beam dealing 90 a second, 100 charge draining 20 a second, 1.5 s reload', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: H });
    const b = t.add(1, -10, Z, { hero: DUMMY });
    t.aimAt(a, b);
    t.input(a).buttons = Btn.Primary;
    t.step(TICK_RATE);
    expect(200 - b.health).toBeCloseTo(90, 4);
    expect(a.ammo).toBeCloseTo(80, 4);

    const far = new TestWorld();
    const c = far.add(0, 0, Z, { hero: H });
    const d = far.add(1, -18, Z, { hero: DUMMY });
    far.aimAt(c, d);
    far.input(c).buttons = Btn.Primary;
    far.step(TICK_RATE * 5 + 2);
    expect(d.health).toBe(200); // out of reach
    expect(c.ammo).toBeLessThan(0.5);
    expect(c.reloadTicks).toBeGreaterThan(0);
    far.input(c).buttons = 0;
    far.step(secToTicks(1.5));
    expect(c.ammo).toBe(100);
  });

  it('Hum: 55 healing a second for 5 s on the ally under the crosshair within 20 m, else self; 8 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: H });
    const ally = t.add(0, -15, Z, { hero: B });
    ally.health = 100;
    a.health = 20;
    t.aimAt(a, ally);
    t.tap(a, Btn.Ability1);
    expect(a.cd[0]).toBe(secToTicks(8));
    t.step(secToTicks(1) - 1);
    expect(ally.health).toBeCloseTo(155, 4);
    t.step(secToTicks(5));
    // 275 in all, less at most one tick's worth (the tick it was cast on).
    expect(ally.health).toBeGreaterThan(375 - 55 / TICK_RATE - 1e-6);
    expect(ally.health).toBeLessThan(375 + 1e-6);
    expect(hasStatus(ally, 'regen')).toBe(false);
    expect(a.health).toBe(20);
    expect(a.ult).toBeGreaterThan(274); // healing an ally charges the ultimate
    t.step(secToTicks(3));
    t.aimAt(a, { x: 0, y: 8, z: Z }); // looking at the sky
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(2) - 1);
    expect(a.health).toBeCloseTo(130, 4);
    t.step(secToTicks(3));
    expect(a.health).toBe(200); // the rest of the note fills her up
  });

  it('Discord: a 5 m zone at a ground point within 20 m for 6 s; enemies inside are slowed 30% and take 35% more damage; 10 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: H });
    const victim = t.add(1, -12, Z, { hero: DUMMY });
    const edge = t.add(1, -12, Z + 5.5, { hero: DUMMY });
    const ally = t.add(0, -12, Z + 1, { hero: DUMMY });
    const shooter = t.add(0, -12, Z - 6, { hero: DUMMY }); // Test Rifle: 20 a shot
    t.aimAt(a, { x: -12, y: 0, z: Z });
    t.tap(a, Btn.Ability2);
    expect(a.cd[1]).toBe(secToTicks(10));
    const zone = t.w.entities[0]!;
    expect(zone).toMatchObject({ kind: 'zone', ttl: secToTicks(6) - 1 });
    expect(Math.hypot(zone.pos.x + 12, zone.pos.z - Z)).toBeLessThan(0.3);
    t.step(30);
    expect(statusMag(victim, 'slow')).toBe(0.3);
    expect(statusMag(victim, 'vulnerable')).toBe(0.35);
    expect(edge.statuses).toHaveLength(0);
    expect(ally.statuses).toHaveLength(0);
    t.aimAt(shooter, victim);
    t.tap(shooter, Btn.Primary);
    expect(200 - victim.health).toBeCloseTo(27, 5);
    t.input(victim).moveX = 1;
    t.step(1);
    expect(Math.hypot(victim.vel.x, victim.vel.z)).toBeLessThanOrEqual(5.5 * 0.7 + 1e-6);
    t.input(victim).moveX = 0;
    t.step(secToTicks(6));
    expect(t.w.entities).toHaveLength(0);
    expect(victim.statuses).toHaveLength(0);

    // Out of range: it is placed at 20 m.
    const far = new TestWorld();
    const b = far.add(0, 27, Z, { hero: H });
    far.aimAt(b, { x: -20, y: 1.4, z: Z });
    far.tap(b, Btn.Ability2);
    expect(27 - far.w.entities[0]!.pos.x).toBeGreaterThan(19);
    expect(27 - far.w.entities[0]!.pos.x).toBeLessThan(20.1);
  });

  it('Crescendo: allies within 10 m and herself gain 30% damage and 25% speed for 8 s', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: H });
    const near = t.add(0, 8, Z, { hero: DUMMY });
    const far = t.add(0, 12, Z, { hero: DUMMY });
    const enemy = t.add(1, -8, Z, { hero: B });
    a.ult = 2600;
    t.tap(a, Btn.Ultimate);
    expect(a.ult).toBe(0);
    expect(a.ultActiveTicks).toBe(secToTicks(8));
    for (const p of [a, near]) {
      expect(statusMag(p, 'damageBoost')).toBe(0.3);
      expect(statusMag(p, 'haste')).toBe(0.25);
    }
    expect(far.statuses).toHaveLength(0);
    expect(enemy.statuses).toHaveLength(0);
    t.aimAt(near, enemy);
    t.tap(near, Btn.Primary);
    expect(450 - enemy.health).toBeCloseTo(26, 5);
    t.input(near).moveZ = 1;
    t.step(TICK_RATE);
    expect(Math.hypot(near.vel.x, near.vel.z)).toBeCloseTo(5.5 * 1.25, 5);
    t.input(near).moveZ = 0;
    t.step(secToTicks(7));
    expect(hasStatus(near, 'damageBoost')).toBe(false);
    expect(hasStatus(a, 'haste')).toBe(false);
  });
});
