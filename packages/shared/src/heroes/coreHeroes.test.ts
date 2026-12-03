import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks, TICK_RATE } from '../constants';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { Btn, hasStatus, statusMag } from '../sim/types';
import { HEROES, PLAYABLE_HEROES, heroIndex } from './registry';

beforeAll(() => initPhysics());

const Z = 22;
const B = heroIndex('bulwark');
const S = heroIndex('skirmisher');
const M = heroIndex('mender');
const DUMMY = heroIndex('trainee'); // 200 health, normal hitbox

describe('roster', () => {
  it('ids are permanent and display names come from the fiction', () => {
    expect(PLAYABLE_HEROES.map((h) => h.id).slice(0, 3)).toEqual(['bulwark', 'skirmisher', 'mender']);
    expect(HEROES[B]!.display.name).toBe('Brakka Stonehull');
    expect(HEROES[S]!.display.name).toBe('Pip Quickwater');
    expect(HEROES[M]!.display.name).toBe('Odalys Wren');
    expect([HEROES[B]!.primary.name, HEROES[B]!.ability1.name, HEROES[B]!.ability2.name, HEROES[B]!.ultimate.name]).toEqual(['Rivet Cannon', 'Harbour Gate', 'Dig In', 'Safe Harbour']);
    expect([HEROES[S]!.primary.name, HEROES[S]!.ability1.name, HEROES[S]!.ability2.name, HEROES[S]!.ultimate.name]).toEqual(['Courier Carbine', 'Shortcut', 'Special Delivery', 'Rush Hour']);
    expect([HEROES[M]!.primary.name, HEROES[M]!.ability1.name, HEROES[M]!.ability2.name, HEROES[M]!.ultimate.name]).toEqual(['Lantern Bolt', 'Flare Up', 'Glass Coat', 'Guiding Light']);
  });
  it('every playable hero has a role, a description for each ability and sane stats', () => {
    for (const h of PLAYABLE_HEROES) {
      expect(['tank', 'damage', 'support']).toContain(h.role);
      for (const a of [h.ability1, h.ability2, h.ultimate]) expect(a.description.length).toBeGreaterThan(10);
      expect(h.stats.health).toBeGreaterThanOrEqual(200);
      expect(h.ultimate.chargeCost).toBeGreaterThan(1000);
    }
  });
});

