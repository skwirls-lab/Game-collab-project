import type { RawInput } from '@game/client/core/netClient';
import {
  ByteWriter, Cmd, DecodeError, MATCH_RULES, MAX_PLAYERS, MAX_ROOMS, Msg, PROTOCOL_VERSION, Prng, RECONNECT_GRACE_TICKS, TICK_MS, TICK_RATE,
  beaconYard, createBot, createEnv, decodeClientMsg, encodeCommand, encodeHello, encodeInput, encodePing, heroIndex, initPhysics, quantizeInput,
  testArena, type ClientMsg, type InputCmd, type SimEnv, type WorldState,
} from '@game/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { Harness, RawClient, ServerHarness, mean, percentile, wanderInput, type SimClient } from './harness';

/*
 * What the server does with messages it does not like (the policy these tests pin down):
 *
 * Before a connection has joined a room (`RoomManager.connect`)
 *   - Its first message must be a well-formed Hello of the current protocol version, naming a room
 *     with a free seat. Anything else is answered with one Reject message carrying a reason
 *     ('malformed hello', 'expected hello', 'version mismatch: please reload', 'bad room code',
 *     'server full', 'room full', or the shutdown reason) and the connection is closed with that
 *     same reason. Nothing it sends afterwards is looked at.
 *
 * After it has joined (`Room.handleMessage`)
 *   - A message that does not decode (unknown type, truncated, non-finite float, bad UTF-8, an
 *     impossible input count or tick) closes the connection with 'malformed message'. There is no
 *     second chance. The seat is treated exactly as if the player had left.
 *   - More than 400 messages in a second closes it with 'message flood'.
 *   - A message that decodes but asks for something impossible is ignored and the connection stays:
 *     a command with an unknown number, a hero, team or mode that does not exist, a command the
 *     current phase does not allow, an input for a tick already simulated or more than 32 ticks
 *     ahead, a second Hello. Bytes after the end of a well-formed message are ignored too.
 *   - Angles, movement and buttons cannot be out of range: they are fixed-width integers on the wire.
 *   - A connection that has left, been dropped or been replaced is not listened to at all.
 */

let arena: SimEnv;
let yard: SimEnv;
beforeAll(async () => {
  await initPhysics();
  arena = createEnv(testArena);
  yard = createEnv(beaconYard);
});

const IDLE: RawInput = { moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };

/** Every player and entity in the world has finite numbers. */
const expectSane = (w: WorldState): void => {
  expect(w.players.length).toBeLessThanOrEqual(MAX_PLAYERS);
  for (const p of w.players) {
    const values = [p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z, p.yaw, p.pitch, p.health, p.ult, p.ammo];
    if (!values.every((v) => Number.isFinite(v))) throw new Error(`player ${p.id} is not finite at tick ${w.tick}: ${JSON.stringify(p)}`);
  }
  for (const e of w.entities) {
    if (![e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z].every((v) => Number.isFinite(v))) throw new Error(`entity ${e.id} is not finite at tick ${w.tick}`);
  }
};

/** The room has stepped once per tick of virtual time since `from` (give or take the tick in progress). */
const expectTicking = (w: WorldState, nowMs: number, from: { tick: number; ms: number }): void => {
  expect(Math.abs(w.tick - from.tick - (nowMs - from.ms) / TICK_MS)).toBeLessThanOrEqual(1);
};

// -------------------------------------------------------------------------------------------------
// Fuzz cases
// -------------------------------------------------------------------------------------------------
interface FuzzCase {
  kind: string;
  data: Uint8Array;
  /** What a room must do with it from a member: drop the sender, keep it, or whatever decoding says. */
  expect: 'drop' | 'keep' | 'decode';
}

const randomBytes = (rng: Prng, n: number): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = rng.int(256);
  return out;
};
const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
const f64Bytes = (type: number, v: number): Uint8Array => {
  const out = new Uint8Array(9);
  out[0] = type;
  new DataView(out.buffer).setFloat64(1, v, true);
  return out;
};
const anInput = (tick: number, rng: Prng): InputCmd =>
  quantizeInput({ tick, moveX: rng.range(-1, 1), moveZ: rng.range(-1, 1), yaw: rng.range(-10, 10), pitch: rng.range(-2, 2), buttons: rng.int(256), viewTick: tick - rng.range(0, 30) });

