/**
 * The sound table: one synthesised sound per cue name. Recipes are plain functions over the synthesis `Kit`,
 * rendered once per sample rate by the engine and by the offline test.
 *
 * Tone: bright comic book. Punchy and clean over realistic; each cue sits in its own pitch range and envelope
 * so it can be told apart by ear in a fight.
 */
import { DEFAULT_SAMPLE_RATE, Kit, finish, gain, hashSeed, mix, normalise, note as N, softClip, xsweep } from './synth';
import type { Shape } from './synth';

export interface SoundDef {
  /** Renders the sound as mono samples in [-1, 1], normalised to a peak of about 0.8. Deterministic. */
  render(sampleRate?: number): Float32Array;
  /** Playback gain, 0..1: how loud this cue sits in the mix. */
  gain: number;
  /** Distance in metres at which a positioned sound starts to fall off. The engine's default applies when absent. */
  refDistance?: number;
  /** Random pitch variation per play as a fraction (0.04 = ±4%). 0 for tuned, musical cues. */
  pitchVary?: number;
}

type Build = (k: Kit) => Float32Array;

// --- Shared voices ---

/** Sine with a falling pitch: kicks, thuds, the body of a shot. */
const thump = (k: Kit, from: number, to: number, dur: number, tau: number): Float32Array =>
  k.perc(k.osc('sine', dur, xsweep(from, to, dur * 0.6)), 0.002, tau);

/** A decaying burst of noise kept between `lo` and `hi` Hz (0 = open on that side): clicks, cracks, puffs. */
const hiss = (k: Kit, dur: number, tau: number, lo = 0, hi = 0): Float32Array => {
  const n = k.noise(dur);
  if (lo > 0) k.hp(n, lo);
  if (hi > 0) k.lp(n, hi);
  return k.perc(normalise(n, 1), 0.001, tau);
};

/** Band-passed noise whose centre glides from one frequency to another: air movement. */
const whoosh = (k: Kit, dur: number, from: number, to: number, q = 1.5, peakAt = 0.5): Float32Array =>
  k.env(normalise(k.bp(k.noise(dur), xsweep(from, to, dur), q), 1), [[0, 0], [dur * peakAt, 1], [dur, 0]]);

/** FM bell or glass tone. A non-integer `ratio` leans metallic. */
const bell = (k: Kit, f: number, dur: number, tau: number, ratio = 3.5, index = 2): Float32Array =>
  k.perc(k.fm(dur, f, ratio, (t) => index * Math.exp(-t / (tau * 0.6))), 0.002, tau);

/** A plain plucked oscillator note. */
const pluck = (k: Kit, shape: Shape, f: number, dur: number, tau: number): Float32Array =>
  k.perc(k.osc(shape, dur, f), 0.003, tau);

/** A sustained chord of slightly detuned oscillator pairs, with optional vibrato. */
const pad = (k: Kit, shape: Shape, freqs: number[], dur: number, attack: number, release: number, vibrato = 0): Float32Array => {
  const voice = (f: number): Float32Array =>
    k.osc(shape, dur, vibrato > 0 ? (t) => f * (1 + vibrato * Math.sin(Math.PI * 11 * t)) : f);
  const layers = freqs.flatMap((f) => [voice(f * 1.004), voice(f * 0.996)]);
  return k.adsr(gain(mix(...layers), 1 / layers.length), attack, 0.05, 0.85, release);
};

/** Plays `voice` once per frequency, `step` seconds apart. */
const arp = (k: Kit, freqs: number[], step: number, voice: (f: number, i: number) => Float32Array): Float32Array =>
  mix(...freqs.map((f, i) => k.at(i * step, voice(f, i))));

/** A hard, bright noise crack plus a falling saw: the front of a rifle shot. */
const crack = (k: Kit, dur: number, from: number, to: number, tau: number): Float32Array =>
  mix(hiss(k, dur, tau * 0.5, 2500), gain(k.perc(k.osc('saw', dur, xsweep(from, to, tau * 2)), 0.001, tau), 0.7));

