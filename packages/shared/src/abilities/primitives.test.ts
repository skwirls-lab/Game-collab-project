import { beforeAll, describe, expect, it } from 'vitest';
import { secToTicks, TICK_RATE } from '../constants';
import { trainee } from '../heroes/trainee';
import type { AbilityDef, HeroDef, Primitive, WeaponDef } from '../heroes/types';
import { addStatus } from '../sim/combat';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { Btn, hasStatus, statusMag, type PlayerState } from '../sim/types';

beforeAll(() => initPhysics());

const ab = (primitives: Primitive[], extra: Partial<AbilityDef> = {}): AbilityDef => ({ name: 'Test', description: '', cooldown: 5, primitives, ...extra });
const hero = (o: Partial<HeroDef>): HeroDef => ({ ...trainee, id: 'test', ...o });
const weapon = (primitive: WeaponDef['primitive'], extra: Partial<WeaponDef> = {}): WeaponDef => ({ name: 'W', mode: 'auto', fireInterval: 0.5, ammo: 0, ammoPerShot: 0, reloadTime: 0, primitive, ...extra });
/** A world whose hero 1 is `h`; hero 0 is the plain trainee (200 health). */
const world = (h: HeroDef): TestWorld => new TestWorld([trainee, h]);
const dist = (a: PlayerState, b: { x: number; z: number }): number => Math.hypot(a.pos.x - b.x, a.pos.z - b.z);
// All scenes use the open strip of the test arena around z = 22.
const Z = 22;

describe('cooldowns, cast times and activation', () => {
  const h = hero({
    ability1: ab([{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'haste', mag: 0.5, duration: 1 }] }], { cooldown: 5 }),
    ability2: ab([{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'damageBoost', mag: 0.5, duration: 4 }] }], { cooldown: 8, castTime: 0.5, castSlow: 0.5 }),
  });

  it('an ability fires on the press, starts its cooldown and cannot fire again until it ends', () => {
    const t = world(h);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.tap(a, Btn.Ability1);
    expect(hasStatus(a, 'haste')).toBe(true);
    expect(a.cd[0]).toBe(secToTicks(5));
    expect(t.events('cast')).toHaveLength(1);
    t.step(secToTicks(5) - 2);
    t.tap(a, Btn.Ability1); // one tick too early
    expect(t.events('cast')).toHaveLength(1);
    expect(a.cd[0]).toBe(1);
    t.step(1);
    expect(a.cd[0]).toBe(0);
    t.tap(a, Btn.Ability1);
    expect(t.events('cast')).toHaveLength(2);
  });

  it('holding the button does not re-trigger', () => {
    const t = world({ ...h, ability1: { ...h.ability1, cooldown: 0.5 } });
    const a = t.add(0, 0, Z, { hero: 1 });
    t.input(a).buttons = Btn.Ability1;
    t.step(120);
    expect(t.events('cast')).toHaveLength(1);
  });

  it('a cast time delays the effect, slows the caster and blocks the weapon', () => {
    const t = world(h);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.tap(a, Btn.Ability2);
    expect(a.castSlot).toBe(1);
    expect(statusMag(a, 'castSlow')).toBe(0.5);
    expect(hasStatus(a, 'damageBoost')).toBe(false);
    t.input(a).buttons = Btn.Primary;
    t.step(secToTicks(0.5) - 1);
    expect(a.shotSeq).toBe(0);
    expect(t.events('cast')).toHaveLength(0);
    t.step(1);
    expect(hasStatus(a, 'damageBoost')).toBe(true);
    expect(t.events('cast')).toHaveLength(1);
    expect(a.castSlot).toBe(-1);
    t.step(2);
    expect(a.shotSeq).toBe(1);
  });

  it('a stun interrupts a cast; the cooldown is still spent', () => {
    const t = world(h);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.tap(a, Btn.Ability2);
    t.step(5);
    t.ctx.w.events.length = 0;
    addStatus(a, 'stun', 1, 30, 9);
    a.castSlot = -1; // what applyStatusEffect does for a stun
    a.castTicks = 0;
    t.step(60);
    expect(hasStatus(a, 'damageBoost')).toBe(false);
    expect(a.cd[1]).toBeGreaterThan(0);
  });
});