const WEIRD_STRINGS = ['', 'TEST', 'test', 'ABCD', 'no!', 'ABCDE', 'A', '\u0000\u0000\u0000\u0000', '💥💥💥💥', 'control', 'tdm', 'range', 'free', 'bulwark', 'skirmisher', '__proto__', 'constructor', 'x'.repeat(255), '名前'];
const ABSURD_FLOATS = [NaN, Infinity, -Infinity, Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, -0, 1e300, 2 ** 53, -(2 ** 53)];

/** A well-formed message of each kind, for cutting short and for decorating with rubbish. */
const validMessages = (tick: number, rng: Prng): Uint8Array[] => [
  encodeHello({ name: 'Mallory', room: 'TEST', token: 12345, hero: 'skirmisher', mode: 'control' }),
  encodeInput([anInput(tick + 6, rng), anInput(tick + 5, rng), anInput(tick + 4, rng)], 3),
  encodePing(1234.5),
  encodeCommand(Cmd.Hero, 1),
];

/** One hostile message. `tick` is the server's current tick, so that some absurd inputs land where they will be simulated. */
const fuzzCase = (rng: Prng, tick: number): FuzzCase => {
  const u32s = [0, 1, 2, 0x7fffffff, 0x80000000, 0xffffffff, tick - 1, tick, tick + 1, tick + 3, tick + 32, tick + 33, tick + 100_000];
  switch (rng.int(12)) {
    case 0:
      return { kind: 'random bytes', data: randomBytes(rng, rng.int(80)), expect: 'decode' };
    case 1: {
      const data = randomBytes(rng, 1 + rng.int(60));
      data[0] = rng.pick([Msg.Hello, Msg.Input, Msg.Ping, Msg.Command]);
      return { kind: 'valid type, garbage body', data, expect: 'decode' };
    }
    case 2: {
      const whole = rng.pick(validMessages(tick, rng));
      return { kind: 'truncated', data: whole.slice(0, rng.int(whole.length)), expect: 'drop' };
    }
    case 3:
      return { kind: 'oversized garbage', data: randomBytes(rng, 4097 + rng.int(60_000)), expect: 'decode' };
    case 4:
      // The decoder reads what it needs and stops; a long tail is not looked at.
      return { kind: 'oversized tail', data: concat(rng.pick(validMessages(tick, rng)), randomBytes(rng, 4097 + rng.int(60_000))), expect: 'keep' };
    case 5: {
      const data = encodeHello({ name: 'Mallory', room: rng.pick(WEIRD_STRINGS), token: rng.pick(u32s) >>> 0 });
      let version = rng.int(256);
      if (version === PROTOCOL_VERSION) version++;
      data[1] = version;
      return { kind: 'wrong version', data, expect: 'keep' };
    }
    case 6: {
      // A Hello with every field strange. From a member it is ignored; from a newcomer it is judged on its merits.
      const data = encodeHello({ name: rng.pick(WEIRD_STRINGS), room: rng.pick(WEIRD_STRINGS), token: rng.pick(u32s) >>> 0, hero: rng.pick(WEIRD_STRINGS), mode: rng.pick(WEIRD_STRINGS) });
      return { kind: 'strange hello', data, expect: 'keep' };
    }
    case 7:
    case 8: {
      // An input packet written by hand, so every field can be an extreme. Counts outside 1..4 and ticks that wrap below zero are malformed.
      const count = rng.pick([0, 1, 1, 2, 3, 4, 4, 5, 255]);
      const newest = rng.pick(u32s) >>> 0;
      const w = new ByteWriter(64).u8(Msg.Input).u32(rng.pick(u32s)).u8(count).u32(newest);
      const written = rng.next() < 0.9 ? count : rng.int(6);
      for (let i = 0; i < written; i++) {
        w.i8(rng.pick([-128, -127, 0, 127])).i8(rng.pick([-128, -127, 0, 127])).u16(rng.pick([0, 1, 0x7fff, 0x8000, 0xffff, rng.int(65536)]));
        w.i16(rng.pick([-32768, -32767, 0, 32767])).u8(rng.pick([0, 0xff, rng.int(256)])).u16(rng.pick([0, 1, 0xffff, rng.int(65536)]));
      }
      return { kind: 'absurd input', data: w.finish(), expect: 'decode' };
    }
    case 9:
      return { kind: 'absurd command', data: encodeCommand(rng.next() < 0.5 ? rng.int(256) : rng.pick(Object.values(Cmd)), rng.pick([-128, -1, 0, 1, 2, 5, 6, 7, 100, 127, rng.int(256) - 128])), expect: 'keep' };
    case 10: {
      const v = rng.pick(ABSURD_FLOATS);
      return { kind: 'absurd ping', data: f64Bytes(Msg.Ping, v), expect: Number.isFinite(v) ? 'keep' : 'drop' };
    }
    default:
      return { kind: 'empty', data: new Uint8Array(0), expect: 'drop' };
  }
};

