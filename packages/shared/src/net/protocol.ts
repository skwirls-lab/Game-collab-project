import { INPUT_REDUNDANCY, MAX_PLAYERS, PROTOCOL_VERSION } from '../constants';
import { ByteReader, ByteWriter, DecodeError } from '../math/bytes';
import { dequantAngle, dequantPos, dequantVel, quantAngle, quantPos, quantVel } from '../math/quant';
import { MODES, PHASES, type MatchPhase, type MatchState, type ModeId } from '../match/match';
import { ANNOUNCE_CODES, EVENT_KINDS, type GameEvent } from '../sim/events';
import { STATUS_TYPES, type InputCmd, type PlayerState, type StatusInst } from '../sim/types';
import { ENTITY_KINDS, type Entity, type EntityKind } from '../sim/world';

// ---------------------------------------------------------------------------------------------
// Message types. The first byte of every message is its type.
// ---------------------------------------------------------------------------------------------
export const Msg = {
  Hello: 1,
  Welcome: 2,
  Input: 3,
  Snapshot: 4,
  Ping: 5,
  Pong: 6,
  Reject: 7,
  Command: 8,
  Roster: 9,
} as const;

export interface HelloMsg {
  type: typeof Msg.Hello;
  version: number;
  name: string;
  /** Room code to join; empty to create a new room. */
  room: string;
  /** Reconnect token from an earlier Welcome, or 0. */
  token: number;
  /** Requested hero id, or empty for the room's default. */
  hero: string;
  /** Mode for a room this Hello creates: a `ModeId`, or empty for the server's default. Ignored when joining. */
  mode: string;
}
export interface WelcomeMsg {
  type: typeof Msg.Welcome;
  playerId: number;
  /** The server tick at the moment of joining. */
  tick: number;
  room: string;
  token: number;
  mapId: string;
}
export interface InputMsg {
  type: typeof Msg.Input;
  /** Newest first; consecutive ticks counting down. */
  inputs: InputCmd[];
  /** Highest event id the client has processed. */
  ackEvent: number;
}
export interface PingMsg {
  type: typeof Msg.Ping;
  clientTime: number;
}
export interface PongMsg {
  type: typeof Msg.Pong;
  clientTime: number;
  /** Fractional server tick when the pong was sent. */
  serverTick: number;
}
/** Lobby and match requests. `arg` depends on the command. */
export const Cmd = {
  /** Leave the lobby for hero select. */
  Start: 1,
  /** arg 1 = ready, 0 = not ready (hero select). */
  Ready: 2,
  /** arg = hero index. Honoured in hero select, in the spawn room or while waiting to respawn. */
  Hero: 3,
  /** arg = team (lobby only). */
  Team: 4,
  /** arg = index into MODES (lobby only; control or tdm). */
  Mode: 5,
  /** arg = bot difficulty 0..2 (lobby only). */
  BotLevel: 6,
  /** arg 1 = short match, 0 = standard (lobby only). */
  Short: 7,
} as const;
export interface CommandMsg {
  type: typeof Msg.Command;
  cmd: number;
  arg: number;
}

/** One line of the lobby list and scoreboard. */
export interface RosterEntry {
  id: number;
  team: number;
  bot: boolean;
  ready: boolean;
  connected: boolean;
  /** Chosen hero index, or -1 before a pick. */
  hero: number;
  name: string;
  kills: number;
  deaths: number;
  damage: number;
  healing: number;
}
export interface RosterMsg {
  type: typeof Msg.Roster;
  botLevel: number;
  entries: RosterEntry[];
}

/** The match as clients see it. */
export interface MatchView {
  mode: ModeId;
  phase: MatchPhase;
  short: boolean;
  phaseTicks: number;
  playTicks: number;
  /** Control: progress in percent (two decimals). Deathmatch: eliminations. */
  score: [number, number];
  owner: number;
  capTeam: number;
  /** 0..1 in steps of 1/255. */
  capProgress: number;
  contested: boolean;
  overtime: boolean;
  winner: number;
  /** Bit i set while health pack i is available. */
  packs: number;
}

