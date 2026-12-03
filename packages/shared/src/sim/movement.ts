import { DT } from '../constants';
import { forwardXZ, rightXZ } from '../math/vec';
import type { CollisionWorld } from './collision';
import { TUNING } from './tuning';
import { Btn, hasStatus, statusMag, type InputCmd, type PlayerState } from './types';

/** Effective move speed after statuses. */
export const effectiveSpeed = (p: PlayerState, baseSpeed: number): number => {
  const haste = statusMag(p, 'haste');
  const slow = Math.max(statusMag(p, 'slow'), statusMag(p, 'castSlow'));
  return baseSpeed * (1 + haste) * (1 - Math.min(slow, 0.9));
};

/**
 * Advance one player's movement by one tick. Pure with respect to its arguments:
 * the same state, input and world always give the same result, on client and server.
 * Returns true on the tick the player lands.
 */
export const stepMovement = (p: PlayerState, input: InputCmd, world: CollisionWorld, baseSpeed: number): boolean => {
  const stunned = hasStatus(p, 'stun');
  p.yaw = input.yaw;
  p.pitch = input.pitch;

  let mx = stunned ? 0 : input.moveX;
  let mz = stunned ? 0 : input.moveZ;
  const mlen = Math.sqrt(mx * mx + mz * mz);
  if (mlen > 1) {
    mx /= mlen;
    mz /= mlen;
  }
  const f = forwardXZ(p.yaw);
  const r = rightXZ(p.yaw);
  const speed = effectiveSpeed(p, baseSpeed);
  const wishX = (f.x * mz + r.x * mx) * speed;
  const wishZ = (f.z * mz + r.z * mx) * speed;
  const hasWish = mlen > 1e-3;

  const wasGrounded = p.grounded;
  let jumped = false;

  const dashing = p.dashTicks > 0;
  if (dashing) {
    // A dash overrides steering and gravity for its duration.
    p.vel.x = p.dashVx;
    p.vel.z = p.dashVz;
    p.vel.y = 0;
    p.dashTicks--;
  } else {
    if (p.grounded) {
      approach(p, wishX, wishZ, TUNING.groundAccel * DT);
      if (!stunned && (input.buttons & Btn.Jump) !== 0) {
        p.vel.y = TUNING.jumpVelocity;
        jumped = true;
      } else {
        p.vel.y = 0;
      }
    } else {
      if (hasWish && !p.leaping) approach(p, wishX, wishZ, TUNING.groundAccel * TUNING.airControl * DT);
      p.vel.y = Math.max(p.vel.y - TUNING.gravity * DT, -TUNING.terminalVelocity);
    }
  }

  const delta = { x: p.vel.x * DT, y: p.vel.y * DT, z: p.vel.z * DT };
  const res = world.moveCharacter(p.pos, delta, p.team, wasGrounded && !jumped && p.vel.y <= 0);

  if (dashing && p.dashTicks === 0) {
    // Leave the dash at normal run speed in the dash direction.
    const d = Math.sqrt(p.dashVx * p.dashVx + p.dashVz * p.dashVz) || 1;
    p.vel.x = (p.dashVx / d) * speed;
    p.vel.z = (p.dashVz / d) * speed;
  } else if (res.collided && !dashing) {
    // Keep only the velocity that actually moved us, so walls stop momentum instead of storing it.
    const ax = (res.pos.x - p.pos.x) / DT;
    const az = (res.pos.z - p.pos.z) / DT;
    const before = p.vel.x * p.vel.x + p.vel.z * p.vel.z;
    const after = ax * ax + az * az;
    if (after < before) {
      p.vel.x = ax;
      p.vel.z = az;
    }
    // Bumped a ceiling.
    if (p.vel.y > 0 && res.pos.y - p.pos.y < delta.y - 1e-6) p.vel.y = 0;
  }
  p.pos = res.pos;
  p.grounded = res.grounded && !jumped;

  const landed = p.grounded && !wasGrounded;
  if (p.grounded) {
    if (p.vel.y < 0) p.vel.y = 0;
    if (p.leaping) {
      // A leap sticks its landing instead of sliding on.
      p.vel.x = 0;
      p.vel.z = 0;
      p.leaping = false;
    }
  }
  return landed;
};

const approach = (p: PlayerState, wishX: number, wishZ: number, maxDelta: number): void => {
  const dx = wishX - p.vel.x;
  const dz = wishZ - p.vel.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d <= maxDelta || d < 1e-9) {
    p.vel.x = wishX;
    p.vel.z = wishZ;
  } else {
    p.vel.x += (dx / d) * maxDelta;
    p.vel.z += (dz / d) * maxDelta;
  }
};