/** Decode as the server would. Proves on the way that the decoder fails only ever with DecodeError. */
const tryDecode = (data: Uint8Array): ClientMsg | null => {
  try {
    return decodeClientMsg(data);
  } catch (e) {
    if (e instanceof DecodeError) return null;
    throw e;
  }
};

// -------------------------------------------------------------------------------------------------
// A match on a whole server
// -------------------------------------------------------------------------------------------------
const botInput = (sh: ServerHarness, seed: number): ((tick: number, c: SimClient) => RawInput) => {
  const brain = createBot(1, seed);
  return (_tick, c) => {
    const room = c.conn ? sh.manager.rooms.get(sh.roomCode) : undefined;
    const me = room?.world.players.find((p) => p.id === c.conn!.playerId);
    return room && me ? brain.think(room.world, sh.env, me) : IDLE;
  };
};

/** Two clients take a Control room on a whole server from the lobby into play; bots fill the other four seats. */
const startMatch = (seed: number): { sh: ServerHarness; a: SimClient; b: SimClient } => {
  const sh = new ServerHarness('control', yard, 'TEST', seed);
  const a = sh.connect({ name: 'Ada', lag: { rttMs: 40, jitterMs: 5 } });
  sh.run(100);
  const b = sh.connect({ name: 'Bo', lag: { rttMs: 90, jitterMs: 10, loss: 0.01 } });
  sh.run(500);
  expect([a.net.state, b.net.state]).toEqual(['joined', 'joined']);
  a.net.command(Cmd.Start);
  sh.run(300);
  a.net.command(Cmd.Hero, heroIndex('skirmisher'));
  b.net.command(Cmd.Hero, heroIndex('skirmisher'));
  a.net.command(Cmd.Ready, 1);
  b.net.command(Cmd.Ready, 1);
  sh.run(500);
  expect(sh.room.world.match.phase).toBe('countdown');
  a.input = botInput(sh, seed * 10 + 1);
  b.input = botInput(sh, seed * 10 + 2);
  sh.run(MATCH_RULES.countdownSec * 1000 + 200);
  expect(sh.room.world.match.phase).toBe('playing');
  return { sh, a, b };
};

