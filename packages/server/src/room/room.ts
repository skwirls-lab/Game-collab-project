import {
  Cmd, DecodeError, HitboxHistory, MAX_PLAYERS, MODES, Msg, RECONNECT_GRACE_TICKS, SNAPSHOT_INTERVAL, TEAM_SIZE, TICK_MS, TICK_RATE,
  autoPickHero, createBot, hashCombine, beginCountdown, beginHeroSelect, canSwapHero, decodeClientMsg, emptyInput, encodePong, encodeRoster,
  encodeReject, encodeSnapshot, encodeWelcome, findPlayer, heroAvailable, idleBrain, isOpenEnded, isTestHero, matchViewOf, maxHealthOf, newMatch,
  newPlayerState, newWorld, repeatInput, secToTicks, spawnPlayer, statsOf, stepWorld, strafeBrain, swapHero, viewOf,
  type Brain, type CommandMsg, type GameEvent, type InputCmd, type InputMsg, type MapDef, type ModeId, type PlayerState,
  type RosterEntry, type SimCtx, type SimEnv, type WorldState,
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

/** A seat in the room: a human, a bot, or a bot keeping a disconnected human's place warm. */
export interface Slot {
  id: number;
  name: string;
  team: number;
  /** Permanently a bot (fill, or a practice dummy). */
  bot: boolean;
  conn: Conn | null;
  /** Reconnect token; 0 for bots. */
  token: number;
  ready: boolean;
  /** Chosen hero index, or -1. */
  pick: number;
  /** When set, this drives the player instead of network input. */
  brain: Brain | null;
  /** Ticks a disconnected human still has to come back. */
  graceTicks: number;
}

export interface RoomOptions {
  code: string;
  env: SimEnv;
  /** Wall-clock milliseconds; injected so tests can run in virtual time. */
  now: () => number;
  /** Source of reconnect tokens. */
  randomToken: () => number;
  /** `free` (the default) and `range` have no match flow: players spawn as they join. */
  mode?: ModeId;
  /** Judge shots against what the shooter saw. On by default; tests turn it off to prove it matters. */
  lagCompensation?: boolean;
  /** Hero index given to players who ask for none, in rooms without hero select. */
  defaultHero?: number;
  /** Makes the brain for a bot. `level` is the difficulty 0..2. */
  brainFor?: (level: number, seed: number) => Brain;
  /** Varies the bots between rooms. */
  seed?: number;
  botLevel?: number;
}

/** One match's authoritative simulation and its connected players. */
export class Room {
  readonly code: string;
  readonly env: SimEnv;
  readonly world: WorldState;
  readonly conns = new Map<number, Conn>();
  readonly slots = new Map<number, Slot>();
  private readonly now: () => number;
  private readonly randomToken: () => number;
  private readonly brainFor: (level: number, seed: number) => Brain;
  private readonly seed: number;
  private lastStepAt: number;
  private rosterDirty = true;
  private matchCount = 0;
  /** Set by `close`: the room takes no more players. */
  private shut = false;
  readonly history = new HitboxHistory();
  lagCompensation: boolean;
  defaultHero: number;
  botLevel: number;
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
    this.world = newWorld(opts.mode ?? 'free');
    const firstPlayable = this.env.heroes.findIndex((h) => !isTestHero(h));
    this.defaultHero = opts.defaultHero ?? (this.mode === 'range' && firstPlayable >= 0 ? firstPlayable : 0);
    this.brainFor = opts.brainFor ?? ((level, seed) => createBot(level, seed));
    this.botLevel = opts.botLevel ?? 1;
    this.seed = opts.seed ?? 1;
    if (this.mode === 'range') this.addRangeDummies();
  }

  get map(): MapDef {
    return this.env.map;
  }
  get mode(): ModeId {
    return this.world.match.mode;
  }
  private get ctx(): SimCtx {
    return { w: this.world, env: this.env, rewind: null };
  }
  /** True when nobody is connected and nobody can come back. */
  get isEmpty(): boolean {
    if (this.conns.size > 0) return false;
    for (const s of this.slots.values()) if (s.graceTicks > 0) return false;
    return true;
  }
  get humanCount(): number {
    return this.conns.size;
  }

  /** Fractional tick: the last completed tick plus progress toward the next. */
  tickFloat(): number {
    const frac = (this.now() - this.lastStepAt) / TICK_MS;
    return this.world.tick + Math.max(0, Math.min(1, frac));
  }

  // -------------------------------------------------------------------------------------------
  // Seats
  // -------------------------------------------------------------------------------------------
  private freeId(fromTop = false): number {
    for (let k = 0; k < MAX_PLAYERS; k++) {
      const i = fromTop ? MAX_PLAYERS - 1 - k : k;
      if (!this.slots.has(i)) return i;
    }
    return -1;
  }

  private teamCount(team: number): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.team === team) n++;
    return n;
  }

  private addSlot(id: number, name: string, team: number, hero: number, bot: boolean): { slot: Slot; player: PlayerState } {
    const slot: Slot = { id, name, team, bot, conn: null, token: 0, ready: false, pick: -1, brain: null, graceTicks: 0 };
    this.slots.set(id, slot);
    const player = newPlayerState(id, team, hero);
    player.alive = false;
    this.world.players.push(player);
    this.world.players.sort((a, b) => a.id - b.id);
    this.rosterDirty = true;
    return { slot, player };
  }

  private removeSlot(id: number): void {
    this.slots.delete(id);
    this.world.players = this.world.players.filter((p) => p.id !== id);
    this.rosterDirty = true;
  }

  private attach(slot: Slot, transport: Transport, name: string): Conn {
    if (!slot.token) slot.token = this.randomToken();
    slot.name = name;
    slot.bot = false;
    slot.brain = null;
    slot.graceTicks = 0;
    const conn = new Conn(slot.id, name, slot.token, transport);
    const player = findPlayer(this.world, slot.id)!;
    conn.lastInput = { ...emptyInput(this.world.tick), yaw: player.yaw };
    slot.conn = conn;
    this.conns.set(slot.id, conn);
    this.rosterDirty = true;
    this.send(conn, encodeWelcome({ playerId: slot.id, tick: this.world.tick, room: this.code, token: conn.token, mapId: this.map.id }));
    return conn;
  }

  /**
   * Seat a player. `token` reclaims a seat: one lost to a disconnect, or one still held by an older
   * connection of the same player (a network that died without closing the socket), which is then
   * closed. Returns null when there is no seat.
   */
  join(transport: Transport, name: string, heroId = '', token = 0): Conn | null {
    if (this.shut) return null;
    if (token) {
      for (const s of this.slots.values()) {
        if (s.token !== token) continue;
        if (s.conn) {
          // The token is the proof of identity, so the newer connection wins the seat.
          // The new one is attached first, so the room is never without the player in between.
          const old = s.conn;
          const conn = this.attach(s, transport, name);
          old.closed = true;
          old.transport.close('replaced by a newer connection');
          return conn;
        }
        if (s.graceTicks > 0) return this.attach(s, transport, name);
      }
    }
    const wanted = heroId ? this.env.heroes.findIndex((h) => h.id === heroId) : -1;
    const phase = this.world.match.phase;

    if (isOpenEnded(this.mode)) {
      const id = this.freeId();
      if (id < 0) return null;
      const team = this.mode === 'range' ? 0 : this.teamCount(0) <= this.teamCount(1) ? 0 : 1;
      const { slot, player } = this.addSlot(id, name, team, wanted >= 0 ? wanted : this.defaultHero, false);
      slot.pick = player.hero;
      spawnPlayer(this.ctx, player);
      return this.attach(slot, transport, name);
    }

    if (phase === 'lobby' || phase === 'heroSelect') {
      const id = this.freeId();
      if (id < 0) return null;
      let team = this.teamCount(0) <= this.teamCount(1) ? 0 : 1;
      if (this.teamCount(team) >= TEAM_SIZE) team = 1 - team;
      if (this.teamCount(team) >= TEAM_SIZE) return null;
      const { slot } = this.addSlot(id, name, team, 0, false);
      if (wanted >= 0 && !isTestHero(this.env.heroes[wanted]!) && heroAvailable(this.env.heroes, this.teamPicks(team, id), wanted)) slot.pick = wanted;
      return this.attach(slot, transport, name);
    }

    // A match is under way: take over a bot, on the side with fewer humans.
    const humans = [0, 0];
    for (const s of this.slots.values()) if (!s.bot) humans[s.team]!++;
    let seat: Slot | null = null;
    for (const s of this.slots.values()) {
      if (!s.bot) continue;
      if (!seat || humans[s.team]! < humans[seat.team]!) seat = s;
    }
    if (!seat) return null;
    seat.pick = findPlayer(this.world, seat.id)!.hero;
    return this.attach(seat, transport, name);
  }

  leave(conn: Conn): void {
    if (this.conns.get(conn.playerId) !== conn) return;
    this.conns.delete(conn.playerId);
    const slot = this.slots.get(conn.playerId);
    if (!slot) return;
    slot.conn = null;
    const phase = this.world.match.phase;
    if (isOpenEnded(this.mode) || phase === 'lobby' || phase === 'heroSelect') {
      this.removeSlot(slot.id);
      return;
    }
    // Mid-match: a bot plays the seat while the human may still come back.
    slot.brain = this.newBrain(slot.id);
    slot.graceTicks = RECONNECT_GRACE_TICKS;
    this.rosterDirty = true;
  }

  private newBrain(id: number): Brain {
    return this.brainFor(this.botLevel, hashCombine(this.seed, this.matchCount, id));
  }

  /** Hero indices chosen by a team's members, leaving out one seat. */
  private teamPicks(team: number, except = -1): number[] {
    const out: number[] = [];
    for (const s of this.slots.values()) if (s.team === team && s.id !== except && s.pick >= 0) out.push(s.pick);
    return out;
  }

  private addRangeDummies(): void {
    const heroes = this.env.heroes;
    const playable = heroes.map((h, i) => (isTestHero(h) ? -1 : i)).filter((i) => i >= 0);
    const heroAt = (k: number): number => (playable.length > 0 ? playable[k % playable.length]! : 0);
    // Seats are taken from the top so that the visitor gets id 0 and the first spawn point.
    const targets: Brain[] = [strafeBrain(4, 6 * TICK_RATE), idleBrain(), idleBrain()];
    targets.forEach((brain, k) => {
      const { slot, player } = this.addSlot(this.freeId(true), `Target ${3 - k}`, 1, heroAt(2 - k), true);
      slot.brain = brain;
      slot.pick = player.hero;
    });
    const { slot, player } = this.addSlot(this.freeId(true), 'Wounded ally', 0, heroAt(1), true);
    slot.brain = idleBrain();
    slot.pick = player.hero;
    this.world.woundedDummy = player.id;
    for (const p of this.world.players) spawnPlayer(this.ctx, p);
    player.health = maxHealthOf(this.env, player) * 0.4;
    // The ally waits at the second friendly spawn, so a visitor does not appear inside it.
    const beside = this.env.map.spawns.filter((sp) => sp.team === 0)[1];
    if (beside) {
      player.pos = { ...beside.pos };
      player.yaw = beside.yaw;
    }
    this.world.events.length = 0;
  }

  // -------------------------------------------------------------------------------------------
  // Match flow
  // -------------------------------------------------------------------------------------------
  /** Fill both teams with bots, settle everyone's hero and start the countdown. */
  private startCountdown(): void {
    this.matchCount++;
    for (const team of [0, 1]) {
      while (this.teamCount(team) < TEAM_SIZE) {
        const id = this.freeId();
        if (id < 0) break;
        const { slot } = this.addSlot(id, 'Bot', team, 0, true);
        slot.brain = this.newBrain(id);
      }
    }
    const heroes = this.env.heroes;
    for (const team of [0, 1]) {
      const members = [...this.slots.values()].filter((s) => s.team === team).sort((a, b) => Number(a.bot) - Number(b.bot) || a.id - b.id);
      for (const s of members) {
        if (s.pick < 0 || !heroes[s.pick]) {
          const auto = autoPickHero(heroes, this.teamPicks(team, s.id), this.matchCount + s.id);
          s.pick = auto >= 0 ? auto : 0;
        }
        findPlayer(this.world, s.id)!.hero = s.pick;
        if (s.bot) s.name = `${heroes[s.pick]!.display.name.split(' ')[0]} (bot)`;
      }
    }
    beginCountdown(this.ctx);
    this.rosterDirty = true;
  }

  /** After the results: drop the bots and anyone who never came back, and pick heroes again. */
  private rematch(): void {
    for (const s of [...this.slots.values()]) {
      if (s.bot || !s.conn) this.removeSlot(s.id);
      else s.ready = false;
    }
    beginHeroSelect(this.ctx);
    this.rosterDirty = true;
  }

  private stepFlow(): void {
    const m = this.world.match;
    if (m.phase === 'heroSelect') {
      let humans = 0, ready = 0;
      for (const s of this.slots.values()) {
        if (!s.conn) continue;
        humans++;
        if (s.ready) ready++;
      }
      if (humans > 0 && (m.phaseTicks === 0 || ready === humans)) this.startCountdown();
    } else if (m.phase === 'results' && m.phaseTicks === 0) {
      this.rematch();
    }
    for (const s of this.slots.values()) {
      if (s.graceTicks > 0 && --s.graceTicks === 0) {
        // Too late to come back: the seat is a bot's now.
        s.bot = true;
        s.token = 0;
        s.name = `${this.env.heroes[findPlayer(this.world, s.id)!.hero]!.display.name.split(' ')[0]} (bot)`;
        this.rosterDirty = true;
      }
    }
  }

  private handleCommand(conn: Conn, msg: CommandMsg): void {
    const slot = this.slots.get(conn.playerId);
    const player = findPlayer(this.world, conn.playerId);
    if (!slot || !player) return;
    const m = this.world.match;
    const open = isOpenEnded(this.mode);
    const before = !open && (m.phase === 'lobby' || m.phase === 'heroSelect');
    switch (msg.cmd) {
      case Cmd.Start:
        if (!open && m.phase === 'lobby') beginHeroSelect(this.ctx);
        break;
      case Cmd.Ready:
        if (m.phase === 'heroSelect') slot.ready = msg.arg !== 0;
        break;
      case Cmd.Hero: {
        const hero = this.env.heroes[msg.arg];
        if (!hero || (!open && isTestHero(hero))) break;
        // One of each hero per team applies to matches; the range and free play have no such limit.
        if (!open && !heroAvailable(this.env.heroes, this.teamPicks(slot.team, slot.id), msg.arg)) break;
        if (before) {
          slot.pick = msg.arg;
        } else if ((open || m.phase === 'countdown' || m.phase === 'playing') && canSwapHero(this.ctx, player)) {
          slot.pick = msg.arg;
          swapHero(this.ctx, player, msg.arg);
        }
        break;
      }
      case Cmd.Team:
        if (!open && m.phase === 'lobby' && (msg.arg === 0 || msg.arg === 1) && msg.arg !== slot.team && this.teamCount(msg.arg) < TEAM_SIZE) {
          slot.team = msg.arg;
          player.team = msg.arg;
          if (!heroAvailable(this.env.heroes, this.teamPicks(slot.team, slot.id), slot.pick)) slot.pick = -1;
        }
        break;
      case Cmd.Mode: {
        const mode = MODES[msg.arg];
        if (!open && m.phase === 'lobby' && (mode === 'control' || mode === 'tdm')) this.world.match = newMatch(mode, m.short);
        break;
      }
      case Cmd.Short:
        if (!open && m.phase === 'lobby') m.short = msg.arg !== 0;
        break;
      case Cmd.BotLevel:
        if (before) this.botLevel = Math.max(0, Math.min(2, msg.arg));
        break;
    }
    this.rosterDirty = true;
  }

  // -------------------------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------------------------
  /** Handle one message from a client. Malformed or abusive input closes the connection. */
  handleMessage(conn: Conn, data: Uint8Array): void {
    // A connection that has left (or was replaced) no longer speaks for its old seat, which may be someone else's by now.
    if (conn.closed || this.conns.get(conn.playerId) !== conn) return;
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
        case Msg.Command:
          this.handleCommand(conn, msg);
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
    const seat = this.slots.get(id);
    if (seat?.brain) {
      const self = findPlayer(this.world, id);
      // Bots see the present, so their shots need no rewinding.
      return self ? { ...seat.brain.think(this.world, this.env, self), tick, viewTick: tick } : emptyInput(tick);
    }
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
    this.stepFlow();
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
    if (this.rosterDirty || w.tick % TICK_RATE === 0) this.broadcastRoster();
    if (w.tick % SNAPSHOT_INTERVAL === 0) this.broadcastSnapshot();
  }

  roster(): RosterEntry[] {
    const out: RosterEntry[] = [];
    for (const s of this.slots.values()) {
      const st = statsOf(this.world, s.id);
      out.push({
        id: s.id, team: s.team, bot: s.bot, ready: s.ready, connected: s.conn !== null, hero: s.pick, name: s.name,
        kills: st.kills, deaths: st.deaths, damage: st.damage, healing: st.healing,
      });
    }
    return out.sort((a, b) => a.id - b.id);
  }

  private broadcastRoster(): void {
    this.rosterDirty = false;
    if (this.conns.size === 0) return;
    const data = encodeRoster({ botLevel: this.botLevel, entries: this.roster() }).slice();
    for (const conn of this.conns.values()) this.send(conn, data);
  }

  private broadcastSnapshot(): void {
    const heroes = this.env.heroes;
    const views = this.world.players.map((p) => {
      const h = heroes[p.hero]!;
      return viewOf(p, h.ultimate.chargeCost, h.primary.charge ? secToTicks(h.primary.charge.maxTime) : 0);
    });
    const match = matchViewOf(this.world.match, this.world.packs);
    for (const conn of this.conns.values()) {
      const self = findPlayer(this.world, conn.playerId) ?? null;
      this.send(conn, encodeSnapshot({
        tick: this.world.tick, inputMargin: conn.marginMin, self, players: views, entities: this.world.entities,
        eventBase: conn.eventBase, events: conn.events, match,
      }));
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

  /**
   * Shut the room down (the server is stopping). Every client is told why and disconnected, so
   * none is left waiting on a room that no longer exists; nobody can join or come back afterwards.
   */
  close(reason: string): void {
    this.shut = true;
    const reject = encodeReject(reason);
    const conns = [...this.conns.values()];
    this.conns.clear();
    for (const conn of conns) {
      this.send(conn, reject);
      conn.closed = true;
      conn.transport.close(reason);
    }
    for (const s of this.slots.values()) {
      s.conn = null;
      s.graceTicks = 0;
    }
  }
}