describe('Bulwark (Brakka Stonehull)', () => {
  it('stats: 450 health, 5.0 m/s, tank hitbox, ultimate costs 1600', () => {
    const h = HEROES[B]!;
    expect(h.stats).toEqual({ health: 450, speed: 5.0, hitboxScale: 1.2 });
    expect(h.ultimate.chargeCost).toBe(1600);
    const t = new TestWorld();
    const a = t.add(0, -10, Z, { hero: B, yaw: -Math.PI / 2 });
    t.input(a).moveZ = 1;
    t.step(60);
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeCloseTo(5.0, 5);
  });

  it('Rivet Cannon: 8 pellets of 7, one shot a second, 6 shots, 1.8 s reload, 30% damage at 18 m', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: B });
    const near = t.add(1, -3, Z, { hero: DUMMY });
    t.aimAt(a, near);
    t.input(a).buttons = Btn.Primary;
    t.step(1);
    expect(200 - near.health).toBe(56);
    t.step(TICK_RATE - 1);
    expect(a.shotSeq).toBe(1);
    t.step(1);
    expect(a.shotSeq).toBe(2);
    t.step(TICK_RATE * 4);
    expect(a.shotSeq).toBe(6);
    expect(a.ammo).toBe(0);
    expect(a.reloadTicks).toBeGreaterThan(0);
    expect(a.reloadTicks).toBeLessThanOrEqual(secToTicks(1.8));

    const far = new TestWorld();
    const b = far.add(0, 12, Z, { hero: B });
    const target = far.add(1, -7, Z, { hero: B }); // 19 m away; a big target
    far.aimAt(b, target);
    far.input(b).buttons = Btn.Primary;
    far.step(TICK_RATE * 2 + 1); // three shots
    const lost = 450 - target.health;
    expect(lost).toBeGreaterThan(0);
    const pellets = lost / (7 * 0.3); // every pellet that landed did 30%
    expect(Math.abs(pellets - Math.round(pellets))).toBeLessThan(1e-6);
    expect(pellets).toBeLessThan(24); // and at this range some always miss
  });

  it('Harbour Gate: a 5 x 3 m wall 3 m ahead with 500 health for 6 s, on a 10 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: B, yaw: Math.PI / 2 });
    const enemy = t.add(1, -10, Z, { hero: DUMMY });
    t.tap(a, Btn.Ability1);
    const wall = t.w.entities[0]!;
    expect(wall).toMatchObject({ kind: 'wall', hp: 500, ttl: secToTicks(6) - 1 });
    expect(a.pos.x - wall.pos.x).toBeCloseTo(3, 5);
    expect(a.cd[0]).toBe(secToTicks(10));
    // 2.4 m off centre is covered; 2.6 m is not.
    t.aimAt(enemy, { x: -3, y: 1.4, z: Z + 2.4 });
    t.tap(enemy, Btn.Primary);
    expect(wall.hp).toBe(480);
    t.step(6);
    t.aimAt(enemy, { x: -3, y: 1.4, z: Z + 2.6 });
    t.tap(enemy, Btn.Primary);
    expect(wall.hp).toBe(480);
    t.step(secToTicks(6));
    expect(t.w.entities).toHaveLength(0);
  });

  it('Dig In: half damage for 3 s, on a 9 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: B });
    const enemy = t.add(1, -10, Z, { hero: DUMMY });
    t.tap(a, Btn.Ability2);
    expect(a.cd[1]).toBe(secToTicks(9));
    t.aimAt(enemy, a);
    t.tap(enemy, Btn.Primary);
    expect(450 - a.health).toBe(10);
    t.step(secToTicks(3));
    t.tap(enemy, Btn.Primary);
    expect(450 - a.health).toBe(30);
  });

  it('Safe Harbour: a 6 m dome for 7 s that blocks enemy shots and heals allies inside 30 per second', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: B });
    const ally = t.add(0, 3, Z, { hero: DUMMY });
    const enemy = t.add(1, -12, Z, { hero: DUMMY });
    ally.health = 50;
    a.ult = 1600;
    t.tap(a, Btn.Ultimate);
    const dome = t.w.entities[0]!;
    expect(dome.kind).toBe('dome');
    expect(a.ult).toBe(0);
    t.aimAt(enemy, a);
    t.input(enemy).buttons = Btn.Primary;
    t.step(TICK_RATE);
    expect(a.health).toBe(450);
    expect(ally.health).toBeGreaterThan(79);
    expect(ally.health).toBeLessThan(81);
    t.step(secToTicks(6) + 2);
    expect(t.w.entities).toHaveLength(0);
    t.step(20);
    expect(a.health).toBeLessThan(450); // the dome is gone; shots land again
  });
});