describe('malformed messages', () => {
  it('a server with a live room turns away thousands of hostile first messages', () => {
    const sh = new ServerHarness('free', arena, 'TEST', 11);
    const good = [sh.connect({ name: 'Ada', lag: { rttMs: 40 }, input: wanderInput(1) }), sh.connect({ name: 'Bo', lag: { rttMs: 80, jitterMs: 10 }, input: wanderInput(2) })];
    sh.run(3000);
    for (const c of good) c.net.metrics.errors.length = 0;
    const room = sh.room;
    const start = { tick: room.world.tick, ms: sh.timeMs };

    const rng = new Prng(9401);
    const CASES = 3000;
    const outcomes: Record<string, number> = {};
    const tally = (k: string): void => void (outcomes[k] = (outcomes[k] ?? 0) + 1);
    for (let i = 0; i < CASES; i++) {
      const fc = fuzzCase(rng, room.world.tick);
      const raw = sh.raw();
      raw.send(fc.data);
      const msg = tryDecode(fc.data);
      const welcomed = raw.received.some((m) => m.type === Msg.Welcome);
      if (welcomed) {
        // Only a well-formed Hello of the right version gets in.
        expect(msg, fc.kind).toMatchObject({ type: Msg.Hello, version: PROTOCOL_VERSION });
        expect(raw.isOpen).toBe(true);
        tally('welcomed');
      } else {
        const reason = raw.rejectReason;
        expect(raw.received, fc.kind).toHaveLength(1);
        expect(raw.closedReason, fc.kind).toBe(reason);
        if (!msg) expect(reason).toBe('malformed hello');
        else if (msg.type !== Msg.Hello) expect(reason).toBe('expected hello');
        else if (msg.version !== PROTOCOL_VERSION) expect(reason).toBe('version mismatch: please reload');
        else expect(['bad room code', 'room full', 'server full']).toContain(reason);
        tally(reason!);
        // Whatever it says next falls on deaf ears, even a perfectly good Hello.
        raw.send(encodeHello({ name: 'Mallory', room: 'TEST', token: 0 }));
        expect(raw.received).toHaveLength(1);
      }
      raw.hangUp();
      expect(sh.manager.rooms.size).toBeLessThanOrEqual(MAX_ROOMS);
      sh.run(5);
    }

    // The messages a real client sends once it is in, sent by someone who is not: inputs and commands before joining.
    for (const data of [encodeInput([anInput(room.world.tick + 3, rng)], 0), encodeCommand(Cmd.Start), encodeCommand(Cmd.Hero, 1), encodePing(5)]) {
      const raw = sh.raw();
      raw.send(data);
      expect(raw.rejectReason).toBe('expected hello');
      expect(raw.closedReason).toBe('expected hello');
    }
    sh.run(1000);

    console.log(`[fuzz] first messages: ${CASES} cases ${JSON.stringify(outcomes)}`);
    expect(outcomes['malformed hello']).toBeGreaterThan(500);
    expect(outcomes['expected hello']).toBeGreaterThan(200);
    expect(outcomes['version mismatch: please reload']).toBeGreaterThan(100);
    expect(outcomes['welcomed']).toBeGreaterThan(20);
    // Rooms opened by the hostile Hellos closed again when their only member went.
    expect([...sh.manager.rooms.keys()]).toEqual(['TEST']);
    expect(sh.room).toBe(room);
    // The room never missed a tick and the two real players never noticed.
    expectTicking(room.world, sh.timeMs, start);
    expect(room.world.players.map((p) => p.id)).toEqual([0, 1]);
    expectSane(room.world);
    for (const c of good) {
      expect(c.net.state).toBe('joined');
      expect(c.closedReason).toBeNull();
      expect(room.world.tick - c.net.latest!.tick).toBeLessThan(20);
      expect(c.net.metrics.errors.length).toBeGreaterThan(200);
      expect(mean(c.net.metrics.errors)).toBeLessThan(0.01);
      expect(percentile(c.net.metrics.errors, 99)).toBeLessThan(0.05);
    }
  });

  it('a room drops members who send what cannot be decoded and ignores what cannot be done', () => {
    const sh = new ServerHarness('free', arena, 'TEST', 12);
    const good = [sh.connect({ name: 'Ada', lag: { rttMs: 40 }, input: wanderInput(3) }), sh.connect({ name: 'Bo', lag: { rttMs: 80, jitterMs: 10 }, input: wanderInput(4) })];
    sh.run(3000);
    for (const c of good) c.net.metrics.errors.length = 0;
    const room = sh.room;
    const start = { tick: room.world.tick, ms: sh.timeMs };
    const seats = good.map((c) => ({ id: c.net.playerId, team: c.server.team, hero: c.server.hero }));

    const rng = new Prng(9402);
    const CASES = 5000;
    const byKind: Record<string, { dropped: number; kept: number }> = {};
    let hostile: RawClient | null = null;
    let joins = 0;
    for (let i = 0; i < CASES; i++) {
      if (!hostile) {
        hostile = sh.raw();
        hostile.send(encodeHello({ name: `Mallory${joins++}`, room: 'TEST', token: 0 }));
        expect(hostile.received[0]).toMatchObject({ type: Msg.Welcome });
        expect(room.conns.size).toBe(3);
      }
      const fc = fuzzCase(rng, room.world.tick);
      const drop = fc.expect === 'decode' ? tryDecode(fc.data) === null : fc.expect === 'drop';
      const welcomes = hostile.received.filter((m) => m.type === Msg.Welcome).length;
      hostile.send(fc.data);
      const tallied = (byKind[fc.kind] ??= { dropped: 0, kept: 0 });
      if (drop) {
        expect(hostile.closedReason, fc.kind).toBe('malformed message');
        // In a room without matches the seat goes with the player.
        expect(room.conns.size).toBe(2);
        expect(room.world.players.map((p) => p.id)).toEqual([0, 1]);
        hostile = null;
        tallied.dropped++;
      } else {
        expect(hostile.closedReason, fc.kind).toBeNull();
        expect(room.conns.size).toBe(3);
        // Nothing a member sends earns it a second seat.
        expect(hostile.received.filter((m) => m.type === Msg.Welcome)).toHaveLength(welcomes);
        tallied.kept++;
      }
      // Time passes between messages, so that what was accepted is simulated and nobody trips the flood limit by accident.
      sh.run(3 + rng.int(25));
      expectSane(room.world);
    }
    hostile?.hangUp();

    // Volume alone is an offence too.
    const flood = sh.raw();
    flood.send(encodeHello({ name: 'Flood', room: 'TEST', token: 0 }));
    for (let i = 0; i < 1000; i++) flood.send(encodePing(i));
    expect(flood.closedReason).toBe('message flood');
    expect(flood.received.filter((m) => m.type === Msg.Pong).length).toBeLessThanOrEqual(400);
    sh.run(1000);

    const summary = Object.entries(byKind).map(([k, v]) => `${k} ${v.dropped} dropped/${v.kept} kept`).join(', ');
    console.log(`[fuzz] members: ${CASES} cases over ${joins} connections, ${((sh.timeMs - start.ms) / 1000).toFixed(0)} s: ${summary}`);
    expect(byKind['truncated']).toMatchObject({ kept: 0 });
    expect(byKind['empty']).toMatchObject({ kept: 0 });
    expect(byKind['absurd command']).toMatchObject({ dropped: 0 });
    expect(byKind['wrong version']).toMatchObject({ dropped: 0 });
    expect(byKind['absurd input']!.kept).toBeGreaterThan(200);
    expect(byKind['absurd input']!.dropped).toBeGreaterThan(200);
    expect(byKind['absurd ping']!.kept).toBeGreaterThan(50);
    expect(byKind['absurd ping']!.dropped).toBeGreaterThan(50);

    expect([...sh.manager.rooms.keys()]).toEqual(['TEST']);
    expectTicking(room.world, sh.timeMs, start);
    expect(room.world.players.map((p) => p.id)).toEqual([0, 1]);
    good.forEach((c, k) => {
      expect(c.net.state).toBe('joined');
      expect(c.closedReason).toBeNull();
      expect({ id: c.net.playerId, team: c.server.team, hero: c.server.hero }).toEqual(seats[k]);
      expect(room.world.tick - c.net.latest!.tick).toBeLessThan(20);
      expect(c.net.metrics.errors.length).toBeGreaterThan(1500);
      expect(percentile(c.net.metrics.errors, 50)).toBeLessThan(0.001);
    });
  });

  it('a match carries on around members who misbehave', () => {
    const { sh, a, b } = startMatch(5);
    const room = sh.room;
    sh.run(3000);
    for (const c of [a, b]) c.net.metrics.errors.length = 0;
    const before = { tick: room.world.tick, ms: sh.timeMs, playTicks: room.world.match.playTicks, botLevel: room.botLevel };
    const seats = [a, b].map((c) => ({ id: c.net.playerId, team: c.server.team }));

    const rng = new Prng(9403);
    const hostiles: (RawClient | null)[] = [null, null];
    const retryAt = [0, 0];
    const tally = { sent: 0, dropped: 0, joined: 0, refused: 0 };
    let n = 0;
    const SECONDS = 40;
    // Each ejection leaves a seat held for the grace period. The third leaves no bot's seat to come
    // back to, so that member is refused until the first held seat is given up, 30 s after the first ejection.
    const DROP_AT = [500, 1000, 1500];
    for (let step = 0; step < SECONDS * 100 && room.world.match.phase === 'playing'; step++) {
      for (let k = 0; k < hostiles.length; k++) {
        let hostile = hostiles[k] ?? null;
        if (!hostile) {
          if (step < retryAt[k]!) continue;
          // Comes straight back after being thrown out, for as long as there is a bot's seat to take.
          const botSeats = [...room.slots.values()].filter((s) => s.bot).length;
          hostile = sh.raw();
          hostile.send(encodeHello({ name: `Mallory${n++}`, room: 'TEST', token: rng.int(5) }));
          if (botSeats > 0) {
            expect(hostile.received[0]).toMatchObject({ type: Msg.Welcome });
            tally.joined++;
          } else {
            expect(hostile.rejectReason).toBe('room full');
            expect(hostile.closedReason).toBe('room full');
            tally.refused++;
            hostile = null;
            retryAt[k] = step + 100;
          }
          hostiles[k] = hostile;
          continue;
        }
        // Three times one of them sends something undecodable and is thrown out. The rest of the time they
        // send only what is let through, so that they stay in the match and keep at it.
        const thrownOut = k === 0 && DROP_AT.includes(step);
        const fc: FuzzCase = thrownOut ? { kind: 'truncated', data: encodePing(1).slice(0, 5), expect: 'drop' } : fuzzCase(rng, room.world.tick);
        const drop = fc.expect === 'decode' ? tryDecode(fc.data) === null : fc.expect === 'drop';
        if (drop && !thrownOut) continue;
        hostile.send(fc.data);
        tally.sent++;
        if (drop) {
          expect(hostile.closedReason).toBe('malformed message');
          hostiles[k] = null;
          tally.dropped++;
        } else {
          expect(hostile.closedReason).toBeNull();
        }
      }
      sh.run(10);
      if (step % 10 === 0) expectSane(room.world);
    }
    for (const hostile of hostiles) hostile?.hangUp();
    sh.run(1000);

    console.log(`[fuzz] in a match: ${JSON.stringify(tally)} over ${((sh.timeMs - before.ms) / 1000).toFixed(0)} s`);
    expect(tally.sent).toBeGreaterThan(2000);
    expect(tally).toMatchObject({ dropped: 3, joined: 5 });
    expect(tally.refused).toBeGreaterThan(10);
    // The match went on: time passed for it tick for tick, nobody changed its settings, and the room is whole.
    const m = room.world.match;
    expectTicking(room.world, sh.timeMs, before);
    expect(['playing', 'results']).toContain(m.phase);
    if (m.phase === 'playing') expect(m.playTicks - before.playTicks).toBe(room.world.tick - before.tick);
    expect(m).toMatchObject({ mode: 'control', short: false });
    expect(room.botLevel).toBe(before.botLevel);
    expect(room.world.players).toHaveLength(MAX_PLAYERS);
    expectSane(room.world);
    // The two real players kept their seats and their clients stayed in step with the server.
    [a, b].forEach((c, k) => {
      expect(c.net.state).toBe('joined');
      expect(c.closedReason).toBeNull();
      expect({ id: c.net.playerId, team: c.server.team }).toEqual(seats[k]);
      expect(c.net.match!.phase).toBe(m.phase);
      expect(c.net.roster.find((e) => e.id === c.net.playerId)).toMatchObject({ connected: true, bot: false });
      expect(c.net.metrics.errors.length).toBeGreaterThan(500);
      expect(percentile(c.net.metrics.errors, 99)).toBeLessThan(0.01);
    });
  });

  it('a connection that has left cannot speak for whoever has its seat now', () => {
    const h = new Harness(beaconYard, yard, { mode: 'control' });
    const a = h.addClient({ name: 'Ada' });
    const b = h.addClient({ name: 'Bo' });
    h.run(300);
    const stale = b.conn!;
    b.disconnect(); // in the lobby the seat is freed at once
    const c = h.addClient({ name: 'Cy' });
    h.run(300);
    expect(c.conn!.playerId).toBe(stale.playerId);
    const slot = h.room.slots.get(stale.playerId)!;
    const before = { team: slot.team, pick: slot.pick, ready: slot.ready };

    h.room.handleMessage(stale, encodeCommand(Cmd.Team, 1 - slot.team));
    h.room.handleMessage(stale, encodeCommand(Cmd.Hero, heroIndex('mender')));
    h.room.handleMessage(stale, encodeCommand(Cmd.Start));
    h.room.handleMessage(stale, encodeInput([quantizeInput({ tick: h.room.world.tick + 3, moveX: 1, moveZ: 1, yaw: 1, pitch: 0, buttons: 0xff, viewTick: h.room.world.tick })], 0));
    h.run(300);
    expect({ team: slot.team, pick: slot.pick, ready: slot.ready }).toEqual(before);
    expect(h.room.world.match.phase).toBe('lobby');
    expect(a.net.roster.map((e) => e.name)).toEqual(['Ada', 'Cy']);
  });
});

