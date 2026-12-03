import { Btn } from '@game/shared';

/**
 * Controller support: the pure parts. Reading the browser's Gamepad API and applying the result
 * happens in `Input`; everything here is plain arithmetic on axes and buttons, so it can be tested.
 * Indices follow the Gamepad API's "standard" mapping (an Xbox-style pad).
 */
export const Pad = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, LS: 10, RS: 11, Up: 12, Down: 13, Left: 14, Right: 15,
} as const;

export const PAD_DEFAULTS = {
  /** Radial deadzone on both sticks. */
  deadzone: 0.15,
  /** Look response curve: small tilts aim finely, a full tilt turns fast. */
  lookPower: 1.9,
  /** Turn rates at full tilt and a sensitivity of 1, in radians per second. */
  lookSpeedH: 3.6,
  lookSpeedV: 2.3,
  /** How far a trigger must be pulled to count. */
  triggerAt: 0.25,
  /** How far a stick must be pushed to count as a menu direction. */
  menuAt: 0.6,
} as const;

export interface Stick {
  x: number;
  y: number;
}

/**
 * Radial deadzone: inside the zone the stick reads as centred; outside it the magnitude is
 * rescaled so it starts from zero at the edge of the zone and still reaches 1 at full tilt.
 * Direction is kept, so a diagonal stays a diagonal.
 */
export const radialDeadzone = (x: number, y: number, deadzone: number = PAD_DEFAULTS.deadzone): Stick => {
  const mag = Math.hypot(x, y);
  if (!(mag > deadzone)) return { x: 0, y: 0 };
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  return { x: (x / mag) * scaled, y: (y / mag) * scaled };
};

/** The response curve applied to a stick's magnitude (0..1) for looking. */
export const lookCurve = (magnitude: number, power: number = PAD_DEFAULTS.lookPower): number => Math.min(1, Math.max(0, magnitude)) ** power;

export interface LookOptions {
  sensitivity: number;
  invertY: boolean;
  deadzone?: number;
  power?: number;
  speedH?: number;
  speedV?: number;
}

/**
 * How far the right stick turns the view in `dt` seconds. Frame-rate independent: twice the frames
 * at half the time each turn the same amount. Positive yaw turns left and positive pitch looks up,
 * so pushing the stick right gives negative yaw and pushing it up (negative y) gives positive pitch.
 */
export const stickLook = (x: number, y: number, dt: number, o: LookOptions): { yaw: number; pitch: number } => {
  const s = radialDeadzone(x, y, o.deadzone ?? PAD_DEFAULTS.deadzone);
  const mag = Math.hypot(s.x, s.y);
  if (mag === 0) return { yaw: 0, pitch: 0 };
  const gain = (lookCurve(mag, o.power ?? PAD_DEFAULTS.lookPower) / mag) * o.sensitivity * dt;
  const yaw = -s.x * gain * (o.speedH ?? PAD_DEFAULTS.lookSpeedH);
  const pitch = -s.y * gain * (o.speedV ?? PAD_DEFAULTS.lookSpeedV) * (o.invertY ? -1 : 1);
  return { yaw: yaw || 0, pitch: pitch || 0 };
};

/** The left stick as movement: x is strafe right, z is forward (stick up). Analog: a half tilt is a walk. */
export const stickMove = (x: number, y: number, deadzone: number = PAD_DEFAULTS.deadzone): { moveX: number; moveZ: number } => {
  const s = radialDeadzone(x, y, deadzone);
  return { moveX: s.x || 0, moveZ: -s.y || 0 };
};

const down = (buttons: readonly number[], index: number, at = 0.5): boolean => (buttons[index] ?? 0) >= at;

/** Gameplay buttons held on the pad, as the simulation's button bits. */
export const padButtons = (buttons: readonly number[]): number =>
  (down(buttons, Pad.RT, PAD_DEFAULTS.triggerAt) ? Btn.Primary : 0) |
  (down(buttons, Pad.LT, PAD_DEFAULTS.triggerAt) || down(buttons, Pad.LB) ? Btn.Ability1 : 0) |
  (down(buttons, Pad.RB) ? Btn.Ability2 : 0) |
  (down(buttons, Pad.Y) ? Btn.Ultimate : 0) |
  (down(buttons, Pad.X) ? Btn.Reload : 0) |
  (down(buttons, Pad.A) ? Btn.Jump : 0);

