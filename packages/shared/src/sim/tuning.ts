/** Movement and body constants shared by every hero. Per-hero values live in hero data. */
export const TUNING = {
  gravity: 20,
  jumpVelocity: 7,
  /** Ground acceleration toward the wished velocity, m/s^2. */
  groundAccel: 70,
  /** Air acceleration is this fraction of ground acceleration. */
  airControl: 0.3,
  /** Maximum fall speed, m/s. */
  terminalVelocity: 40,
  stepHeight: 0.3,
  slopeLimitDeg: 50,
  capsuleRadius: 0.4,
  capsuleHeight: 1.8,
  eyeHeight: 1.6,
  /** Hitboxes (before per-hero scale). */
  bodyRadius: 0.42,
  bodyTop: 1.45,
  headRadius: 0.22,
  headCenter: 1.62,
} as const;
