import { wanderInput as coreWander } from '@game/client/core/autoInput';
import { LagQueue, type LagSettings } from '@game/client/core/lagSim';
import { NetClient, type RawInput } from '@game/client/core/netClient';
import { Room, type Conn, type RoomOptions } from '@game/server';
import { Prng, TICK_MS, TUNING, createEnv, pitchFromDir, yawFromDir, type MapDef, type PlayerState, type PlayerView, type SimEnv, type Vec3 } from '@game/shared';

export interface SimClientOptions {
  name?: string;
  lag?: Partial<LagSettings>;
  /** Local clock speed relative to true time (1.005 = 0.5% fast). */
  clockRate?: number;
  /** Milliseconds between client updates (a frame). */
  frameMs?: number;
  input?: (tick: number, client: SimClient) => RawInput;
  seed?: number;
  /** Hero id to join as. */
  hero?: string;
  /** Reconnect token from an earlier connection. */
  token?: number;
}

/** A complete client (real NetClient, real protocol) attached to the room through a simulated link. */
export class SimClient {
  readonly net: NetClient;
  readonly up: LagQueue;
  readonly down: LagQueue;
  conn: Conn | null = null;
  readonly clockRate: number;
  readonly clockSkew: number;
  readonly frameMs: number;
  nextFrameAt = 0;
  input: (tick: number, client: SimClient) => RawInput;
  /** Called after every client frame, for tests that sample what would be drawn. */
  onFrame: ((client: SimClient, localNow: number) => void) | null = null;

  constructor(
    readonly harness: Harness,
    readonly index: number,
    opts: SimClientOptions,
  ) {
    const seed = opts.seed ?? 1000 + index * 7919;
    const lag: LagSettings = { rttMs: 0, jitterMs: 0, loss: 0, ordered: false, ...opts.lag };
    this.clockRate = opts.clockRate ?? 1;
    this.clockSkew = 5000 + index * 1234.5;
    this.frameMs = opts.frameMs ?? 1000 / 144;
    this.input = opts.input ?? (() => ({ moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }));

    this.down = new LagQueue(lag, new Prng(seed + 1), (data) => this.net.receive(data, this.localNow()));
    this.up = new LagQueue(lag, new Prng(seed + 2), (data) => {
      if (this.conn) harness.room.handleMessage(this.conn, data);
    });
    this.net = new NetClient({
      env: harness.env,
      name: opts.name ?? `client${index}`,
      room: harness.room.code,
      send: (data) => this.up.send(data, harness.timeMs),
      sampleInput: (tick) => this.input(tick, this),
    });
  }

  localNow(): number {
    return this.harness.timeMs * this.clockRate + this.clockSkew;
  }

  setLag(lag: Partial<LagSettings>): void {
    Object.assign(this.up.settings, lag);
  }

  /** Close the connection, as a closed tab or a dead network would. */
  disconnect(): void {
    if (this.conn) this.harness.room.leave(this.conn);
    this.conn = null;
    const i = this.harness.clients.indexOf(this);
    if (i >= 0) this.harness.clients.splice(i, 1);
  }

  /** Drop everything in both directions for `ms` from now. */
  outage(ms: number): void {
    this.up.outageUntil = this.down.outageUntil = this.harness.timeMs + ms;
  }

  get serverPos(): Vec3 {
    return this.harness.room.world.players.find((p) => p.id === this.net.playerId)!.pos;
  }
  remote(id: number): PlayerView | undefined {
    return this.net.remotePlayers(this.localNow()).find((p) => p.id === id);
  }
  /** This client's player on the server. */
  get server(): PlayerState {
    return this.harness.room.world.players.find((p) => p.id === this.conn!.playerId)!;
  }
  /** Move this client's player on the server (the client corrects itself from the next snapshot). */
  place(x: number, z: number, yaw = 0, y = 0): void {
    const p = this.server;
    p.pos = { x, y, z };
    p.vel = { x: 0, y: 0, z: 0 };
    p.yaw = yaw;
    p.statuses = [];
  }
  /** Yaw and pitch from this client's predicted eye to a point. */
  aimAngles(target: Vec3): { yaw: number; pitch: number } {
    const me = this.net.predicted?.pos ?? this.server.pos;
    const d = { x: target.x - me.x, y: target.y - (me.y + TUNING.eyeHeight), z: target.z - me.z };
    return { yaw: yawFromDir(d.x, d.z), pitch: pitchFromDir(d) };
  }
}

/**
 * Runs a real Room and real clients in one process on a virtual clock.
 * Nothing here sleeps or uses timers, so a minute of play takes well under a second.
 */
export class Harness {
  timeMs = 0;
  readonly env: SimEnv;
  readonly room: Room;
  readonly clients: SimClient[] = [];
  private nextTickAt = TICK_MS;
  private nextIndex = 0;
  /** Called after each server tick. */
  onServerTick: ((room: Room) => void) | null = null;

  constructor(map: MapDef, env?: SimEnv, roomOpts: Partial<RoomOptions> = {}) {
    this.env = env ?? createEnv(map);
    let token = 1;
    this.room = new Room({ code: 'TEST', env: this.env, now: () => this.timeMs, randomToken: () => token++, ...roomOpts });
  }

  addClient(opts: SimClientOptions = {}): SimClient {
    const c = new SimClient(this, this.nextIndex++, opts);
    // The join itself is not subject to lag: connection set-up is outside what these tests measure.
    c.conn = this.room.join({ send: (data) => c.down.send(data, this.timeMs), close: () => (c.conn = null) }, opts.name ?? `client${c.index}`, opts.hero, opts.token);
    if (!c.conn) throw new Error('room full');
    c.net.state = 'connecting';
    c.nextFrameAt = this.timeMs;
    this.clients.push(c);
    return c;
  }

  /** Advance virtual time by `ms`, in 1 ms steps. */
  run(ms: number): void {
    const end = this.timeMs + ms;
    while (this.timeMs < end) {
      this.timeMs += 1;
      for (const c of this.clients) c.up.pump(this.timeMs);
      while (this.timeMs >= this.nextTickAt) {
        this.room.step();
        this.onServerTick?.(this.room);
        this.nextTickAt += TICK_MS;
      }
      for (const c of this.clients) {
        c.down.pump(this.timeMs);
        if (this.timeMs >= c.nextFrameAt) {
          const now = c.localNow();
          c.net.update(now);
          c.onFrame?.(c, now);
          c.nextFrameAt += c.frameMs;
        }
      }
    }
  }
}

/** The shared wandering input, adapted to the harness's input signature. */
export const wanderInput = (seed: number, opts: { jump?: boolean; arenaRadius?: number } = {}): ((tick: number, c: SimClient) => RawInput) => {
  const inner = coreWander(seed, opts);
  return (tick, c) => inner(tick, c.net.predicted?.pos ?? null);
};

export const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
};
export const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
