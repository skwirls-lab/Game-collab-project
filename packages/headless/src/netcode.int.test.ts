import { beforeAll, describe, expect, it } from 'vitest';
import { TICK_MS, createEnv, initPhysics, testArena, type SimEnv } from '@game/shared';
import { Harness, mean, percentile, wanderInput, type SimClient } from './harness';

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(testArena);
});

const WARMUP_MS = 3000;
/** Run a wandering client for a minute under the given network and return its prediction errors (metres). */
const measure = (lag: { rttMs: number; jitterMs?: number; loss?: number; ordered?: boolean }, seed = 1, clockRate = 1): { errors: number[]; client: SimClient; h: Harness } => {
  const h = new Harness(testArena, env);
  const client = h.addClient({ lag, input: wanderInput(seed), clockRate });
  h.run(WARMUP_MS);
  client.net.metrics.errors.length = 0;
  client.net.metrics.snaps = 0;
  h.run(60_000);
  return { errors: client.net.metrics.errors, client, h };
};

describe('prediction accuracy', () => {
  for (const rttMs of [0, 50, 100, 200]) {
    it(`${rttMs} ms round trip: mean error < 1 cm, 99th percentile < 5 cm`, () => {
      const { errors, client } = measure({ rttMs }, 10 + rttMs);
      expect(errors.length).toBeGreaterThan(1500);
      expect(mean(errors)).toBeLessThan(0.01);
      expect(percentile(errors, 99)).toBeLessThan(0.05);
      expect(client.net.metrics.snaps).toBe(0);
      // The player really did move around while being measured.
      expect(Math.hypot(client.serverPos.x + 20, client.serverPos.z)).toBeGreaterThan(1);
    });
  }

  it('the predicted position is the authoritative position (not just close on average)', () => {
    const { client, h } = measure({ rttMs: 100 }, 7);
    // Freeze input and let everything in flight arrive: prediction and server must agree exactly.
    client.input = () => ({ moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 });
    h.run(1500);
    const p = client.net.predicted!.pos;
    const s = client.serverPos;
    expect(Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z)).toBeLessThan(1e-3);
  });
});

describe('jitter', () => {
  it('100 ms +- 30 ms: no snap corrections, 99th percentile < 10 cm', () => {
    const { errors, client } = measure({ rttMs: 100, jitterMs: 60 }, 21);
    expect(client.net.metrics.snaps).toBe(0);
    expect(percentile(errors, 99)).toBeLessThan(0.1);
    expect(mean(errors)).toBeLessThan(0.02);
  });
});

describe('loss', () => {
  it('100 ms, 5% loss both ways (datagram-like): redundancy means no lost movement', () => {
    const { errors, client } = measure({ rttMs: 100, loss: 0.05 }, 31);
    expect(client.net.metrics.snaps).toBe(0);
    expect(percentile(errors, 99)).toBeLessThan(0.1);
    // Four copies of each input are sent; losing all four has probability 0.05^4.
    const stats = client.conn!.stats;
    expect(stats.missing).toBeLessThan(15);
  });

  it('100 ms, 2% loss on an ordered link (WebSocket-like stalls): recovers without snapping more than rarely', () => {
    const { errors, client } = measure({ rttMs: 100, loss: 0.02, ordered: true }, 32);
    // A retransmission stalls the stream for ~200 ms; prediction must stay sane through it.
    expect(percentile(errors, 50)).toBeLessThan(0.01);
    expect(client.net.metrics.snaps).toBeLessThan(10);
  });
});

describe('burst loss', () => {
  it('recovers to < 5 cm within 1 s of a 300 ms outage', () => {
    const h = new Harness(testArena, env);
    const client = h.addClient({ lag: { rttMs: 100 }, input: wanderInput(41) });
    h.run(5000);
    client.outage(300);
    h.run(300 + 1000);
    client.net.metrics.errors.length = 0;
    h.run(3000);
    expect(client.net.metrics.errors.length).toBeGreaterThan(60);
    expect(Math.max(...client.net.metrics.errors)).toBeLessThan(0.05);
  });
});

describe('interpolation', () => {
  it('a remote player at full speed is drawn continuously under 100 ms +- 30 ms', () => {
    const h = new Harness(testArena, env);
    const SPEED = 5.5;
    const viewer = h.addClient({ lag: { rttMs: 100, jitterMs: 60 }, frameMs: 1000 / 60 });
    // Runs in a wide circle so it is always moving at full speed.
    const runner = h.addClient({ lag: { rttMs: 40 }, input: (tick) => ({ moveX: 0, moveZ: 1, yaw: tick * 0.004, pitch: 0, buttons: 0 }) });
    h.run(WARMUP_MS);
    let prev: { x: number; z: number } | null = null;
    let maxStep = 0;
    let frames = 0;
    let travelled = 0;
    viewer.onFrame = (c) => {
      const r = c.remote(runner.net.playerId);
      if (!r) return;
      if (prev) {
        const step = Math.hypot(r.pos.x - prev.x, r.pos.z - prev.z);
        maxStep = Math.max(maxStep, step);
        travelled += step;
        frames++;
      }
      prev = { x: r.pos.x, z: r.pos.z };
    };
    viewer.net.metrics.starved = 0;
    h.run(30_000);
    const expected = SPEED * (viewer.frameMs / 1000);
    expect(frames).toBeGreaterThan(1500);
    expect(maxStep).toBeLessThan(expected * 1.5 + 0.011); // 1.5x travel plus position quantisation
    // It kept moving at the right overall speed (no freezing and jumping).
    expect(travelled / (frames * (viewer.frameMs / 1000))).toBeGreaterThan(SPEED * 0.95);
    expect(viewer.net.metrics.starved / frames).toBeLessThan(0.01);
  });
});

describe('clock drift', () => {
  for (const rate of [1.005, 0.995]) {
    it(`client clock ${rate > 1 ? '0.5% fast' : '0.5% slow'}: inputs keep arriving on time`, () => {
      const h = new Harness(testArena, env);
      const client = h.addClient({ lag: { rttMs: 80, jitterMs: 10 }, input: wanderInput(51), clockRate: rate });
      h.run(WARMUP_MS);
      const margins: number[] = [];
      client.net.onSnapshot = (s) => s.inputMargin !== 127 && margins.push(s.inputMargin);
      const missingBefore = client.conn!.stats.missing;
      client.net.metrics.errors.length = 0;
      h.run(120_000);
      expect(Math.min(...margins)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...margins)).toBeLessThanOrEqual(8);
      // No sustained starvation: almost every tick had its real input.
      expect(client.conn!.stats.missing - missingBefore).toBeLessThan(20);
      expect(percentile(client.net.metrics.errors, 99)).toBeLessThan(0.05);
    });
  }
});

describe('clock sync', () => {
  it('estimates server time to within a few ms despite latency and clock skew', () => {
    const h = new Harness(testArena, env);
    const client = h.addClient({ lag: { rttMs: 120, jitterMs: 20 } });
    h.run(4000);
    const est = client.net.serverTick(client.localNow());
    const truth = h.room.tickFloat();
    expect(Math.abs(est - truth) * TICK_MS).toBeLessThan(8);
    expect(client.net.metrics.rttMs).toBeGreaterThan(95);
    expect(client.net.metrics.rttMs).toBeLessThan(125);
  });
});
