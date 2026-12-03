import { wanderInput as coreWander } from '@game/client/core/autoInput';
import { LagQueue, type LagSettings } from '@game/client/core/lagSim';
import { NetClient, type RawInput } from '@game/client/core/netClient';
import { Room, RoomManager, type Conn, type RoomOptions, type Transport } from '@game/server';
import {
  Msg, Prng, TICK_MS, TUNING, createEnv, decodeServerMsg, mapForMode, pitchFromDir, yawFromDir,
  type MapDef, type ModeId, type PlayerState, type PlayerView, type ServerMsg, type SimEnv, type Vec3,
} from '@game/shared';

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
  /** Room code to ask for (`ServerHarness` only); defaults to the harness's own room. */
  room?: string;
}

/** What a simulated client needs from whichever harness it is attached to. */
export interface SimHost {
  timeMs: number;
  readonly env: SimEnv;
  readonly clients: SimClient[];
  /** The room `SimClient.server` and `place` look into. */
  readonly room: Room;
  readonly roomCode: string;
}

/** A complete client (real NetClient, real protocol) attached to the room through a simulated link. */
export class SimClient {
  readonly net: NetClient;
  readonly up: LagQueue;
  readonly down: LagQueue;
  conn: Conn | null = null;
  /** Carries one client message to the server; set by the harness that connects this client. */
  uplink: ((data: Uint8Array) => void) | null = null;
  /** Closes the connection from the client's side; set by the harness. */
  hangUp: (() => void) | null = null;
  /** Set when the server closes the connection: the reason it gave ('' for none). */
  closedReason: string | null = null;
  readonly clockRate: number;
  readonly clockSkew: number;
  readonly frameMs: number;
  nextFrameAt = 0;
  input: (tick: number, client: SimClient) => RawInput;
  /** Called after every client frame, for tests that sample what would be drawn. */
  onFrame: ((client: SimClient, localNow: number) => void) | null = null;

