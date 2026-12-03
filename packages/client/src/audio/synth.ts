/**
 * A small offline synthesis library. Every function is pure TypeScript working on mono `Float32Array` buffers,
 * so the same code renders sounds in Node (tests) and in the browser (the engine copies the result into an AudioBuffer).
 *
 * Conventions:
 * - Generators (`osc`, `fm`, `noise`) and layout helpers (`mix`, `concat`, `at`, `echo`) return a new buffer.
 * - Processors (envelopes, filters, `gain`, `softClip`, `normalise`) work in place and return the same buffer.
 * - Nothing here uses `Math.random`: noise comes from a seeded `Rng`, so a render is reproducible.
 */

export const DEFAULT_SAMPLE_RATE = 44100;

/** A value that may change over the life of a sound. `t` is seconds from the start of the buffer. */
export type Param = number | ((t: number) => number);
export type Shape = 'sine' | 'square' | 'saw' | 'triangle';
export type FilterType = 'lowpass' | 'highpass' | 'bandpass';

const TAU = Math.PI * 2;
const at0 = (p: Param, t: number): number => (typeof p === 'number' ? p : p(t));
const samples = (dur: number, sr: number): number => Math.max(1, Math.round(dur * sr));

// --- Randomness ---

/** mulberry32: tiny, fast, good enough for noise. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  /** Uniform in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** Uniform in [-1, 1). */
  bipolar(): number {
    return this.next() * 2 - 1;
  }
}

/** FNV-1a hash of a string, used to give each named sound its own noise seed. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// --- Parameter curves ---

/** Exponential sweep from `from` to `to` over `dur` seconds, then held. Sounds like an even pitch glide. */
export function xsweep(from: number, to: number, dur: number): (t: number) => number {
  const ratio = to / from;
  return (t) => from * Math.pow(ratio, Math.min(1, Math.max(0, t / dur)));
}

/** Linear sweep from `from` to `to` over `dur` seconds, then held. */
export function lsweep(from: number, to: number, dur: number): (t: number) => number {
  return (t) => from + (to - from) * Math.min(1, Math.max(0, t / dur));
}

/** MIDI note number to frequency in Hz (69 = A4 = 440 Hz). */
export function note(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// --- Generators ---

/** PolyBLEP residual: rounds off the step in saw and square waves to cut aliasing. */
function polyBlep(p: number, dt: number): number {
  if (p < dt) {
    const x = p / dt;
    return x + x - x * x - 1;
  }
  if (p > 1 - dt) {
    const x = (p - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** An oscillator. `freq` may be a function of time for pitch envelopes and sweeps. */
export function osc(shape: Shape, dur: number, freq: Param, sr = DEFAULT_SAMPLE_RATE): Float32Array {
  const n = samples(dur, sr);
  const out = new Float32Array(n);
  let p = 0; // phase, 0..1
  for (let i = 0; i < n; i++) {
    const dt = Math.min(0.49, Math.max(0, at0(freq, i / sr) / sr));
    let v: number;
    switch (shape) {
      case 'sine':
        v = Math.sin(TAU * p);
        break;
      case 'square':
        v = (p < 0.5 ? 1 : -1) + polyBlep(p, dt) - polyBlep((p + 0.5) % 1, dt);
        break;
      case 'saw':
        v = 2 * p - 1 - polyBlep(p, dt);
        break;
      default:
        v = 1 - 4 * Math.abs(p - 0.5);
        break;
    }
    out[i] = v;
    p += dt;
    if (p >= 1) p -= 1;
  }
  return out;
}

/**
 * Two-operator FM (phase modulation): a sine carrier whose phase is pushed around by a sine at `carrier * ratio`.
 * `index` is the modulation depth; letting it decay gives bell and glass tones, a non-integer ratio sounds metallic.
 */
export function fm(dur: number, carrier: Param, ratio: number, index: Param, sr = DEFAULT_SAMPLE_RATE): Float32Array {
  const n = samples(dur, sr);
  const out = new Float32Array(n);
  let pc = 0;
  let pm = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = at0(carrier, t);
    out[i] = Math.sin(TAU * pc + at0(index, t) * Math.sin(TAU * pm));
    pc += f / sr;
    pm += (f * ratio) / sr;
    if (pc >= 1) pc -= 1;
    if (pm >= 1) pm -= Math.floor(pm);
  }
  return out;
}

/** Seeded white noise in [-1, 1). */
export function noise(dur: number, sr = DEFAULT_SAMPLE_RATE, seed = 1): Float32Array {
  const n = samples(dur, sr);
  const out = new Float32Array(n);
  const rng = new Rng(seed);
  for (let i = 0; i < n; i++) out[i] = rng.bipolar();
  return out;
}

// --- Envelopes (in place) ---

/** Piecewise-linear envelope through `[time, level]` points. The last level is held to the end. */
export function env(buf: Float32Array, sr: number, points: readonly (readonly [number, number])[]): Float32Array {
  let seg = 0;
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    while (seg < points.length - 1 && t >= points[seg + 1]![0]) seg++;
    const a = points[seg]!;
    const b = points[seg + 1];
    let level = a[1];
    if (t >= a[0] && b && b[0] > a[0]) level = a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
    buf[i] = buf[i]! * level;
  }
  return buf;
}

/** Percussive envelope: linear attack, then exponential decay with time constant `tau` (seconds to fall to 37%). */
export function perc(buf: Float32Array, sr: number, attack: number, tau: number): Float32Array {
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    const level = t < attack ? t / attack : Math.exp(-(t - attack) / tau);
    buf[i] = buf[i]! * level;
  }
  return buf;
}

/** Attack, decay, sustain, release. The release ends exactly at the end of the buffer. */
export function adsr(buf: Float32Array, sr: number, a: number, d: number, s: number, r: number): Float32Array {
  const dur = buf.length / sr;
  const releaseAt = Math.max(0, dur - r);
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    let level: number;
    if (t < a) level = t / a;
    else if (t < a + d) level = 1 - ((1 - s) * (t - a)) / d;
    else level = s;
    if (t > releaseAt) level *= Math.max(0, 1 - (t - releaseAt) / r);
    buf[i] = buf[i]! * level;
  }
  return buf;
}

