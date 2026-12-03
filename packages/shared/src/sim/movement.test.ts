import { beforeAll, describe, expect, it } from 'vitest';
import { DT, TICK_RATE } from '../constants';
import { testArena } from '../maps/testArena';
import { createCollisionWorld, initPhysics, type CollisionWorld } from './collision';
import { stepMovement } from './movement';
import { TUNING } from './tuning';
import { Btn, clonePlayerState, emptyInput, newPlayerState, type InputCmd, type PlayerState } from './types';

let world: CollisionWorld;
beforeAll(async () => {
  await initPhysics();
  world = createCollisionWorld(testArena);
});

const SPEED = 5.5;
// The character controller rests a small skin distance above surfaces.
const GROUND_EPS = 0.03;
const spawn = (x: number, z: number, y = 0): PlayerState => {
  const p = newPlayerState(0, 0);
  p.pos = { x, y, z };
  p.grounded = y === 0;
  return p;
};
// Yaw that faces +X is -PI/2; faces -Z is 0; faces +Z is PI; faces -X is PI/2.
const FACE = { px: -Math.PI / 2, nx: Math.PI / 2, nz: 0, pz: Math.PI };
const input = (yaw: number, moveZ = 1, moveX = 0, buttons = 0): InputCmd => ({ ...emptyInput(), yaw, moveZ, moveX, buttons });
const run = (p: PlayerState, cmd: InputCmd, ticks: number): void => {
  for (let i = 0; i < ticks; i++) stepMovement(p, cmd, world, SPEED);
};