  constructor(
    readonly harness: SimHost,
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
    this.up = new LagQueue(lag, new Prng(seed + 2), (data) => this.uplink?.(data));
    this.net = new NetClient({
      env: harness.env,
      name: opts.name ?? `client${index}`,
      room: opts.room ?? harness.roomCode,
      token: opts.token,
      hero: opts.hero,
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
    this.hangUp?.();
    this.hangUp = this.uplink = null;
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

/** The virtual clock both harnesses share: 1 ms steps, server ticks and client frames when due. */
abstract class VirtualTime {
  timeMs = 0;
  readonly clients: SimClient[] = [];
  private nextTickAt = TICK_MS;
  protected nextIndex = 0;

  protected abstract stepServer(): void;

  /** Advance virtual time by `ms`, in 1 ms steps. */
  run(ms: number): void {
    const end = this.timeMs + ms;
    while (this.timeMs < end) {
      this.timeMs += 1;
      // Copies: a delivery can close a connection, which removes nothing here but may elsewhere.
      for (const c of [...this.clients]) c.up.pump(this.timeMs);
      while (this.timeMs >= this.nextTickAt) {
        this.stepServer();
        this.nextTickAt += TICK_MS;
      }
      for (const c of [...this.clients]) {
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

/**
 * Runs a real Room and real clients in one process on a virtual clock.
 * Nothing here sleeps or uses timers, so a minute of play takes well under a second.
 */
export class Harness extends VirtualTime implements SimHost {
  readonly env: SimEnv;
  readonly room: Room;
  /** Called after each server tick. */
  onServerTick: ((room: Room) => void) | null = null;

  constructor(map: MapDef, env?: SimEnv, roomOpts: Partial<RoomOptions> = {}) {
    super();
    this.env = env ?? createEnv(map);
    let token = 1;
    this.room = new Room({ code: 'TEST', env: this.env, now: () => this.timeMs, randomToken: () => token++, ...roomOpts });
  }

  get roomCode(): string {
    return this.room.code;
  }

  addClient(opts: SimClientOptions = {}): SimClient {
    const c = this.tryAddClient(opts);
    if (!c) throw new Error('room full');
    return c;
  }

  /** As `addClient`, but returns null when the room has no seat. */
  tryAddClient(opts: SimClientOptions = {}): SimClient | null {
    const c = new SimClient(this, this.nextIndex++, opts);
    // The join itself is not subject to lag: connection set-up is outside what these tests measure.
    const transport: Transport = {
      send: (data) => c.down.send(data, this.timeMs),
      close: (reason) => {
        c.conn = null;
        c.closedReason = reason ?? '';
      },
    };
    c.conn = this.room.join(transport, opts.name ?? `client${c.index}`, opts.hero, opts.token);
    if (!c.conn) return null;
    c.uplink = (data) => {
      if (c.conn) this.room.handleMessage(c.conn, data);
    };
    c.hangUp = () => {
      if (c.conn) this.room.leave(c.conn);
    };
    c.net.state = 'connecting';
    c.nextFrameAt = this.timeMs;
    this.clients.push(c);
    return c;
  }

  protected stepServer(): void {
    this.room.step();
    this.onServerTick?.(this.room);
  }
}

/** A bare connection to a `ServerHarness`, for tests that speak the protocol by hand. */
export class RawClient {
  readonly received: ServerMsg[] = [];
  /** Set when the server closes the connection: the reason it gave ('' for none). */
  closedReason: string | null = null;
  private open = true;
  /** Unset only while the server is still answering the connection attempt itself (it may refuse on the spot). */
  private handlers: { onMessage: (data: Uint8Array) => void; onClose: () => void } | null = null;

  constructor(manager: RoomManager) {
    this.handlers = manager.connect({
      send: (data) => this.received.push(decodeServerMsg(data)),
      close: (reason) => {
        if (!this.open) return;
        this.closedReason = reason ?? '';
        this.hangUp();
      },
    });
  }

  /** Deliver bytes to the server, as a socket would: nothing arrives once it has closed. */
  send(data: Uint8Array): void {
    if (this.open) this.handlers?.onMessage(data.slice());
  }

  /** Close from the client's side. */
  hangUp(): void {
    if (!this.open) return;
    this.open = false;
    this.handlers?.onClose();
  }

  get isOpen(): boolean {
    return this.open;
  }
  /** The reason of the last Reject received, or null. */
  get rejectReason(): string | null {
    for (let i = this.received.length - 1; i >= 0; i--) {
      const m = this.received[i]!;
      if (m.type === Msg.Reject) return m.reason;
    }
    return null;
  }
}

/**
 * Runs a whole server (a `RoomManager`, as `main.ts` wires it to sockets) and real clients on a
 * virtual clock. Clients connect by sending a real Hello, and the server can be shut down and replaced.
 */
export class ServerHarness extends VirtualTime implements SimHost {
  readonly env: SimEnv;
  manager: RoomManager;
  /** Called after each server tick (every room has stepped). */
  onServerTick: ((manager: RoomManager) => void) | null = null;
  private generation = 0;

  constructor(
    readonly mode: ModeId,
    env?: SimEnv,
    /** Code of the room clients join unless they name another. */
    readonly roomCode = 'TEST',
    private readonly seed = 1,
  ) {
    super();
    this.env = env ?? createEnv(mapForMode(mode));
    this.manager = this.newManager();
  }

  private newManager(): RoomManager {
    const rng = new Prng(this.seed + 7919 * this.generation++);
    return new RoomManager({ defaultMode: this.mode, now: () => this.timeMs, random: () => rng.next() });
  }

  get room(): Room {
    const room = this.manager.rooms.get(this.roomCode);
    if (!room) throw new Error(`no room ${this.roomCode}`);
    return room;
  }

  /** Open a connection and send the Hello. The outcome arrives like any other message: watch `net.state`. */
  connect(opts: SimClientOptions = {}): SimClient {
    const c = new SimClient(this, this.nextIndex++, opts);
    const manager = this.manager;
    let open = true;
    const transport: Transport = {
      send: (data) => c.down.send(data, this.timeMs),
      close: (reason) => {
        if (!open) return;
        c.closedReason = reason ?? '';
        c.hangUp?.();
      },
    };
    const handlers = manager.connect(transport);
    c.uplink = (data) => {
      if (!open) return;
      handlers.onMessage(data);
      // Once seated, find the server's side of this connection for `SimClient.server`.
      if (!c.conn) {
        for (const room of manager.rooms.values()) {
          for (const conn of room.conns.values()) if (conn.transport === transport) c.conn = conn;
        }
      }
    };
    c.hangUp = () => {
      if (!open) return;
      open = false;
      c.conn = null;
      handlers.onClose();
    };
    c.nextFrameAt = this.timeMs;
    this.clients.push(c);
    c.net.start(c.localNow());
    return c;
  }

  /** A connection with no client behind it. */
  raw(): RawClient {
    return new RawClient(this.manager);
  }

  /** Stop the server as a deploy or a crash-restart would, and bring up a new, empty one. */
  restart(reason = 'server restarting'): void {
    this.manager.shutdown(reason);
    this.manager = this.newManager();
  }

  protected stepServer(): void {
    this.manager.stepAll();
    this.onServerTick?.(this.manager);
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