export const matchViewOf = (m: MatchState, packs: readonly number[]): MatchView => {
  let mask = 0;
  for (let i = 0; i < packs.length && i < 8; i++) if (packs[i] === 0) mask |= 1 << i;
  return {
    mode: m.mode, phase: m.phase, short: m.short, phaseTicks: m.phaseTicks, playTicks: m.playTicks, score: m.score, owner: m.owner, capTeam: m.capTeam,
    capProgress: m.capProgress, contested: m.contested, overtime: m.overtime, winner: m.winner, packs: mask,
  };
};

export interface RejectMsg {
  type: typeof Msg.Reject;
  reason: string;
}

/** What every client is told about every player (quantised). */
export interface PlayerView {
  id: number;
  team: number;
  hero: number;
  alive: boolean;
  grounded: boolean;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  yaw: number;
  pitch: number;
  health: number;
  bonusHealth: number;
  /** 0..100 */
  ultPct: number;
  ultActive: boolean;
  /** Bit i set when status STATUS_TYPES[i] is active. */
  statusMask: number;
  reloading: boolean;
  dashing: boolean;
  leaping: boolean;
  /** Ability being wound up: -1 none, 0..2 slot. */
  castSlot: number;
  /** Low byte of the shot counter, so observers can show each shot. */
  shotSeq: number;
  /** 0..255 fraction of a charged shot. */
  charge: number;
}

/** What clients are told about an ability-made object. */
export interface EntityView {
  id: number;
  kind: EntityKind;
  team: number;
  owner: number;
  hero: number;
  slot: number;
  prim: number;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  yaw: number;
  ttl: number;
  hp: number;
}

/** Most events one snapshot carries; the rest wait for the next. */
export const MAX_EVENTS_PER_SNAPSHOT = 24;
export const MAX_ENTITIES = 64;

export interface SnapshotMsg {
  type: typeof Msg.Snapshot;
  tick: number;
  /** How many ticks early the receiving client's inputs have been arriving (minimum since the last snapshot). */
  inputMargin: number;
  /** Full-precision state of the receiving player, for prediction. Null when spectating. */
  self: PlayerState | null;
  players: PlayerView[];
  entities: EntityView[];
  /**
   * Events the receiving client has not yet acknowledged, oldest first, with consecutive ids
   * starting at `eventBase`. They are resent in every snapshot until acknowledged.
   */
  eventBase: number;
  events: GameEvent[];
  match: MatchView;
}

export type ClientMsg = HelloMsg | InputMsg | PingMsg | CommandMsg;
export type ServerMsg = WelcomeMsg | SnapshotMsg | PongMsg | RejectMsg | RosterMsg;

// ---------------------------------------------------------------------------------------------
// Input quantisation. The client must simulate with exactly the values the server will decode.
// ---------------------------------------------------------------------------------------------
const PITCH_LIMIT = Math.PI / 2 - 0.01;
const quantMove = (v: number): number => Math.max(-127, Math.min(127, Math.round(v * 127)));
const quantPitch = (p: number): number => Math.round((Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p)) / (Math.PI / 2)) * 32767);
const dequantPitch = (q: number): number => (q / 32767) * (Math.PI / 2);
/** View time is sent as how far behind the input tick it is, in 1/256 ticks. */
const quantViewLag = (tick: number, viewTick: number): number => Math.max(0, Math.min(65535, Math.round((tick - viewTick) * 256)));

/** Round an input to what survives the wire, so client prediction matches the server bit for bit. */
export const quantizeInput = (c: InputCmd): InputCmd => ({
  tick: c.tick >>> 0,
  moveX: quantMove(c.moveX) / 127,
  moveZ: quantMove(c.moveZ) / 127,
  yaw: dequantAngle(quantAngle(c.yaw)),
  pitch: dequantPitch(quantPitch(c.pitch)),
  buttons: c.buttons & 0xff,
  viewTick: c.tick - quantViewLag(c.tick, c.viewTick) / 256,
});

