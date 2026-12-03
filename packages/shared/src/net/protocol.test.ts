import { describe, expect, it } from 'vitest';
import { DecodeError } from '../math/bytes';
import { Prng } from '../math/prng';
import { newPlayerState, type InputCmd } from '../sim/types';
import {
  decodeClientMsg, decodeServerMsg, encodeHello, encodeInput, encodePing, encodePong, encodeReject,
  encodeSnapshot, encodeWelcome, Msg, quantizeInput, viewOf, type SnapshotMsg,
} from './protocol';

const cmd = (tick: number, over: Partial<InputCmd> = {}): InputCmd =>
  quantizeInput({ tick, moveX: 0.3, moveZ: -1, yaw: 1.234, pitch: -0.4, buttons: 5, viewTick: tick - 9.37, ...over });

describe('protocol round trips', () => {
  it('hello / welcome / reject / ping / pong', () => {
    expect(decodeClientMsg(encodeHello({ name: 'Pip', room: 'ABCD', token: 77 }))).toEqual({ type: Msg.Hello, version: 1, name: 'Pip', room: 'ABCD', token: 77 });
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
    const snap: Omit<SnapshotMsg, 'type'> = { tick: 5000, inputMargin: 2, self: p, players: [viewOf(p, 1000, 0)] };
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
    const bytes = encodeSnapshot({ tick: 1, inputMargin: 0, self: players[0]!, players: players.map((p) => viewOf(p, 1000, 0)) });
    expect(bytes.byteLength).toBeLessThan(260);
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
      encodeSnapshot({ tick: 9, inputMargin: 1, self: newPlayerState(0, 0), players: [viewOf(newPlayerState(1, 1), 100, 0)] }),
      encodePong(1, 2),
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
