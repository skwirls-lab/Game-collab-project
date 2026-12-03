import { Btn, testArena, type SimEnv } from '@game/shared';
import { Harness, type SimClient } from './harness';

export interface Duel {
  h: Harness;
  shooter: SimClient;
  target: SimClient;
  /** Shots by tick fired, as the shooter's own client saw them. */
  fired: Map<number, { seenX: number; seenZ: number; trueX: number }>;
  hits: { tick: number; crit: boolean }[];
}

export interface DuelOpts {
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
  /** Hero index both players use (default 1). */
  hero?: number;
}

/**
 * Two real clients on a simulated link: a shooter who holds fire at a target that strafes back and forth.
 * Returns every shot the shooter's client fired and every hit the server awarded.
 */
export const duel = (env: SimEnv, o: DuelOpts): Duel => {
  const h = new Harness(testArena, env, { lagCompensation: o.lagCompensation ?? true, defaultHero: o.hero ?? 1 });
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