describe('statuses', () => {
  it('same-type statuses do not stack: the strongest applies and the duration refreshes', () => {
    const t = world(trainee);
    const a = t.add(0, 0, Z);
    addStatus(a, 'slow', 0.3, 60, 1);
    addStatus(a, 'slow', 0.5, 20, 2);
    expect(a.statuses).toHaveLength(1);
    expect(a.statuses[0]).toMatchObject({ mag: 0.5, ticks: 60, src: 2 });
    addStatus(a, 'slow', 0.2, 90, 3);
    expect(a.statuses[0]).toMatchObject({ mag: 0.5, ticks: 90, src: 2 });
    addStatus(a, 'haste', 0.25, 10, 1);
    expect(a.statuses).toHaveLength(2);
  });

  it('expire after their duration', () => {
    const t = world(trainee);
    const a = t.add(0, 0, Z);
    addStatus(a, 'haste', 0.25, 30, a.id);
    t.step(29);
    expect(hasStatus(a, 'haste')).toBe(true);
    t.step(1);
    expect(hasStatus(a, 'haste')).toBe(false);
  });

  it('slow and haste change move speed', () => {
    const run = (status: 'slow' | 'haste' | null): number => {
      const t = world(trainee);
      const a = t.add(0, -10, Z, { yaw: -Math.PI / 2 });
      if (status) addStatus(a, status, 0.5, 999, a.id);
      t.input(a).moveZ = 1;
      t.step(60);
      return Math.hypot(a.vel.x, a.vel.z);
    };
    expect(run(null)).toBeCloseTo(5.5, 5);
    expect(run('slow')).toBeCloseTo(2.75, 5);
    expect(run('haste')).toBeCloseTo(8.25, 5);
  });

  it('a stun stops movement, jumping, firing and abilities', () => {
    const t = world(trainee);
    const a = t.add(0, -10, Z, { yaw: -Math.PI / 2 });
    addStatus(a, 'stun', 1, 45, 9);
    const c = t.input(a);
    c.moveZ = 1;
    c.buttons = Btn.Primary | Btn.Jump | Btn.Ability1;
    t.step(45);
    expect(a.pos.x).toBeCloseTo(-10, 5);
    expect(a.pos.y).toBeLessThan(0.05);
    expect(a.shotSeq).toBe(0);
    expect(a.cd[0]).toBe(0);
    t.step(10);
    expect(a.shotSeq).toBeGreaterThan(0);
    expect(a.pos.x).toBeGreaterThan(-10);
  });

  it('regeneration heals over time and credits no more than the missing health', () => {
    const t = world(trainee);
    const a = t.add(0, 0, Z);
    a.health = 100;
    addStatus(a, 'regen', 50, secToTicks(3), a.id);
    t.step(secToTicks(1));
    expect(a.health).toBeCloseTo(150, 4);
    t.step(secToTicks(3));
    expect(a.health).toBe(200);
  });
});