describe('reconnecting', () => {
  it('within the grace period: the same seat, hero and score, through a real Hello', () => {
    const { sh, a, b } = startMatch(6);
    const room = sh.room;
    sh.run(12_000);
    const id = a.net.playerId;
    const token = a.net.token;
    const hero = a.server.hero;
    const team = a.server.team;
    a.disconnect();
    sh.run(8000); // a bot plays the seat meanwhile, and what it scores stays with the seat
    const held = b.net.roster.find((e) => e.id === id)!;
    expect(held).toMatchObject({ connected: false, bot: false, name: 'Ada', hero });
    const score = { ...room.world.stats[id]! };
    expect(score.damage).toBeGreaterThan(0);

    const back = sh.connect({ name: 'Ada', token, lag: { rttMs: 40 } });
    back.input = botInput(sh, 99);
    sh.run(1500);
    expect(back.net.state).toBe('joined');
    expect(back.net.playerId).toBe(id);
    expect(back.net.token).toBe(token);
    expect(back.net.match!.phase).toBe('playing');
    expect(back.server).toMatchObject({ hero, team });
    const mine = b.net.roster.find((e) => e.id === id)!;
    expect(mine).toMatchObject({ connected: true, bot: false, name: 'Ada', hero, team });
    for (const key of ['kills', 'deaths', 'damage', 'healing'] as const) expect(room.world.stats[id]![key]).toBeGreaterThanOrEqual(score[key]);
    expect(room.world.players).toHaveLength(MAX_PLAYERS);
    expect(room.conns.size).toBe(2);
    // In control again, and predicting cleanly.
    back.net.metrics.errors.length = 0;
    sh.run(3000);
    expect(back.net.metrics.errors.length).toBeGreaterThan(50);
    expect(percentile(back.net.metrics.errors, 50)).toBeLessThan(0.01);
  });

  it('before the server has noticed the old connection is dead: the new one takes the seat over', () => {
    const { sh, a, b } = startMatch(7);
    const room = sh.room;
    sh.run(5000);
    const id = a.net.playerId;
    const token = a.net.token;
    const hero = a.server.hero;
    // The network dies without closing the socket: the server still holds the old connection.
    a.outage(600_000);
    sh.run(4000);
    expect(room.conns.get(id)).toBe(a.conn);

    const back = sh.connect({ name: 'Ada', token, lag: { rttMs: 40 } });
    back.input = botInput(sh, 98);
    sh.run(1500);
    expect(back.net.state).toBe('joined');
    expect(back.net.playerId).toBe(id);
    expect(back.server.hero).toBe(hero);
    expect(a.closedReason).toBe('replaced by a newer connection');
    expect(room.conns.size).toBe(2);
    expect(room.world.players).toHaveLength(MAX_PLAYERS);
    expect(b.net.roster.filter((e) => !e.bot).map((e) => e.name).sort()).toEqual(['Ada', 'Bo']);
    back.net.metrics.errors.length = 0;
    sh.run(3000);
    expect(percentile(back.net.metrics.errors, 50)).toBeLessThan(0.01);
  });

  it('after the grace period: the seat has gone to a bot and the old token buys a fresh seat', () => {
    const { sh, a, b } = startMatch(8);
    const room = sh.room;
    sh.run(5000);
    const id = a.net.playerId;
    const token = a.net.token;
    a.disconnect();
    sh.run((RECONNECT_GRACE_TICKS / TICK_RATE) * 1000 - 1000);
    expect(b.net.roster.find((e) => e.id === id)).toMatchObject({ connected: false, bot: false });
    sh.run(2500);
    expect(b.net.roster.find((e) => e.id === id)).toMatchObject({ connected: false, bot: true });
    expect([...room.slots.values()].some((s) => s.token === token)).toBe(false);

    const back = sh.connect({ name: 'Ada', token, lag: { rttMs: 40 } });
    sh.run(1500);
    // Not turned away: seated like any newcomer to a match under way, in a bot's place, with a new token.
    expect(back.net.state).toBe('joined');
    expect(back.closedReason).toBeNull();
    expect(back.net.token).not.toBe(token);
    expect(back.net.token).not.toBe(0);
    expect(b.net.roster.find((e) => e.id === back.net.playerId)).toMatchObject({ connected: true, bot: false, name: 'Ada' });
    expect(room.world.players).toHaveLength(MAX_PLAYERS);
    expect(room.conns.size).toBe(2);
  });
});

