import type { Vec3 } from '../math/vec';
import { TUNING } from './tuning';

/** Distance along a ray to a sphere, or -1. The ray direction must be unit length. */
export const raySphere = (o: Vec3, d: Vec3, c: Vec3, r: number, maxDist: number): number => {
  const mx = o.x - c.x, my = o.y - c.y, mz = o.z - c.z;
  const b = mx * d.x + my * d.y + mz * d.z;
  const cc = mx * mx + my * my + mz * mz - r * r;
  if (cc > 0 && b > 0) return -1; // outside and pointing away
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const t = Math.max(0, -b - Math.sqrt(disc));
  return t <= maxDist ? t : -1;
};

/**
 * Distance along a ray to an upright capsule whose axis runs from (x, y0, z) to (x, y1, z), or -1.
 * The ray direction must be unit length.
 */
export const rayUprightCapsule = (o: Vec3, d: Vec3, x: number, z: number, y0: number, y1: number, r: number, maxDist: number): number => {
  let best = -1;
  // Side of the cylinder.
  const ox = o.x - x, oz = o.z - z;
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-12) {
    const b = ox * d.x + oz * d.z;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    if (disc >= 0) {
      const root = Math.sqrt(disc);
      let t = (-b - root) / a;
      if (t < 0 && c <= 0) t = 0; // origin inside the cylinder's radius
      if (t >= 0 && t <= maxDist) {
        const y = o.y + d.y * t;
        if (y >= y0 && y <= y1) best = t;
      }
    }
  } else if (ox * ox + oz * oz <= r * r) {
    // Ray parallel to the axis and inside the radius: the caps decide.
  }
  // End caps.
  const t0 = raySphere(o, d, { x, y: y0, z }, r, maxDist);
  if (t0 >= 0 && (best < 0 || t0 < best)) best = t0;
  const t1 = raySphere(o, d, { x, y: y1, z }, r, maxDist);
  if (t1 >= 0 && (best < 0 || t1 < best)) best = t1;
  return best;
};

export interface PlayerRayHit {
  dist: number;
  crit: boolean;
}

/**
 * Test a ray against one player's hitboxes (body capsule and head sphere) standing at `feet`.
 * `pad` widens the hitboxes, for thick rays.
 */
export const rayPlayer = (o: Vec3, d: Vec3, feet: Vec3, scale: number, maxDist: number, pad = 0): PlayerRayHit | null => {
  const br = TUNING.bodyRadius * scale + pad;
  const body = rayUprightCapsule(o, d, feet.x, feet.z, feet.y + TUNING.bodyRadius * scale, feet.y + (TUNING.bodyTop - TUNING.bodyRadius) * scale, br, maxDist);
  const head = raySphere(o, d, { x: feet.x, y: feet.y + TUNING.headCenter * scale, z: feet.z }, TUNING.headRadius * scale + pad, maxDist);
  if (body < 0 && head < 0) return null;
  if (head >= 0 && (body < 0 || head <= body)) return { dist: head, crit: true };
  return { dist: body, crit: false };
};

/** Centre of mass of a player, used as an aim point and for area effects. */
export const chestOf = (feet: Vec3, scale: number): Vec3 => ({ x: feet.x, y: feet.y + 1.0 * scale, z: feet.z });
export const headOf = (feet: Vec3, scale: number): Vec3 => ({ x: feet.x, y: feet.y + TUNING.headCenter * scale, z: feet.z });
export const eyeOf = (feet: Vec3): Vec3 => ({ x: feet.x, y: feet.y + TUNING.eyeHeight, z: feet.z });