describe('projectile', () => {
  const bolt: Primitive = { kind: 'projectile', speed: 30, gravity: 0, radius: 0.15, lifetime: 2, onHitEnemy: [{ kind: 'damage', amount: 45 }], onHitAlly: [{ kind: 'heal', amount: 50 }] };
  const h = hero({ primary: weapon(bolt as WeaponDef['primitive']) });

  it('flies at its speed, hits an enemy for its damage and is removed', () => {
    const t = world(h);
    const a = t.add(0, 0, Z, { hero: 1 });
    const b = t.add(1, -15, Z);
    t.aimAt(a, b);
    t.tap(a, Btn.Primary);
    expect(t.w.entities).toHaveLength(1);
    const e = t.w.entities[0]!;
    expect(Math.hypot(e.vel.x, e.vel.y, e.vel.z)).toBeCloseTo(30, 6);
    t.step(20);
    expect(b.health).toBe(200); // 15 m at 30 m/s takes half a second
    t.step(12);
    expect(b.health).toBe(155);
    expect(t.w.entities).toHaveLength(0);
    expect(t.events('explode')).toHaveLength(1);
  });

  it('expires at the end of its lifetime, and is stopped by the world', () => {
    const t = world(h);
    const a = t.add(0, -25, Z, { hero: 1 });
    t.aimAt(a, { x: 25, y: 6, z: Z }); // up and away: nothing within 60 m
    t.tap(a, Btn.Primary);
    t.step(60);
    expect(t.w.entities.length).toBeLessThanOrEqual(1);
    t.step(70);
    expect(t.w.entities).toHaveLength(0);

    const w2 = world(h);
    const c = w2.add(0, 0, 20, { hero: 1 });
    const d = w2.add(1, 0, 5); // behind the thin wall at z = 12
    w2.aimAt(c, d);
    w2.tap(c, Btn.Primary);
    w2.step(60);
    expect(d.health).toBe(200);
    expect(w2.w.entities).toHaveLength(0);
  });

  it('heals a wounded ally, flies past a healthy one, and never hits its owner', () => {
    const t = world(h);
    const a = t.add(0, 0, Z, { hero: 1 });
    const healthy = t.add(0, -5, Z);
    const hurt = t.add(0, -10, Z);
    hurt.health = 120;
    t.aimAt(a, hurt);
    t.tap(a, Btn.Primary);
    t.step(40);
    expect(healthy.health).toBe(200);
    expect(hurt.health).toBe(170);
    expect(a.health).toBe(200);
    expect(t.events('heal')[0]).toMatchObject({ healer: a.id, target: hurt.id, amount: 50 });
  });

  it('without ally effects it passes through allies', () => {
    const t = world(hero({ primary: weapon({ ...bolt, onHitAlly: undefined } as WeaponDef['primitive']) }));
    const a = t.add(0, 0, Z, { hero: 1 });
    const ally = t.add(0, -5, Z);
    ally.health = 100;
    const enemy = t.add(1, -10, Z);
    t.aimAt(a, enemy);
    t.tap(a, Btn.Primary);
    t.step(40);
    expect(ally.health).toBe(100);
    expect(enemy.health).toBe(155);
  });

  const frag: Primitive = {
    kind: 'projectile', speed: 18, gravity: 14, radius: 0.2, lifetime: 1.2, onHitEnemy: [], bounce: 0.4, explodeOnExpire: true, loftDeg: 8,
    splash: { radius: 4, effects: [{ kind: 'damage', amount: 90 }], selfMult: 0.5 },
  };
  const grenadier = hero({ ability1: ab([frag]) });

  it('splash damage falls from full at the centre to nothing at the edge', () => {
    const t = world(grenadier);
    const a = t.add(0, 0, Z, { hero: 1 });
    const direct = t.add(1, -8, Z);
    const near = t.add(1, -8, Z + 2);
    const edge = t.add(1, -8, Z - 5);
    t.aimAt(a, direct);
    t.tap(a, Btn.Ability1);
    t.step(80);
    expect(200 - direct.health).toBeGreaterThan(80);
    const nearLoss = 200 - near.health;
    expect(nearLoss).toBeGreaterThan(40);
    expect(nearLoss).toBeLessThan(70);
    expect(edge.health).toBe(200);
    expect(t.events('explode')).toHaveLength(1);
  });

  it('bounces off the ground, explodes when its fuse ends, and hurts its owner at the reduced rate', () => {
    const t = world(grenadier);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.aimAt(a, { x: 0, y: 0, z: Z + 0.05 }); // straight down at own feet
    t.tap(a, Btn.Ability1);
    t.step(10);
    expect(t.w.entities).toHaveLength(1); // it bounced instead of exploding on the floor
    t.step(secToTicks(1.2));
    expect(t.w.entities).toHaveLength(0);
    const loss = 200 - a.health;
    expect(loss).toBeGreaterThan(5);
    expect(loss).toBeLessThanOrEqual(45);
    expect(t.events('explode')).toHaveLength(1);
  });

  it('gravity bends the path', () => {
    const t = world(grenadier);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.aimAt(a, { x: -20, y: 1.6, z: Z });
    t.tap(a, Btn.Ability1);
    const e = t.w.entities[0]!;
    const vy0 = e.vel.y;
    expect(vy0).toBeGreaterThan(0); // lofted
    t.step(30);
    expect(e.vel.y).toBeCloseTo(vy0 - 14 * 0.5, 4);
  });
});

describe('melee', () => {
  const fists = hero({ primary: weapon({ kind: 'melee', range: 3, coneDeg: 60, onHit: [{ kind: 'damage', amount: 40 }] }) });

  it('hits every enemy in the cone within range, and nobody else', () => {
    const t = world(fists);
    const a = t.add(0, 0, Z, { hero: 1, yaw: Math.PI / 2 }); // facing -X
    const front = t.add(1, -2.5, Z);
    const alsoFront = t.add(1, -2.4, Z + 0.8);
    const tooFar = t.add(1, -4.2, Z);
    const beside = t.add(1, 0, Z + 2.5);
    const behind = t.add(1, 2.5, Z);
    const ally = t.add(0, -2, Z - 0.5);
    t.tap(a, Btn.Primary);
    expect(front.health).toBe(160);
    expect(alsoFront.health).toBe(160);
    expect(tooFar.health).toBe(200);
    expect(beside.health).toBe(200);
    expect(behind.health).toBe(200);
    expect(ally.health).toBe(200);
  });

  it('does not reach through walls', () => {
    const t = world(fists);
    const a = t.add(0, 0, 12.9, { hero: 1, yaw: 0 }); // facing -Z, the thin wall at z = 12 right ahead
    const b = t.add(1, 0, 11.1);
    t.tap(a, Btn.Primary);
    expect(b.health).toBe(200);
  });
});

