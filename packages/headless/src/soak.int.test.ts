import {
  Cmd, MATCH_RULES, MAX_ENTITIES, MAX_EVENTS_PER_SNAPSHOT, MAX_PLAYERS, Prng, RECONNECT_GRACE_TICKS, TEAM_SIZE, TICK_RATE, beaconYard, createBot, createEnv,
  initPhysics, isTestHero, type MatchPhase, type SimEnv,
} from '@game/shared';
import type { Room } from '@game/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { Harness, percentile, type SimClient } from './harness';

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(beaconYard);
});

const SOAK_MINUTES = 30;
const SOAK_MS = SOAK_MINUTES * 60 * 1000;
/** How often the script looks at the room and decides whether somebody comes or goes. */
const STEP_MS = 250;
/** Allowed growth over the first match (task 9.3). */
const GROWTH_LIMIT = 1.1;
/** Unacknowledged events the room keeps per connection (`MAX_PENDING_EVENTS` in room.ts). */
const MAX_PENDING_EVENTS = 256;

/**
 * A deterministic measure of how much a structure holds: every object, array slot, map entry and
 * primitive reachable from `root`, each counted once. Unlike the process heap it is exact and
 * repeatable, and it sees every collection, including private ones nobody thought to list.
 * Closures are opaque to it (see the separate heap check).
 */
const footprint = (root: unknown, skip: ReadonlySet<string>): number => {
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  let n = 0;
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'function') continue;
    if (typeof v === 'string') {
      n += 1 + v.length / 8;
      continue;
    }
    if (v === null || typeof v !== 'object') {
      n++;
      continue;
    }
    if (seen.has(v)) continue;
    seen.add(v);
    n++;
    if (ArrayBuffer.isView(v)) {
      n += v.byteLength / 8;
    } else if (v instanceof Map) {
      for (const [k, x] of v) stack.push(k, x);
    } else if (v instanceof Set) {
      for (const x of v) stack.push(x);
    } else if (Array.isArray(v)) {
      n += v.length; // holes cost a slot too
      for (const x of v) if (x !== undefined) stack.push(x);
    } else {
      for (const k of Object.keys(v)) if (!skip.has(k)) stack.push((v as Record<string, unknown>)[k]);
    }
  }
  return n;
};
/**
 * The map and hero data are shared and immutable; transports lead out of the room into the test's own objects.
 *
 * `events` is each connection's queue of events its client has not acknowledged yet. That queue is
 * a capped buffer whose fill is set by how long that client has been silent, not by how long the
 * room has been running (a client that never answers fills it to the cap within its first match).
 * It is therefore left out of the growth comparison and held to its own limits on every tick:
 * never above the cap for anyone, and never more than a few snapshots' worth for a client that is answering.
 * The total with the queues included is measured and logged as well.
 */
const ROOM_SKIP = new Set(['env', 'transport', 'events']);
const ROOM_SKIP_TOTAL = new Set(['env', 'transport']);
/**
 * `metrics.errors` is a measurement ring that the test reads and empties each match. `snapshots`
 * (and `latest`, its newest entry) is the client's interpolation buffer: capped at 40 snapshots,
 * each as large as the fight it describes. Like the server's event queues it is held to its cap instead.
 */
const CLIENT_SKIP = new Set(['env', 'errors', 'snapshots', 'latest']);
const CLIENT_SNAPSHOT_CAP = 40;
/** Samples of one load level a match needs before it is compared (5 s of play). */
const MIN_SAMPLES = 15;

