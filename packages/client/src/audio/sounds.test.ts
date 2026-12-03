import { describe, expect, it } from 'vitest';
import { SOUNDS, SOUND_NAMES, soundFor, ultCue } from './sounds';
import { Kit, MAX_PEAK, bandpass, echo, finish, highpass, lowpass, mix, noise, normalise, osc, peakOf, rmsOf } from './synth';

const SR = 22050;
const HEROES = ['bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer'];

/** Every cue name the game is specified to play. Kept here as a literal so a deleted sound fails the test. */
const REQUIRED = [
  ...['hitscan', 'beam', 'projectile', 'melee', 'dash', 'leap', 'barrier', 'zone', 'mine', 'selfBuff', 'allyBuff', 'areaBuff'].map((p) => `primitive.${p}`),
  ...HEROES.flatMap((h) => [`weapon.${h}`, `ability.${h}.0`, `ability.${h}.1`, `ult.${h}.ally`, `ult.${h}.enemy`]),
  'hit', 'hit.crit', 'hit.kill', 'hurt', 'explode', 'heal', 'shield.block',
  'footstep', 'jump', 'land', 'respawn',
  'pickup', 'point.captured', 'point.lost', 'point.contested', 'countdown.tick', 'countdown.go', 'overtime', 'victory', 'defeat', 'ult.ready',
  'ui.click', 'ui.hover', 'ui.ready', 'ui.back',
  'ability', 'weapon', 'ult', 'primitive',
];

/** Largest absolute difference between two buffers, counting a length mismatch as a full-scale difference. */
function difference(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 1;
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
  return d;
}

describe('sound table', () => {
  it('has a sound for every specified cue', () => {
    for (const name of REQUIRED) expect(SOUND_NAMES, name).toContain(name);
    expect(new Set(SOUND_NAMES).size).toBe(SOUND_NAMES.length);
    expect(Object.keys(SOUNDS).sort()).toEqual([...SOUND_NAMES].sort());
  });

  it.each(SOUND_NAMES)('%s renders non-silent, unclipped and click-free', (name) => {
    const def = SOUNDS[name]!;
    const buf = def.render(SR);
    expect(buf.length).toBeGreaterThanOrEqual(0.03 * SR);
    expect(buf.length).toBeLessThanOrEqual(4 * SR);
    expect(buf.every((v) => Number.isFinite(v))).toBe(true);
    expect(peakOf(buf)).toBeLessThanOrEqual(MAX_PEAK);
    expect(peakOf(buf)).toBeGreaterThan(0.5); // normalised, so loudness is set by `gain` alone
    expect(rmsOf(buf)).toBeGreaterThan(0.02);
    expect(Math.abs(buf[0]!)).toBeLessThan(0.05);
    expect(Math.abs(buf[buf.length - 1]!)).toBeLessThan(0.05);
    expect(def.gain).toBeGreaterThan(0);
    expect(def.gain).toBeLessThanOrEqual(1);
  });

  it('renders deterministically', () => {
    for (const name of ['weapon.bulwark', 'ability.ravager.1', 'explode', 'ult.hexer.enemy', 'footstep']) {
      expect(difference(SOUNDS[name]!.render(SR), SOUNDS[name]!.render(SR)), name).toBe(0);
    }
  });

  it('renders at the default sample rate and at 48 kHz without clipping', () => {
    const def = SOUNDS['weapon.longshot']!;
    const a = def.render();
    const b = def.render(48000);
    expect(b.length).toBeGreaterThan(a.length);
    expect(peakOf(a)).toBeLessThanOrEqual(MAX_PEAK);
    expect(peakOf(b)).toBeLessThanOrEqual(MAX_PEAK);
  });

  it.each(HEROES)('gives %s a different ultimate for allies and enemies, both bigger than an ability', (hero) => {
    const ally = SOUNDS[ultCue(hero, false)]!.render(SR);
    const enemy = SOUNDS[ultCue(hero, true)]!.render(SR);
    expect(difference(ally, enemy)).toBeGreaterThan(0.1);
    for (const buf of [ally, enemy]) {
      expect(buf.length).toBeGreaterThanOrEqual(0.8 * SR);
      expect(buf.length).toBeLessThanOrEqual(2 * SR);
    }
  });

  it('keeps rapid-fire and incidental sounds short', () => {
    expect(SOUNDS['weapon.skirmisher']!.render(SR).length).toBeLessThanOrEqual(0.13 * SR);
    expect(SOUNDS['weapon.hexer']!.render(SR).length).toBeLessThanOrEqual(0.13 * SR);
    expect(SOUNDS['footstep']!.render(SR).length).toBeLessThanOrEqual(0.08 * SR);
    expect(SOUNDS['footstep']!.gain).toBeLessThan(0.3);
  });

  it('gives each sound its own voice', () => {
    // No two cues may render the same samples: a copy-pasted recipe would make two events indistinguishable.
    const seen = new Map<string, string>();
    for (const name of SOUND_NAMES) {
      const buf = SOUNDS[name]!.render(SR);
      const key = `${buf.length}:${Array.from(buf.subarray(0, 400), (v) => v.toFixed(4)).join(',')}`;
      expect(seen.get(key), `${name} duplicates ${seen.get(key)}`).toBeUndefined();
      seen.set(key, name);
    }
  });
});