/** Amplitude wobble. `depth` 0 leaves the sound alone, 1 takes it down to silence on each cycle. */
export function tremolo(buf: Float32Array, sr: number, rate: Param, depth: number): Float32Array {
  let p = 0;
  for (let i = 0; i < buf.length; i++) {
    buf[i] = buf[i]! * (1 - depth * (0.5 + 0.5 * Math.sin(TAU * p)));
    p += at0(rate, i / sr) / sr;
  }
  return buf;
}

/** Short linear fades at both ends so a buffer starts and ends at zero (no click). */
export function fadeEdges(buf: Float32Array, sr: number, fadeIn = 0.002, fadeOut = 0.008): Float32Array {
  const n = buf.length;
  const nin = Math.min(n >> 1, Math.max(1, Math.round(fadeIn * sr)));
  const nout = Math.min(n >> 1, Math.max(1, Math.round(fadeOut * sr)));
  for (let i = 0; i < nin; i++) buf[i] = (buf[i]! * i) / nin;
  for (let i = 0; i < nout; i++) buf[n - 1 - i] = (buf[n - 1 - i]! * i) / nout;
  return buf;
}

// --- Filters (in place) ---

/** One-pole low-pass (6 dB per octave): gentle smoothing. */
export function onePoleLowpass(buf: Float32Array, sr: number, cutoff: number): Float32Array {
  const a = 1 - Math.exp((-TAU * cutoff) / sr);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y += a * (buf[i]! - y);
    buf[i] = y;
  }
  return buf;
}

/** One-pole high-pass: removes rumble and DC. */
export function onePoleHighpass(buf: Float32Array, sr: number, cutoff: number): Float32Array {
  const a = 1 - Math.exp((-TAU * cutoff) / sr);
  let low = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i]!;
    low += a * (x - low);
    buf[i] = x - low;
  }
  return buf;
}

/** How often a moving cutoff is re-evaluated, in samples. */
const COEFF_STEP = 16;

/**
 * Biquad filter (RBJ cookbook), 12 dB per octave. `cutoff` may move over time for filter sweeps.
 * `q` around 0.7 is flat; higher values ring at the cutoff. The band-pass has unity gain at its centre.
 */
export function biquad(type: FilterType, buf: Float32Array, sr: number, cutoff: Param, q = 0.707): Float32Array {
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const set = (fc: number): void => {
    const w = (TAU * Math.min(sr * 0.45, Math.max(10, fc))) / sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    if (type === 'lowpass') {
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0;
    } else if (type === 'highpass') {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
    }
    b0 /= a0; b1 /= a0; b2 /= a0;
    a1 = (-2 * cos) / a0;
    a2 = (1 - alpha) / a0;
  };
  const moving = typeof cutoff !== 'number';
  set(at0(cutoff, 0));
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    if (moving && i % COEFF_STEP === 0) set(at0(cutoff, i / sr));
    const x = buf[i]!;
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
    buf[i] = y;
  }
  return buf;
}

export const lowpass = (buf: Float32Array, sr: number, cutoff: Param, q?: number): Float32Array => biquad('lowpass', buf, sr, cutoff, q);
export const highpass = (buf: Float32Array, sr: number, cutoff: Param, q?: number): Float32Array => biquad('highpass', buf, sr, cutoff, q);
export const bandpass = (buf: Float32Array, sr: number, cutoff: Param, q?: number): Float32Array => biquad('bandpass', buf, sr, cutoff, q);

// --- Level and layout ---

/** Multiply by a constant (in place). */
export function gain(buf: Float32Array, g: number): Float32Array {
  for (let i = 0; i < buf.length; i++) buf[i] = buf[i]! * g;
  return buf;
}

/** Sum buffers sample by sample. The result is as long as the longest input. */
export function mix(...bufs: Float32Array[]): Float32Array {
  let n = 0;
  for (const b of bufs) n = Math.max(n, b.length);
  const out = new Float32Array(n);
  for (const b of bufs) for (let i = 0; i < b.length; i++) out[i] = out[i]! + b[i]!;
  return out;
}