describe('server restart', () => {
  it('connected clients are told why, nobody is left hanging, and they can play again on the new server', () => {
    const { sh, a, b } = startMatch(9);
    sh.run(5000);
    // Also connected: someone alone in a second room, and a socket that has not said hello yet.
    const c = sh.connect({ name: 'Cy', room: 'ROOM' });
    const silent = sh.raw();
    sh.run(500);
    expect(c.net.state).toBe('joined');
    expect(sh.manager.rooms.size).toBe(2);
    const old = { manager: sh.manager, room: sh.room, tick: sh.room.world.tick, token: a.net.token };

    sh.restart();

    // Every connection was closed by the server with the reason, at once.
    for (const client of [a, b, c]) expect(client.closedReason).toBe('server restarting');
    expect(silent.closedReason).toBe('server restarting');
    expect(silent.rejectReason).toBe('server restarting');
    expect(old.manager.rooms.size).toBe(0);
    expect(old.room.conns.size).toBe(0);
    expect(old.room.isEmpty).toBe(true);
    // The old server takes nobody new and its rooms take nobody back.
    const late = new RawClient(old.manager);
    late.send(encodeHello({ name: 'Late', room: 'TEST', token: old.token }));
    expect(late.rejectReason).toBe('server restarting');
    expect(late.closedReason).toBe('server restarting');
    expect(old.room.join({ send: () => undefined, close: () => undefined }, 'Late', '', old.token)).toBeNull();

    // The clients learn it from a message of their own, so each ends in a state it can show: rejected, with the reason.
    sh.run(500);
    for (const client of [a, b, c]) {
      expect(client.net.state).toBe('rejected');
      expect(client.net.rejectReason).toBe('server restarting');
    }
    // Nothing they still send reaches anything.
    const frozen = a.net.latest!.tick;
    sh.run(2000);
    expect(a.net.latest!.tick).toBe(frozen);
    expect(old.room.world.tick).toBe(old.tick);
    for (const client of [a, b, c]) client.disconnect();

    // The new server knows nothing of the old room: the same code and the old token give a new room and a new seat.
    expect(sh.manager.rooms.size).toBe(0);
    const a2 = sh.connect({ name: 'Ada', token: old.token, lag: { rttMs: 40 } });
    sh.run(100);
    const b2 = sh.connect({ name: 'Bo', lag: { rttMs: 90 } });
    sh.run(500);
    expect([a2.net.state, b2.net.state]).toEqual(['joined', 'joined']);
    expect(sh.room).not.toBe(old.room);
    expect(a2.net.match).toMatchObject({ phase: 'lobby', mode: 'control' });
    expect(a2.net.roster.map((e) => e.name)).toEqual(['Ada', 'Bo']);
    expect(a2.net.token).not.toBe(old.token);
    // And a match starts on it.
    a2.net.command(Cmd.Start);
    sh.run(300);
    a2.net.command(Cmd.Ready, 1);
    b2.net.command(Cmd.Ready, 1);
    sh.run(500);
    a2.input = botInput(sh, 1);
    b2.input = botInput(sh, 2);
    sh.run(MATCH_RULES.countdownSec * 1000 + 3000);
    expect(sh.room.world.match.phase).toBe('playing');
    expect(a2.net.match!.phase).toBe('playing');
    expect(a2.net.predicted).not.toBeNull();
    expect(percentile(a2.net.metrics.errors, 50)).toBeLessThan(0.01);
  });
});