// ---------------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------------
const w = new ByteWriter(1024);
const u16c = (v: number): number => (v < 0 ? 0 : v > 65535 ? 65535 : Math.round(v));

export const encodeHello = (m: Omit<HelloMsg, 'type' | 'version' | 'hero' | 'mode'> & { hero?: string; mode?: string }): Uint8Array =>
  w.reset().u8(Msg.Hello).u8(PROTOCOL_VERSION).str(m.name).str(m.room).u32(m.token).str(m.hero ?? '').str(m.mode ?? '').finish();

export const encodeCommand = (cmd: number, arg = 0): Uint8Array => w.reset().u8(Msg.Command).u8(cmd).i8(arg).finish();

export const encodeRoster = (m: Omit<RosterMsg, 'type'>): Uint8Array => {
  w.reset().u8(Msg.Roster).u8(m.botLevel).u8(m.entries.length);
  for (const e of m.entries) {
    w.u8(e.id).u8((e.team & 1) | (e.bot ? 2 : 0) | (e.ready ? 4 : 0) | (e.connected ? 8 : 0)).i8(e.hero).str(e.name);
    w.u8(Math.min(255, e.kills)).u8(Math.min(255, e.deaths)).u16(u16c(e.damage)).u16(u16c(e.healing));
  }
  return w.finish();
};

export const encodeWelcome = (m: Omit<WelcomeMsg, 'type'>): Uint8Array =>
  w.reset().u8(Msg.Welcome).u8(m.playerId).u32(m.tick).str(m.room).u32(m.token).str(m.mapId).finish();

export const encodeReject = (reason: string): Uint8Array => w.reset().u8(Msg.Reject).str(reason).finish();

export const encodePing = (clientTime: number): Uint8Array => w.reset().u8(Msg.Ping).f64(clientTime).finish();

export const encodePong = (clientTime: number, serverTick: number): Uint8Array =>
  w.reset().u8(Msg.Pong).f64(clientTime).f64(serverTick).finish();

/** `inputs` newest first, on consecutive descending ticks. */
export const encodeInput = (inputs: InputCmd[], ackEvent: number): Uint8Array => {
  const n = Math.min(inputs.length, INPUT_REDUNDANCY + 1);
  w.reset().u8(Msg.Input).u32(ackEvent).u8(n).u32(inputs[0]!.tick);
  for (let i = 0; i < n; i++) {
    const c = inputs[i]!;
    w.i8(quantMove(c.moveX)).i8(quantMove(c.moveZ)).u16(quantAngle(c.yaw)).i16(quantPitch(c.pitch)).u8(c.buttons).u16(quantViewLag(c.tick, c.viewTick));
  }
  return w.finish();
};

const writeSelf = (p: PlayerState): void => {
  w.u8(p.id).u8(p.team).u8(p.hero);
  w.u8((p.alive ? 1 : 0) | (p.grounded ? 2 : 0) | (p.leaping ? 4 : 0));
  w.f32(p.pos.x).f32(p.pos.y).f32(p.pos.z).f32(p.vel.x).f32(p.vel.y).f32(p.vel.z);
  w.u16(quantAngle(p.yaw)).i16(quantPitch(p.pitch));
  w.u8(p.dashTicks).f32(p.dashVx).f32(p.dashVz).i8(p.leapSlot);
  w.f32(p.health).f32(p.bonusHealth).u16(p.bonusTicks).u16(p.respawnTicks);
  w.f32(p.ammo).u16(p.reloadTicks).u16(p.fireTicks).u16(p.chargeTicks).u32(p.shotSeq);
  w.u16(p.cd[0]).u16(p.cd[1]).f32(p.ult).u16(p.ultActiveTicks).i8(p.castSlot).u16(p.castTicks);
  w.u8(p.prevButtons);
  w.u8(p.statuses.length);
  for (const s of p.statuses) w.u8(STATUS_TYPES.indexOf(s.type)).f32(s.mag).u16(Math.min(65535, s.ticks)).u8(s.src);
};

export const statusMaskOf = (p: PlayerState): number => {
  let m = 0;
  for (const s of p.statuses) m |= 1 << STATUS_TYPES.indexOf(s.type);
  return m;
};

