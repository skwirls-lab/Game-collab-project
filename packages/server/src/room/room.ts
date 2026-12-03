import {
  DecodeError, HitboxHistory, MAX_PLAYERS, Msg, SNAPSHOT_INTERVAL, TICK_MS, decodeClientMsg, emptyInput, encodePong, encodeSnapshot,
  encodeWelcome, findPlayer, newPlayerState, newWorld, repeatInput, secToTicks, spawnPlayer, stepWorld, viewOf,
  type GameEvent, type InputCmd, type InputMsg, type MapDef, type SimEnv, type WorldState,
} from '@game/shared';

/** One client's connection, as the room sees it. Works for WebSockets and for the in-process test harness. */
export interface Transport {
  send(data: Uint8Array): void;
  close(reason?: string): void;
}

const INPUT_RING = 64;
/** Inputs further ahead of the server than this are ignored. */
const MAX_INPUT_LEAD = 32;
const NO_MARGIN = 127;
/** Unacknowledged events kept per connection; beyond this the oldest are dropped. */
const MAX_PENDING_EVENTS = 256;

export interface ConnStats {
  /** Inputs that arrived after their tick had been simulated. */
  late: number;
  /** Ticks simulated without the player's real input. */
  missing: number;
  received: number;
}

export class Conn {
  readonly inputs: (InputCmd | undefined)[] = new Array(INPUT_RING);
  lastInput: InputCmd = emptyInput();
  missingRun = 0;
  marginMin = NO_MARGIN;
  ackEvent = 0;
  /** Events not yet acknowledged, oldest first. The first has id `eventBase`. */
  events: GameEvent[] = [];
  eventBase = 1;
  readonly stats: ConnStats = { late: 0, missing: 0, received: 0 };
  /** Message counter for flood protection. */
  msgCount = 0;
  msgWindowStart = 0;
  closed = false;

  constructor(
    readonly playerId: number,
    readonly name: string,
    readonly token: number,
    public transport: Transport,
  ) {}
}

export interface RoomOptions {
  code: string;
  env: SimEnv;
  /** Wall-clock milliseconds; injected so tests can run in virtual time. */
  now: () => number;
  /** Source of reconnect tokens. */
  randomToken: () => number;
  /** Judge shots against what the shooter saw. On by default; tests turn it off to prove it matters. */
  lagCompensation?: boolean;
  /** Hero index given to joining players until hero select exists. */
  defaultHero?: number;
}

/** One match's authoritative simulation and its connected players. */
export class Room {
  readonly code: string;
  readonly env: SimEnv;
  readonly world: WorldState = newWorld();
  readonly conns = new Map<number, Conn>();
  private readonly now: () => number;
  private readonly randomToken: () => number;
  private lastStepAt: number;
  readonly history = new HitboxHistory();
  lagCompensation: boolean;
  defaultHero: number;
  /** Called with each tick's events before they are queued for clients. */
  onEvents: ((events: readonly GameEvent[]) => void) | null = null;
  /** Total bytes sent, for bandwidth measurements. */
  bytesSent = 0;

  constructor(opts: RoomOptions) {
    this.code = opts.code;
    this.env = opts.env;
    this.now = opts.now;
    this.randomToken = opts.randomToken;
    this.lastStepAt = this.now();
    this.lagCompensation = opts.lagCompensation ?? true;
    this.defaultHero = opts.defaultHero ?? 0;
  }

  get map(): MapDef {
    return this.env.map;
  }
  get isEmpty(): boolean {
    return this.conns.size === 0;
  }
  get humanCount(): number {
    return this.conns.size;
  }

  /** Fractional tick: the last completed tick plus progress toward the next. */
  tickFloat(): number {
    const frac = (this.now() - this.lastStepAt) / TICK_MS;
    return this.world.tick + Math.max(0, Math.min(1, frac));
  }

  /** Add a player. Returns null when the room is full. */
  join(transport: Transport, name: string, heroId = ''): Conn | null {
    let id = -1;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      if (!findPlayer(this.world, i)) {
        id = i;
        break;
      }
    }
    if (id < 0) return null;
    const counts = [0, 0];
    for (const p of this.world.players) counts[p.team]!++;
    const team = counts[0]! <= counts[1]! ? 0 : 1;
    const wanted = heroId ? this.env.heroes.findIndex((h) => h.id === heroId) : -1;
    const player = newPlayerState(id, team, wanted >= 0 ? wanted : this.defaultHero);
    spawnPlayer({ w: this.world, env: this.env, rewind: null }, player);
    this.world.players.push(player);
    this.world.players.sort((a, b) => a.id - b.id);

