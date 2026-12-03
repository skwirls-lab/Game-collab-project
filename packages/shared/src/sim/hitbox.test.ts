import { describe, expect, it } from 'vitest';
import { LAGCOMP_MAX_REWIND_TICKS } from '../constants';
import { HitboxHistory } from './history';
import { rayPlayer, raySphere, rayUprightCapsule } from './hitbox';
import { newPlayerState } from './types';
import { newWorld } from './world';

const X = { x: 1, y: 0, z: 0 };

describe('ray maths', () => {
  it('ray versus sphere', () => {
    expect(raySphere({ x: -5, y: 0, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 100)).toBeCloseTo(4, 10);
    expect(raySphere({ x: -5, y: 0.999, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 100)).toBeGreaterThan(4);
    expect(raySphere({ x: -5, y: 1.001, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 100)).toBe(-1);
    expect(raySphere({ x: 5, y: 0, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 100)).toBe(-1); // behind
    expect(raySphere({ x: -5, y: 0, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 3.9)).toBe(-1); // out of range
    expect(raySphere({ x: 0.2, y: 0, z: 0 }, X, { x: 0, y: 0, z: 0 }, 1, 100)).toBe(0); // starts inside
  });

  it('ray versus upright capsule: side, caps and misses', () => {
    const hit = (o: { x: number; y: number; z: number }, d = X) => rayUprightCapsule(o, d, 0, 0, 0.5, 1.5, 0.5, 100);
    expect(hit({ x: -5, y: 1, z: 0 })).toBeCloseTo(4.5, 10); // side
    expect(hit({ x: -5, y: 1, z: 0.49 })).toBeGreaterThan(4.5); // grazing the side
    expect(hit({ x: -5, y: 1, z: 0.51 })).toBe(-1);
    expect(hit({ x: -5, y: 1.9, z: 0 })).toBeGreaterThan(4.5); // top cap
    expect(hit({ x: -5, y: 2.01, z: 0 })).toBe(-1); // over the top
    expect(hit({ x: -5, y: 0.1, z: 0 })).toBeGreaterThan(4.5); // bottom cap
    expect(hit({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 })).toBeCloseTo(3, 10); // straight down onto the top
    expect(hit({ x: 2, y: 5, z: 0 }, { x: 0, y: -1, z: 0 })).toBe(-1);
  });

  it('player hitboxes: body, head (critical) and tank scale', () => {
    const feet = { x: 0, y: 0, z: 0 };
    const body = rayPlayer({ x: -5, y: 1.0, z: 0 }, X, feet, 1, 100)!;
    expect(body.crit).toBe(false);
    expect(body.dist).toBeCloseTo(5 - 0.42, 6);
    const head = rayPlayer({ x: -5, y: 1.7, z: 0 }, X, feet, 1, 100)!;
    expect(head.crit).toBe(true);
    expect(rayPlayer({ x: -5, y: 1.9, z: 0 }, X, feet, 1, 100)).toBeNull();
    // A shot passing 0.48 m to the side misses a normal hero and hits a tank (x1.2).
    expect(rayPlayer({ x: -5, y: 1.0, z: 0.48 }, X, feet, 1, 100)).toBeNull();
    expect(rayPlayer({ x: -5, y: 1.0, z: 0.48 }, X, feet, 1.2, 100)).not.toBeNull();
    // Padding widens the test for thick rays.
    expect(rayPlayer({ x: -5, y: 1.0, z: 0.9 }, X, feet, 1, 100, 0.6)).not.toBeNull();
  });
});

describe('hitbox history', () => {
  const record = (ticks: number, xAt: (tick: number) => number): HitboxHistory => {
    const h = new HitboxHistory();
    const w = newWorld();
    const p = newPlayerState(3, 1);
    w.players.push(p);
    for (let t = 1; t <= ticks; t++) {
      w.tick = t;
      p.pos = { x: xAt(t), y: 0, z: 0 };
      h.record(w);
    }
    return h;
  };

  it('returns recorded positions on snapshot ticks', () => {
    const h = record(40, (t) => t * 0.1);
    expect(h.rewind(3, 30, 40)!.x).toBeCloseTo(3.0, 10);
    expect(h.rewind(3, 40, 40)!.x).toBeCloseTo(4.0, 10);
  });

  it('interpolates between snapshot ticks the way a client draws, not between simulation ticks', () => {
    // Position jumps on odd ticks only; a client that sees even ticks draws a straight line between them.
    const h = record(40, (t) => (t % 2 === 1 ? 100 : t));
    expect(h.rewind(3, 31, 40)!.x).toBeCloseTo(31, 10);
    expect(h.rewind(3, 30.5, 40)!.x).toBeCloseTo(30.5, 10);
    expect(h.rewind(3, 31.75, 40)!.x).toBeCloseTo(31.75, 10);
  });

  it('clamps the rewind to the maximum window', () => {
    const h = record(60, (t) => t);
    const oldest = 60 - LAGCOMP_MAX_REWIND_TICKS;
    expect(LAGCOMP_MAX_REWIND_TICKS).toBe(24);
    expect(h.rewind(3, 10, 60)!.x).toBeCloseTo(oldest, 10);
    expect(h.rewind(3, oldest - 1, 60)!.x).toBeCloseTo(oldest, 10);
    expect(h.rewind(3, oldest + 1, 60)!.x).toBeCloseTo(oldest + 1, 10);
    // The future is clamped to now.
    expect(h.rewind(3, 99, 60)!.x).toBeCloseTo(60, 10);
  });

  it('does not slide across a respawn, and knows nothing about absent players', () => {
    const h = record(40, (t) => (t >= 32 ? 500 : 0));
    expect(h.rewind(3, 30.5, 40)!.x).toBe(0);
    expect(h.rewind(3, 31.5, 40)!.x).toBe(500);
    expect(h.rewind(5, 30, 40)).toBeNull();
    expect(new HitboxHistory().rewind(3, 1, 2)).toBeNull();
  });
});