/** Things the pad does outside the simulation: menus, panels and focus. */
export type PadAction = 'confirm' | 'back' | 'start' | 'hero' | 'up' | 'down' | 'left' | 'right';

const ACTION_BUTTONS: readonly (readonly [number, PadAction])[] = [
  [Pad.A, 'confirm'], [Pad.B, 'back'], [Pad.Start, 'start'],
  [Pad.Up, 'up'], [Pad.Down, 'down'], [Pad.Left, 'left'], [Pad.Right, 'right'],
];

/** Which menu directions and buttons are held, with the left stick standing in for the D-pad. */
export const padHeld = (buttons: readonly number[], axes: readonly number[]): Set<PadAction> => {
  const held = new Set<PadAction>();
  for (const [index, action] of ACTION_BUTTONS) if (down(buttons, index)) held.add(action);
  // "Change hero" is the D-pad only: pushing the left stick forward is walking, not a request.
  if (down(buttons, Pad.Up)) held.add('hero');
  const x = axes[0] ?? 0;
  const y = axes[1] ?? 0;
  const at = PAD_DEFAULTS.menuAt;
  // The stronger axis wins, so a slightly off-centre push does not move focus diagonally.
  if (Math.abs(x) >= at && Math.abs(x) >= Math.abs(y)) held.add(x > 0 ? 'right' : 'left');
  else if (Math.abs(y) >= at) held.add(y > 0 ? 'down' : 'up');
  return held;
};

const REPEATS: ReadonlySet<PadAction> = new Set(['up', 'down', 'left', 'right']);
const REPEAT_FIRST_MS = 380;
const REPEAT_NEXT_MS = 140;

/** Turns held menu inputs into presses: once when pushed, and again at a steady rate while a direction is held. */
export class PadPresses {
  private readonly since = new Map<PadAction, number>();

  step(held: ReadonlySet<PadAction>, now: number): PadAction[] {
    const out: PadAction[] = [];
    for (const action of [...this.since.keys()]) if (!held.has(action)) this.since.delete(action);
    for (const action of held) {
      const next = this.since.get(action);
      if (next === undefined) {
        out.push(action);
        this.since.set(action, now + REPEAT_FIRST_MS);
      } else if (REPEATS.has(action) && now >= next) {
        out.push(action);
        this.since.set(action, now + REPEAT_NEXT_MS);
      }
    }
    return out;
  }
}

/** True when the pad is being used: any button down or either stick out of its deadzone. */
export const padActive = (buttons: readonly number[], axes: readonly number[], deadzone: number = PAD_DEFAULTS.deadzone): boolean =>
  buttons.some((b) => b >= PAD_DEFAULTS.triggerAt) || Math.hypot(axes[0] ?? 0, axes[1] ?? 0) > deadzone || Math.hypot(axes[2] ?? 0, axes[3] ?? 0) > deadzone;

export type Device = 'kbm' | 'gamepad';

/** The device in use is whichever was touched last. Both at once (a resting hand on the mouse) keeps the current one. */
export const nextDevice = (current: Device, used: { kbm: boolean; gamepad: boolean }): Device =>
  used.gamepad && !used.kbm ? 'gamepad' : used.kbm && !used.gamepad ? 'kbm' : current;

/** What each action is called on each device, for on-screen hints. */
export const KEY_LABELS: Record<'ability1' | 'ability2' | 'ultimate' | 'primary' | 'hero', Record<Device, string>> = {
  primary: { kbm: 'LMB', gamepad: 'RT' },
  ability1: { kbm: 'Shift', gamepad: 'LT' },
  ability2: { kbm: 'E', gamepad: 'RB' },
  ultimate: { kbm: 'Q', gamepad: 'Y' },
  hero: { kbm: 'H', gamepad: 'D-pad ↑' },
};
