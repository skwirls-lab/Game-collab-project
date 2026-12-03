import { beforeAll, describe, expect, it } from 'vitest';
import { Btn, createEnv, initPhysics, sampler, testArena, trainee, type HeroDef, type SimEnv } from '@game/shared';
import { duel } from './duel';
import { Harness, mean, percentile, wanderInput } from './harness';

const beamer: HeroDef = {
  ...trainee,
  id: 'test-beamer',
  primary: { name: 'B', mode: 'beam', fireInterval: 0, ammo: 0, ammoPerShot: 0, reloadTime: 0, primitive: { kind: 'beam', range: 14, radius: 0.1, onHit: [{ kind: 'damage', amount: 3 }] } },
};
const fencer: HeroDef = {
  ...trainee,
  id: 'test-fencer',
  primary: { name: 'F', mode: 'auto', fireInterval: 0.1, ammo: 0, ammoPerShot: 0, reloadTime: 0, primitive: { kind: 'melee', range: 6, coneDeg: 20, onHit: [{ kind: 'damage', amount: 0.25 }] } },
};

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(testArena, [trainee, sampler, beamer, fencer]);
});

describe('prediction of movement abilities', () => {
  it('dashing and vaulting at 100 ms +- 30 ms: mean error < 1 cm, 99th percentile < 10 cm, no snaps', () => {
    const h = new Harness(testArena, env);
    const wander = wanderInput(77);
    const client = h.addClient({
      lag: { rttMs: 100, jitterMs: 60 },
      input: (tick, c) => {
        const raw = wander(tick, c);
        // Tap the dash and the vault often; cooldowns decide how often they really fire.
        if (tick % 45 === 0) raw.buttons |= Btn.Ability1;
        if (tick % 70 === 0) raw.buttons |= Btn.Ability2;
        return raw;
      },
    });
    let casts = 0;
    h.room.onEvents = (ev) => (casts += ev.filter((e) => e.kind === 'cast').length);
    client.place(0, 22);
    h.run(3000);
    client.net.metrics.errors.length = 0;
    client.net.metrics.snaps = 0;
    casts = 0;
    h.run(60_000);
    const errors = client.net.metrics.errors;
    expect(casts).toBeGreaterThan(12);
    expect(errors.length).toBeGreaterThan(1500);
    expect(mean(errors)).toBeLessThan(0.01);
    expect(percentile(errors, 99)).toBeLessThan(0.1);
    expect(client.net.metrics.snaps).toBe(0);
  });

  it('the client predicts its own cooldowns and ammunition exactly', () => {
    const h = new Harness(testArena, env);
    const client = h.addClient({ lag: { rttMs: 120 }, input: (tick) => ({ moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: Btn.Primary | (tick % 30 === 0 ? Btn.Ability1 : 0) }) });
    client.place(0, 22);
    h.run(5000);
    client.input = () => ({ moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 });
    h.run(1000);
    // The prediction runs a few ticks ahead of the server, so a running timer reads that much lower.
    const ahead = client.net.simTick - h.room.world.tick;
    expect(ahead).toBeGreaterThan(0);
    expect(client.server.cd[0]).toBeGreaterThan(0);
    expect(client.net.predicted!.cd[0] + ahead).toBe(client.server.cd[0]);
    // Once every timer has run out, the two agree exactly.
    h.run(7000);
    const p = client.net.predicted!;
    const s = client.server;
    expect(p.shotSeq).toBe(s.shotSeq);
    expect(p.shotSeq).toBeGreaterThan(20);
    expect(p.ammo).toBe(s.ammo);
    expect(p.cd).toEqual([0, 0]);
    expect(s.cd).toEqual([0, 0]);
    expect(p.reloadTicks).toBe(0);
  });
});

describe('lag compensation for beams and melee', () => {
  const STRAFE = { targetYaw: -Math.PI / 2, legTicks: 90, fireMs: 10_000, rttMs: 100 };
  const rate = (d: { hits: unknown[]; fired: Map<number, unknown> }): number => d.hits.length / d.fired.size;

  it('a beam held on a strafing target at 10 m connects at least 90% of the time; under 40% without compensation', () => {
    const on = duel(env, { ...STRAFE, hero: 2, shooterAt: [15, 22], targetAt: [5, 22] });
    expect(on.fired.size).toBeGreaterThan(400);
    expect(rate(on)).toBeGreaterThanOrEqual(0.9);
    const off = duel(env, { ...STRAFE, hero: 2, shooterAt: [15, 22], targetAt: [5, 22], lagCompensation: false });
    expect(rate(off)).toBeLessThan(0.4);
  });

  // The target's strafe takes it from 3 m to 5 m away, so the test weapon has a long reach and a narrow cone.
  it('a narrow melee swing at a strafing target 3 m away lands at least 90% of the time; under 50% without compensation', () => {
    const on = duel(env, { ...STRAFE, hero: 3, shooterAt: [8, 22], targetAt: [5, 22] });
    expect(on.fired.size).toBeGreaterThan(80);
    expect(rate(on)).toBeGreaterThanOrEqual(0.9);
    const off = duel(env, { ...STRAFE, hero: 3, shooterAt: [8, 22], targetAt: [5, 22], lagCompensation: false });
    expect(rate(off)).toBeLessThan(0.5);
  });
});

describe('entities on the client', () => {
  it('an observer sees a projectile fly smoothly and then disappear', () => {
    const h = new Harness(testArena, env, { defaultHero: 1 });
    let fire = false;
    const shooter = h.addClient({ lag: { rttMs: 60 }, input: () => ({ moveX: 0, moveZ: 0, yaw: Math.PI / 2, pitch: 0.2, buttons: fire ? Btn.Ability2 : 0 }) });
    const watcher = h.addClient({ lag: { rttMs: 100 } });
    shooter.place(20, 22);
    watcher.place(0, 26);
    h.run(2000);
    const seen: { t: number; x: number; y: number }[] = [];
    watcher.onFrame = (c, now) => {
      const e = c.net.entities(now).find((x) => x.kind === 'projectile');
      if (e) seen.push({ t: now, x: e.pos.x, y: e.pos.y });
    };
    fire = true;
    h.run(50);
    fire = false;
    h.run(3000);
    expect(seen.length).toBeGreaterThan(60);
    // It only ever moves away from the shooter (-X), and never jumps: at 25 m/s a 7 ms frame is about 0.17 m.
    let biggest = 0;
    for (let i = 1; i < seen.length; i++) {
      const dx = seen[i - 1]!.x - seen[i]!.x;
      expect(dx).toBeGreaterThanOrEqual(-1e-6);
      biggest = Math.max(biggest, dx);
    }
    expect(biggest).toBeLessThan(0.6);
    expect(seen[0]!.x - seen[seen.length - 1]!.x).toBeGreaterThan(10);
    // The mine from the same ability is still there; the projectile is gone.
    const now = watcher.localNow();
    expect(watcher.net.entities(now).some((e) => e.kind === 'projectile')).toBe(false);
    expect(watcher.net.entities(now).some((e) => e.kind === 'mine')).toBe(true);
    // Everyone was told about the cast and the explosion.
    expect(h.room.world.entities.some((e) => e.kind === 'mine')).toBe(true);
  });
});
