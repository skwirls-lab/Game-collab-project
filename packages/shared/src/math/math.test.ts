import { describe, expect, it } from 'vitest';
import { ByteReader, ByteWriter, DecodeError } from './bytes';
import { Prng, hashCombine } from './prng';
import { dequantAngle, dequantPos, dequantVel, quantAngle, quantPos, quantVel } from './quant';
import { aimDir, forwardXZ, lerpAngle, rightXZ, wrapAngle, yawFromDir, pitchFromDir, cross } from './vec';

describe('prng', () => {
  it('repeats exactly for the same seed', () => {
    const a = new Prng(1234);
    const b = new Prng(1234);
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next());
  });
  it('differs between seeds and stays in [0,1)', () => {
    const a = new Prng(1);
    const b = new Prng(2);
    let same = 0;
    for (let i = 0; i < 1000; i++) {
      const x = a.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      if (x === b.next()) same++;
    }
    expect(same).toBeLessThan(5);
  });
  it('has a known first value (guards against accidental algorithm changes)', () => {
    expect(new Prng(42).next()).toBeCloseTo(0.6011037519201636, 12);
  });
  it('hashCombine is order-sensitive and stable', () => {
    expect(hashCombine(1, 2, 3)).toBe(hashCombine(1, 2, 3));
    expect(hashCombine(1, 2, 3)).not.toBe(hashCombine(3, 2, 1));
  });
  it('is roughly uniform', () => {
    const r = new Prng(7);
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) buckets[r.int(10)]++;
    for (const b of buckets) expect(Math.abs(b - 2000)).toBeLessThan(200);
  });
});

describe('quantisation', () => {
  it('round-trips positions within half a centimetre', () => {
    for (const v of [-300, -12.345, 0, 0.004, 17.999, 300]) expect(Math.abs(dequantPos(quantPos(v)) - v)).toBeLessThanOrEqual(0.005 + 1e-9);
  });
  it('clamps positions out of range', () => {
    expect(quantPos(1e6)).toBe(65535);
    expect(quantPos(-1e6)).toBe(0);
  });
  it('round-trips angles', () => {
    for (const a of [-3.1, -1, 0, 0.5, 3.1, 7, -9]) expect(Math.abs(wrapAngle(dequantAngle(quantAngle(a)) - a))).toBeLessThan(0.0002);
  });
  it('round-trips velocities and clamps', () => {
    expect(dequantVel(quantVel(5.5))).toBe(5.5);
    expect(quantVel(1000)).toBe(127);
    expect(quantVel(-1000)).toBe(-127);
  });
});

describe('angles', () => {
  it('uses a right-handed basis: right x forward = up... forward = -Z at yaw 0', () => {
    expect(forwardXZ(0)).toEqual({ x: -0, y: 0, z: -1 });
    const f = forwardXZ(0.7);
    const r = rightXZ(0.7);
    const up = cross(r, f);
    expect(up.y).toBeCloseTo(1, 9);
  });
  it('aimDir inverts with yawFromDir / pitchFromDir', () => {
    for (const [yaw, pitch] of [[0, 0], [1, 0.5], [-2, -1], [3, 1.2]] as const) {
      const d = aimDir(yaw, pitch);
      expect(wrapAngle(yawFromDir(d.x, d.z) - yaw)).toBeCloseTo(0, 9);
      expect(pitchFromDir(d)).toBeCloseTo(pitch, 9);
    }
  });
  it('lerpAngle takes the short way round', () => {
    expect(lerpAngle(3.1, -3.1, 0.5)).toBeCloseTo(Math.PI, 1);
  });
});

describe('bytes', () => {
  it('round-trips every type', () => {
    const w = new ByteWriter(4);
    w.u8(200).i8(-5).u16(65535).i16(-1234).u32(4000000000).i32(-7).f32(1.5).f64(Math.PI).bool(true).str('héllo ✓ 🎯');
    const r = new ByteReader(w.finish());
    expect(r.u8()).toBe(200);
    expect(r.i8()).toBe(-5);
    expect(r.u16()).toBe(65535);
    expect(r.i16()).toBe(-1234);
    expect(r.u32()).toBe(4000000000);
    expect(r.i32()).toBe(-7);
    expect(r.f32()).toBe(1.5);
    expect(r.f64()).toBe(Math.PI);
    expect(r.bool()).toBe(true);
    expect(r.str()).toBe('héllo ✓ 🎯');
    expect(r.remaining).toBe(0);
  });
  it('throws DecodeError on overrun, bad utf-8 and non-finite floats', () => {
    expect(() => new ByteReader(new Uint8Array([1])).u16()).toThrow(DecodeError);
    expect(() => new ByteReader(new Uint8Array([2, 0xff, 0xff])).str()).toThrow(DecodeError);
    expect(() => new ByteReader(new Uint8Array([5, 65])).str()).toThrow(DecodeError);
    const w = new ByteWriter();
    w.f32(NaN);
    expect(() => new ByteReader(w.finish()).f32()).toThrow(DecodeError);
  });
  it('truncates over-long strings at a character boundary', () => {
    const w = new ByteWriter();
    w.str('é'.repeat(200));
    expect(new ByteReader(w.finish()).str()).toBe('é'.repeat(127));
  });
});
