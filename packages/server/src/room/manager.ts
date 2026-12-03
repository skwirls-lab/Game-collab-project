import {
  DecodeError, MAX_ROOMS, MODES, Msg, PROTOCOL_VERSION, TICK_MS, createEnv, decodeClientMsg, encodeReject, mapForMode,
  type ModeId, type SimEnv,
} from '@game/shared';
import { Room, type Conn, type Transport } from './room';

export interface ManagerOptions {
  /** Mode of rooms whose creator names none. */
  defaultMode?: ModeId;
  now: () => number;
  /** Uniform random float in [0,1); used for room codes and tokens only, never for gameplay. */
  random: () => number;
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Owns every room in the process and routes new connections to them. */
export class RoomManager {
  readonly rooms = new Map<string, Room>();
  /** One environment per map: collision worlds are immutable, so rooms share them. */
  private readonly envs = new Map<string, SimEnv>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Connections that have not yet joined a room. */
  private readonly pending = new Set<Transport>();
  private shutReason: string | null = null;

  constructor(private readonly opts: ManagerOptions) {}

  private envFor(mode: ModeId): SimEnv {
    const map = mapForMode(mode);
    let env = this.envs.get(map.id);
    if (!env) {
      env = createEnv(map);
      this.envs.set(map.id, env);
    }
    return env;
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(this.opts.random() * CODE_LETTERS.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  createRoom(code = this.newCode(), mode: ModeId = this.opts.defaultMode ?? 'control'): Room {
    const room = new Room({
      code,
      mode,
      env: this.envFor(mode),
      now: this.opts.now,
      randomToken: () => (Math.floor(this.opts.random() * 0xfffffffe) + 1) >>> 0,
      seed: Math.floor(this.opts.random() * 0xffffffff) >>> 0,
    });
    this.rooms.set(code, room);
    return room;
  }

  /**
   * Attach a new connection. Returns a handler for its incoming messages and one for its closing.
   * The first message must be a Hello naming a room (or empty to create one).
   */
  connect(transport: Transport): { onMessage: (data: Uint8Array) => void; onClose: () => void } {
    let room: Room | null = null;
    let conn: Conn | null = null;
    const reject = (reason: string): void => {
      transport.send(encodeReject(reason));
      transport.close(reason);
    };
    if (this.shutReason !== null) {
      reject(this.shutReason);
      return { onMessage: () => undefined, onClose: () => undefined };
    }
    this.pending.add(transport);
    return {
      onMessage: (data) => {
        if (room && conn) return room.handleMessage(conn, data);
        if (!this.pending.delete(transport)) return; // already rejected, or the server has shut down
        try {
          const msg = decodeClientMsg(data);
          if (msg.type !== Msg.Hello) return reject('expected hello');
          if (msg.version !== PROTOCOL_VERSION) return reject('version mismatch: please reload');
          const code = msg.room.toUpperCase();
          let target = code ? this.rooms.get(code) : undefined;
          if (code && !target && !/^[A-Z]{4}$/.test(code)) return reject('bad room code');
          if (!target) {
            if (this.rooms.size >= MAX_ROOMS) return reject('server full');
            const mode = MODES.find((m) => m === msg.mode);
            target = this.createRoom(code || undefined, mode);
          }
          const joined = target.join(transport, msg.name.slice(0, 16) || 'Player', msg.hero, msg.token);
          if (!joined) return reject('room full');
          room = target;
          conn = joined;
        } catch (e) {
          if (e instanceof DecodeError) reject('malformed hello');
          else throw e;
        }
      },
      onClose: () => {
        this.pending.delete(transport);
        if (room && conn) {
          conn.closed = true;
          room.leave(conn);
          if (room.isEmpty) this.rooms.delete(room.code);
        }
      },
    };
  }

  /** Step every room once. */
  stepAll(): void {
    for (const room of this.rooms.values()) {
      room.step();
      // A room kept open for someone to reconnect to is closed once nobody can come back.
      if (room.isEmpty) this.rooms.delete(room.code);
    }
  }

  /** Run rooms in real time with a drift-corrected fixed step. */
  start(): void {
    let next = this.opts.now() + TICK_MS;
    this.timer = setInterval(() => {
      const now = this.opts.now();
      let steps = 0;
      while (now >= next && steps < 5) {
        this.stepAll();
        next += TICK_MS;
        steps++;
      }
      // Fell far behind (a stall): skip ahead instead of spiralling.
      if (now - next > 250) next = now + TICK_MS;
    }, 2);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Stop for good (the process is exiting or restarting). Every connected client receives a Reject
   * carrying `reason` and is disconnected; later connections are turned away with the same reason.
   */
  shutdown(reason = 'server restarting'): void {
    this.stop();
    this.shutReason = reason;
    for (const room of this.rooms.values()) room.close(reason);
    this.rooms.clear();
    for (const transport of [...this.pending]) {
      transport.send(encodeReject(reason));
      transport.close(reason);
    }
    this.pending.clear();
  }
}