describe('movement', () => {
  it('accelerates to run speed and covers the expected distance', () => {
    const p = spawn(-20, 20);
    run(p, input(FACE.px), TICK_RATE);
    expect(Math.hypot(p.vel.x, p.vel.z)).toBeCloseTo(SPEED, 5);
    expect(p.pos.x - -20).toBeGreaterThan(SPEED * 0.9);
    expect(p.pos.x - -20).toBeLessThanOrEqual(SPEED + 1e-6);
    expect(p.pos.y).toBeLessThan(GROUND_EPS);
    expect(p.grounded).toBe(true);
  });

  it('strafes relative to yaw and normalises diagonal input', () => {
    const p = spawn(-20, 20);
    run(p, input(FACE.nz, 0, 1), 30); // facing -Z, strafing right is +X
    expect(p.vel.x).toBeCloseTo(SPEED, 5);
    expect(Math.abs(p.vel.z)).toBeLessThan(1e-6);
    const q = spawn(-20, 20);
    run(q, input(FACE.nz, 1, 1), 30);
    expect(Math.hypot(q.vel.x, q.vel.z)).toBeCloseTo(SPEED, 5);
  });

  it('stops quickly when input is released', () => {
    const p = spawn(-20, 20);
    run(p, input(FACE.px), 30);
    run(p, input(FACE.px, 0), 10);
    expect(Math.hypot(p.vel.x, p.vel.z)).toBe(0);
  });

  it('jumps to the height given by gravity and jump velocity, then lands', () => {
    const p = spawn(-20, 20);
    let apex = 0;
    let landedAt = -1;
    for (let i = 0; i < 120; i++) {
      const landed = stepMovement(p, input(FACE.px, 0, 0, i === 0 ? Btn.Jump : 0), world, SPEED);
      apex = Math.max(apex, p.pos.y);
      if (landed && landedAt < 0) landedAt = i;
    }
    const ideal = (TUNING.jumpVelocity * TUNING.jumpVelocity) / (2 * TUNING.gravity);
    expect(apex).toBeGreaterThan(ideal - 0.1);
    expect(apex).toBeLessThan(ideal + 0.1);
    expect(landedAt).toBeGreaterThan(35);
    expect(landedAt).toBeLessThan(50);
    expect(p.grounded).toBe(true);
    expect(p.pos.y).toBeLessThan(GROUND_EPS);
  });

  it('has limited air control', () => {
    const p = spawn(-20, 20);
    stepMovement(p, input(FACE.px, 0, 0, Btn.Jump), world, SPEED);
    run(p, input(FACE.px), 6); // 0.1 s of air steering from rest
    const v = Math.hypot(p.vel.x, p.vel.z);
    expect(v).toBeGreaterThan(0.5);
    expect(v).toBeLessThan(SPEED * 0.6);
  });

  it('is blocked by walls and slides along them', () => {
    const p = spawn(3.5, 0); // tall block spans x 5..7
    run(p, input(FACE.px), 120);
    expect(p.pos.x).toBeLessThan(5 - TUNING.capsuleRadius + 0.05);
    expect(p.pos.x).toBeGreaterThan(5 - TUNING.capsuleRadius - 0.1);
    // Moving diagonally into the wall slides along it.
    const q = spawn(4, -0.5);
    run(q, input(FACE.px, 1, 1), 90); // forward +X and right (+Z when facing +X)
    expect(q.pos.z).toBeGreaterThan(1.5);
  });

  it('steps up low ledges but not high ones', () => {
    const low = spawn(-9, 0); // 0.25 m step spans x -7..-5
    run(low, input(FACE.px), 34);
    expect(low.pos.x).toBeGreaterThan(-6.6);
    expect(low.pos.x).toBeLessThan(-5.4);
    expect(low.pos.y).toBeGreaterThan(0.2);
    expect(low.grounded).toBe(true);
    const high = spawn(-9, 6); // 0.8 m crate
    run(high, input(FACE.px), 60);
    expect(high.pos.x).toBeLessThan(-7 - TUNING.capsuleRadius + 0.05);
    expect(high.pos.y).toBeLessThan(GROUND_EPS);
  });

  it('walks up a gentle ramp onto the platform and stays grounded going down', () => {
    const p = spawn(-10, -12);
    run(p, input(FACE.px), 150);
    expect(p.pos.y).toBeGreaterThan(1.9);
    expect(p.pos.y).toBeLessThan(2.1);
    expect(p.grounded).toBe(true);
    // Walk back down: should stay grounded the whole way (no hopping).
    let airborne = 0;
    for (let i = 0; i < 150; i++) {
      stepMovement(p, input(FACE.nx), world, SPEED);
      if (!p.grounded) airborne++;
    }
    expect(p.pos.y).toBeLessThan(GROUND_EPS);
    expect(airborne).toBeLessThan(6);
  });

  it('cannot climb a slope steeper than the limit', () => {
    const p = spawn(10, -12);
    run(p, input(FACE.px), 180);
    expect(p.pos.y).toBeLessThan(0.6);
  });

  it('does not tunnel through a thin wall at high speed', () => {
    for (const speed of [5.5, 12, 30, 60]) {
      const p = spawn(0, 9);
      for (let i = 0; i < 60; i++) stepMovement(p, input(FACE.pz), world, speed);
      expect(p.pos.z).toBeLessThan(11.9);
    }
    // Dash speed (35 m/s) as well.
    const d = spawn(0, 9);
    d.dashTicks = 12;
    d.dashVz = 35;
    run(d, input(FACE.pz, 0), 30);
    expect(d.pos.z).toBeLessThan(11.9);
  });

  it('falls with gravity and reaches terminal velocity', () => {
    const p = spawn(-20, 20, 5);
    run(p, input(FACE.px, 0), 20);
    expect(p.vel.y).toBeCloseTo(-TUNING.gravity * 20 * DT, 5);
    run(p, input(FACE.px, 0), 60);
    expect(p.grounded).toBe(true);
    expect(p.pos.y).toBeLessThan(GROUND_EPS);
  });

  it('team doors block only the other team', () => {
    const doorMap = { ...testArena, boxes: [...testArena.boxes, { c: [-15, 1.5, 20] as [number, number, number], s: [0.3, 3, 6] as [number, number, number], tag: 'spawnA' as const, blocksTeam: 1 as const }] };
    const w = createCollisionWorld(doorMap);
    const a = spawn(-18, 20);
    const b = spawn(-18, 20);
    b.team = 1;
    for (let i = 0; i < 90; i++) {
      stepMovement(a, input(FACE.px), w, SPEED);
      stepMovement(b, input(FACE.px), w, SPEED);
    }
    expect(a.pos.x).toBeGreaterThan(-13);
    expect(b.pos.x).toBeLessThan(-15);
  });

  it('is a pure function of state and input: interleaved calls do not affect each other', () => {
    const a1 = spawn(-10, -12);
    const cmdA = input(FACE.px);
    const snapshots: PlayerState[] = [];
    for (let i = 0; i < 150; i++) {
      stepMovement(a1, cmdA, world, SPEED);
      snapshots.push(clonePlayerState(a1));
    }
    // Same run, but another character is simulated between every step, and each step restarts from a clone.
    let a2 = spawn(-10, -12);
    const noise = spawn(3.5, 0);
    for (let i = 0; i < 150; i++) {
      stepMovement(noise, input(FACE.px, 1, 1, i % 40 === 0 ? Btn.Jump : 0), world, SPEED);
      a2 = clonePlayerState(a2);
      stepMovement(a2, cmdA, world, SPEED);
      expect(a2.pos).toEqual(snapshots[i]!.pos);
      expect(a2.vel).toEqual(snapshots[i]!.vel);
      expect(a2.grounded).toBe(snapshots[i]!.grounded);
    }
  });
});

describe('raycast', () => {
  it('hits static geometry and reports distance and normal', () => {
    const hit = world.raycast({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 50)!;
    expect(hit.dist).toBeCloseTo(5, 3);
    expect(hit.normal.x).toBeCloseTo(-1, 3);
    expect(world.raycast({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, 50)).toBeNull();
  });
  it('line of sight and ground height', () => {
    expect(world.lineOfSight({ x: 0, y: 1, z: 0 }, { x: 4, y: 1, z: 0 })).toBe(true);
    expect(world.lineOfSight({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 })).toBe(false);
    expect(world.groundBelow({ x: 0, y: 5, z: -12 }, 10)).toBeCloseTo(2, 3);
    expect(world.groundBelow({ x: 100, y: 5, z: 100 }, 10)).toBeNull();
  });
});
