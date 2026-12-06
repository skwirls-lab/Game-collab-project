import { describe, expect, it } from 'vitest';
import { Btn, TUNING, aimDir, forwardXZ, hexer, longshot, quantizeInput, ravager, rightXZ, skirmisher } from '@game/shared';
import { ARENA_AIM, aimAt, aimAtGround, groundAimButtons, groundAimSlot, rayToPlane, screenMoveToSim, stickAim, stickAimPoint, withoutJump, yawDir } from './aim';

/** The flat world direction the simulation would walk in for this input, as `stepMovement` works it out. */
const worldMove = (moveX: number, moveZ: number, yaw: number): { x: number; z: number } => {
  const c = quantizeInput({ tick: 1, moveX, moveZ, yaw, pitch: 0, buttons: 0, viewTick: 1 });
  const f = forwardXZ(c.yaw), r = rightXZ(c.yaw);
  return { x: f.x * c.moveZ + r.x * c.moveX, z: f.z * c.moveZ + r.z * c.moveX };
};
const YAWS = [0, 0.4, Math.PI / 2, 2.2, Math.PI, -1.3, -Math.PI / 2, 5.9];

describe('screen-relative movement', () => {
  it('W is up the screen (-Z) and D is right (+X), whatever way the hero faces', () => {
    for (const yaw of YAWS) {
      const w = screenMoveToSim(0, 1, yaw);
      const up = worldMove(w.moveX, w.moveZ, yaw);
      expect(up.x, `W at yaw ${yaw}`).toBeCloseTo(0, 1);
      expect(up.z).toBeCloseTo(-1, 1);
      const d = screenMoveToSim(1, 0, yaw);
      const right = worldMove(d.moveX, d.moveZ, yaw);
      expect(right.x, `D at yaw ${yaw}`).toBeCloseTo(1, 1);
      expect(right.z).toBeCloseTo(0, 1);
    }
  });
  it('facing up the screen it changes nothing', () => {
    expect(screenMoveToSim(0.3, -0.6, 0)).toEqual({ moveX: 0.3, moveZ: -0.6 });
  });
  it('a diagonal survives the wire at full speed and on its heading', () => {
    for (const yaw of YAWS) {
      const m = screenMoveToSim(1, 1, yaw);
      expect(Math.hypot(m.moveX, m.moveZ)).toBeCloseTo(1, 6);
      const world = worldMove(m.moveX, m.moveZ, yaw);
      expect(Math.hypot(world.x, world.z)).toBeGreaterThan(0.98);
      expect(Math.hypot(world.x, world.z)).toBeLessThan(1.02);
      expect(world.x).toBeCloseTo(Math.SQRT1_2, 1);
      expect(world.z).toBeCloseTo(-Math.SQRT1_2, 1);
    }
  });
  it('an analog half tilt stays a half tilt', () => {
    for (const yaw of YAWS) {
      const m = screenMoveToSim(-0.3, 0.4, yaw);
      const world = worldMove(m.moveX, m.moveZ, yaw);
      expect(Math.hypot(world.x, world.z)).toBeCloseTo(0.5, 1);
      expect(world.x).toBeCloseTo(-0.3, 1);
      expect(world.z).toBeCloseTo(-0.4, 1);
    }
  });
});