/** Public view of a player. `ultCost` and `chargeMax` come from hero data. */
export const viewOf = (p: PlayerState, ultCost: number, chargeMaxTicks: number): PlayerView => ({
  id: p.id,
  team: p.team,
  hero: p.hero,
  alive: p.alive,
  grounded: p.grounded,
  pos: p.pos,
  vel: p.vel,
  yaw: p.yaw,
  pitch: p.pitch,
  health: p.health,
  bonusHealth: p.bonusHealth,
  ultPct: ultCost > 0 ? Math.min(100, Math.floor((p.ult / ultCost) * 100)) : 0,
  ultActive: p.ultActiveTicks > 0,
  statusMask: statusMaskOf(p),
  reloading: p.reloadTicks > 0,
  dashing: p.dashTicks > 0,
  leaping: p.leaping,
  castSlot: p.castSlot,
  shotSeq: p.shotSeq & 0xff,
  charge: chargeMaxTicks > 0 ? Math.min(255, Math.round((p.chargeTicks / chargeMaxTicks) * 255)) : 0,
});

const writeView = (v: PlayerView): void => {
  w.u8(v.id | (v.team << 3) | ((v.castSlot + 1) << 4) | (v.alive ? 0x40 : 0) | (v.grounded ? 0x80 : 0));
  w.u8((v.hero & 0x0f) | (v.ultActive ? 0x10 : 0) | (v.reloading ? 0x20 : 0) | (v.dashing ? 0x40 : 0) | (v.leaping ? 0x80 : 0));
  w.u16(quantPos(v.pos.x)).u16(quantPos(v.pos.y)).u16(quantPos(v.pos.z));
  w.i8(quantVel(v.vel.x)).i8(quantVel(v.vel.y)).i8(quantVel(v.vel.z));
  w.u16(quantAngle(v.yaw)).i16(quantPitch(v.pitch));
  w.u16(Math.max(0, Math.min(65535, Math.ceil(v.health)))).u8(Math.max(0, Math.min(255, Math.ceil(v.bonusHealth / 2))));
  w.u8(v.ultPct).u16(v.statusMask).u8(v.shotSeq).u8(v.charge);
};

const writePos = (p: { x: number; y: number; z: number }): void => {
  w.u16(quantPos(p.x)).u16(quantPos(p.y)).u16(quantPos(p.z));
};
/** Entity velocities: 2 cm/s steps in 16 bits. */
const EVEL = 50;
const i16c = (v: number): number => (v < -32767 ? -32767 : v > 32767 ? 32767 : Math.round(v));

const writeEntity = (e: EntityView | Entity): void => {
  w.u16(e.id).u8(ENTITY_KINDS.indexOf(e.kind) | (e.team << 3) | (e.slot << 4)).u8(e.owner | (e.hero << 3)).u8(e.prim);
  writePos(e.pos);
  w.i16(i16c(e.vel.x * EVEL)).i16(i16c(e.vel.y * EVEL)).i16(i16c(e.vel.z * EVEL));
  w.u16(quantAngle(e.yaw)).u16(u16c(e.ttl)).u16(u16c(e.hp));
};

const writeEvent = (e: GameEvent): void => {
  w.u8(EVENT_KINDS.indexOf(e.kind));
  switch (e.kind) {
    case 'hit':
      w.u8(e.attacker).u8(e.victim).u16(u16c(e.amount * 10)).u8((e.crit ? 1 : 0) | (e.killed ? 2 : 0));
      writePos(e.pos);
      break;
    case 'heal':
      w.u8(e.healer).u8(e.target).u16(u16c(e.amount * 10));
      break;
    case 'kill':
      w.u8(e.killer).u8(e.victim).u8(e.slot);
      break;
    case 'cast':
    case 'land':
      w.u8(e.player).u8(e.slot);
      break;
    case 'explode':
      writePos(e.pos);
      w.u8(e.hero).u8(e.slot | (e.team << 4));
      break;
    case 'respawn':
      w.u8(e.player);
      break;
    case 'pickup':
      w.u8(e.player).u8(e.pack);
      break;
    case 'announce':
      w.u8(ANNOUNCE_CODES.indexOf(e.code)).u8(e.team & 0xff);
      break;
    case 'barrierHit':
      w.u16(e.entity).u8(e.broke ? 1 : 0);
      writePos(e.pos);
      break;
  }
};

