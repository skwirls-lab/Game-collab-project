/**
 * Deterministic trigonometry.
 *
 * JavaScript engines do not agree on the last bit of Math.sin, Math.cos, Math.atan2 or Math.exp
 * (Node and Chrome give different results for the same input). The simulation must produce
 * identical results on the server and in every browser, so everything in `shared` uses these
 * versions, which are built only from operations that IEEE 754 defines exactly
 * (+, -, *, /, sqrt, floor). Lint forbids the Math versions in `shared`.
 */

const PIO2_HI = 1.5707963267341256; // high bits of pi/2
const PIO2_LO = 6.077100506506192e-11; // pi/2 - PIO2_HI
const TWO_OVER_PI = 0.6366197723675814;

const kernelSin = (r: number): number => {
  const r2 = r * r;
  return (
    r *
    (1 +
      r2 *
        (-1 / 6 +
          r2 * (1 / 120 + r2 * (-1 / 5040 + r2 * (1 / 362880 + r2 * (-1 / 39916800 + r2 * (1 / 6227020800 + r2 * (-1 / 1307674368000))))))))
  );
};
const kernelCos = (r: number): number => {
  const r2 = r * r;
  return (
    1 +
    r2 *
      (-1 / 2 +
        r2 *
          (1 / 24 +
            r2 * (-1 / 720 + r2 * (1 / 40320 + r2 * (-1 / 3628800 + r2 * (1 / 479001600 + r2 * (-1 / 87178291200 + r2 * (1 / 20922789888000))))))))
  );
};

/** Reduce x to r in [-pi/4, pi/4] with x = r + k*pi/2; returns k mod 4 in `quadrant`. */
let quadrant = 0;
const reduce = (x: number): number => {
  const k = Math.floor(x * TWO_OVER_PI + 0.5);
  quadrant = ((k % 4) + 4) % 4;
  return x - k * PIO2_HI - k * PIO2_LO;
};

export const dsin = (x: number): number => {
  const r = reduce(x);
  switch (quadrant) {
    case 0:
      return kernelSin(r);
    case 1:
      return kernelCos(r);
    case 2:
      return -kernelSin(r);
    default:
      return -kernelCos(r);
  }
};

export const dcos = (x: number): number => {
  const r = reduce(x);
  switch (quadrant) {
    case 0:
      return kernelCos(r);
    case 1:
      return -kernelSin(r);
    case 2:
      return -kernelCos(r);
    default:
      return kernelSin(r);
  }
};

const TAN_PI_8 = 0.41421356237309503;
const PI_4 = 0.7853981633974483;
const PI_2 = 1.5707963267948966;
const PI = 3.141592653589793;

/** atan for t in [0, 1]. */
const atan01 = (t: number): number => {
  let base = 0;
  if (t > TAN_PI_8) {
    // atan(t) = pi/4 + atan((t - 1) / (t + 1)); the new argument is within +-tan(pi/8).
    base = PI_4;
    t = (t - 1) / (t + 1);
  }
  const t2 = t * t;
  // Odd Taylor series, Horner form, 20 terms: error below 1e-16 for |t| <= tan(pi/8).
  let sum = 0;
  for (let n = 39; n >= 1; n -= 2) sum = (n % 4 === 1 ? 1 : -1) / n + t2 * sum;
  return base + t * sum;
};

export const datan2 = (y: number, x: number): number => {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let a = ax >= ay ? atan01(ay / ax) : PI_2 - atan01(ax / ay);
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
};

/** Degrees to radians. */
export const rad = (deg: number): number => (deg * PI) / 180;