describe('aim from a point', () => {
  const eye = { x: 2, y: TUNING.eyeHeight, z: -3 };
  it('follows the angle conventions: yaw 0 faces -Z, positive yaw turns left, positive pitch looks up', () => {
    expect(aimAt(eye, { x: 2, y: eye.y, z: -13 }).yaw).toBeCloseTo(0, 6);
    expect(aimAt(eye, { x: -8, y: eye.y, z: -3 }).yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(aimAt(eye, { x: 12, y: eye.y, z: -3 }).yaw).toBeCloseTo(-Math.PI / 2, 6);
    expect(aimAt(eye, { x: 2, y: eye.y + 10, z: -13 }).pitch).toBeCloseTo(Math.PI / 4, 6);
  });
  it('the simulation\'s aim direction for that yaw and pitch passes through the target', () => {
    for (const target of [{ x: 9, y: 1.1, z: 4 }, { x: -6, y: 2.9, z: -20 }, { x: 2.5, y: 0.2, z: 6 }]) {
      const a = aimAt(eye, target);
      const d = aimDir(a.yaw, a.pitch);
      const dist = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
      expect(eye.x + d.x * dist).toBeCloseTo(target.x, 4);
      expect(eye.y + d.y * dist).toBeCloseTo(target.y, 4);
      expect(eye.z + d.z * dist).toBeCloseTo(target.z, 4);
    }
  });
  it('a shot at a ground point passes chest height above it', () => {
    const feet = { x: 0, y: 0, z: 0 };
    const a = aimAtGround(feet, { x: 0, y: 0, z: -10 });
    const d = aimDir(a.yaw, a.pitch);
    const t = 10 / -d.z;
    expect(TUNING.eyeHeight + d.y * t).toBeCloseTo(ARENA_AIM.chestHeight, 4);
    // A point on a platform is aimed at above the platform.
    expect(aimAtGround(feet, { x: 0, y: 1.8, z: -10 }).pitch).toBeGreaterThan(0);
  });
  it('pointing at your own feet keeps the facing and does not aim straight down', () => {
    const a = aimAtGround({ x: 1, y: 0, z: 1 }, { x: 1, y: 0, z: 1 }, 0.7);
    expect(a.yaw).toBe(0.7);
    expect(a.pitch).toBeGreaterThan(-0.4);
  });
});

describe('twin-stick aim', () => {
  it('the hero faces the stick: right is +X, up is -Z', () => {
    expect(stickAim(1, 0)).toEqual({ x: 1, z: 0 });
    const up = stickAim(0, -1)!;
    expect(up.x).toBeCloseTo(0, 9);
    expect(up.z).toBe(-1);
    const d = stickAim(0.5, 0.5)!;
    expect(d.x).toBeCloseTo(Math.SQRT1_2, 6);
    expect(d.z).toBeCloseTo(Math.SQRT1_2, 6);
  });
  it('a released stick gives nothing, so the last direction is kept', () => {
    expect(stickAim(0, 0)).toBeNull();
    expect(stickAim(0.1, -0.15)).toBeNull();
  });
  it('the aim point sits a fixed distance out, and aiming at it faces the stick', () => {
    const feet = { x: 3, y: 1.8, z: -2 };
    const dir = stickAim(-1, 0)!;
    const p = stickAimPoint(feet, dir);
    expect(p).toEqual({ x: 3 - ARENA_AIM.stickDistance, y: 1.8, z: -2 });
    const a = aimAtGround(feet, p);
    expect(a.yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(yawDir(a.yaw).x).toBeCloseTo(-1, 6);
    expect(yawDir(a.yaw).z).toBeCloseTo(0, 6);
  });
});

describe('ray to the ground plane', () => {
  it('finds the point under the cursor', () => {
    expect(rayToPlane({ x: 0, y: 10, z: 10 }, { x: 0, y: -Math.SQRT1_2, z: -Math.SQRT1_2 }, 0)).toEqual({ x: 0, y: 0, z: expect.closeTo(0, 9) });
    expect(rayToPlane({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 1.8)!.y).toBe(1.8);
  });
  it('gives nothing for a ray that never reaches the plane', () => {
    expect(rayToPlane({ x: 0, y: 10, z: 0 }, { x: 1, y: 0, z: 0 }, 0)).toBeNull();
    expect(rayToPlane({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }, 0)).toBeNull();
  });
});

describe('abilities placed on the ground', () => {
  it('are found from hero data', () => {
    expect(groundAimButtons(ravager)).toBe(Btn.Ability1); // the leap to a point
    expect(groundAimButtons(hexer)).toBe(Btn.Ability2); // the placed zone
    expect(groundAimButtons(longshot)).toBe(Btn.Ability2); // the trap; the upward leap is not aimed
    expect(groundAimButtons(skirmisher)).toBe(0);
    expect(groundAimSlot(ravager, 0)).toBe(true);
    expect(groundAimSlot(ravager, 1)).toBe(false);
    expect(groundAimSlot(ravager, -1)).toBe(false);
  });
});

describe('no jumping', () => {
  it('drops the jump button and keeps the rest', () => {
    expect(withoutJump(Btn.Jump | Btn.Primary | Btn.Ability2)).toBe(Btn.Primary | Btn.Ability2);
    expect(withoutJump(Btn.Jump)).toBe(0);
  });
});