export const encodeSnapshot = (m: Omit<SnapshotMsg, 'type' | 'entities'> & { entities: readonly (EntityView | Entity)[] }): Uint8Array => {
  w.reset().u8(Msg.Snapshot).u32(m.tick).i8(Math.max(-127, Math.min(127, m.inputMargin)));
  w.u8(m.self ? 1 : 0);
  if (m.self) writeSelf(m.self);
  w.u8(m.players.length);
  for (const v of m.players) writeView(v);
  const ne = Math.min(m.entities.length, MAX_ENTITIES);
  w.u8(ne);
  for (let i = 0; i < ne; i++) writeEntity(m.entities[i]!);
  const nv = Math.min(m.events.length, MAX_EVENTS_PER_SNAPSHOT);
  w.u8(nv);
  if (nv > 0) {
    w.u32(m.eventBase);
    for (let i = 0; i < nv; i++) writeEvent(m.events[i]!);
  }
  const t = m.match;
  w.u8(PHASES.indexOf(t.phase) | (MODES.indexOf(t.mode) << 3)).u16(u16c(t.phaseTicks)).u16(u16c(t.playTicks));
  w.u16(u16c(t.score[0] * 100)).u16(u16c(t.score[1] * 100));
  w.u8((t.owner + 1) | ((t.capTeam + 1) << 2) | (t.contested ? 0x10 : 0) | (t.overtime ? 0x20 : 0) | (t.short ? 0x40 : 0));
  w.u8(Math.max(0, Math.min(255, Math.round(t.capProgress * 255)))).i8(t.winner).u8(t.packs);
  return w.finish();
};

// ---------------------------------------------------------------------------------------------
// Decoding. Any malformed message throws DecodeError; nothing else escapes.
// ---------------------------------------------------------------------------------------------
const readSelf = (r: ByteReader): PlayerState => {
  const id = r.u8();
  const team = r.u8();
  const hero = r.u8();
  const flags = r.u8();
  const pos = { x: r.f32(), y: r.f32(), z: r.f32() };
  const vel = { x: r.f32(), y: r.f32(), z: r.f32() };
  const yaw = dequantAngle(r.u16());
  const pitch = dequantPitch(r.i16());
  const dashTicks = r.u8();
  const dashVx = r.f32();
  const dashVz = r.f32();
  const leapSlot = r.i8();
  const health = r.f32();
  const bonusHealth = r.f32();
  const bonusTicks = r.u16();
  const respawnTicks = r.u16();
  const ammo = r.f32();
  const reloadTicks = r.u16();
  const fireTicks = r.u16();
  const chargeTicks = r.u16();
  const shotSeq = r.u32();
  const cd: [number, number] = [r.u16(), r.u16()];
  const ult = r.f32();
  const ultActiveTicks = r.u16();
  const castSlot = r.i8();
  const castTicks = r.u16();
  const prevButtons = r.u8();
  const n = r.u8();
  if (n > 32) throw new DecodeError('too many statuses');
  const statuses: StatusInst[] = [];
  for (let i = 0; i < n; i++) {
    const type = STATUS_TYPES[r.u8()];
    if (!type) throw new DecodeError('bad status');
    statuses.push({ type, mag: r.f32(), ticks: r.u16(), src: r.u8() });
  }
  return {
    id, team, hero,
    alive: (flags & 1) !== 0,
    grounded: (flags & 2) !== 0,
    leaping: (flags & 4) !== 0,
    pos, vel, yaw, pitch, dashTicks, dashVx, dashVz, leapSlot,
    health, bonusHealth, bonusTicks, respawnTicks,
    ammo, reloadTicks, fireTicks, chargeTicks, shotSeq,
    cd, ult, ultActiveTicks, castSlot, castTicks, statuses, prevButtons,
  };
};