describe('a full room', () => {
  it('the seventh in the lobby is told the room is full, and gets in when a seat opens', () => {
    const sh = new ServerHarness('control', yard, 'TEST', 3);
    const six = Array.from({ length: MAX_PLAYERS }, (_, i) => sh.connect({ name: `P${i}` }));
    sh.run(500);
    expect(six.map((c) => c.net.state)).toEqual(Array(MAX_PLAYERS).fill('joined'));
    expect(six[0]!.net.roster.map((e) => e.team).sort()).toEqual([0, 0, 0, 1, 1, 1]);

    const seventh = sh.connect({ name: 'Seven' });
    sh.run(500);
    expect(seventh.net.state).toBe('rejected');
    expect(seventh.net.rejectReason).toBe('room full');
    expect(seventh.closedReason).toBe('room full');
    expect(sh.room.conns.size).toBe(MAX_PLAYERS);
    expect(six[0]!.net.roster).toHaveLength(MAX_PLAYERS);
    seventh.disconnect();

    six[3]!.disconnect();
    sh.run(200);
    const again = sh.connect({ name: 'Seven' });
    sh.run(500);
    expect(again.net.state).toBe('joined');
    expect(six[0]!.net.roster.map((e) => e.name)).toContain('Seven');
  });

  it('a match with six humans has no seat either, and says so', () => {
    const { sh, a } = startMatch(10);
    // Four more take the bots' seats.
    const more = Array.from({ length: 4 }, (_, i) => sh.connect({ name: `Late${i}` }));
    sh.run(500);
    expect(more.map((c) => c.net.state)).toEqual(Array(4).fill('joined'));
    expect(a.net.roster.filter((e) => e.bot)).toHaveLength(0);
    expect(a.net.roster.map((e) => e.team).sort()).toEqual([0, 0, 0, 1, 1, 1]);

    const seventh = sh.connect({ name: 'Seven' });
    sh.run(500);
    expect(seventh.net.state).toBe('rejected');
    expect(seventh.net.rejectReason).toBe('room full');
    expect(seventh.closedReason).toBe('room full');
    expect(sh.room.conns.size).toBe(MAX_PLAYERS);
    expect(sh.room.world.players).toHaveLength(MAX_PLAYERS);
  });
});