/** Join buffers end to end. */
export function concat(...bufs: Float32Array[]): Float32Array {
  let n = 0;
  for (const b of bufs) n += b.length;
  const out = new Float32Array(n);
  let o = 0;
  for (const b of bufs) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

/** A copy of `buf` that starts `offset` seconds late. Use with `mix` to place layers in time. */
export function at(buf: Float32Array, offset: number, sr = DEFAULT_SAMPLE_RATE): Float32Array {
  const pad = Math.max(0, Math.round(offset * sr));
  const out = new Float32Array(pad + buf.length);
  out.set(buf, pad);
  return out;
}

/** Feedback delay: repeats every `time` seconds, each `feedback` times quieter. The result is longer by the tail. */
export function echo(buf: Float32Array, sr: number, time: number, feedback: number, wet = 0.5): Float32Array {
  const d = Math.max(1, Math.round(time * sr));
  const fb = Math.min(0.9, Math.max(0, feedback));
  // Enough repeats to fall below 1%, capped so a careless feedback value cannot make a very long sound.
  const repeats = fb > 0 ? Math.min(12, Math.ceil(Math.log(0.01) / Math.log(fb))) : 1;
  const tail = Math.min(Math.round(1.5 * sr), d * repeats);
  const out = new Float32Array(buf.length + tail);
  const line = new Float32Array(out.length); // what has been fed into the delay
  for (let i = 0; i < out.length; i++) {
    const dry = i < buf.length ? buf[i]! : 0;
    const delayed = i >= d ? line[i - d]! : 0;
    line[i] = dry + delayed * fb;
    out[i] = dry + delayed * wet;
  }
  return out;
}

/** Tanh waveshaper. `drive` 1 is nearly clean; 3 and up is audibly crunchy. Output stays within ±1. */
export function softClip(buf: Float32Array, drive = 1): Float32Array {
  const norm = 1 / Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i]! * drive) * norm;
  return buf;
}

export function peakOf(buf: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]!);
    if (v > peak) peak = v;
  }
  return peak;
}

export function rmsOf(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
  return Math.sqrt(sum / Math.max(1, buf.length));
}

/** Scale so the loudest sample is exactly `peak`. A silent buffer is left alone. */
export function normalise(buf: Float32Array, peak = 0.8): Float32Array {
  const current = peakOf(buf);
  return current > 1e-9 ? gain(buf, peak / current) : buf;
}

/** Hard ceiling for a finished sound: never above this, whatever the requested peak. */
export const MAX_PEAK = 0.98;

/** Last step of every sound: click-free edges, then normalise to a known peak. */
export function finish(buf: Float32Array, sr: number, peak = 0.8): Float32Array {
  for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i]!)) buf[i] = 0;
  fadeEdges(buf, sr);
  return normalise(buf, Math.min(peak, MAX_PEAK));
}

// --- Kit ---

/**
 * The library bound to one sample rate and one noise seed, so sound recipes read as
 * `k.lp(k.noise(0.2), 800)` instead of threading `sr` through every call.
 * Each `noise()` call draws from a fresh seed, so two noise layers in one sound are uncorrelated.
 */
export class Kit {
  private noiseCount = 0;
  constructor(
    readonly sr: number = DEFAULT_SAMPLE_RATE,
    private readonly seed: number = 1,
  ) {}

  osc(shape: Shape, dur: number, freq: Param): Float32Array { return osc(shape, dur, freq, this.sr); }
  fm(dur: number, carrier: Param, ratio: number, index: Param): Float32Array { return fm(dur, carrier, ratio, index, this.sr); }
  noise(dur: number): Float32Array { return noise(dur, this.sr, this.seed + 7919 * ++this.noiseCount); }

  env(buf: Float32Array, points: readonly (readonly [number, number])[]): Float32Array { return env(buf, this.sr, points); }
  perc(buf: Float32Array, attack: number, tau: number): Float32Array { return perc(buf, this.sr, attack, tau); }
  adsr(buf: Float32Array, a: number, d: number, s: number, r: number): Float32Array { return adsr(buf, this.sr, a, d, s, r); }
  tremolo(buf: Float32Array, rate: Param, depth: number): Float32Array { return tremolo(buf, this.sr, rate, depth); }

  lp(buf: Float32Array, cutoff: Param, q?: number): Float32Array { return lowpass(buf, this.sr, cutoff, q); }
  hp(buf: Float32Array, cutoff: Param, q?: number): Float32Array { return highpass(buf, this.sr, cutoff, q); }
  bp(buf: Float32Array, cutoff: Param, q?: number): Float32Array { return bandpass(buf, this.sr, cutoff, q); }

  at(offset: number, buf: Float32Array): Float32Array { return at(buf, offset, this.sr); }
  echo(buf: Float32Array, time: number, feedback: number, wet?: number): Float32Array { return echo(buf, this.sr, time, feedback, wet); }
}