const readView = (r: ByteReader): PlayerView => {
  const a = r.u8();
  const b = r.u8();
  const pos = { x: dequantPos(r.u16()), y: dequantPos(r.u16()), z: dequantPos(r.u16()) };
  const vel = { x: dequantVel(r.i8()), y: dequantVel(r.i8()), z: dequantVel(r.i8()) };
  return {
    id: a & 0x07,
    team: (a >> 3) & 1,
    castSlot: ((a >> 4) & 3) - 1,
    alive: (a & 0x40) !== 0,
    grounded: (a & 0x80) !== 0,
    hero: b & 0x0f,
    ultActive: (b & 0x10) !== 0,
    reloading: (b & 0x20) !== 0,
    dashing: (b & 0x40) !== 0,
    leaping: (b & 0x80) !== 0,
    pos,
    vel,
    yaw: dequantAngle(r.u16()),
    pitch: dequantPitch(r.i16()),
    health: r.u16(),
    bonusHealth: r.u8() * 2,
    ultPct: r.u8(),
    statusMask: r.u16(),
    shotSeq: r.u8(),
    charge: r.u8(),
  };
};

const readPos = (r: ByteReader): { x: number; y: number; z: number } => ({ x: dequantPos(r.u16()), y: dequantPos(r.u16()), z: dequantPos(r.u16()) });

const readEntity = (r: ByteReader): EntityView => {
  const id = r.u16();
  const a = r.u8();
  const b = r.u8();
  const kind = ENTITY_KINDS[a & 7];
  if (!kind) throw new DecodeError('bad entity kind');
  const prim = r.u8();
  const pos = readPos(r);
  const vel = { x: r.i16() / EVEL, y: r.i16() / EVEL, z: r.i16() / EVEL };
  return { id, kind, team: (a >> 3) & 1, slot: (a >> 4) & 3, owner: b & 7, hero: b >> 3, prim, pos, vel, yaw: dequantAngle(r.u16()), ttl: r.u16(), hp: r.u16() };
};

const readEvent = (r: ByteReader): GameEvent => {
  const kind = EVENT_KINDS[r.u8()];
  switch (kind) {
    case 'hit': {
      const attacker = r.u8();
      const victim = r.u8();
      const amount = r.u16() / 10;
      const f = r.u8();
      return { kind, attacker, victim, amount, crit: (f & 1) !== 0, killed: (f & 2) !== 0, pos: readPos(r) };
    }
    case 'heal':
      return { kind, healer: r.u8(), target: r.u8(), amount: r.u16() / 10 };
    case 'kill':
      return { kind, killer: r.u8(), victim: r.u8(), slot: r.u8() };
    case 'cast':
    case 'land':
      return { kind, player: r.u8(), slot: r.u8() };
    case 'explode': {
      const pos = readPos(r);
      const hero = r.u8();
      const b = r.u8();
      return { kind, pos, hero, slot: b & 0x0f, team: b >> 4 };
    }
    case 'respawn':
      return { kind, player: r.u8() };
    case 'pickup':
      return { kind, player: r.u8(), pack: r.u8() };
    case 'announce': {
      const code = ANNOUNCE_CODES[r.u8()];
      if (!code) throw new DecodeError('bad announce code');
      const t = r.u8();
      return { kind, code, team: t === 255 ? -1 : t };
    }
    case 'barrierHit': {
      const entity = r.u16();
      const broke = r.u8() !== 0;
      return { kind, entity, broke, pos: readPos(r) };
    }
    default:
      throw new DecodeError('bad event kind');
  }
};