// --- Ultimates: one recipe per hero, voiced heroic for allies and threatening for enemies ---

/** Safe Harbour: a protective dome rising, then settling into a chord. */
const ultBulwark = (enemy: boolean): Build => (k) => {
  const rise = k.env(k.osc('sine', 1.0, xsweep(enemy ? 55 : 80, enemy ? 220 : 330, 1.0)), [[0, 0], [0.7, 1], [1.0, 0.3]]);
  const air = gain(whoosh(k, 1.0, 200, enemy ? 1400 : 3200, 1, 0.8), 0.4);
  const dome = enemy
    ? k.lp(softClip(pad(k, 'saw', [N(48), N(51), N(54)], 0.75, 0.02, 0.55), 3), 1500)
    : mix(pad(k, 'triangle', [N(60), N(64), N(67), N(72)], 0.75, 0.02, 0.55), gain(bell(k, N(84), 0.7, 0.3), 0.35));
  return mix(rise, air, k.at(0.85, dome));
};

/** Rush Hour: an engine revving up through the gears, then a release. */
const ultSkirmisher = (enemy: boolean): Build => (k) => {
  const base = enemy ? 70 : 110;
  const revs = k.osc(enemy ? 'square' : 'saw', 0.8, (t) => {
    const gear = Math.min(3, Math.floor(t / 0.2));
    return base * Math.pow(2, gear * 0.33) * (1 + 0.5 * (t / 0.2 - gear));
  });
  const engine = k.env(softClip(k.lp(revs, enemy ? 1300 : 2600, 2), 2), [[0, 0], [0.03, 0.6], [0.78, 1], [0.8, 0]]);
  const release = enemy
    ? softClip(mix(...[N(50), N(56), N(62)].map((f) => pluck(k, 'square', f, 0.45, 0.16))), 2.5)
    : arp(k, [N(76), N(79), N(84), N(88)], 0.05, (f) => bell(k, f, 0.4, 0.14, 2));
  return mix(engine, k.at(0.78, mix(gain(release, enemy ? 0.5 : 0.8), gain(whoosh(k, 0.4, 600, 5000, 1, 0.2), 0.5))));
};

/** Guiding Light: a warm chord that swells and blooms. */
const ultMender = (enemy: boolean): Build => (k) => {
  if (enemy) {
    const chord = k.tremolo(k.lp(pad(k, 'saw', [N(50), N(53), N(56), N(59)], 1.6, 0.6, 0.5), xsweep(300, 1600, 1.0)), 7, 0.5);
    const floor = k.adsr(k.osc('sine', 1.6, N(38)), 0.4, 0.1, 0.9, 0.5);
    return mix(chord, gain(floor, 0.5), k.at(0.7, gain(bell(k, N(74), 0.8, 0.3, 2.91, 4), 0.3)));
  }
  const chord = mix(
    pad(k, 'sine', [N(53), N(57), N(60), N(64), N(67)], 1.6, 0.6, 0.6, 0.003),
    gain(k.lp(pad(k, 'triangle', [N(65), N(72)], 1.6, 0.8, 0.6), 2500), 0.5),
  );
  const sparkle = arp(k, [N(77), N(81), N(84), N(89)], 0.12, (f) => bell(k, f, 0.6, 0.22));
  return mix(chord, k.at(0.55, gain(sparkle, 0.3)));
};