    const conn = new Conn(id, name, this.randomToken(), transport);
    conn.lastInput = { ...emptyInput(this.world.tick), yaw: player.yaw };
    this.conns.set(id, conn);
    this.send(conn, encodeWelcome({ playerId: id, tick: this.world.tick, room: this.code, token: conn.token, mapId: this.map.id }));
    return conn;
  }

  leave(conn: Conn): void {
    if (this.conns.get(conn.playerId) !== conn) return;
    this.conns.delete(conn.playerId);
    this.world.players = this.world.players.filter((p) => p.id !== conn.playerId);
  }

  /** Handle one message from a client. Malformed or abusive input closes the connection. */
  handleMessage(conn: Conn, data: Uint8Array): void {
    if (conn.closed) return;
    const now = this.now();
    if (now - conn.msgWindowStart >= 1000) {
      conn.msgWindowStart = now;
      conn.msgCount = 0;
    }
    if (++conn.msgCount > 400) return this.drop(conn, 'message flood');

    try {
      const msg = decodeClientMsg(data);
      switch (msg.type) {
        case Msg.Input:
          this.acceptInputs(conn, msg);
          break;
        case Msg.Ping:
          this.send(conn, encodePong(msg.clientTime, this.tickFloat()));
          break;
        case Msg.Hello:
          break; // already joined; ignore
      }
    } catch (e) {
      if (e instanceof DecodeError) this.drop(conn, 'malformed message');
      else throw e;
    }
  }

  private acceptInputs(conn: Conn, msg: InputMsg): void {
    const tick = this.world.tick;
    const newest = msg.inputs[0]!.tick;
    const margin = Math.max(-126, Math.min(126, newest - tick));
    if (margin < conn.marginMin) conn.marginMin = margin;
    if (msg.ackEvent > conn.ackEvent) {
      conn.ackEvent = msg.ackEvent;
      const drop = Math.min(conn.events.length, msg.ackEvent - conn.eventBase + 1);
      if (drop > 0) {
        conn.events.splice(0, drop);
        conn.eventBase += drop;
      }
    }
    for (const c of msg.inputs) {
      if (c.tick <= tick) {
        if (c === msg.inputs[0]) conn.stats.late++;
        continue;
      }
      if (c.tick > tick + MAX_INPUT_LEAD) continue;
      const slot = c.tick % INPUT_RING;
      const existing = conn.inputs[slot];
      if (!existing || existing.tick !== c.tick) {
        conn.inputs[slot] = c;
        conn.stats.received++;
      }
    }
  }

  private inputFor(id: number, tick: number): InputCmd {
    const conn = this.conns.get(id);
    if (!conn) return emptyInput(tick);
    const slot = conn.inputs[tick % INPUT_RING];
    if (slot && slot.tick === tick) {
      conn.lastInput = slot;
      conn.missingRun = 0;
      return slot;
    }
    // No input for this tick: assume the player kept doing what they were doing, briefly.
    conn.stats.missing++;
    conn.missingRun++;
    return repeatInput(conn.lastInput, tick, conn.missingRun);
  }

  /** Advance the room by exactly one tick and send snapshots when due. */
  step(): void {
    this.lastStepAt = this.now();
    const w = this.world;
    stepWorld(w, this.env, (id, tick) => this.inputFor(id, tick), this.lagCompensation ? this.history.rewinder(w.tick + 1) : null);
    this.history.record(w);
    if (w.events.length > 0) {
      this.onEvents?.(w.events);
      for (const conn of this.conns.values()) {
        for (const e of w.events) {
          if (e.to && !e.to.includes(conn.playerId)) continue;
          conn.events.push(e);
        }
        const over = conn.events.length - MAX_PENDING_EVENTS;
        if (over > 0) {
          conn.events.splice(0, over);
          conn.eventBase += over;
        }
      }
      w.events.length = 0;
    }
    if (this.world.tick % SNAPSHOT_INTERVAL === 0) this.broadcastSnapshot();
  }

  private broadcastSnapshot(): void {
    const heroes = this.env.heroes;
    const views = this.world.players.map((p) => {
      const h = heroes[p.hero]!;
      return viewOf(p, h.ultimate.chargeCost, h.primary.charge ? secToTicks(h.primary.charge.maxTime) : 0);
    });
    for (const conn of this.conns.values()) {
      const self = findPlayer(this.world, conn.playerId) ?? null;
      this.send(conn, encodeSnapshot({ tick: this.world.tick, inputMargin: conn.marginMin, self, players: views, entities: this.world.entities, eventBase: conn.eventBase, events: conn.events }));
      conn.marginMin = NO_MARGIN;
    }
  }

  private send(conn: Conn, data: Uint8Array): void {
    if (conn.closed) return;
    this.bytesSent += data.byteLength;
    conn.transport.send(data);
  }

  private drop(conn: Conn, reason: string): void {
    conn.closed = true;
    conn.transport.close(reason);
    this.leave(conn);
  }
}
