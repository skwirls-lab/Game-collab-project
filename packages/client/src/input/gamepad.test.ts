import { describe, expect, it } from 'vitest';
import { Btn } from '@game/shared';
import { PAD_DEFAULTS, Pad, PadPresses, lookCurve, nextDevice, padActive, padButtons, padHeld, radialDeadzone, stickLook, stickMove } from './gamepad';

const buttons = (...pressed: (number | [number, number])[]): number[] => {
  const b = new Array<number>(17).fill(0);
  for (const p of pressed) {
    if (typeof p === 'number') b[p] = 1;
    else b[p[0]] = p[1];
  }
  return b;
};

describe('radial deadzone', () => {
  it('reads as centred inside the zone, on any heading', () => {
    expect(radialDeadzone(0.1, 0.1, 0.15)).toEqual({ x: 0, y: 0 });
    expect(radialDeadzone(0.15, 0, 0.15)).toEqual({ x: 0, y: 0 });
    expect(radialDeadzone(0, 0)).toEqual({ x: 0, y: 0 });
  });
  it('starts from zero at the edge of the zone and reaches 1 at full tilt', () => {
    expect(radialDeadzone(0.16, 0, 0.15).x).toBeCloseTo(0.01 / 0.85, 6);
    expect(radialDeadzone(1, 0, 0.15).x).toBeCloseTo(1, 6);
    expect(radialDeadzone(0, -0.575, 0.15).y).toBeCloseTo(-0.5, 6);
  });
  it('keeps the direction and never exceeds 1 (a square-gated stick in a corner)', () => {
    const s = radialDeadzone(1, 1, 0.15);
    expect(Math.hypot(s.x, s.y)).toBeCloseTo(1, 6);
    expect(s.x).toBeCloseTo(s.y, 6);
    // Radial, not per-axis: a diagonal just outside the zone is not dropped to one axis.
    const d = radialDeadzone(0.12, 0.12, 0.15);
    expect(d.x).toBeGreaterThan(0);
    expect(d.y).toBeGreaterThan(0);
  });
});

describe('look', () => {
  const o = { sensitivity: 1, invertY: false };
  it('the curve keeps the ends and softens the middle', () => {
    expect(lookCurve(0)).toBe(0);
    expect(lookCurve(1)).toBe(1);
    expect(lookCurve(0.5)).toBeLessThan(0.5);
    expect(lookCurve(0.5, 2)).toBeCloseTo(0.25, 6);
    expect(lookCurve(2)).toBe(1);
  });
  it('turns right for stick right and looks up for stick up', () => {
    expect(stickLook(1, 0, 0.1, o).yaw).toBeCloseTo(-PAD_DEFAULTS.lookSpeedH * 0.1, 6);
    expect(stickLook(-1, 0, 0.1, o).yaw).toBeGreaterThan(0);
    expect(stickLook(0, -1, 0.1, o).pitch).toBeCloseTo(PAD_DEFAULTS.lookSpeedV * 0.1, 6);
    expect(stickLook(0, -1, 0.1, { ...o, invertY: true }).pitch).toBeCloseTo(-PAD_DEFAULTS.lookSpeedV * 0.1, 6);
  });
  it('does nothing inside the deadzone', () => {
    expect(stickLook(0.1, -0.1, 1, o)).toEqual({ yaw: 0, pitch: 0 });
  });
  it('is frame-rate independent', () => {
    const one = stickLook(0.7, 0.3, 1 / 30, o);
    const a = stickLook(0.7, 0.3, 1 / 60, o);
    expect(a.yaw * 2).toBeCloseTo(one.yaw, 9);
    expect(a.pitch * 2).toBeCloseTo(one.pitch, 9);
  });
  it('scales with sensitivity, and horizontal is faster than vertical', () => {
    expect(stickLook(1, 0, 0.1, { ...o, sensitivity: 2 }).yaw).toBeCloseTo(2 * stickLook(1, 0, 0.1, o).yaw, 9);
    expect(Math.abs(stickLook(1, 0, 0.1, o).yaw)).toBeGreaterThan(Math.abs(stickLook(0, 1, 0.1, o).pitch));
  });
  it('a half tilt turns much less than half speed', () => {
    const half = Math.abs(stickLook(0.575, 0, 1, o).yaw);
    expect(half).toBeCloseTo(PAD_DEFAULTS.lookSpeedH * 0.5 ** PAD_DEFAULTS.lookPower, 6);
  });
});

