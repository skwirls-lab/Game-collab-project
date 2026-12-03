import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../constants';
import { DecodeError } from '../math/bytes';
import { Prng } from '../math/prng';
import type { GameEvent } from '../sim/events';
import { newPlayerState, type InputCmd } from '../sim/types';
import { newMatch } from '../match/match';
import {
  Cmd, decodeClientMsg, decodeServerMsg, encodeCommand, encodeHello, encodeRoster, matchViewOf, type MatchView, type RosterEntry, encodeInput, encodePing, encodePong, encodeReject,
  encodeSnapshot, encodeWelcome, MAX_EVENTS_PER_SNAPSHOT, Msg, quantizeInput, viewOf, type EntityView, type SnapshotMsg,
} from './protocol';

const MATCH = matchViewOf(newMatch('free'), []);
const cmd = (tick: number, over: Partial<InputCmd> = {}): InputCmd =>
  quantizeInput({ tick, moveX: 0.3, moveZ: -1, yaw: 1.234, pitch: -0.4, buttons: 5, viewTick: tick - 9.37, ...over });

describe('protocol round trips', () => {
  it('hello / welcome / reject / ping / pong', () => {
    expect(decodeClientMsg(encodeHello({ name: 'Pip', room: 'ABCD', token: 77, hero: 'mender', mode: 'tdm' }))).toEqual({ type: Msg.Hello, version: PROTOCOL_VERSION, name: 'Pip', room: 'ABCD', token: 77, hero: 'mender', mode: 'tdm' });
    expect(decodeClientMsg(encodeCommand(Cmd.Hero, 5))).toEqual({ type: Msg.Command, cmd: Cmd.Hero, arg: 5 });
    expect(decodeServerMsg(encodeWelcome({ playerId: 3, tick: 123456, room: 'ABCD', token: 9, mapId: 'test-arena' }))).toEqual({
      type: Msg.Welcome, playerId: 3, tick: 123456, room: 'ABCD', token: 9, mapId: 'test-arena',
    });
    expect(decodeServerMsg(encodeReject('room full'))).toEqual({ type: Msg.Reject, reason: 'room full' });
    expect(decodeClientMsg(encodePing(1234.5))).toEqual({ type: Msg.Ping, clientTime: 1234.5 });
    expect(decodeServerMsg(encodePong(1234.5, 99.25))).toEqual({ type: Msg.Pong, clientTime: 1234.5, serverTick: 99.25 });
  });

  it('inputs survive exactly once quantised', () => {
    const inputs = [cmd(1000), cmd(999, { moveX: -1, buttons: 0 }), cmd(998, { yaw: -3 }), cmd(997)];
    const m = decodeClientMsg(encodeInput(inputs, 42));
    expect(m).toEqual({ type: Msg.Input, inputs, ackEvent: 42 });
  });

  it('quantizeInput is idempotent', () => {
    const rng = new Prng(5);
    for (let i = 0; i < 500; i++) {
      const c = quantizeInput({ tick: i + 300, moveX: rng.range(-1, 1), moveZ: rng.range(-1, 1), yaw: rng.range(-10, 10), pitch: rng.range(-2, 2), buttons: rng.int(64), viewTick: i + 300 - rng.range(0, 30) });
      expect(quantizeInput(c)).toEqual(c);
      expect(Math.abs(c.pitch)).toBeLessThan(Math.PI / 2);
    }
  });

  it('snapshot: self state round-trips at float32 precision, views are quantised', () => {
    const p = newPlayerState(2, 1, 0);
    p.pos = { x: 12.345678, y: 1.5, z: -7.25 };
    p.vel = { x: 5.5, y: -3.25, z: 0.75 };
    p.yaw = 2.5;
    p.pitch = -0.3;
    p.grounded = true;
    p.health = 137.5;
    p.bonusHealth = 50;
    p.ammo = 17;
    p.cd = [120, 0];
    p.ult = 512.5;
    p.statuses = [{ type: 'haste', mag: 0.25, ticks: 300, src: 2 }, { type: 'stun', mag: 1, ticks: 20, src: 4 }];
    p.dashTicks = 5;
    p.dashVx = 35;
    p.castSlot = 2;
    p.castTicks = 30;
    p.shotSeq = 70000;
    const snap: Omit<SnapshotMsg, 'type'> = { tick: 5000, inputMargin: 2, self: p, players: [viewOf(p, 1000, 0)], entities: [], eventBase: 0, events: [], match: MATCH };
    const out = decodeServerMsg(encodeSnapshot(snap)) as SnapshotMsg;
    expect(out.tick).toBe(5000);
    expect(out.inputMargin).toBe(2);
    const s = out.self!;
    expect(s.pos.x).toBeCloseTo(p.pos.x, 5);
    expect(s.vel).toEqual(p.vel);
    expect(s.statuses).toEqual(p.statuses);
    expect(s.cd).toEqual(p.cd);
    expect({ ...s, pos: 0, yaw: 0, pitch: 0 }).toEqual({ ...p, pos: 0, yaw: 0, pitch: 0 });
    const v = out.players[0]!;
    expect(v.id).toBe(2);
    expect(v.team).toBe(1);
    expect(v.castSlot).toBe(2);
    expect(Math.abs(v.pos.x - p.pos.x)).toBeLessThanOrEqual(0.005);
    expect(v.vel.x).toBe(5.5);
    expect(v.health).toBe(138);
    expect(v.bonusHealth).toBe(50);
    expect(v.ultPct).toBe(51);
    expect(v.statusMask).toBe((1 << 1) | (1 << 5));
    expect(v.shotSeq).toBe(70000 & 0xff);
    expect(v.dashing).toBe(true);
  });

  it('a full 3v3 snapshot stays small', () => {
    const players = Array.from({ length: 6 }, (_, i) => newPlayerState(i, i % 2));
    const bytes = encodeSnapshot({ tick: 1, inputMargin: 0, self: players[0]!, players: players.map((p) => viewOf(p, 1000, 0)), entities: [], eventBase: 0, events: [], match: MATCH });
    expect(bytes.byteLength).toBeLessThan(275);
  });
});