/** Hull Breaker: wind-up, then an enormous ground slam with debris. */
const ultRavager = (enemy: boolean): Build => (k) => {
  const windup = whoosh(k, 0.32, 200, 2200, 1.2, 0.85);
  const slam = mix(thump(k, 125, 28, 1.0, 0.33), gain(hiss(k, 0.9, 0.3, 0, 320), 0.8), gain(hiss(k, 0.2, 0.03, 0, 2500), 0.5));
  const debris = mix(...[0.16, 0.24, 0.31, 0.42, 0.5, 0.63, 0.74].map((t, i) => k.at(t, gain(hiss(k, 0.05, 0.01, 2000 + i * 300), 0.25 - i * 0.025))));
  const voice = enemy
    ? k.tremolo(k.lp(pad(k, 'saw', [N(31), N(37)], 0.9, 0.01, 0.6), 600), 30, 0.6)
    : k.lp(pad(k, 'saw', [N(43), N(50), N(55)], 0.9, 0.02, 0.6), 1300);
  const hit = softClip(mix(slam, debris, gain(voice, enemy ? 0.6 : 0.4)), enemy ? 3 : 1.5);
  return mix(gain(windup, 0.5), k.at(0.3, hit));
};

/** Horizon Line: a charge that climbs, then one piercing shot with a long tail. */
const ultLongshot = (enemy: boolean): Build => (k) => {
  const charge = enemy
    ? softClip(k.lp(mix(k.osc('saw', 0.8, xsweep(150, 1200, 0.8)), k.osc('saw', 0.8, xsweep(212, 1697, 0.8))), 3000), 2)
    : k.tremolo(k.fm(0.8, xsweep(300, 2400, 0.8), 2, 1.5), (t) => 8 + 40 * t, 0.6);
  const shot = mix(
    crack(k, 0.3, 3200, 100, 0.06),
    thump(k, 220, 40, 0.35, 0.1),
    gain(enemy ? pluck(k, 'square', N(33), 0.45, 0.2) : bell(k, N(88), 0.45, 0.2, 2, 1), 0.45),
  );
  return mix(gain(k.env(charge, [[0, 0], [0.75, 0.7], [0.8, 0]]), 0.6), k.at(0.8, k.echo(shot, 0.1, 0.4, 0.5)));
};

/** Crescendo: a resonant swell that rises and bursts. */
const ultHexer = (enemy: boolean): Build => (k) => {
  const chord = enemy ? [N(57), N(58), N(63)] : [N(57), N(64), N(69)];
  const swell = k.bp(pad(k, 'saw', chord, 1.0, 0.01, 0.02), xsweep(200, 3200, 1.0), 6);
  k.tremolo(k.env(normalise(swell, 1), [[0, 0], [0.92, 1], [1.0, 0.5]]), (t) => 6 + 24 * t, 0.5);
  const burst = enemy
    ? mix(softClip(mix(...[N(69), N(70), N(75)].map((f) => pluck(k, 'square', f, 0.6, 0.22))), 3), thump(k, 160, 45, 0.4, 0.12))
    : gain(mix(...[N(81), N(85), N(88), N(93)].map((f) => bell(k, f, 0.7, 0.3))), 0.3);
  return mix(gain(swell, 0.7), k.at(1.0, mix(burst, gain(hiss(k, 0.5, 0.1, 1500), 0.5))));
};

// --- The table: name -> [gain, recipe, refDistance] ---