describe('move', () => {
  it('maps stick up to forward and keeps the analog amount', () => {
    expect(stickMove(0, -1)).toEqual({ moveX: 0, moveZ: 1 });
    expect(stickMove(1, 0)).toEqual({ moveX: 1, moveZ: 0 });
    expect(stickMove(0, 0.575).moveZ).toBeCloseTo(-0.5, 6);
    expect(stickMove(0.05, 0.05)).toEqual({ moveX: 0, moveZ: 0 });
  });
});

describe('buttons', () => {
  it('maps the layout onto the game buttons', () => {
    expect(padButtons(buttons())).toBe(0);
    expect(padButtons(buttons(Pad.RT))).toBe(Btn.Primary);
    expect(padButtons(buttons(Pad.LT))).toBe(Btn.Ability1);
    expect(padButtons(buttons(Pad.LB))).toBe(Btn.Ability1);
    expect(padButtons(buttons(Pad.RB))).toBe(Btn.Ability2);
    expect(padButtons(buttons(Pad.Y))).toBe(Btn.Ultimate);
    expect(padButtons(buttons(Pad.X))).toBe(Btn.Reload);
    expect(padButtons(buttons(Pad.A))).toBe(Btn.Jump);
    expect(padButtons(buttons(Pad.RT, Pad.A, Pad.RB))).toBe(Btn.Primary | Btn.Jump | Btn.Ability2);
    // B, Start, Back and the D-pad are not gameplay buttons.
    expect(padButtons(buttons(Pad.B, Pad.Start, Pad.Back, Pad.Up))).toBe(0);
  });
  it('triggers are analog: a light rest does not fire, a pull does', () => {
    expect(padButtons(buttons([Pad.RT, 0.1]))).toBe(0);
    expect(padButtons(buttons([Pad.RT, 0.3]))).toBe(Btn.Primary);
  });
  it('reads menu inputs from buttons, the D-pad and the left stick', () => {
    expect([...padHeld(buttons(Pad.A, Pad.Down), [0, 0])].sort()).toEqual(['confirm', 'down']);
    // D-pad up is also "change hero"; the stick pushed forward is not.
    expect([...padHeld(buttons(Pad.Up), [0, 0])].sort()).toEqual(['hero', 'up']);
    expect([...padHeld(buttons(Pad.B, Pad.Start), [])].sort()).toEqual(['back', 'start']);
    expect([...padHeld(buttons(), [0.9, 0.2])]).toEqual(['right']);
    expect([...padHeld(buttons(), [-0.3, -0.8])]).toEqual(['up']);
    expect([...padHeld(buttons(), [0.4, 0.4])]).toEqual([]);
  });
});

describe('menu presses', () => {
  it('fires once per press for buttons and repeats held directions', () => {
    const p = new PadPresses();
    const held = new Set(['confirm', 'down'] as const);
    expect(p.step(held, 0).sort()).toEqual(['confirm', 'down']);
    expect(p.step(held, 100)).toEqual([]);
    expect(p.step(held, 400)).toEqual(['down']);
    expect(p.step(held, 450)).toEqual([]);
    expect(p.step(held, 560)).toEqual(['down']);
    // Letting go and pressing again is a new press.
    expect(p.step(new Set(), 600)).toEqual([]);
    expect(p.step(new Set(['confirm'] as const), 620)).toEqual(['confirm']);
  });
});

describe('device switching', () => {
  it('follows the device used last', () => {
    expect(nextDevice('kbm', { kbm: false, gamepad: true })).toBe('gamepad');
    expect(nextDevice('gamepad', { kbm: true, gamepad: false })).toBe('kbm');
  });
  it('keeps the current device when neither or both are in use', () => {
    expect(nextDevice('gamepad', { kbm: false, gamepad: false })).toBe('gamepad');
    expect(nextDevice('kbm', { kbm: false, gamepad: false })).toBe('kbm');
    expect(nextDevice('gamepad', { kbm: true, gamepad: true })).toBe('gamepad');
    expect(nextDevice('kbm', { kbm: true, gamepad: true })).toBe('kbm');
  });
  it('a pad counts as used for a button or a stick out of its deadzone, not for stick drift', () => {
    expect(padActive(buttons(), [0.05, -0.08, 0.1, 0.02])).toBe(false);
    expect(padActive(buttons(Pad.B), [0, 0, 0, 0])).toBe(true);
    expect(padActive(buttons(), [0, 0, 0.5, 0])).toBe(true);
    expect(padActive(buttons(), [0, -0.9, 0, 0])).toBe(true);
    expect(padActive(buttons([Pad.RT, 0.05]), [0, 0, 0, 0])).toBe(false);
  });
});