const ENT: EntityView = { id: 513, kind: 'projectile', team: 1, owner: 5, hero: 6, slot: 3, prim: 2, pos: { x: 1.25, y: 2.5, z: -3.75 }, vel: { x: 45, y: -12.5, z: 0.5 }, yaw: 1, ttl: 90, hp: 480 };
const EVENTS: GameEvent[] = [
  { kind: 'hit', attacker: 1, victim: 4, amount: 36.5, crit: true, killed: false, pos: { x: 1, y: 2, z: 3 } },
  { kind: 'heal', healer: 2, target: 0, amount: 50 },
  { kind: 'kill', killer: 1, victim: 4, slot: 3 },
  { kind: 'cast', player: 5, slot: 2 },
  { kind: 'explode', pos: { x: -4, y: 0.5, z: 9 }, hero: 3, slot: 1, team: 1 },
  { kind: 'land', player: 0, slot: 0 },
  { kind: 'respawn', player: 3 },
  { kind: 'pickup', player: 2, pack: 1 },
  { kind: 'announce', code: 'overtime', team: -1 },
  { kind: 'barrierHit', entity: 700, pos: { x: 0, y: 1, z: 0 }, broke: true },
];

describe('entities and events on the wire', () => {
  it('every event kind and an entity survive a round trip', () => {
    const out = decodeServerMsg(encodeSnapshot({ tick: 3, inputMargin: 0, self: null, players: [], entities: [ENT], eventBase: 41, events: EVENTS, match: MATCH })) as SnapshotMsg;
    expect(out.eventBase).toBe(41);
    expect(out.events).toEqual(EVENTS);
    const e = out.entities[0]!;
    expect({ ...e, yaw: 0 }).toEqual({ ...ENT, yaw: 0 });
    expect(e.yaw).toBeCloseTo(1, 3);
  });

  it('carries at most the per-snapshot limit of events', () => {
    const many = Array.from({ length: 60 }, (): GameEvent => ({ kind: 'respawn', player: 1 }));
    const out = decodeServerMsg(encodeSnapshot({ tick: 3, inputMargin: 0, self: null, players: [], entities: [], eventBase: 1, events: many, match: MATCH })) as SnapshotMsg;
    expect(out.events.length).toBe(MAX_EVENTS_PER_SNAPSHOT);
  });
});

