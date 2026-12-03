import { describe, expect, it } from 'vitest';
import { hash32, Prng } from './prng';
import { datan2, dcos, dsin } from './trig';

describe('deterministic trig', () => {
  it('matches Math.sin / Math.cos to 1e-13 over a wide range', () => {
    const rng = new Prng(1);
    let worst = 0;
    for (let i = 0; i < 200000; i++) {
      const x = rng.range(-50, 50);
      worst = Math.max(worst, Math.abs(dsin(x) - Math.sin(x)), Math.abs(dcos(x) - Math.cos(x)));
    }
    expect(worst).toBeLessThan(1e-13);
  });

  it('is exact at the axes', () => {
    expect(dsin(0)).toBe(0);
    expect(dcos(0)).toBe(1);
    expect(dsin(Math.PI / 2)).toBeCloseTo(1, 15);
    expect(Math.abs(dcos(Math.PI / 2))).toBeLessThan(1e-15);
    expect(Math.abs(dsin(Math.PI))).toBeLessThan(1e-15);
  });

  it('matches Math.atan2 to 1e-13 in every quadrant and on the axes', () => {
    const rng = new Prng(2);
    let worst = 0;
    for (let i = 0; i < 200000; i++) {
      const y = rng.range(-10, 10);
      const x = rng.range(-10, 10);
      worst = Math.max(worst, Math.abs(datan2(y, x) - Math.atan2(y, x)));
    }
    expect(worst).toBeLessThan(1e-13);
    expect(datan2(0, 1)).toBe(0);
    expect(datan2(1, 0)).toBeCloseTo(Math.PI / 2, 15);
    expect(datan2(0, -1)).toBeCloseTo(Math.PI, 15);
    expect(datan2(-1, 0)).toBeCloseTo(-Math.PI / 2, 15);
    expect(datan2(0, 0)).toBe(0);
    expect(datan2(1, 1)).toBeCloseTo(Math.PI / 4, 15);
  });

  it('produces a fixed bit pattern (golden hash): any change here breaks cross-platform determinism', () => {
    const rng = new Prng(3);
    const f = new Float64Array(1);
    const u = new Uint32Array(f.buffer);
    let h = 0;
    for (let i = 0; i < 50000; i++) {
      const x = rng.range(-20, 20);
      const y = rng.range(-20, 20);
      for (const v of [dsin(x), dcos(x), datan2(y, x)]) {
        f[0] = v;
        h = hash32((hash32(h ^ u[0]!) + u[1]!) | 0);
      }
    }
    expect(h >>> 0).toBe(GOLDEN);
  });
});

// Recorded from this implementation; the browser determinism test proves it matches across engines.
const GOLDEN = 1196646529;
