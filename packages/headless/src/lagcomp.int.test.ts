import { beforeAll, describe, expect, it } from 'vitest';
import {
  Btn, LAGCOMP_MAX_REWIND_TICKS, TICK_MS, createEnv, initPhysics, testArena, trainee,
  type HeroDef, type SimEnv,
} from '@game/shared';
import { Harness, type SimClient } from './harness';

/** A weapon that barely scratches, so a target survives a long burst and every shot can be counted. */
const pea: HeroDef = {
  ...trainee,
  id: 'test-pea',
  primary: {
    name: 'Pea Rifle',
    mode: 'auto',
    fireInterval: 0.1,
    ammo: 0,
    ammoPerShot: 0,
    reloadTime: 0,
    primitive: { kind: 'hitscan', rays: 1, spreadDeg: 0, range: 100, critMult: 2, onHit: [{ kind: 'damage', amount: 0.25 }] },
  },
};

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(testArena, [trainee, pea]);
});

interface Duel {
  h: Harness;
  shooter: SimClient;
  target: SimClient;
  /** Shots by tick fired, as the shooter's own client saw them. */
  fired: Map<number, { seenX: number; seenZ: number; trueX: number }>;
  hits: { tick: number; crit: boolean }[];
}

interface DuelOpts {
  rttMs: number;
  lagCompensation?: boolean;
  shooterAt: [number, number];
  targetAt: [number, number];
  targetYaw: number;
  /** Ticks per strafe leg. */
  legTicks: number;
  aimHeight?: number;
  /** Aim where the target will really be on the server when the shot is processed, ignoring what is drawn (an aimbot). */
  prescient?: boolean;
  fireMs: number;
}