describe('match state and roster on the wire', () => {
  it('the match block survives a round trip', () => {
    const match: MatchView = {
      mode: 'control', phase: 'playing', short: true, phaseTicks: 0, playTicks: 12345, score: [42.59, 99], owner: 1, capTeam: 0,
      capProgress: 0.6, contested: true, overtime: true, winner: -1, packs: 0b10,
    };
    const out = decodeServerMsg(encodeSnapshot({ tick: 3, inputMargin: 0, self: null, players: [], entities: [], eventBase: 0, events: [], match })) as SnapshotMsg;
    expect({ ...out.match, capProgress: 0 }).toEqual({ ...match, capProgress: 0 });
    expect(out.match.capProgress).toBeCloseTo(0.6, 2);
    const done: MatchView = { ...match, mode: 'tdm', phase: 'results', short: false, phaseTicks: 900, score: [20, 17], owner: -1, capTeam: -1, contested: false, overtime: false, winner: 2, capProgress: 0, packs: 3 };
    expect((decodeServerMsg(encodeSnapshot({ tick: 3, inputMargin: 0, self: null, players: [], entities: [], eventBase: 0, events: [], match: done })) as SnapshotMsg).match).toEqual(done);
  });

  it('matchViewOf marks available packs', () => {
    expect(matchViewOf(newMatch('control'), [0, 120]).packs).toBe(1);
  });

  it('the roster survives a round trip', () => {
    const entries: RosterEntry[] = [
      { id: 0, team: 0, bot: false, ready: true, connected: true, hero: 4, name: 'Pip', kills: 7, deaths: 2, damage: 4321, healing: 0 },
      { id: 5, team: 1, bot: true, ready: false, connected: false, hero: -1, name: 'Bot Odalys', kills: 0, deaths: 300, damage: 99999, healing: 1500 },
    ];
    const out = decodeServerMsg(encodeRoster({ botLevel: 2, entries }));
    expect(out).toEqual({ type: Msg.Roster, botLevel: 2, entries: [entries[0], { ...entries[1], deaths: 255, damage: 65535 }] });
  });
});

describe('protocol rejects malformed data', () => {
  it('unknown types and truncated messages throw DecodeError', () => {
    expect(() => decodeClientMsg(new Uint8Array([]))).toThrow(DecodeError);
    expect(() => decodeClientMsg(new Uint8Array([99]))).toThrow(DecodeError);
    expect(() => decodeServerMsg(new Uint8Array([99]))).toThrow(DecodeError);
    const good = encodeInput([cmd(10)], 0);
    for (let n = 1; n < good.byteLength; n++) expect(() => decodeClientMsg(good.subarray(0, n))).toThrow(DecodeError);
    const bad = good.slice();
    bad[5] = 9; // input count out of range
    expect(() => decodeClientMsg(bad)).toThrow(DecodeError);
  });

  it('fuzz: random bytes never throw anything but DecodeError', () => {
    const rng = new Prng(99);
    const templates = [
      encodeHello({ name: 'x', room: 'ABCD', token: 1 }),
      encodeInput([cmd(50), cmd(49)], 3),
      encodePing(5),
      encodeSnapshot({ tick: 9, inputMargin: 1, self: newPlayerState(0, 0), players: [viewOf(newPlayerState(1, 1), 100, 0)], entities: [ENT], eventBase: 7, events: EVENTS, match: MATCH }),
      encodePong(1, 2),
      encodeCommand(Cmd.Team, 1),
      encodeRoster({ botLevel: 1, entries: [{ id: 1, team: 1, bot: true, ready: false, connected: true, hero: 2, name: 'Bot', kills: 1, deaths: 2, damage: 3, healing: 4 }] }),
    ];
    let decoded = 0;
    for (let i = 0; i < 20000; i++) {
      let data: Uint8Array;
      if (i % 2 === 0) {
        data = new Uint8Array(rng.int(80));
        for (let j = 0; j < data.length; j++) data[j] = rng.int(256);
      } else {
        data = rng.pick(templates).slice();
        const flips = 1 + rng.int(4);
        for (let f = 0; f < flips; f++) data[rng.int(data.length)] = rng.int(256);
        if (rng.next() < 0.3) data = data.subarray(0, rng.int(data.length + 1));
      }
      for (const decode of [decodeClientMsg, decodeServerMsg]) {
        try {
          decode(data);
          decoded++;
        } catch (e) {
          expect(e).toBeInstanceOf(DecodeError);
        }
      }
    }
    expect(decoded).toBeGreaterThan(100);
  });
});