describe('beam', () => {
  const beamer = hero({
    primary: weapon({ kind: 'beam', range: 14, radius: 0.15, onHit: [{ kind: 'damage', amount: 75 }] }, { mode: 'beam', ammo: 100, ammoPerShot: 20, reloadTime: 1.5 }),
  });

  it('deals its damage per second while held and drains ammo per second', () => {
    const t = world(beamer);
    const a = t.add(0, 0, Z, { hero: 1 });
    const b = t.add(1, -10, Z);
    t.aimAt(a, b);
    t.input(a).buttons = Btn.Primary;
    t.step(TICK_RATE);
    expect(200 - b.health).toBeCloseTo(75, 4);
    expect(a.ammo).toBeCloseTo(80, 4);
    // One merged hit event per tick, not one per ray test.
    expect(t.events('hit').length).toBeLessThanOrEqual(TICK_RATE);
  });

  it('stops at its range, runs dry, and reloads', () => {
    const t = world(beamer);
    const a = t.add(0, 0, Z, { hero: 1 });
    const b = t.add(1, -16, Z);
    t.aimAt(a, b);
    t.input(a).buttons = Btn.Primary;
    t.step(TICK_RATE * 5 + 2);
    expect(b.health).toBe(200);
    expect(a.ammo).toBeLessThan(0.5);
    expect(a.reloadTicks).toBeGreaterThan(0);
    t.input(a).buttons = 0;
    t.step(secToTicks(1.5));
    expect(a.ammo).toBe(100);
  });
});

describe('charged shot', () => {
  const sniper = hero({
    primary: weapon({ kind: 'hitscan', rays: 1, spreadDeg: 0, range: 100, critMult: 2, onHit: [{ kind: 'damage', amount: 120 }] }, { mode: 'charge', fireInterval: 0.5, ammo: 5, ammoPerShot: 1, reloadTime: 2, charge: { maxTime: 1, minMult: 1 / 6 } }),
  });
  const shoot = (holdTicks: number): number => {
    const t = world(sniper);
    const a = t.add(0, 0, Z, { hero: 1 });
    const b = t.add(1, -20, Z);
    t.aimAt(a, b);
    t.input(a).buttons = Btn.Primary;
    t.step(holdTicks);
    expect(b.health).toBe(200); // nothing happens until release
    t.input(a).buttons = 0;
    t.step(1);
    expect(a.ammo).toBe(4);
    return 200 - b.health;
  };

  it('scales from minimum to maximum damage with hold time', () => {
    expect(shoot(1)).toBeCloseTo(20 + 100 / 60, 4);
    expect(shoot(30)).toBeCloseTo(70, 4);
    expect(shoot(60)).toBeCloseTo(120, 4);
    expect(shoot(200)).toBeCloseTo(120, 4); // holding longer adds nothing
  });

  it('a fully charged head shot is critical', () => {
    const t = world(sniper);
    const a = t.add(0, 0, Z, { hero: 1 });
    const b = t.add(1, -20, Z);
    t.aimAt(a, b, 1.62);
    t.input(a).buttons = Btn.Primary;
    t.step(60);
    t.input(a).buttons = 0;
    t.step(1);
    expect(b.alive).toBe(false);
    expect(t.events('hit')[0]).toMatchObject({ crit: true, killed: true, amount: 200 });
  });
});