interface Load {
  sum: number;
  samples: number;
  peak: number;
}
interface Segment {
  /**
   * The room's footprint while the match is being played, by how many clients were connected at the
   * time. A seat costs a different amount when a client holds it (an input buffer) than when a bot
   * does, so matches are compared at equal load: growth means more memory for the same room.
   */
  byLoad: Map<number, Load>;
  /** Peak and mean of the room's footprint over the whole match, hero select to results, whatever the load. */
  peak: number;
  /** The same peak with the pending-event queues included. */
  peakTotal: number;
  sum: number;
  samples: number;
  peakEntities: number;
  peakPendingEvents: number;
  peakConns: number;
  /** The long-lived client's footprint, peak over the match. */
  clientPeak: number;
  ticks: number;
}
const newSegment = (): Segment => ({ byLoad: new Map(), peak: 0, peakTotal: 0, sum: 0, samples: 0, peakEntities: 0, peakPendingEvents: 0, peakConns: 0, clientPeak: 0, ticks: 0 });

interface Actor {
  c: SimClient;
  name: string;
}
interface Returning {
  name: string;
  token: number;
  id: number;
  hero: number;
  kills: number;
  atMs: number;
  leftTick: number;
  leftPhase: MatchPhase;
  leftRematch: number;
}

describe('soak', () => {
  it(`${SOAK_MINUTES} minutes of back-to-back matches with clients coming and going`, () => {
    // Short matches (the lobby option) so that the half hour holds many complete cycles of
    // hero select, countdown, play, results and rematch, which is where things would accumulate.
    const h = new Harness(beaconYard, env, { mode: 'control', seed: 93 });
    const room = h.room;
    const rng = new Prng(9300);
    const playable = env.heroes.map((hero, i) => (isTestHero(hero) ? -1 : i)).filter((i) => i >= 0);
    const count = { joins: 0, joinsRefused: 0, leaves: 0, sameSeat: 0, freshSeat: 0, lateRefused: 0, silences: 0, readyStarts: 0, timerStarts: 0 };

    let nextSeed = 1;
    const play = (c: SimClient): void => {
      const brain = createBot(1, 5000 + nextSeed++);
      c.input = (_tick, cl) => {
        const me = cl.conn ? room.world.players.find((p) => p.id === cl.conn!.playerId) : undefined;
        return me ? brain.think(room.world, env, me) : { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
      };
    };
    const lagFor = (): { rttMs: number; jitterMs: number; loss: number } => ({ rttMs: 20 + rng.int(120), jitterMs: rng.int(20), loss: rng.next() < 0.3 ? 0.02 : 0 });

    // One client stays for the whole session; everyone else comes and goes around it.
    const anchor = h.addClient({ name: 'Anchor', lag: { rttMs: 40, jitterMs: 5 }, frameMs: 1000 / 60 });
    play(anchor);
    const actors: Actor[] = [{ c: anchor, name: 'Anchor' }];
    const returning: Returning[] = [];
    let names = 0;

    // ---- Everything the room must keep true, checked after every tick ----------------------
    const segments: Segment[] = [newSegment()];
    let matchesFinished = 0;
    let rematches = 0;
    let phase: MatchPhase = room.world.match.phase;
    let phaseSince = 0;
    let longestPhaseTicks = 0;
    const phaseVisits: Record<string, number> = {};
    const finite = (...values: number[]): boolean => values.every((v) => Number.isFinite(v));
    const anchorErrors: number[] = [];
    let anchorPending = 0;
    let clientSnapshots = 0;

    h.onServerTick = (r: Room) => {
      const w = r.world;
      expect(w.players.length).toBeLessThanOrEqual(MAX_PLAYERS);
      expect(r.slots.size).toBe(w.players.length);
      expect(r.conns.size).toBeLessThanOrEqual(r.slots.size);
      expect(w.entities.length).toBeLessThanOrEqual(MAX_ENTITIES);
      expect(w.events.length).toBe(0); // drained every tick
      for (const team of [0, 1]) expect(w.players.filter((p) => p.team === team).length).toBeLessThanOrEqual(TEAM_SIZE);
      for (const p of w.players) {
        if (!finite(p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z, p.yaw, p.pitch, p.health, p.ult)) {
          throw new Error(`player ${p.id} has a non-finite state at tick ${w.tick}: ${JSON.stringify(p)}`);
        }
      }
      for (const e of w.entities) {
        if (!finite(e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z)) throw new Error(`entity ${e.id} is non-finite at tick ${w.tick}`);
      }
      let pending = 0;
      for (const conn of r.conns.values()) pending = Math.max(pending, conn.events.length);
      expect(pending).toBeLessThanOrEqual(MAX_PENDING_EVENTS);
      if (anchor.conn) anchorPending = Math.max(anchorPending, anchor.conn.events.length);

      const m = w.match;
      if (m.phase !== phase) {
        longestPhaseTicks = Math.max(longestPhaseTicks, w.tick - phaseSince);
        phaseSince = w.tick;
        if (m.phase === 'results') matchesFinished++;
        if (phase === 'results' && m.phase === 'heroSelect') {
          rematches++;
          segments.push(newSegment());
          anchorErrors.push(percentile(anchor.net.metrics.errors, 50));
          anchor.net.metrics.errors.length = 0;
        }
        phase = m.phase;
        phaseVisits[phase] = (phaseVisits[phase] ?? 0) + 1;
      }
      const seg = segments[segments.length - 1]!;
      seg.ticks++;
      seg.peakEntities = Math.max(seg.peakEntities, w.entities.length);
      seg.peakPendingEvents = Math.max(seg.peakPendingEvents, pending);
      seg.peakConns = Math.max(seg.peakConns, r.conns.size);
      if (w.tick % 20 === 0) {
        const size = footprint(r, ROOM_SKIP);
        seg.peak = Math.max(seg.peak, size);
        seg.peakTotal = Math.max(seg.peakTotal, footprint(r, ROOM_SKIP_TOTAL));
        seg.sum += size;
        seg.samples++;
        seg.clientPeak = Math.max(seg.clientPeak, footprint(anchor.net, CLIENT_SKIP));
        clientSnapshots = Math.max(clientSnapshots, (anchor.net as unknown as { snapshots: unknown[] }).snapshots.length);
        if (m.phase === 'playing') {
          let load = seg.byLoad.get(r.conns.size);
          if (!load) seg.byLoad.set(r.conns.size, (load = { sum: 0, samples: 0, peak: 0 }));
          load.sum += size;
          load.samples++;
          load.peak = Math.max(load.peak, size);
        }
      }
    };

    // ---- The script --------------------------------------------------------------------------
    const connected = (a: Actor): boolean => a.c.conn !== null;
    const others = (): Actor[] => actors.filter((a) => a.c !== anchor);
    const leave = (a: Actor, comeBackInMs: number | null): void => {
      const conn = a.c.conn!;
      const player = room.world.players.find((p) => p.id === conn.playerId)!;
      if (comeBackInMs !== null) {
        returning.push({
          name: a.name, token: conn.token, id: conn.playerId, hero: player.hero, kills: room.world.stats[conn.playerId]?.kills ?? 0,
          atMs: h.timeMs + comeBackInMs, leftTick: room.world.tick, leftPhase: room.world.match.phase, leftRematch: rematches,
        });
      }
      a.c.disconnect();
      actors.splice(actors.indexOf(a), 1);
      count.leaves++;
    };
    const comeBack = (r: Returning): void => {
      // The seat is held for a player who left during a match, for the grace period, until the rematch clears the room.
      const held = (r.leftPhase === 'countdown' || r.leftPhase === 'playing' || r.leftPhase === 'results')
        && room.world.tick - r.leftTick < RECONNECT_GRACE_TICKS && rematches === r.leftRematch;
      const c = h.tryAddClient({ name: r.name, token: r.token, lag: lagFor(), frameMs: 1000 / 60 });
      if (held) {
        expect(c, `${r.name} should get seat ${r.id} back`).not.toBeNull();
        expect(c!.conn!.playerId).toBe(r.id);
        expect(c!.conn!.token).toBe(r.token);
        expect(room.world.players.find((p) => p.id === r.id)!.hero).toBe(r.hero);
        expect(room.world.stats[r.id]?.kills ?? 0).toBeGreaterThanOrEqual(r.kills);
        count.sameSeat++;
      } else if (c) {
        expect(c.conn!.token).not.toBe(r.token);
        count.freshSeat++;
      } else {
        count.lateRefused++;
      }
      if (c) {
        play(c);
        actors.push({ c, name: r.name });
      }
    };

    const act = (): void => {
      const roll = rng.next();
      const pool = others().filter(connected);
      if (roll < 0.34) {
        if (actors.length + returning.length >= 5) return;
        const name = `Guest${++names}`;
        const c = h.tryAddClient({ name, lag: lagFor(), frameMs: 1000 / 60, hero: rng.next() < 0.5 ? env.heroes[rng.pick(playable)]!.id : undefined });
        if (!c) {
          count.joinsRefused++;
          return;
        }
        play(c);
        actors.push({ c, name });
        count.joins++;
        // Someone arriving in hero select may or may not ready up.
        if (room.world.match.phase === 'heroSelect' && rng.next() < 0.5) c.net.command(Cmd.Ready, 1);
      } else if (pool.length === 0) {
        return;
      } else if (roll < 0.46) {
        leave(rng.pick(pool), null); // gone for good
      } else if (roll < 0.66) {
        leave(rng.pick(pool), 1000 + rng.int(20_000)); // back within the grace period
      } else if (roll < 0.76) {
        leave(rng.pick(pool), 33_000 + rng.int(15_000)); // back too late
      } else {
        // The network dies without a close: nothing in either direction for a while, then it resumes.
        rng.pick(pool).c.outage(5000 + rng.int(40_000));
        count.silences++;
      }
    };

    const onHeroSelect = (): void => {
      // Roughly every other hero select everybody readies up and it ends early; otherwise its timer runs out.
      const everyone = rng.next() < 0.5;
      for (const a of actors) {
        if (!connected(a)) continue;
        if (rng.next() < 0.7) a.c.net.command(Cmd.Hero, rng.pick(playable));
        if (everyone || rng.next() < 0.5) a.c.net.command(Cmd.Ready, 1);
      }
    };

    // The first match is the baseline, so it starts busy: three guests are in the lobby already.
    for (let i = 0; i < 3; i++) {
      const name = `Guest${++names}`;
      const c = h.addClient({ name, lag: lagFor(), frameMs: 1000 / 60 });
      play(c);
      actors.push({ c, name });
      count.joins++;
    }
    h.run(500);
    anchor.net.command(Cmd.Short, 1);
    h.run(200); // the link does not keep order, so let this land before the next
    anchor.net.command(Cmd.Start);
    h.run(500);
    expect(room.world.match).toMatchObject({ phase: 'heroSelect', short: true });
    let scriptPhase: MatchPhase = 'lobby';
    let countdownAt = 0;
    while (h.timeMs < SOAK_MS) {
      h.run(STEP_MS);
      const now = room.world.match.phase;
      if (now !== scriptPhase) {
        if (now === 'heroSelect') {
          onHeroSelect();
          countdownAt = h.timeMs;
        }
        if (now === 'countdown') {
          if (h.timeMs - countdownAt < (MATCH_RULES.heroSelectSec - 1) * 1000) count.readyStarts++;
          else count.timerStarts++;
        }
        scriptPhase = now;
      }
      for (let i = returning.length - 1; i >= 0; i--) {
        if (returning[i]!.atMs <= h.timeMs) comeBack(returning.splice(i, 1)[0]!);
      }
      if (rng.next() < 0.05) act();
    }

    // ---- What a healthy half hour looks like --------------------------------------------------
    const first = segments[0]!;
    const full = segments.slice(0, -1); // the last one was cut off by the end of the session
    const later = full.slice(1);
    const mean = (s: Segment): number => s.sum / s.samples;
    // Each load level's baseline is the first match that spent long enough at it; for the levels the
    // first match saw, that is the first match.
    const worst = { peak: 0, mean: 0, client: 0, wholePeak: 0, wholeMean: 0 };
    const compared = { pairs: 0, againstFirst: 0, levels: new Set<number>() };
    const baseline = new Map<number, { load: Load; match: number }>();
    full.forEach((seg, k) => {
      for (const [conns, load] of seg.byLoad) {
        if (load.samples < MIN_SAMPLES) continue;
        const base = baseline.get(conns);
        if (!base) {
          baseline.set(conns, { load, match: k });
          continue;
        }
        worst.peak = Math.max(worst.peak, load.peak / base.load.peak);
        worst.mean = Math.max(worst.mean, load.sum / load.samples / (base.load.sum / base.load.samples));
        compared.pairs++;
        compared.levels.add(conns);
        if (base.match === 0) compared.againstFirst++;
      }
    });
    for (const s of later) {
      worst.wholePeak = Math.max(worst.wholePeak, s.peak / first.peak);
      worst.wholeMean = Math.max(worst.wholeMean, mean(s) / mean(first));
      worst.client = Math.max(worst.client, s.clientPeak / first.clientPeak);
    }
    console.log(
      `[soak] ${room.world.tick} ticks (${(room.world.tick / TICK_RATE / 60).toFixed(1)} min), ${matchesFinished} matches finished, ${rematches} rematches; `
      + `match length ${Math.round(Math.min(...full.map((s) => s.ticks)) / TICK_RATE)}-${Math.round(Math.max(...full.map((s) => s.ticks)) / TICK_RATE)} s\n`
      + `[soak] churn ${JSON.stringify(count)}\n`
      + `[soak] room footprint at equal load: worst later match peak x${worst.peak.toFixed(3)} mean x${worst.mean.toFixed(3)} `
      + `(${compared.pairs} comparisons, ${compared.againstFirst} against the first match, at ${[...compared.levels].sort().join('/')} connections; `
      + `baselines ${[...baseline].sort((x, y) => x[0] - y[0]).map(([c, b]) => `${c} conns: ${Math.round(b.load.sum / b.load.samples)} (match ${b.match + 1})`).join(', ')})\n`
      + `[soak] room footprint over whole matches, any load: first match peak ${Math.round(first.peak)} mean ${Math.round(mean(first))}; worst later match peak x${worst.wholePeak.toFixed(3)} mean x${worst.wholeMean.toFixed(3)}; `
      + `last full match peak ${Math.round(full[full.length - 1]!.peak)}; with pending-event queues: first ${Math.round(first.peakTotal)}, largest ${Math.round(Math.max(...segments.map((s) => s.peakTotal)))}\n`
      + `[soak] anchor client footprint: first match ${Math.round(first.clientPeak)}, worst later x${worst.client.toFixed(3)}, snapshot buffer at most ${clientSnapshots}; `
      + `peak entities ${Math.max(...segments.map((s) => s.peakEntities))}, peak pending events ${Math.max(...segments.map((s) => s.peakPendingEvents))} (anchor ${anchorPending}), `
      + `peak connections ${Math.max(...segments.map((s) => s.peakConns))}; anchor median prediction error ${Math.max(...anchorErrors).toExponential(2)} m (worst match)`,
    );

    expect(room.world.tick).toBeGreaterThanOrEqual(SOAK_MINUTES * 60 * TICK_RATE - 1);
    // The room kept cycling to the very end: many matches, and no phase ever outlasted the longest it is allowed to be.
    expect(matchesFinished).toBeGreaterThanOrEqual(6);
    expect(rematches).toBeGreaterThanOrEqual(matchesFinished - 1);
    expect(longestPhaseTicks).toBeLessThanOrEqual((MATCH_RULES.control.timeCapSec + 60) * TICK_RATE);
    expect(room.world.tick - phaseSince).toBeLessThanOrEqual((MATCH_RULES.control.timeCapSec + 60) * TICK_RATE);
    // Every kind of coming and going really happened.
    expect(count.joins).toBeGreaterThan(10);
    expect(count.leaves).toBeGreaterThan(10);
    expect(count.sameSeat).toBeGreaterThan(3);
    expect(count.freshSeat).toBeGreaterThan(3);
    expect(count.silences).toBeGreaterThan(3);
    expect(count.readyStarts).toBeGreaterThan(0);
    expect(count.timerStarts).toBeGreaterThan(0);

    // Memory: at the same load, no later match holds more than 10% above the first match that carried that load.
    // (The whole-match mean is logged but not asserted: it follows how many clients happened to be connected.)
    expect(later.length).toBeGreaterThanOrEqual(5);
    expect(compared.pairs).toBeGreaterThanOrEqual(20);
    expect(compared.againstFirst).toBeGreaterThanOrEqual(10);
    expect(compared.levels.size).toBeGreaterThanOrEqual(3);
    expect(worst.peak).toBeLessThanOrEqual(GROWTH_LIMIT);
    expect(worst.mean).toBeLessThanOrEqual(GROWTH_LIMIT);
    // At its fullest, with every seat taken in the most expensive way, no later match outgrew the first either.
    expect(worst.wholePeak).toBeLessThanOrEqual(GROWTH_LIMIT);
    expect(worst.client).toBeLessThanOrEqual(GROWTH_LIMIT);
    expect(clientSnapshots).toBeLessThanOrEqual(CLIENT_SNAPSHOT_CAP);
    // The one buffer left out of that comparison stays small for a client that keeps answering.
    expect(anchorPending).toBeLessThanOrEqual(2 * MAX_EVENTS_PER_SNAPSHOT);

    // The client that sat through all of it is still in step with the server.
    expect(anchor.net.state).toBe('joined');
    expect(anchor.conn).not.toBeNull();
    expect(anchor.net.match!.phase).toBe(room.world.match.phase);
    expect(Math.abs(anchor.net.latest!.tick - room.world.tick)).toBeLessThan(TICK_RATE);
    expect(Math.max(...anchorErrors)).toBeLessThan(0.01);
  });

  // The process heap is noisy and only means something after a forced collection, so this runs
  // only under `node --expose-gc` and allows far more than the deterministic check above.
  it.runIf(typeof globalThis.gc === 'function')('heap does not climb across repeated matches (needs --expose-gc)', () => {
    const h = new Harness(beaconYard, env, { mode: 'control', seed: 94 });
    const anchor = h.addClient({ name: 'Anchor', frameMs: 1000 / 60 });
    const brain = createBot(1, 77);
    anchor.input = (_t, cl) => brain.think(h.room.world, env, cl.server);
    h.run(500);
    anchor.net.command(Cmd.Short, 1);
    h.run(200); // the link does not keep order, so let this land before the next
    anchor.net.command(Cmd.Start);
    const heapAfterMatch: number[] = [];
    let phase: MatchPhase = 'lobby';
    for (let s = 0; s < 15 * 60 && heapAfterMatch.length < 6; s++) {
      h.run(1000);
      const now = h.room.world.match.phase;
      if (now === 'heroSelect' && phase === 'results') {
        anchor.net.metrics.errors.length = 0;
        globalThis.gc!();
        heapAfterMatch.push(process.memoryUsage().heapUsed);
      }
      if (now === 'heroSelect') anchor.net.command(Cmd.Ready, 1);
      phase = now;
    }
    console.log(`[soak] heap after each match (MB): ${heapAfterMatch.map((b) => (b / 1e6).toFixed(1)).join(', ')}`);
    expect(heapAfterMatch.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...heapAfterMatch.slice(1))).toBeLessThan(heapAfterMatch[0]! * 1.25 + 8e6);
  });
});
