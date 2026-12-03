import { wrapAngle } from './vec';

/** Positions: 1 cm steps in an unsigned 16-bit value, covering [-327.68 m, 327.67 m]. */
export const POS_SCALE = 100;
export const POS_OFFSET = 32768;
export const quantPos = (v: number): number => {
  const q = Math.round(v * POS_SCALE) + POS_OFFSET;
  return q < 0 ? 0 : q > 65535 ? 65535 : q;
};
export const dequantPos = (q: number): number => (q - POS_OFFSET) / POS_SCALE;

/** Angles: full turn mapped onto 16 bits. */
const ANGLE_SCALE = 65536 / (Math.PI * 2);
export const quantAngle = (a: number): number => Math.round((wrapAngle(a) + Math.PI) * ANGLE_SCALE) & 0xffff;
export const dequantAngle = (q: number): number => q / ANGLE_SCALE - Math.PI;

/** Velocities for remote players: 0.25 m/s steps in a signed 8-bit value (about +-31 m/s). */
export const VEL_SCALE = 4;
export const quantVel = (v: number): number => {
  const q = Math.round(v * VEL_SCALE);
  return q < -127 ? -127 : q > 127 ? 127 : q;
};
export const dequantVel = (q: number): number => q / VEL_SCALE;