describe('Skirmisher (Pip Quickwater)', () => {
  it('stats: 200 health, 5.5 m/s, ultimate costs 2600', () => {
    const h = HEROES[S]!;
    expect(h.stats).toEqual({ health: 200, speed: 5.5, hitboxScale: 1 });
    expect(h.ultimate.chargeCost).toBe(2600);
  });

  it('Courier Carbine: 18 damage, double on the head, about 9 shots a second, 30 rounds, 1.5 s reload', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: S });
    const body = t.add(1, -6, Z, { hero: B }); // a wide target, so the small spread cannot miss
    t.aimAt(a, body);
    t.input(a).buttons = Btn.Primary;
    t.step(1);
    expect(450 - body.health).toBe(18);
    t.step(TICK_RATE * 2 - 1);
    expect(a.shotSeq).toBe(18); // 7 ticks a shot: 8.6 per second
    t.step(TICK_RATE * 2);
    expect(a.ammo).toBe(0);
    expect(a.shotSeq).toBe(30);
    expect(a.reloadTicks).toBeGreaterThan(0);

    const head = new TestWorld();
    const c = head.add(0, 0, Z, { hero: S });
    const d = head.add(1, -5, Z, { hero: B });
    head.aimAt(c, d, 1.62 * 1.2);
    head.tap(c, Btn.Primary);
    expect(450 - d.health).toBe(36);
  });

  it('Courier Carbine: full damage to 25 m, half from 45 m', () => {
    const at = (range: number): number => {
      const t = new TestWorld();
      const a = t.add(0, 27, Z + 5, { hero: S, y: 0 });
      const b = t.add(1, 27 - range, Z + 5, { hero: B });
      t.aimAt(a, b);
      t.tap(a, Btn.Primary);
      return 450 - b.health;
    };
    expect(at(20)).toBe(18);
    expect(at(35)).toBeGreaterThan(13.2); // measured to the body's surface, so a little under 35 m
    expect(at(35)).toBeLessThan(14);
    expect(at(50)).toBe(9);
  });

  it('Shortcut: 7 m in 0.2 s, on a 6 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 10, Z, { hero: S, yaw: Math.PI / 2 });
    t.input(a).moveZ = 1;
    t.step(30);
    const x0 = a.pos.x;
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(0.2) - 1);
    expect(x0 - a.pos.x).toBeCloseTo(7, 1);
    expect(a.cd[0]).toBe(secToTicks(6) - secToTicks(0.2) + 1);
  });

  it('Special Delivery: bursts on a hero for about 90 at the centre, nothing beyond 4 m, half to yourself; 10 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: S });
    const direct = t.add(1, -9, Z, { hero: DUMMY });
    const edge = t.add(1, -9, Z + 5.2, { hero: DUMMY });
    t.aimAt(a, direct);
    t.tap(a, Btn.Ability2);
    expect(a.cd[1]).toBe(secToTicks(10));
    t.step(secToTicks(1.2) + 2);
    expect(200 - direct.health).toBeGreaterThan(80);
    expect(200 - direct.health).toBeLessThanOrEqual(90);
    expect(edge.health).toBe(200);

    const self = new TestWorld();
    const b = self.add(0, 0, Z, { hero: S });
    self.aimAt(b, { x: 0, y: 0, z: Z + 0.05 });
    self.tap(b, Btn.Ability2);
    self.step(5);
    expect(self.w.entities).toHaveLength(1); // not yet: it goes off after 1.2 s
    self.step(secToTicks(1.2));
    expect(self.w.entities).toHaveLength(0);
    expect(200 - b.health).toBeGreaterThan(0);
    expect(200 - b.health).toBeLessThanOrEqual(45);
  });

  it('Rush Hour: 8 s of 1.4x fire rate, 1.25x speed and no ammunition use', () => {
    const t = new TestWorld();
    const a = t.add(0, -20, Z, { hero: S, yaw: -Math.PI / 2 });
    a.ult = 2600;
    t.tap(a, Btn.Ultimate);
    expect(a.ultActiveTicks).toBe(secToTicks(8));
    const c = t.input(a);
    c.moveZ = 1;
    c.buttons = Btn.Primary;
    t.step(TICK_RATE * 2);
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeCloseTo(5.5 * 1.25, 5);
    expect(a.ammo).toBe(30);
    expect(a.shotSeq).toBe(24); // 5 ticks a shot instead of 7
    t.step(secToTicks(6) + 2);
    expect(hasStatus(a, 'haste')).toBe(false);
    const before = a.ammo;
    t.step(30);
    expect(a.ammo).toBeLessThan(before);
  });
});

