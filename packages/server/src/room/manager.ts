import {
  DecodeError, MAX_ROOMS, Msg, PROTOCOL_VERSION, TICK_MS, createEnv, decodeClientMsg, encodeReject,
  type MapDef, type SimEnv,
} from '@game/shared';
import { Room, type Conn, type Transport } from './room';

export interface ManagerOptions {
  map: MapDef;
  now: () => number;
  /** Uniform random float in [0,1); used for room codes and tokens only, never for gameplay. */
  random: () => number;
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Owns every room in the process and routes new connections to them. */
export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private readonly env: SimEnv;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly opts: ManagerOptions) {
    // The collision world is immutable, so every room shares one.
    this.env = createEnv(opts.map);
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(this.opts.random() * CODE_LETTERS.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  createRoom(code = this.newCode()): Room {
    const room = new Room({
      code,
      env: this.env,
      now: this.opts.now,
      randomToken: () => (Math.floor(this.opts.random() * 0xfffffffe) + 1) >>> 0,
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
    return {
      onMessage: (data) => {
        if (room && conn) return room.handleMessage(conn, data);
        try {
          const msg = decodeClientMsg(data);
          if (msg.type !== Msg.Hello) return reject('expected hello');
          if (msg.version !== PROTOCOL_VERSION) return reject('version mismatch: please reload');
          const code = msg.room.toUpperCase();
          let target = code ? this.rooms.get(code) : undefined;
          if (code && !target && !/^[A-Z]{4}$/.test(code)) return reject('bad room code');
          if (!target) {
            if (this.rooms.size >= MAX_ROOMS) return reject('server full');
            target = this.createRoom(code || undefined);
          }
          const joined = target.join(transport, msg.name.slice(0, 16) || 'Player', msg.hero);
          if (!joined) return reject('room full');
          room = target;
          conn = joined;
        } catch (e) {
          if (e instanceof DecodeError) reject('malformed hello');
          else throw e;
        }
      },
      onClose: () => {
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
    for (const room of this.rooms.values()) room.step();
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
}