const TABLE: Record<string, [gain: number, build: Build, refDistance?: number]> = {
  // Per primitive defaults: what an effect sounds like when its hero has no bespoke cue.
  'primitive.hitscan': [0.5, (k) => mix(hiss(k, 0.1, 0.025, 1500), gain(k.perc(k.osc('square', 0.1, xsweep(900, 200, 0.08)), 0.001, 0.03), 0.6))],
  'primitive.beam': [0.35, (k) => k.adsr(k.tremolo(k.bp(mix(k.osc('saw', 0.18, 520), k.osc('sine', 0.18, 1040)), 1000, 1), 45, 0.5), 0.01, 0.03, 0.7, 0.08)],
  'primitive.projectile': [0.5, (k) => mix(k.perc(k.osc('sine', 0.16, xsweep(300, 720, 0.07)), 0.004, 0.05), gain(hiss(k, 0.08, 0.02, 0, 1800), 0.4))],
  'primitive.melee': [0.55, (k) => mix(whoosh(k, 0.18, 400, 1600, 1.5, 0.6), k.at(0.08, thump(k, 120, 50, 0.12, 0.04)))],
  'primitive.dash': [0.5, (k) => whoosh(k, 0.3, 600, 3200, 1.2, 0.35)],
  'primitive.leap': [0.5, (k) => mix(k.adsr(k.osc('triangle', 0.3, xsweep(200, 620, 0.25)), 0.02, 0.05, 0.7, 0.15), gain(whoosh(k, 0.3, 400, 1800), 0.6))],
  'primitive.barrier': [0.55, (k) => mix(bell(k, 180, 0.5, 0.18, 1.41, 3), gain(hiss(k, 0.3, 0.06, 0, 1200), 0.6))],
  'primitive.zone': [0.45, (k) => mix(k.adsr(k.osc('sine', 0.5, (t) => 300 + 30 * Math.sin(40 * t)), 0.1, 0.05, 0.8, 0.25), gain(whoosh(k, 0.5, 300, 900, 1), 0.5))],
  'primitive.mine': [0.45, (k) => mix(hiss(k, 0.03, 0.004, 3000), k.at(0.07, hiss(k, 0.03, 0.004, 2000)), k.at(0.13, gain(pluck(k, 'square', 1250, 0.12, 0.04), 0.5)))],
  'primitive.selfBuff': [0.45, (k) => arp(k, [N(64), N(71)], 0.09, (f) => pluck(k, 'triangle', f, 0.2, 0.07))],
  'primitive.allyBuff': [0.45, (k) => mix(bell(k, 880, 0.4, 0.14), k.at(0.07, gain(bell(k, 1320, 0.33, 0.12), 0.7)))],
  'primitive.areaBuff': [0.45, (k) => mix(pad(k, 'triangle', [N(60), N(67), N(72)], 0.6, 0.15, 0.3), gain(whoosh(k, 0.6, 500, 2500, 1), 0.3))],

  // Weapons (primary fire).
  'weapon.bulwark': [0.7, (k) => softClip(mix(thump(k, 170, 45, 0.3, 0.08), gain(hiss(k, 0.3, 0.07, 0, 2600), 0.9), gain(bell(k, 310, 0.35, 0.1, 2.76, 4), 0.5)), 2)],
  'weapon.skirmisher': [0.5, (k) => softClip(mix(hiss(k, 0.12, 0.016, 2000), gain(k.perc(k.osc('square', 0.12, xsweep(1400, 350, 0.05)), 0.001, 0.028), 0.8)), 1.5)],
  'weapon.mender': [0.5, (k) => mix(k.perc(k.osc('sine', 0.22, xsweep(520, 1560, 0.05)), 0.004, 0.05), gain(bell(k, 1560, 0.22, 0.07, 2, 1.2), 0.6))],
  'weapon.ravager': [0.65, (k) => mix(gain(whoosh(k, 0.17, 300, 1300, 1.3, 0.7), 0.7), k.at(0.13, mix(thump(k, 115, 40, 0.28, 0.07), gain(hiss(k, 0.15, 0.03, 0, 650), 0.7))))],
  'weapon.longshot': [0.75, (k) => k.echo(mix(crack(k, 0.5, 2600, 150, 0.05), gain(thump(k, 200, 50, 0.3, 0.07), 0.8), gain(hiss(k, 0.5, 0.25, 0, 1800), 0.25)), 0.11, 0.45, 0.45)],
  'weapon.hexer': [0.35, (k) => mix(bell(k, 1245, 0.1, 0.035, 2.01, 2), gain(pluck(k, 'sine', 1867, 0.1, 0.03), 0.4))],

  // Abilities.
  // Harbour Gate: a ratcheting drop, then the slam.
  'ability.bulwark.0': [0.7, (k) => {
    const drop = k.tremolo(k.lp(k.osc('saw', 0.25, xsweep(420, 90, 0.25)), 1800), 40, 0.8);
    const slam = softClip(mix(thump(k, 95, 35, 0.55, 0.14), gain(hiss(k, 0.4, 0.08, 0, 1300), 0.8), gain(bell(k, 140, 0.55, 0.22, 1.41, 5), 0.6)), 2);
    return mix(gain(drop, 0.4), k.at(0.25, slam));
  }],
  // Dig In: two armour clanks and a low settle.
  'ability.bulwark.1': [0.6, (k) => {
    const clank = (f: number): Float32Array => mix(bell(k, f, 0.2, 0.05, 3.3, 3), gain(hiss(k, 0.06, 0.012, 2500), 0.5));
    return mix(clank(420), k.at(0.12, clank(560)), k.at(0.12, gain(pluck(k, 'sine', 110, 0.38, 0.12), 0.7)));
  }],
  // Shortcut: a fast dash.
  'ability.skirmisher.0': [0.55, (k) => mix(k.hp(whoosh(k, 0.26, 800, 5200, 1.2, 0.3), 600), gain(k.env(k.osc('sine', 0.26, xsweep(400, 1700, 0.2)), [[0, 0], [0.06, 1], [0.26, 0]]), 0.25))],
  // Special Delivery: a hollow launcher thunk and a short whistle.
  'ability.skirmisher.1': [0.6, (k) => mix(thump(k, 230, 70, 0.2, 0.05), gain(hiss(k, 0.1, 0.03, 0, 900), 0.7), k.at(0.03, gain(pluck(k, 'triangle', 185, 0.2, 0.06), 0.6)), k.at(0.06, gain(k.env(k.osc('sine', 0.28, xsweep(950, 600, 0.28)), [[0, 0], [0.03, 1], [0.28, 0]]), 0.15)))],
  // Flare Up: a bright healing chime burst.
  'ability.mender.0': [0.55, (k) => mix(arp(k, [N(84), N(88), N(91), N(96)], 0.045, (f) => bell(k, f, 0.4, 0.13)), gain(hiss(k, 0.3, 0.08, 5000), 0.2))],
  // Glass Coat: a glassy shimmer.
  'ability.mender.1': [0.5, (k) => {
    const glass = mix(...[1760, 2217, 2637].map((f, i) => k.fm(0.7, f, 1.5, 0.6 + 0.3 * i)));
    return mix(k.adsr(k.tremolo(glass, 18, 0.7), 0.1, 0.1, 0.7, 0.4), gain(k.adsr(k.bp(k.noise(0.7), 6000, 3), 0.2, 0.1, 0.6, 0.4), 0.6));
  }],
  // Cannonball: a rising roar into the leap.
  'ability.ravager.0': [0.65, (k) => mix(k.env(k.lp(k.osc('saw', 0.55, xsweep(90, 420, 0.5)), xsweep(400, 2500, 0.5)), [[0, 0], [0.45, 1], [0.55, 0]]), gain(whoosh(k, 0.55, 300, 2600, 1.2, 0.8), 0.7))],
  // Catch Breath: in, out, and a warm lift.
  'ability.ravager.1': [0.5, (k) => {
    const breathIn = k.env(normalise(k.bp(k.noise(0.38), xsweep(450, 1150, 0.38), 2), 1), [[0, 0], [0.28, 1], [0.38, 0]]);
    const breathOut = k.env(normalise(k.bp(k.noise(0.45), xsweep(1000, 380, 0.45), 2), 1), [[0, 0], [0.08, 0.8], [0.45, 0]]);
    const warmth = k.adsr(k.osc('sine', 0.5, xsweep(220, 330, 0.4)), 0.15, 0.05, 0.8, 0.3);
    return mix(breathIn, k.at(0.4, breathOut), k.at(0.35, gain(warmth, 0.35)));
  }],
  // Updraft: air rushing upward.
  'ability.longshot.0': [0.55, (k) => mix(whoosh(k, 0.42, 300, 4200, 1, 0.6), gain(k.env(k.osc('triangle', 0.42, xsweep(250, 1150, 0.4)), [[0, 0], [0.1, 1], [0.42, 0]]), 0.35))],
  // Snag Buoy: click, chain rattle, lock.
  'ability.longshot.1': [0.55, (k) => {
    const click = (f: number): Float32Array => mix(hiss(k, 0.03, 0.004, f), gain(bell(k, f * 0.4, 0.04, 0.012, 4.1, 3), 0.6));
    const chain = mix(...[0.12, 0.16, 0.21, 0.25, 0.3, 0.34].map((t, i) => k.at(t, gain(bell(k, 1800 + ((i * 370) % 800), 0.05, 0.012, 4.1, 3), 0.45))));
    return mix(click(3000), k.at(0.06, click(2200)), chain, k.at(0.4, mix(thump(k, 300, 120, 0.15, 0.035), gain(hiss(k, 0.05, 0.01, 1500), 0.5))));
  }],
  // Hum: a soft sustained choir tone.
  'ability.hexer.0': [0.5, (k) => {
    const voices = pad(k, 'saw', [N(57), N(61), N(64), N(69)], 1.0, 0.2, 0.4, 0.006);
    return mix(k.bp(voices.slice(), 900, 2), gain(k.lp(voices, 1400), 0.5));
  }],
  // Discord: a detuned, dissonant stab.
  'ability.hexer.1': [0.55, (k) => k.bp(softClip(mix(...[311, 329.6, 466, 622 * 1.03].map((f) => k.perc(k.osc('square', 0.4, xsweep(f * 1.06, f, 0.08)), 0.002, 0.13))), 3), 1400, 0.8)],

  // Ultimates.
  'ult.bulwark.ally': [0.8, ultBulwark(false), 12],
  'ult.bulwark.enemy': [0.85, ultBulwark(true), 12],
  'ult.skirmisher.ally': [0.8, ultSkirmisher(false), 12],
  'ult.skirmisher.enemy': [0.85, ultSkirmisher(true), 12],
  'ult.mender.ally': [0.8, ultMender(false), 12],
  'ult.mender.enemy': [0.85, ultMender(true), 12],
  'ult.ravager.ally': [0.85, ultRavager(false), 12],
  'ult.ravager.enemy': [0.9, ultRavager(true), 12],
  'ult.longshot.ally': [0.8, ultLongshot(false), 12],
  'ult.longshot.enemy': [0.85, ultLongshot(true), 12],
  'ult.hexer.ally': [0.8, ultHexer(false), 12],
  'ult.hexer.enemy': [0.85, ultHexer(true), 12],

  // Combat feedback.
  hit: [0.45, (k) => mix(pluck(k, 'sine', 1100, 0.05, 0.012), gain(hiss(k, 0.02, 0.004, 3000), 0.5))],
  'hit.crit': [0.55, (k) => mix(bell(k, 1900, 0.1, 0.03, 1.5, 1.5), gain(pluck(k, 'sine', 2850, 0.1, 0.025), 0.5), gain(hiss(k, 0.02, 0.004, 4000), 0.5))],
  'hit.kill': [0.65, (k) => arp(k, [N(88), N(95)], 0.09, (f, i) => bell(k, f, i === 0 ? 0.15 : 0.3, i === 0 ? 0.05 : 0.1, 2, 1.2))],
  hurt: [0.6, (k) => mix(thump(k, 140, 60, 0.16, 0.05), gain(hiss(k, 0.1, 0.03, 0, 500), 0.6))],
  explode: [0.8, (k) => softClip(mix(thump(k, 150, 30, 0.8, 0.22), k.perc(normalise(k.lp(k.noise(0.9), xsweep(4500, 200, 0.5)), 1), 0.002, 0.25)), 2.5), 8],
  heal: [0.4, (k) => k.env(k.osc('sine', 0.2, xsweep(600, 1000, 0.15)), [[0, 0], [0.04, 1], [0.2, 0]])],
  'shield.block': [0.5, (k) => mix(bell(k, 900, 0.18, 0.045, 1.5, 3), gain(pluck(k, 'sine', 2400, 0.12, 0.03), 0.5), gain(hiss(k, 0.03, 0.006, 3500), 0.4))],

  // Movement.
  footstep: [0.22, (k) => mix(hiss(k, 0.06, 0.014, 0, 520), gain(pluck(k, 'sine', 90, 0.06, 0.018), 0.8)), 2],
  jump: [0.35, (k) => mix(k.env(k.osc('sine', 0.14, xsweep(220, 520, 0.12)), [[0, 0], [0.02, 1], [0.14, 0]]), gain(hiss(k, 0.08, 0.02, 0, 1500), 0.3)), 3],
  land: [0.45, (k) => mix(thump(k, 130, 55, 0.16, 0.045), gain(hiss(k, 0.1, 0.025, 0, 700), 0.7)), 3],
  respawn: [0.5, (k) => mix(arp(k, [N(72), N(79), N(84)], 0.1, (f) => pluck(k, 'sine', f, 0.4, 0.15)), gain(whoosh(k, 0.6, 800, 5000, 1, 0.7), 0.25))],

  // Match events.
  pickup: [0.5, (k) => arp(k, [880, 1320], 0.07, (f) => pluck(k, 'triangle', f, 0.14, 0.05))],
  'point.captured': [0.6, (k) => arp(k, [N(72), N(76), N(79), N(84)], 0.1, (f, i) => mix(pluck(k, 'triangle', f, i === 3 ? 0.5 : 0.2, i === 3 ? 0.2 : 0.07), gain(bell(k, f * 2, 0.2, 0.06), 0.3)))],
  'point.lost': [0.6, (k) => arp(k, [N(67), N(63), N(60)], 0.16, (f, i) => k.lp(pluck(k, 'saw', f, i === 2 ? 0.5 : 0.25, i === 2 ? 0.2 : 0.09), 1300))],
  'point.contested': [0.5, (k) => arp(k, [660, 550, 660, 550], 0.12, (f) => k.lp(k.adsr(k.osc('square', 0.11, f), 0.005, 0.02, 0.7, 0.03), 2200))],
  'countdown.tick': [0.5, (k) => pluck(k, 'sine', 880, 0.1, 0.035)],
  'countdown.go': [0.65, (k) => mix(pluck(k, 'sine', 1760, 0.45, 0.15), gain(pluck(k, 'triangle', 1320, 0.45, 0.15), 0.6), gain(pluck(k, 'sine', 880, 0.45, 0.15), 0.5))],
  overtime: [0.6, (k) => {
    const siren = (): Float32Array => k.env(k.lp(k.osc('saw', 0.4, xsweep(400, 820, 0.36)), 2400), [[0, 0], [0.03, 1], [0.34, 1], [0.4, 0]]);
    return k.tremolo(mix(siren(), k.at(0.45, siren())), 16, 0.4);
  }],
  victory: [0.7, (k) => {
    const lead = arp(k, [N(72), N(72), N(76), N(79)], 0.13, (f) => mix(pluck(k, 'triangle', f, 0.2, 0.08), gain(pluck(k, 'square', f, 0.2, 0.06), 0.2)));
    const chord = mix(pad(k, 'triangle', [N(72), N(76), N(79), N(84)], 1.0, 0.01, 0.7), gain(bell(k, N(96), 0.9, 0.35), 0.3));
    return k.echo(mix(lead, k.at(0.55, chord)), 0.18, 0.3, 0.25);
  }],
  defeat: [0.7, (k) => {
    const fall = arp(k, [N(67), N(65), N(63), N(60)], 0.26, (f) => k.lp(pluck(k, 'saw', f, 0.4, 0.16), 1100));
    const low = k.lp(pad(k, 'saw', [N(36), N(48), N(51)], 0.9, 0.05, 0.7), 700);
    return mix(fall, k.at(0.95, low));
  }],
  'ult.ready': [0.6, (k) => mix(k.env(k.osc('triangle', 0.25, xsweep(440, 1320, 0.22)), [[0, 0], [0.03, 0.7], [0.22, 0.7], [0.25, 0]]), k.at(0.22, mix(...[N(76), N(81), N(88)].map((f) => bell(k, f, 0.5, 0.18, 2, 1.5)))))],

  // UI.
  'ui.click': [0.4, (k) => mix(pluck(k, 'sine', 1400, 0.045, 0.008), gain(hiss(k, 0.01, 0.002, 2000), 0.5))],
  'ui.hover': [0.2, (k) => pluck(k, 'sine', 2000, 0.04, 0.008)],
  'ui.ready': [0.5, (k) => arp(k, [N(79), N(84)], 0.08, (f) => pluck(k, 'triangle', f, 0.16, 0.055))],
  'ui.back': [0.4, (k) => arp(k, [N(76), N(71)], 0.07, (f) => pluck(k, 'triangle', f, 0.12, 0.04))],

  // Generic fallbacks, used for cue names that have no entry of their own (a hero added later).
  ability: [0.5, (k) => mix(whoosh(k, 0.3, 500, 2500, 1.3, 0.4), gain(pluck(k, 'triangle', 660, 0.25, 0.08), 0.5))],
  weapon: [0.5, (k) => mix(hiss(k, 0.12, 0.02, 1200), gain(thump(k, 600, 150, 0.12, 0.03), 0.8))],
  ult: [0.8, (k) => mix(k.env(k.osc('saw', 0.7, xsweep(110, 440, 0.7)), [[0, 0], [0.6, 0.5], [0.7, 0]]), gain(whoosh(k, 0.7, 300, 3000, 1, 0.85), 0.5), k.at(0.65, pad(k, 'triangle', [N(57), N(64), N(69)], 0.6, 0.01, 0.45))), 12],
  primitive: [0.4, (k) => pluck(k, 'triangle', 520, 0.1, 0.03)],
};