describe('Mender (Odalys Wren)', () => {
  it('stats: 200 health, 5.5 m/s, ultimate costs 2400', () => {
    const h = HEROES[M]!;
    expect(h.stats).toEqual({ health: 200, speed: 5.5, hitboxScale: 1 });
    expect(h.ultimate.chargeCost).toBe(2400);
  });

  it('Lantern Bolt: a 45 m/s bolt, 45 damage to an enemy or 35 healing to an ally, 2 a second, 12 rounds, 1.5 s reload', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: M });
    const enemy = t.add(1, -9, Z, { hero: DUMMY });
    t.aimAt(a, enemy);
    t.input(a).buttons = Btn.Primary;
    t.step(1);
    const bolt = t.w.entities[0]!;
    expect(Math.hypot(bolt.vel.x, bolt.vel.y, bolt.vel.z)).toBeCloseTo(45, 5);
    t.step(29);
    expect(enemy.health).toBe(155);
    expect(a.shotSeq).toBe(1);
    t.step(1);
    expect(a.shotSeq).toBe(2);
    t.step(TICK_RATE * 5 + 15);
    expect(a.shotSeq).toBe(12);
    expect(a.ammo).toBe(0);
    expect(a.reloadTicks).toBeGreaterThan(0);

    const heal = new TestWorld();
    const b = heal.add(0, 0, Z, { hero: M });
    const ally = heal.add(0, -9, Z, { hero: DUMMY });
    ally.health = 100;
    heal.aimAt(b, ally);
    heal.tap(b, Btn.Primary);
    heal.step(20);
    expect(ally.health).toBe(135);
    expect(b.ult).toBeGreaterThanOrEqual(35); // healing charges the ultimate
  });

  it('Flare Up: 70 healing to self and allies within 7 m, on a 10 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: M });
    const near = t.add(0, 6, Z, { hero: DUMMY });
    const far = t.add(0, 8.5, Z, { hero: DUMMY });
    for (const p of [a, near, far]) p.health = 100;
    t.tap(a, Btn.Ability1);
    expect(a.health).toBe(170);
    expect(near.health).toBe(170);
    expect(far.health).toBe(100);
    expect(a.cd[0]).toBe(secToTicks(10));
  });

  it('Glass Coat: 75 bonus health for 5 s on the ally under the crosshair within 20 m, else self; 9 s cooldown', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: M });
    const ally = t.add(0, -15, Z, { hero: DUMMY });
    t.aimAt(a, ally);
    t.tap(a, Btn.Ability2);
    expect(ally.bonusHealth).toBe(75);
    expect(a.bonusHealth).toBe(0);
    expect(a.cd[1]).toBe(secToTicks(9));
    t.step(secToTicks(5));
    expect(ally.bonusHealth).toBe(0);
    t.step(secToTicks(4));
    t.aimAt(a, { x: 0, y: 8, z: Z }); // looking at the sky
    t.tap(a, Btn.Ability2);
    expect(a.bonusHealth).toBe(75);
  });

  it('Guiding Light: an 8 m zone for 6 s healing allies 90 per second', () => {
    const t = new TestWorld();
    const a = t.add(0, 0, Z, { hero: M });
    const inside = t.add(0, 7, Z, { hero: B });
    const outside = t.add(0, 9, Z, { hero: B });
    inside.health = 100;
    outside.health = 100;
    a.ult = 2400;
    t.tap(a, Btn.Ultimate);
    expect(t.w.entities[0]).toMatchObject({ kind: 'zone', ttl: secToTicks(6) - 1 });
    t.step(TICK_RATE);
    expect(inside.health).toBeCloseTo(100 + 90 + 1.5, 0);
    expect(outside.health).toBe(100);
    t.step(secToTicks(5));
    expect(t.w.entities).toHaveLength(0);
    expect(inside.health).toBe(450);
    expect(statusMag(a, 'haste')).toBe(0);
  });
});