describe('soundFor', () => {
  it('returns the exact sound when there is one', () => {
    expect(soundFor('weapon.mender')).toBe(SOUNDS['weapon.mender']);
    expect(soundFor('hit.crit')).toBe(SOUNDS['hit.crit']);
  });

  it('falls back along the dotted prefix', () => {
    expect(soundFor('ability.newhero.1')).toBe(SOUNDS['ability']);
    expect(soundFor('weapon.newhero')).toBe(SOUNDS['weapon']);
    expect(soundFor('ult.newhero.enemy')).toBe(SOUNDS['ult']);
    expect(soundFor('primitive.somethingNew')).toBe(SOUNDS['primitive']);
    expect(soundFor('ability.bulwark.7')).toBe(SOUNDS['ability']);
  });

  it('falls back to a neutral blip for anything else', () => {
    const blip = soundFor('no.such.cue');
    expect(SOUND_NAMES.map((n) => SOUNDS[n])).not.toContain(blip);
    expect(soundFor('')).toBe(blip);
    expect(soundFor('constructor')).toBe(blip); // not fooled by Object.prototype
    const buf = blip.render(SR);
    expect(rmsOf(buf)).toBeGreaterThan(0.02);
    expect(peakOf(buf)).toBeLessThanOrEqual(MAX_PEAK);
    expect(buf.length).toBeLessThan(0.2 * SR);
  });
});

describe('synth', () => {
  it('oscillators stay in range and hit the requested pitch', () => {
    for (const shape of ['sine', 'square', 'saw', 'triangle'] as const) {
      const buf = osc(shape, 0.5, 441, 44100);
      expect(peakOf(buf)).toBeLessThanOrEqual(1.2); // band-limited steps overshoot slightly
      let crossings = 0;
      for (let i = 1; i < buf.length; i++) if (buf[i - 1]! < 0 && buf[i]! >= 0) crossings++;
      expect(Math.abs(crossings - 220.5), shape).toBeLessThanOrEqual(2);
    }
  });

  it('noise is seeded: same seed same samples, different seed different samples', () => {
    expect(difference(noise(0.05, SR, 7), noise(0.05, SR, 7))).toBe(0);
    expect(difference(noise(0.05, SR, 7), noise(0.05, SR, 8))).toBeGreaterThan(0.1);
    const k = new Kit(SR, 3);
    expect(difference(k.noise(0.05), k.noise(0.05))).toBeGreaterThan(0.1);
  });

  it('filters pass and reject the right bands', () => {
    const low = (): Float32Array => osc('sine', 0.3, 100, 44100);
    const high = (): Float32Array => osc('sine', 0.3, 8000, 44100);
    expect(rmsOf(lowpass(low(), 44100, 1000))).toBeGreaterThan(0.6);
    expect(rmsOf(lowpass(high(), 44100, 1000))).toBeLessThan(0.05);
    expect(rmsOf(highpass(high(), 44100, 1000))).toBeGreaterThan(0.6);
    expect(rmsOf(highpass(low(), 44100, 1000))).toBeLessThan(0.05);
    expect(rmsOf(bandpass(osc('sine', 0.3, 1000, 44100), 44100, 1000, 2))).toBeGreaterThan(0.6);
    expect(rmsOf(bandpass(low(), 44100, 1000, 2))).toBeLessThan(0.15);
  });

  it('mix, echo, normalise and finish behave', () => {
    const a = osc('sine', 0.1, 300, SR);
    const b = osc('sine', 0.2, 500, SR);
    expect(mix(a, b).length).toBe(b.length);
    expect(echo(a.slice(), SR, 0.05, 0.5).length).toBeGreaterThan(a.length);
    expect(peakOf(normalise(mix(a, b)))).toBeCloseTo(0.8, 5);
    const done = finish(mix(a, b), SR, 5); // an absurd peak request is still capped
    expect(peakOf(done)).toBeLessThanOrEqual(MAX_PEAK + 1e-6);
    expect(Math.abs(done[0]!)).toBe(0);
    expect(Math.abs(done[done.length - 1]!)).toBe(0);
    expect(peakOf(normalise(new Float32Array(100)))).toBe(0); // silence stays silent rather than becoming NaN
  });
});