describe('dash and leap', () => {
  it('a dash covers its distance in its duration, in the movement direction', () => {
    const t = world(trainee); // Test Dash: 7 m in 0.2 s, movement direction
    const a = t.add(0, -10, 14, { yaw: -Math.PI / 2 }); // facing +X
    t.input(a).moveX = 1; // strafing right: +Z when facing +X
    t.step(30);
    const start = { ...a.pos };
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(0.2) - 1);
    const moved = { x: a.pos.x - start.x, z: a.pos.z - start.z };
    expect(Math.abs(moved.x)).toBeLessThan(0.05);
    expect(moved.z).toBeCloseTo(7, 1);
  });

  it('with no movement held, a dash goes where the hero faces', () => {
    const t = world(trainee);
    const a = t.add(0, -10, Z, { yaw: -Math.PI / 2 });
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(0.2) - 1);
    expect(a.pos.x - -10).toBeCloseTo(7, 1);
  });

  it('a dash is stopped by walls', () => {
    const t = world(trainee);
    const a = t.add(0, 0, 14, { yaw: 0 }); // facing the thin wall at z = 12
    t.tap(a, Btn.Ability1);
    t.step(20);
    expect(a.pos.z).toBeGreaterThan(12.4);
  });

  it('an upward leap reaches the height its launch speed implies', () => {
    const t = world(trainee); // Test Vault: 11 m/s
    const a = t.add(0, 0, Z);
    t.tap(a, Btn.Ability2);
    let top = 0;
    for (let i = 0; i < 120; i++) {
      t.step(1);
      top = Math.max(top, a.pos.y);
    }
    expect(top).toBeGreaterThan(2.8);
    expect(top).toBeLessThan(3.1); // v^2 / 2g = 3.025 m
    expect(a.grounded).toBe(true);
  });

  const pouncer = hero({ ability1: ab([{ kind: 'leap', mode: 'toPoint', maxRange: 14, flightTime: 0.7, landing: { radius: 3, effects: [{ kind: 'damage', amount: 50 }] } }], { cooldown: 7 }) });

  it('a targeted leap lands on the aimed ground point and damages enemies there', () => {
    const t = world(pouncer);
    const a = t.add(0, 0, Z, { hero: 1 });
    const near = t.add(1, -9, Z + 1);
    const far = t.add(1, -9, Z - 5);
    t.aimAt(a, { x: -10, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    expect(a.grounded).toBe(false);
    t.step(secToTicks(0.7) + 6);
    expect(a.grounded).toBe(true);
    expect(dist(a, { x: -10, z: Z })).toBeLessThan(0.6);
    expect(near.health).toBe(150);
    expect(far.health).toBe(200);
    expect(t.events('land')).toHaveLength(1);
  });

  it('a targeted leap is limited by its range', () => {
    const t = world(pouncer);
    const a = t.add(0, 20, Z, { hero: 1 });
    t.aimAt(a, { x: -20, y: 1.5, z: Z }); // nearly level: the ground point is far beyond range
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(0.7) + 10);
    expect(20 - a.pos.x).toBeGreaterThan(12);
    expect(20 - a.pos.x).toBeLessThan(14.6);
  });
});

describe('barriers', () => {
  const wallPrim: Primitive = { kind: 'barrier', shape: 'wall', width: 5, height: 3, health: 500, duration: 6, distance: 3 };
  const builder = hero({ ability1: ab([wallPrim], { cooldown: 10 }) });

  it('a wall stops enemy shots and takes their damage; allies shoot through it', () => {
    const t = world(builder);
    const owner = t.add(0, 0, Z, { hero: 1, yaw: Math.PI / 2 }); // facing -X
    const ally = t.add(0, 2, Z + 1);
    const enemy = t.add(1, -10, Z);
    t.tap(owner, Btn.Ability1);
    const wall = t.w.entities[0]!;
    expect(wall.kind).toBe('wall');
    expect(wall.pos.x).toBeCloseTo(-3, 5);
    expect(wall.hp).toBe(500);

    t.aimAt(enemy, owner);
    t.tap(enemy, Btn.Primary);
    expect(owner.health).toBe(200);
    expect(wall.hp).toBe(480);
    expect(t.events('barrierHit')).toHaveLength(1);

    t.aimAt(ally, enemy);
    t.tap(ally, Btn.Primary);
    expect(enemy.health).toBe(180);
    expect(wall.hp).toBe(480);
  });

  it('an enemy standing in front of the wall is still hit; shots around its edge pass', () => {
    const t = world(builder);
    const owner = t.add(0, 0, Z, { hero: 1, yaw: Math.PI / 2 });
    const inFront = t.add(0, -5, Z); // owner's ally beyond the wall, exposed to the enemy
    const enemy = t.add(1, -10, Z);
    const flanker = t.add(1, -1, Z + 8); // level with the gap behind the wall
    t.tap(owner, Btn.Ability1);
    t.aimAt(enemy, inFront);
    t.tap(enemy, Btn.Primary);
    expect(inFront.health).toBe(180);
    t.aimAt(flanker, owner);
    t.tap(flanker, Btn.Primary);
    expect(owner.health).toBe(180);
  });

  it('breaks when its health is gone, and otherwise expires after its duration', () => {
    const t = world(builder);
    const owner = t.add(0, 0, Z, { hero: 1, yaw: Math.PI / 2 });
    const enemy = t.add(1, -10, Z);
    t.tap(owner, Btn.Ability1);
    t.w.entities[0]!.hp = 30;
    t.aimAt(enemy, owner);
    t.input(enemy).buttons = Btn.Primary;
    t.step(8); // two shots: 20, then the last 10
    expect(t.w.entities).toHaveLength(0);
    expect(t.events('barrierHit').some((e) => e.broke)).toBe(true);
    t.step(8);
    expect(owner.health).toBeLessThan(200);

    const t2 = world(builder);
    const o2 = t2.add(0, 0, Z, { hero: 1 });
    t2.tap(o2, Btn.Ability1);
    t2.step(secToTicks(6) - 2);
    expect(t2.w.entities).toHaveLength(1);
    t2.step(2);
    expect(t2.w.entities).toHaveLength(0);
  });

  it('a wall stops enemy projectiles and placing a second one replaces the first', () => {
    const shooter = hero({ id: 'p', primary: weapon({ kind: 'projectile', speed: 30, gravity: 0, radius: 0.15, lifetime: 2, onHitEnemy: [{ kind: 'damage', amount: 45 }] }) });
    const t = new TestWorld([trainee, builder, shooter]);
    const owner = t.add(0, 0, Z, { hero: 1, yaw: Math.PI / 2 });
    const enemy = t.add(1, -10, Z, { hero: 2 });
    t.tap(owner, Btn.Ability1);
    t.aimAt(enemy, owner);
    t.tap(enemy, Btn.Primary);
    t.step(30);
    expect(owner.health).toBe(200);
    expect(t.w.entities.find((e) => e.kind === 'wall')!.hp).toBe(455);
    owner.cd[0] = 0;
    t.tap(owner, Btn.Ability1);
    expect(t.w.entities.filter((e) => e.kind === 'wall')).toHaveLength(1);
    expect(t.w.entities[0]!.hp).toBe(500);
  });

  const domer = hero({ ability1: ab([{ kind: 'barrier', shape: 'dome', radius: 6, health: 0, duration: 7, healInside: 30 }]) });

  it('a dome blocks enemy shots crossing its surface in either direction, and heals allies inside', () => {
    const t = world(domer);
    const owner = t.add(0, 0, Z, { hero: 1 });
    const allyIn = t.add(0, 2, Z);
    const allyOut = t.add(0, 12, Z);
    const enemyOut = t.add(1, -12, Z);
    const enemyIn = t.add(1, -3, Z + 2);
    allyIn.health = 100;
    allyOut.health = 100;
    t.tap(owner, Btn.Ability1);
    expect(t.w.entities[0]!.kind).toBe('dome');

    t.aimAt(enemyOut, owner);
    t.tap(enemyOut, Btn.Primary); // outside to inside: blocked
    expect(owner.health).toBe(200);
    t.aimAt(enemyIn, owner);
    t.tap(enemyIn, Btn.Primary); // inside to inside: nothing in the way
    expect(owner.health).toBeLessThan(181); // 20 damage, less one tick of the dome's own healing
    t.aimAt(enemyIn, allyOut);
    t.tap(enemyIn, Btn.Primary); // inside to outside: blocked
    expect(allyOut.health).toBe(100);
    t.aimAt(owner, enemyOut);
    t.tap(owner, Btn.Primary); // the owner's team shoots out freely
    expect(enemyOut.health).toBe(180);

    const before = allyIn.health;
    t.step(TICK_RATE);
    expect(allyIn.health - before).toBeCloseTo(30, 3);
    expect(allyOut.health).toBe(100);
    // Indestructible: still there.
    expect(t.w.entities).toHaveLength(1);
  });
});

