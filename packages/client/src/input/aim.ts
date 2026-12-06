import { Btn, TUNING, type HeroDef, type Primitive, type Vec3 } from '@game/shared';
import { radialDeadzone } from './gamepad';

/**
 * Arena view: the pure parts of aiming and moving. No DOM and no renderer, so all of it can be tested.
 * Angles follow the simulation: yaw 0 faces -Z, positive yaw turns left, positive pitch looks up.
 */
export const ARENA_AIM = {
  /** A shot aimed at a point on the ground passes this far above it: chest height. */
  chestHeight: 1.1,
  /** Twin-stick aiming puts the aim point this far from the hero. */
  stickDistance: 8,
  /** How far the right stick must be pushed to set a new direction. */
  stickDeadzone: 0.25,
  /** A target nearer than this is treated as this far away when working out pitch, so pointing at your own feet does not aim straight down. */
  minPitchDistance: 1.5,
} as const;

export interface Aim {
  yaw: number;
  pitch: number;
}

/**
 * Movement given relative to the screen (right, up) as the simulation wants it: relative to the
 * way the hero faces. With the arena camera, up the screen is -Z and right is +X.
 * A diagonal is brought back to length 1 first; an analog half tilt stays a half tilt.
 */
export const screenMoveToSim = (right: number, up: number, yaw: number): { moveX: number; moveZ: number } => {
  const len = Math.hypot(right, up);
  if (len > 1) {
    right /= len;
    up /= len;
  }
  const s = Math.sin(yaw), c = Math.cos(yaw);
  // The wished world direction is (right, -up) in (X, Z). Project it on the hero's own right and forward.
  return { moveX: right * c + up * s || 0, moveZ: up * c - right * s || 0 };
};

/** Yaw and pitch that look from `eye` at `target`. `keepYaw` is used when the target is straight above or below. */
export const aimAt = (eye: Vec3, target: Vec3, keepYaw = 0, minDistance: number = ARENA_AIM.minPitchDistance): Aim => {
  const dx = target.x - eye.x, dz = target.z - eye.z;
  const flat = Math.hypot(dx, dz);
  return {
    yaw: flat > 0.05 ? Math.atan2(-dx, -dz) : keepYaw,
    pitch: Math.atan2(target.y - eye.y, Math.max(flat, minDistance)),
  };
};

/** The aim for a hero whose feet are at `feet`, pointing at a spot on the ground: the shot passes `height` above the spot. */
export const aimAtGround = (feet: Vec3, point: Vec3, keepYaw = 0, height: number = ARENA_AIM.chestHeight): Aim =>
  aimAt({ x: feet.x, y: feet.y + TUNING.eyeHeight, z: feet.z }, { x: point.x, y: point.y + height, z: point.z }, keepYaw);

/**
 * Twin-stick aiming: the flat direction (X, Z) the right stick points in, or null while it is
 * released, so the caller keeps the last one. Stick right is +X and stick up (negative y) is -Z.
 */
export const stickAim = (x: number, y: number, deadzone: number = ARENA_AIM.stickDeadzone): { x: number; z: number } | null => {
  const s = radialDeadzone(x, y, deadzone);
  const mag = Math.hypot(s.x, s.y);
  return mag > 0 ? { x: s.x / mag, z: s.y / mag } : null;
};

/** The flat direction (X, Z) a yaw faces. */
export const yawDir = (yaw: number): { x: number; z: number } => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });

/** The aim point of a stick direction: a fixed distance out from the hero, at the height of its feet. */
export const stickAimPoint = (feet: Vec3, dir: { x: number; z: number }, distance: number = ARENA_AIM.stickDistance): Vec3 => ({ x: feet.x + dir.x * distance, y: feet.y, z: feet.z + dir.z * distance });

/** Where a ray meets the horizontal plane at height `y`, or null when it runs level or away from it. */
export const rayToPlane = (origin: Vec3, dir: Vec3, y: number): Vec3 | null => {
  if (Math.abs(dir.y) < 1e-6) return null;
  const t = (y - origin.y) / dir.y;
  return t > 0 ? { x: origin.x + dir.x * t, y, z: origin.z + dir.z * t } : null;
};

/** An ability that lands on the spot the player points at (a leap, a placed zone, a mine), not on what the shot hits. */
const landsOnGround = (p: Primitive): boolean => (p.kind === 'leap' && p.mode === 'toPoint') || (p.kind === 'zone' && p.placement === 'groundPoint') || p.kind === 'mine';

/**
 * The buttons of a hero's abilities that are placed on the ground. While one is held the aim goes
 * to the ground point itself instead of chest height above it, so the ability lands under the reticle.
 */
export const groundAimButtons = (hero: HeroDef): number =>
  (hero.ability1.primitives.some(landsOnGround) ? Btn.Ability1 : 0) | (hero.ability2.primitives.some(landsOnGround) ? Btn.Ability2 : 0) | (hero.ultimate.primitives.some(landsOnGround) ? Btn.Ultimate : 0);

/** The same question for the ability being wound up (`castSlot` 0..2, or -1). */
export const groundAimSlot = (hero: HeroDef, castSlot: number): boolean => {
  const def = castSlot === 0 ? hero.ability1 : castSlot === 1 ? hero.ability2 : castSlot === 2 ? hero.ultimate : null;
  return !!def && def.primitives.some(landsOnGround);
};

/** No jumping in the arena view. */
export const withoutJump = (buttons: number): number => buttons & ~Btn.Jump;