export const decodeClientMsg = (data: Uint8Array): ClientMsg => {
  const r = new ByteReader(data);
  const type = r.u8();
  switch (type) {
    case Msg.Hello: {
      const version = r.u8();
      return { type, version, name: r.str(), room: r.str(), token: r.u32(), hero: r.str(), mode: r.str() };
    }
    case Msg.Command:
      return { type, cmd: r.u8(), arg: r.i8() };
    case Msg.Input: {
      const ackEvent = r.u32();
      const n = r.u8();
      if (n < 1 || n > INPUT_REDUNDANCY + 1) throw new DecodeError('bad input count');
      const newest = r.u32();
      const inputs: InputCmd[] = [];
      for (let i = 0; i < n; i++) {
        const tick = newest - i;
        if (tick < 0) throw new DecodeError('bad input tick');
        const moveX = r.i8() / 127;
        const moveZ = r.i8() / 127;
        const yaw = dequantAngle(r.u16());
        const pitch = dequantPitch(r.i16());
        const buttons = r.u8();
        const viewTick = tick - r.u16() / 256;
        inputs.push({ tick, moveX: Math.max(-1, moveX), moveZ: Math.max(-1, moveZ), yaw, pitch, buttons, viewTick });
      }
      return { type, inputs, ackEvent };
    }
    case Msg.Ping:
      return { type, clientTime: r.f64() };
    default:
      throw new DecodeError(`unknown client message type ${type}`);
  }
};

export const decodeServerMsg = (data: Uint8Array): ServerMsg => {
  const r = new ByteReader(data);
  const type = r.u8();
  switch (type) {
    case Msg.Welcome:
      return { type, playerId: r.u8(), tick: r.u32(), room: r.str(), token: r.u32(), mapId: r.str() };
    case Msg.Reject:
      return { type, reason: r.str() };
    case Msg.Pong:
      return { type, clientTime: r.f64(), serverTick: r.f64() };
    case Msg.Snapshot: {
      const tick = r.u32();
      const inputMargin = r.i8();
      const self = r.u8() ? readSelf(r) : null;
      const n = r.u8();
      if (n > MAX_PLAYERS) throw new DecodeError('too many players');
      const players: PlayerView[] = [];
      for (let i = 0; i < n; i++) players.push(readView(r));
      const ne = r.u8();
      if (ne > MAX_ENTITIES) throw new DecodeError('too many entities');
      const entities: EntityView[] = [];
      for (let i = 0; i < ne; i++) entities.push(readEntity(r));
      const nv = r.u8();
      if (nv > MAX_EVENTS_PER_SNAPSHOT) throw new DecodeError('too many events');
      const events: GameEvent[] = [];
      let eventBase = 0;
      if (nv > 0) {
        eventBase = r.u32();
        for (let i = 0; i < nv; i++) events.push(readEvent(r));
      }
      const a = r.u8();
      const phase = PHASES[a & 7];
      const mode = MODES[a >> 3];
      if (!phase || !mode) throw new DecodeError('bad match state');
      const phaseTicks = r.u16();
      const playTicks = r.u16();
      const score: [number, number] = [r.u16() / 100, r.u16() / 100];
      const f = r.u8();
      const match: MatchView = {
        mode, phase, short: (f & 0x40) !== 0, phaseTicks, playTicks, score,
        owner: (f & 3) - 1, capTeam: ((f >> 2) & 3) - 1, contested: (f & 0x10) !== 0, overtime: (f & 0x20) !== 0,
        capProgress: r.u8() / 255, winner: r.i8(), packs: r.u8(),
      };
      return { type, tick, inputMargin, self, players, entities, eventBase, events, match };
    }
    case Msg.Roster: {
      const botLevel = r.u8();
      const n = r.u8();
      if (n > MAX_PLAYERS) throw new DecodeError('too many roster entries');
      const entries: RosterEntry[] = [];
      for (let i = 0; i < n; i++) {
        const id = r.u8();
        const fl = r.u8();
        entries.push({
          id, team: fl & 1, bot: (fl & 2) !== 0, ready: (fl & 4) !== 0, connected: (fl & 8) !== 0, hero: r.i8(), name: r.str(),
          kills: r.u8(), deaths: r.u8(), damage: r.u16(), healing: r.u16(),
        });
      }
      return { type, botLevel, entries };
    }
    default:
      throw new DecodeError(`unknown server message type ${type}`);
  }
};