describe('zone', () => {
  const healer = hero({ ability1: ab([{ kind: 'zone', radius: 8, duration: 6, placement: 'self', affects: 'allies', effects: [{ kind: 'heal', amount: 90 }] }]) });
  const hexer = hero({
    ability1: ab([{ kind: 'zone', radius: 5, duration: 6, placement: 'groundPoint', range: 20, affects: 'enemies', effects: [{ kind: 'status', status: 'slow', mag: 0.3, duration: 0 }, { kind: 'status', status: 'vulnerable', mag: 0.25, duration: 0 }] }]),
  });

  it('heals allies inside at its rate, nobody outside, and ends after its duration', () => {
    const t = world(healer);
    const a = t.add(0, 0, Z, { hero: 1 });
    const inside = t.add(0, 5, Z);
    const outside = t.add(0, 10, Z);
    const enemy = t.add(1, -3, Z);
    for (const p of [a, inside, outside, enemy]) p.health = 50;
    t.tap(a, Btn.Ability1);
    t.step(TICK_RATE);
    expect(inside.health).toBeCloseTo(50 + 90 + 1.5, 1);
    expect(a.health).toBeGreaterThan(130);
    expect(outside.health).toBe(50);
    expect(enemy.health).toBe(50);
    t.step(secToTicks(6));
    expect(t.w.entities).toHaveLength(0);
    // Healing others charges the ultimate; healing yourself does not.
    expect(a.ult).toBeGreaterThan(140);
  });

  it('an enemy-affecting zone at a ground point holds its statuses while inside, and they fade on leaving', () => {
    const t = world(hexer);
    const a = t.add(0, 0, Z, { hero: 1 });
    const victim = t.add(1, -12, Z);
    const ally = t.add(0, -12, Z + 1);
    t.aimAt(a, { x: -12, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    const zone = t.w.entities[0]!;
    expect(Math.hypot(zone.pos.x + 12, zone.pos.z - Z)).toBeLessThan(0.3);
    t.step(30);
    expect(statusMag(victim, 'slow')).toBe(0.3);
    expect(statusMag(victim, 'vulnerable')).toBe(0.25);
    expect(ally.statuses).toHaveLength(0);
    victim.pos = { x: -25, y: 0, z: Z };
    t.step(10);
    expect(victim.statuses).toHaveLength(0);
  });
});

describe('mine', () => {
  const trapper = hero({
    ability1: ab([{ kind: 'mine', range: 10, armTime: 0.5, triggerRadius: 2.5, lifetime: 20, maxActive: 1, effects: [{ kind: 'damage', amount: 40 }, { kind: 'status', status: 'slow', mag: 0.5, duration: 2.5 }] }], { cooldown: 1 }),
  });

  it('arms after a delay, then triggers on an enemy in range; allies are ignored', () => {
    const t = world(trapper);
    const a = t.add(0, 0, Z, { hero: 1 });
    const ally = t.add(0, -6, Z + 1);
    const enemy = t.add(1, -6, Z - 1);
    t.aimAt(a, { x: -6, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    expect(t.w.entities[0]!.kind).toBe('mine');
    t.step(secToTicks(0.5) - 3);
    expect(enemy.health).toBe(200);
    t.step(4);
    expect(enemy.health).toBe(160);
    expect(statusMag(enemy, 'slow')).toBe(0.5);
    expect(ally.health).toBe(200);
    expect(t.w.entities).toHaveLength(0);
    expect(t.events('explode')).toHaveLength(1);
  });

  it('only the allowed number stay active, and an untouched mine expires', () => {
    const t = world(trapper);
    const a = t.add(0, 0, Z, { hero: 1 });
    t.aimAt(a, { x: -6, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    const first = t.w.entities[0]!.id;
    t.step(secToTicks(1));
    t.aimAt(a, { x: 6, y: 0, z: Z });
    t.tap(a, Btn.Ability1);
    expect(t.w.entities).toHaveLength(1);
    expect(t.w.entities[0]!.id).not.toBe(first);
    expect(t.w.entities[0]!.pos.x).toBeGreaterThan(4);
    t.step(secToTicks(20) + 1);
    expect(t.w.entities).toHaveLength(0);
  });
});

describe('buffs', () => {
  it('selfBuff: statuses and other effects land on the caster', () => {
    const t = world(hero({ ability1: ab([{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'damageReduction', mag: 0.5, duration: 3 }, { kind: 'bonusHealth', amount: 40, duration: 3 }] }]) }));
    const a = t.add(0, 0, Z, { hero: 1 });
    t.tap(a, Btn.Ability1);
    expect(statusMag(a, 'damageReduction')).toBe(0.5);
    expect(a.bonusHealth).toBe(40);
    t.step(secToTicks(3));
    expect(a.statuses).toHaveLength(0);
    expect(a.bonusHealth).toBe(0);
  });

  const warder = hero({ ability1: ab([{ kind: 'allyBuff', range: 20, effects: [{ kind: 'bonusHealth', amount: 75, duration: 5 }] }], { cooldown: 1 }) });

  it('allyBuff: lands on the ally under the crosshair, otherwise on the caster', () => {
    const t = world(warder);
    const a = t.add(0, 0, Z, { hero: 1 });
    const ally = t.add(0, -12, Z);
    const farAlly = t.add(0, 25, Z);
    const enemy = t.add(1, 0, Z + 6);
    t.aimAt(a, ally);
    t.tap(a, Btn.Ability1);
    expect(ally.bonusHealth).toBe(75);
    expect(a.bonusHealth).toBe(0);
    t.step(secToTicks(1));
    t.aimAt(a, enemy);
    t.tap(a, Btn.Ability1);
    expect(enemy.bonusHealth).toBe(0);
    expect(a.bonusHealth).toBe(75);
    a.bonusHealth = 0;
    t.step(secToTicks(1));
    t.aimAt(a, farAlly); // beyond 20 m
    t.tap(a, Btn.Ability1);
    expect(farAlly.bonusHealth).toBe(0);
    expect(a.bonusHealth).toBe(75);
  });

  it('areaBuff on allies: everyone in the radius including the caster, nobody beyond', () => {
    const t = world(hero({
      ability1: ab([{ kind: 'areaBuff', radius: 7, affects: 'allies', includeSelf: true, effects: [{ kind: 'heal', amount: 70 }, { kind: 'status', status: 'damageBoost', mag: 0.3, duration: 8 }] }]),
    }));
    const a = t.add(0, 0, Z, { hero: 1 });
    const near = t.add(0, 5, Z);
    const far = t.add(0, 9, Z);
    const enemy = t.add(1, -3, Z);
    for (const p of [a, near, far, enemy]) p.health = 100;
    t.tap(a, Btn.Ability1);
    expect(a.health).toBe(170);
    expect(near.health).toBe(170);
    expect(far.health).toBe(100);
    expect(enemy.health).toBe(100);
    expect(statusMag(a, 'damageBoost')).toBe(0.3);
    expect(statusMag(near, 'damageBoost')).toBe(0.3);
    expect(statusMag(far, 'damageBoost')).toBe(0);
  });

  it('areaBuff on enemies: damage, knockback away from the caster and a stun', () => {
    const t = world(hero({
      ability1: ab([{ kind: 'areaBuff', radius: 7, affects: 'enemies', includeSelf: false, effects: [{ kind: 'damage', amount: 60 }, { kind: 'knockback', speed: 9, up: 5 }, { kind: 'status', status: 'stun', mag: 1, duration: 1.5 }] }]),
    }));
    const a = t.add(0, 0, Z, { hero: 1 });
    const enemy = t.add(1, -4, Z);
    const farEnemy = t.add(1, -9, Z);
    const ally = t.add(0, 3, Z);
    t.tap(a, Btn.Ability1);
    expect(enemy.health).toBe(140);
    expect(hasStatus(enemy, 'stun')).toBe(true);
    expect(farEnemy.health).toBe(200);
    expect(ally.health).toBe(200);
    expect(a.health).toBe(200);
    t.step(20);
    expect(enemy.pos.x).toBeLessThan(-5.5); // pushed away
    expect(enemy.pos.y).toBeGreaterThan(0.3);
  });
});

describe('piercing shots', () => {
  const lance = hero({
    ability1: ab([{ kind: 'hitscan', rays: 1, spreadDeg: 0, range: 60, radius: 0.6, pierce: true, critMult: 1, onHit: [{ kind: 'damage', amount: 250 }] }], { castTime: 1, castSlow: 0.5 }),
  });
  const builder = hero({ id: 'b', ability1: ab([{ kind: 'barrier', shape: 'wall', width: 5, height: 3, health: 500, duration: 6, distance: 3 }]) });

  it('pass through heroes and barriers but not the world, and are wide', () => {
    const t = new TestWorld([trainee, lance, builder]);
    const a = t.add(0, 10, Z, { hero: 1 });
    const first = t.add(1, 0, Z, { hero: 2, yaw: -Math.PI / 2 }); // facing the shooter
    const second = t.add(1, -8, Z + 0.8); // off the centre line but within the beam's width
    const third = t.add(1, -16, Z + 2);
    t.tap(first, Btn.Ability1);
    expect(t.w.entities).toHaveLength(1);
    t.aimAt(a, { x: -20, y: 1.0, z: Z });
    t.tap(a, Btn.Ability1);
    t.step(secToTicks(1) - 1);
    expect(first.alive).toBe(true);
    t.step(1);
    expect(first.alive).toBe(false);
    expect(second.alive).toBe(false);
    expect(third.health).toBe(200);
    expect(t.w.entities[0]!.hp).toBe(250);

    const t2 = new TestWorld([trainee, lance]);
    const c = t2.add(0, 0, 20, { hero: 1 });
    const d = t2.add(1, 0, 5); // behind the thin wall
    t2.aimAt(c, d);
    t2.tap(c, Btn.Ability1);
    t2.step(secToTicks(1));
    expect(d.health).toBe(200);
  });
});

describe('ultimate', () => {
  it('needs full charge, spends it all, lasts its active time and cannot be recast meanwhile', () => {
    const t = world(trainee); // Test Overdrive: cost 1000, 8 s of haste
    const a = t.add(0, 0, Z);
    a.ult = 999;
    t.tap(a, Btn.Ultimate);
    expect(t.events('cast')).toHaveLength(0);
    t.step(60); // passive charge fills the last point
    expect(a.ult).toBe(1000);
    t.tap(a, Btn.Ultimate);
    expect(t.events('cast')).toHaveLength(1);
    expect(t.events('cast')[0]).toMatchObject({ player: a.id, slot: 2 });
    expect(a.ult).toBe(0);
    expect(a.ultActiveTicks).toBe(secToTicks(8));
    expect(statusMag(a, 'haste')).toBe(0.25);
    t.step(secToTicks(8) - 1);
    expect(a.ult).toBe(0); // no gain while active
    t.step(61);
    expect(a.ult).toBeGreaterThan(4.9);
    expect(a.ult).toBeLessThan(5.2);
  });
});
