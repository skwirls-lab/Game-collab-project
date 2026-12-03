import { datan2, dcos, dsin } from './trig';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const copy = (out: Vec3, a: Vec3): Vec3 => {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
};
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const lenSq = (a: Vec3): number => a.x * a.x + a.y * a.y + a.z * a.z;
export const len = (a: Vec3): number => Math.sqrt(lenSq(a));
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export const distSq = (a: Vec3, b: Vec3): number => lenSq(sub(a, b));
export const normalize = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-9 ? scale(a, 1 / l) : { x: 0, y: 0, z: 0 };
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpV = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

const TAU = Math.PI * 2;
/** Wrap an angle to [-PI, PI). */
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
/** Shortest-path interpolation between two angles. */
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

/**
 * Aim direction from yaw and pitch.
 * Convention: yaw 0 looks down -Z, positive yaw turns left (counter-clockwise seen from above);
 * positive pitch looks up.
 */
export const aimDir = (yaw: number, pitch: number): Vec3 => {
  const cp = dcos(pitch);
  return { x: -dsin(yaw) * cp, y: dsin(pitch), z: -dcos(yaw) * cp };
};
/** Flat forward (XZ) for a yaw. */
export const forwardXZ = (yaw: number): Vec3 => ({ x: -dsin(yaw), y: 0, z: -dcos(yaw) });
/** Flat right (XZ) for a yaw. */
export const rightXZ = (yaw: number): Vec3 => ({ x: dcos(yaw), y: 0, z: -dsin(yaw) });
/** Yaw that faces along a flat direction. */
export const yawFromDir = (dx: number, dz: number): number => datan2(-dx, -dz);
/** Pitch that faces along a direction. */
export const pitchFromDir = (d: Vec3): number => datan2(d.y, Math.sqrt(d.x * d.x + d.z * d.z));