const duel = (o: DuelOpts): Duel => {
  const h = new Harness(testArena, env, { lagCompensation: o.lagCompensation ?? true, defaultHero: 1 });
  const fired: Duel['fired'] = new Map();
  const hits: Duel['hits'] = [];
  let firing = false;
  const aimHeight = o.aimHeight ?? 1.0;
  /** The target's true position when an input sampled now will be processed by the server. */
  const truthAhead = (): { x: number; y: number; z: number } => {
    const t = h.room.world.players.find((p) => p.id === 1)!;
    const ahead = o.rttMs / 2000 + 3 / 60;
    return { x: t.pos.x + t.vel.x * ahead, y: t.pos.y, z: t.pos.z + t.vel.z * ahead };
  };

  const shooter = h.addClient({
    lag: { rttMs: o.rttMs },
    input: (_tick, c) => {
      const seen = c.remote(1);
      const at = o.prescient ? truthAhead() : seen?.pos;
      if (!at) return { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
      const aim = c.aimAngles({ x: at.x, y: at.y + aimHeight, z: at.z });
      return { moveX: 0, moveZ: 0, ...aim, buttons: firing ? Btn.Primary : 0 };
    },
  });
  const target = h.addClient({
    lag: { rttMs: 40 },
    input: (tick) => ({ moveX: Math.floor((tick + o.legTicks / 2) / o.legTicks) % 2 === 0 ? 1 : -1, moveZ: 0, yaw: o.targetYaw, pitch: 0, buttons: 0 }),
  });
  shooter.net.onIntent = (it) => {
    if (it.kind !== 'primary') return;
    const seen = shooter.remote(1);
    fired.set(shooter.net.simTick, { seenX: seen?.pos.x ?? NaN, seenZ: seen?.pos.z ?? NaN, trueX: truthAhead().x });
  };
  h.room.onEvents = (events) => {
    for (const e of events) if (e.kind === 'hit' && e.attacker === 0) hits.push({ tick: h.room.world.tick, crit: e.crit });
  };

  shooter.place(o.shooterAt[0], o.shooterAt[1]);
  target.place(o.targetAt[0], o.targetAt[1], o.targetYaw);
  h.run(2500); // clocks settle, both clients correct to their placed positions
  firing = true;
  h.run(o.fireMs);
  firing = false;
  h.run(o.rttMs + 500);
  return { h, shooter, target, fired, hits };
};

// The shooter stands 15 m from a target that strafes across its view at full speed.
const STRAFE = { shooterAt: [20, 22] as [number, number], targetAt: [5, 22] as [number, number], targetYaw: -Math.PI / 2, legTicks: 90, fireMs: 12_000 };
const rate = (d: Duel): number => d.hits.length / d.fired.size;

describe('lag compensation', () => {
  it('strafing target, 100 ms round trip: at least 95% of shots register', () => {
    const d = duel({ ...STRAFE, rttMs: 100 });
    expect(d.fired.size).toBeGreaterThan(100);
    expect(rate(d)).toBeGreaterThanOrEqual(0.95);
    // The target really was moving at speed the whole time.
    expect(Math.abs(d.target.server.vel.z)).toBeGreaterThan(5);
  });

  it('control: the same duel without lag compensation registers under 30%', () => {
    const d = duel({ ...STRAFE, rttMs: 100, lagCompensation: false });
    expect(d.fired.size).toBeGreaterThan(100);
    expect(rate(d)).toBeLessThan(0.3);
  });

  it('200 ms round trip: at least 90% register', () => {
    const d = duel({ ...STRAFE, rttMs: 200 });
    expect(d.fired.size).toBeGreaterThan(100);
    expect(rate(d)).toBeGreaterThanOrEqual(0.9);
  });

  it('600 ms round trip: the rewind clamps to its maximum and nothing breaks', () => {
    const d = duel({ ...STRAFE, rttMs: 600, fireMs: 8000 });
    const input = d.shooter.net.currentInput!;
    // What the shooter asks for is far beyond the window...
    expect(input.tick - input.viewTick).toBeGreaterThan(LAGCOMP_MAX_REWIND_TICKS + 10);
    // ...and the server never looks further back than the window allows.
    const serverTick = d.h.room.world.tick;
    const asked = d.h.room.history.rewind(1, serverTick - 200, serverTick)!;
    const oldest = d.h.room.history.rewind(1, serverTick - LAGCOMP_MAX_REWIND_TICKS, serverTick)!;
    expect(asked).toEqual(oldest);
    expect(d.fired.size).toBeGreaterThan(50);
    console.log(`[lagcomp] 600 ms round trip: ${(rate(d) * 100).toFixed(0)}% of ${d.fired.size} shots registered (reported, not asserted)`);
  });

  it('head-height aim, 100 ms: at least 85% of registered hits are critical', () => {
    const d = duel({ ...STRAFE, rttMs: 100, aimHeight: 1.62 });
    expect(d.hits.length).toBeGreaterThan(80);
    expect(d.hits.filter((x) => x.crit).length / d.hits.length).toBeGreaterThanOrEqual(0.85);
  });
});

describe('cover fairness', () => {
  // The target runs back and forth behind the 2 m wide block at x 5..7, z -1..1, seen from 13 m away.
  // From the shooter's eye, a body is completely hidden while its centre is within 0.85 m of x = 6.
  const COVER = { shooterAt: [6, -14] as [number, number], targetAt: [6, 3] as [number, number], targetYaw: 0, legTicks: 110, fireMs: 15_000 };
  const hiddenOnScreen = (s: { seenX: number }): boolean => Math.abs(s.seenX - 6) < 0.85;
  const hitTicks = (d: Duel): Set<number> => new Set(d.hits.map((x) => x.tick));

  it('no hit is awarded for a shot fired while the target was hidden on the shooter\'s screen', () => {
    const d = duel({ ...COVER, rttMs: 100 });
    const hit = hitTicks(d);
    let hiddenShots = 0;
    let hiddenHits = 0;
    for (const [tick, s] of d.fired) {
      if (!hiddenOnScreen(s)) continue;
      hiddenShots++;
      if (hit.has(tick)) hiddenHits++;
    }
    expect(hiddenShots).toBeGreaterThan(8);
    expect(hiddenHits).toBe(0);
    // Out in the open the same shooter does land shots, so the test is not vacuous.
    expect(d.hits.length).toBeGreaterThan(50);
  });

  it('even a shooter aiming at the true server position gets nothing the screen did not show', () => {
    const run = (lagCompensation: boolean) => {
      const d = duel({ ...COVER, rttMs: 200, prescient: true, lagCompensation });
      const hit = hitTicks(d);
      let unfair = 0;
      let chances = 0;
      for (const [tick, s] of d.fired) {
        // Hidden on screen, yet the real target had already cleared the block by more than its half-width.
        if (!hiddenOnScreen(s) || Math.abs(s.trueX - 6) < 1.4) continue;
        chances++;
        if (hit.has(tick)) unfair++;
      }
      return { unfair, chances };
    };
    const fair = run(true);
    expect(fair.chances).toBeGreaterThan(5);
    expect(fair.unfair).toBe(0);
    // Without rewinding, those same shots would have been awarded: the scenario is real.
    const naive = run(false);
    expect(naive.unfair).toBeGreaterThan(0);
  });
});

describe('events reach clients reliably', () => {
  it('every hit is delivered exactly once despite 5% loss', () => {
    const h = new Harness(testArena, env, { defaultHero: 1 });
    let firing = false;
    const a = h.addClient({
      lag: { rttMs: 80, loss: 0.05 },
      input: (_t, c) => {
        const seen = c.remote(1);
        if (!seen) return { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
        return { moveX: 0, moveZ: 0, ...c.aimAngles({ x: seen.pos.x, y: seen.pos.y + 1, z: seen.pos.z }), buttons: firing ? Btn.Primary : 0 };
      },
    });
    const b = h.addClient({ lag: { rttMs: 80, loss: 0.05 } });
    let serverHits = 0;
    h.room.onEvents = (ev) => (serverHits += ev.filter((e) => e.kind === 'hit').length);
    const got = [0, 0];
    a.net.onEvent = (e) => e.kind === 'hit' && got[0]!++;
    b.net.onEvent = (e) => e.kind === 'hit' && got[1]!++;
    a.place(10, 22);
    b.place(0, 22);
    h.run(2000);
    firing = true;
    h.run(8000);
    firing = false;
    h.run(1500);
    expect(serverHits).toBeGreaterThan(50);
    expect(got).toEqual([serverHits, serverHits]);
    expect(h.room.conns.get(0)!.events.length).toBe(0);
    expect(Math.round(TICK_MS)).toBe(17);
  });
});