/** Cues that are tuned notes or steady signals: no random pitch variation, so they always sound the same. */
const TUNED = /^(ui\.|point\.|countdown\.|ult\.|ult$|hit\.kill$|victory$|defeat$|overtime$|pickup$|respawn$)/;

function define(name: string, build: Build, baseGain: number, refDistance?: number): SoundDef {
  const def: SoundDef = {
    render: (sampleRate = DEFAULT_SAMPLE_RATE) => finish(build(new Kit(sampleRate, hashSeed(name))), sampleRate),
    gain: baseGain,
    pitchVary: TUNED.test(name) ? 0 : 0.04,
  };
  if (refDistance !== undefined) def.refDistance = refDistance;
  return def;
}

export const SOUNDS: Record<string, SoundDef> = Object.fromEntries(
  Object.entries(TABLE).map(([name, [baseGain, build, refDistance]]) => [name, define(name, build, baseGain, refDistance)]),
);

/** Every cue name that has its own sound. */
export const SOUND_NAMES: readonly string[] = Object.keys(TABLE);

/** What an unrecognised cue with no known prefix sounds like: a short neutral blip. */
const BLIP: SoundDef = define('blip', (k) => pluck(k, 'sine', 700, 0.07, 0.02), 0.3);

/**
 * The sound for a cue name. An unknown name falls back along its dotted prefix
 * (`ability.newhero.1` -> `ability.newhero` -> `ability`), and to a neutral blip when nothing matches,
 * so a hero or event added later is never silent.
 */
export function soundFor(name: string): SoundDef {
  let key = name;
  while (true) {
    if (Object.hasOwn(SOUNDS, key)) return SOUNDS[key]!;
    const dot = key.lastIndexOf('.');
    if (dot < 0) return BLIP;
    key = key.slice(0, dot);
  }
}

/** The ultimate cue for a hero as heard by the local player: heroic for an ally (or self), threatening for an enemy. */
export function ultCue(heroId: string, enemy: boolean): string {
  return `ult.${heroId}.${enemy ? 'enemy' : 'ally'}`;
}
