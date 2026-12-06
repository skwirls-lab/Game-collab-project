/**
 * Renders the gameplay trailer: frames from the game's own renderer, a soundtrack built from the game's own
 * sound library, and an H.264 file. Nothing is recorded live: this machine draws WebGL in software, so the
 * trailer scene (`?shot=trailer`, see packages/client/src/shots/trailer.ts) advances one thirtieth of a second
 * each time this script asks for a frame, however long the frame takes to draw.
 *
 *   npm run trailer                         every frame at 1280x720, soundtrack, docs/media/trailer.mp4
 *   npm run trailer -- --draft              640x360 at medium quality into artifacts/trailer/draft.mp4
 *   npm run trailer -- --shot ult --shot ko only the shots whose names contain these words (then re-encodes)
 *   npm run trailer -- --from 300 --to 420  only these frames
 *   npm run trailer -- --step 15 --sheet    every 15th frame and a contact sheet, no video
 *   npm run trailer -- --audio              rebuild the soundtrack and re-encode from the frames already drawn
 *   npm run trailer -- --list               print the shot list and stop
 *
 * Other options: --seed N, --jobs N (pages drawing at once), --size WxH, --quality low|medium|high, --crf N,
 * --out file.mp4. Frames are kept in artifacts/trailer/<size>/ so a later run only redraws what was asked for.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { Kit, note as N, normalise, softClip, xsweep } from '../packages/client/src/audio/synth';
import { FPS, Mix, ROOT, SR, contactSheets, drawFrames, encode, gainBuf, levelsText, master, mixBufs, openScene, openStudio, placeCues, type Cue, type Levels } from './film';

const PORT = 5373;
const BPM = 128;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;

interface ShotInfo { name: string; from: number; to: number }
interface Marks { title: number; roll: number; match: number; ult: number; drop: number; end: number; bars: number }
interface Info { total: number; fps: number; seed: number; shots: ShotInfo[]; marks: Marks }

// --- Arguments -------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const values = (name: string): string[] => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]!] : []));
const value = (name: string, fallback: string): string => values(name)[0] ?? fallback;
const draft = flag('draft');
const [W, H] = value('size', draft ? '640x360' : '1280x720').split('x').map(Number) as [number, number];
const quality = value('quality', draft ? 'medium' : 'high');
const seed = value('seed', '');
const step = Math.max(1, Number(value('step', '1')));
/** With --step, which frame of each group is drawn: not the first, which carries the cut's flash. */
const phase = step > 1 ? Math.min(step - 1, Number(value('phase', '6'))) : 0;
const jobs = Math.max(1, Number(value('jobs', '2')));
const dir = resolve(ROOT, 'artifacts/trailer');
const frameDir = resolve(dir, `${W}x${H}`);
const outFile = resolve(ROOT, value('out', draft ? 'artifacts/trailer/draft.mp4' : 'docs/media/trailer.mp4'));
const frameFile = (i: number): string => resolve(frameDir, `f${String(i).padStart(5, '0')}.jpg`);

// --- The soundtrack ----------------------------------------------------------------------------------

/** The music bed: 128 BPM in E minor, built from the game's synthesis kit and arranged around the film's sections. */
const buildMusic = (m: Marks, seconds: number): Mix => {
  const k = new Kit(SR, 4242);
  const mix = new Mix(seconds);
  const at = (bar: number, beat = 0): number => bar * BAR + beat * BEAT;
  const cache = new Map<string, Float32Array>();
  const once = (key: string, make: () => Float32Array): Float32Array => cache.get(key) ?? cache.set(key, make()).get(key)!;

  const kick = once('kick', () => normalise(k.perc(softClip(k.osc('sine', 0.4, xsweep(170, 42, 0.11)), 2.2), 0.001, 0.13), 0.95));
  const snare = once('snare', () => normalise(softClip(mixBufs(k.perc(k.hp(k.noise(0.3), 1400), 0.001, 0.085), gainBuf(k.perc(k.osc('triangle', 0.2, xsweep(260, 170, 0.05)), 0.001, 0.05), 0.8)), 1.6), 0.9));
  const hat = once('hat', () => normalise(k.perc(k.hp(k.noise(0.08), 7500), 0.001, 0.018), 0.6));
  const openHat = once('ohat', () => normalise(k.perc(k.hp(k.noise(0.3), 6500), 0.002, 0.08), 0.6));
  const crash = once('crash', () => normalise(k.perc(k.hp(k.noise(2.6), 3800), 0.002, 0.7), 0.8));
  const tom = (f: number): Float32Array => once(`tom${f}`, () => normalise(k.perc(k.osc('sine', 0.35, xsweep(f * 1.6, f, 0.08)), 0.001, 0.12), 0.9));
  const bass = (midi: number, dur: number): Float32Array => once(`bass${midi}:${dur}`, () => {
    const f = N(midi);
    const raw = mixBufs(k.osc('saw', dur, f), gainBuf(k.osc('square', dur, f / 2), 0.6));
    return normalise(softClip(k.adsr(k.lp(raw, (t) => 260 + 1500 * Math.exp(-t / 0.07), 2.2), 0.004, 0.05, 0.75, 0.03), 1.8), 0.8);
  });
  const stab = (midis: number[], dur = 0.5, bright = 3200): Float32Array => once(`stab${midis.join('.')}:${dur}:${bright}`, () => {
    const voices = midis.flatMap((n) => [k.osc('saw', dur, N(n) * 1.006), k.osc('saw', dur, N(n) * 0.994), gainBuf(k.osc('square', dur, N(n) * 0.5), 0.5)]);
    return normalise(k.perc(k.lp(mixBufs(...voices), (t) => 500 + bright * Math.exp(-t / 0.18), 1.2), 0.003, dur * 0.42), 0.8);
  });
  const pluck = (midi: number): Float32Array => once(`pluck${midi}`, () => normalise(k.echo(k.perc(k.lp(mixBufs(k.osc('square', 0.5, N(midi)), k.osc('saw', 0.5, N(midi) * 1.005)), (t) => 900 + 3800 * Math.exp(-t / 0.05)), 0.002, 0.09), BEAT * 0.75, 0.35, 0.3), 0.7));
  const pad = (midis: number[], dur: number): Float32Array => once(`pad${midis.join('.')}:${dur}`, () => {
    const voices = midis.flatMap((n) => [k.osc('saw', dur, N(n) * 1.004), k.osc('saw', dur, N(n) * 0.996)]);
    return normalise(k.env(k.lp(mixBufs(...voices), (t) => 500 + (1900 * t) / dur, 0.8), [[0, 0], [dur * 0.35, 1], [dur * 0.9, 0.8], [dur, 0]]), 0.7);
  });
  const riser = (dur: number): Float32Array => once(`riser${dur}`, () => {
    const air = k.env(normalise(k.bp(k.noise(dur), xsweep(300, 9000, dur), 1.2), 1), [[0, 0], [dur * 0.85, 0.8], [dur, 1]]);
    const tone = k.env(k.osc('saw', dur, xsweep(N(40), N(64), dur)), [[0, 0], [dur * 0.9, 0.45], [dur, 0.6]]);
    return normalise(mixBufs(air, k.lp(tone, 2400)), 0.8);
  });
  const impact = once('impact', () => normalise(softClip(mixBufs(
    k.perc(k.osc('sine', 2.6, xsweep(95, 30, 0.6)), 0.002, 0.75),
    gainBuf(k.perc(k.lp(k.noise(1.6), 2600), 0.002, 0.3), 0.8),
    gainBuf(k.perc(k.hp(k.noise(2.4), 4200), 0.004, 0.6), 0.45),
  ), 1.7), 0.95));
  const whoosh = once('whoosh', () => normalise(k.env(k.bp(k.noise(0.42), xsweep(500, 6500, 0.42), 1.4), [[0, 0], [0.3, 1], [0.42, 0]]), 0.7));
  const heart = once('heart', () => normalise(k.perc(k.osc('sine', 0.5, xsweep(80, 38, 0.2)), 0.004, 0.16), 0.9));

  // i - VI - III - VII: Em, C, G, D. Bass roots and the chord above each.
  const ROOTS = [40, 36, 43, 38];
  const CHORDS = [[52, 55, 59, 64], [48, 52, 55, 64], [55, 59, 62, 67], [50, 54, 57, 62]];
  const chordOf = (bar: number): number => ((Math.floor(bar) % 4) + 4) % 4;

  const drums = (bar: number, level: number, busy: boolean): void => {
    for (const b of [0, 2.5]) mix.add(kick, at(bar, b), 0.95 * level);
    mix.add(kick, at(bar, 1.75), 0.55 * level);
    for (const b of [1, 3]) mix.add(snare, at(bar, b), 0.75 * level);
    for (let i = 0; i < (busy ? 16 : 8); i++) {
      const b = i * (busy ? 0.25 : 0.5);
      const off = busy ? i % 4 === 2 : i % 2 === 1;
      mix.add(off ? openHat : hat, at(bar, b), (off ? 0.2 : 0.26) * level * (i % 2 ? 0.8 : 1), i % 2 ? 0.25 : -0.2);
    }
  };
  const bassLine = (bar: number, level: number, octave: boolean): void => {
    const root = ROOTS[chordOf(bar)]!;
    const steps = [0, 0, 12, 0, 0, 12, 7, octave ? 12 : 0];
    steps.forEach((s, i) => mix.add(bass(root + s - 12 + (octave && i % 2 ? 12 : 0), BEAT * 0.45), at(bar, i * 0.5), 0.5 * level));
  };
  const arp = (bar: number, level: number): void => {
    const ch = CHORDS[chordOf(bar)]!;
    const order = [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 1, 3, 2, 1, 3, 2];
    order.forEach((n, i) => mix.add(pluck(ch[n]! + 12), at(bar, i * 0.25), 0.16 * level, i % 2 ? 0.45 : -0.45));
  };
  const fill = (bar: number, level: number): void => {
    // A snare roll that doubles its speed into the next bar, with toms on the last beat.
    for (let i = 0; i < 8; i++) mix.add(snare, at(bar, i * 0.25), (0.3 + i * 0.04) * level);
    for (let i = 0; i < 16; i++) mix.add(snare, at(bar, 2 + i * 0.125), (0.4 + i * 0.03) * level);
    [150, 120, 95, 75].forEach((f, i) => mix.add(tom(f), at(bar, 3 + i * 0.25), 0.7 * level, i * 0.4 - 0.6));
  };

  // Cold open: a low drone, a heartbeat, and a riser into the title.
  mix.add(pad([28, 40, 47], m.title * BAR + 0.2), 0, 0.5);
  for (let b = 0; b < m.title * 4; b += 2) mix.add(heart, at(0, b), 0.8);
  for (let b = (m.title - 1) * 4; b < m.title * 4; b += 0.5) mix.add(hat, at(0, b), 0.12 + 0.03 * (b - (m.title - 1) * 4));
  mix.add(riser(m.title * BAR), 0, 0.5);
  // Title: the hit, a held chord, and a roll into the roll call.
  mix.add(impact, at(m.title), 1.1);
  mix.add(crash, at(m.title), 0.5);
  mix.add(stab(CHORDS[0]!, 2.2, 5200), at(m.title), 0.7);
  mix.add(pad([40, 52, 59, 64], (m.roll - m.title) * BAR), at(m.title), 0.4);
  for (let b = 0; b < (m.roll - m.title - 1) * 4; b++) mix.add(kick, at(m.title, b), 0.7);
  fill(m.roll - 1, 0.8);
  mix.add(riser(BAR), at(m.roll - 1), 0.35);

  // Roll call: the beat, a bass line and a stab as each hero lands.
  for (let bar = m.roll; bar < m.match; bar++) {
    drums(bar, 1, false);
    bassLine(bar, 1, false);
    mix.add(stab(CHORDS[chordOf(bar - m.roll)]!, 0.9, 4200), at(bar), 0.55);
    mix.add(whoosh, at(bar) - 0.3, 0.45, bar % 2 ? 0.5 : -0.5);
    mix.add(crash, at(bar), 0.16);
  }
  // First half of the match: add the arpeggio.
  mix.add(crash, at(m.match), 0.45);
  for (let bar = m.match; bar < m.ult; bar++) {
    drums(bar, 1, (bar - m.match) % 4 === 3);
    bassLine(bar, 1, (bar - m.match) % 2 === 1);
    if (bar - m.match >= 2) arp(bar, 1);
    if ((bar - m.match) % 2 === 0) mix.add(stab(CHORDS[chordOf(bar)]!, 0.6), at(bar), 0.4);
  }
  // The ultimate: everything drops away to a pad, a heartbeat and a riser.
  mix.add(impact, at(m.ult), 0.8);
  mix.add(pad(CHORDS[1]!.map((n) => n - 12), (m.drop - m.ult) * BAR), at(m.ult), 0.6);
  for (let b = 0; b < (m.drop - m.ult) * 4; b += 1) mix.add(heart, at(m.ult, b), 0.7);
  mix.add(riser((m.drop - m.ult) * BAR), at(m.ult), 0.6);
  for (let i = 0; i < 16; i++) mix.add(snare, at(m.drop, -2 + i * 0.125), 0.25 + i * 0.035);
  // Second half: everything, an octave up in the bass, busier hats.
  mix.add(impact, at(m.drop), 0.9);
  mix.add(crash, at(m.drop), 0.5);
  for (let bar = m.drop; bar < m.end; bar++) {
    const last = bar >= m.end - 1;
    drums(bar, 1, true);
    bassLine(bar, 1, true);
    arp(bar, 1.15);
    mix.add(stab(CHORDS[chordOf(bar)]!, 0.6, 4600), at(bar), 0.45);
    mix.add(stab(CHORDS[chordOf(bar)]!, 0.3, 4600), at(bar, 1.5), 0.3);
    if (last) {
      fill(bar, 0.7);
      mix.add(riser(BAR), at(bar), 0.5);
    } else if ((bar - m.drop) % 4 === 3) {
      for (let i = 0; i < 4; i++) mix.add(tom([150, 120, 95, 75][i]!), at(bar, 3 + i * 0.25), 0.6, i * 0.4 - 0.6);
    }
  }
  // End card: the last hit, ringing out.
  mix.add(impact, at(m.end), 1.2);
  mix.add(crash, at(m.end), 0.6);
  mix.add(k.echo(stab([40, 52, 59, 64, 71], 3.2, 6000), BEAT * 1.5, 0.45, 0.4), at(m.end), 0.9);
  mix.add(pad([28, 40, 52, 59], (m.bars - m.end) * BAR + 1), at(m.end), 0.45);
  return mix;
};

/** Music, plus every cue the film fired placed at its time, as a 16-bit stereo WAV. Returns per-second levels. */
const buildSoundtrack = (info: Info, cues: Cue[], file: string): Levels => {
  const seconds = info.total / FPS;
  const music = buildMusic(info.marks, seconds);
  const sfx = placeCues(cues, seconds, 0.9);
  const levels = master({ music, sfx: sfx.mix, seconds, file });
  console.log(`  soundtrack: ${sfx.placed} of ${cues.length} cues placed, ${seconds.toFixed(2)} s`);
  return levels;
};

// --- Capture -----------------------------------------------------------------------------------------

const main = async (): Promise<void> => {
  mkdirSync(frameDir, { recursive: true });
  mkdirSync(resolve(outFile, '..'), { recursive: true });
  const studio = await openStudio(PORT);
  try {
    const open = (): Promise<Page> => openScene(studio.browser, studio.base, 'trailer', [W, H], `&quality=${quality}${seed ? `&seed=${seed}` : ''}`);
    const first = await open();
    const info = await first.evaluate(() => {
      const t = (window as unknown as { __trailer: Info }).__trailer;
      return { total: t.total, fps: t.fps, seed: t.seed, shots: t.shots, marks: t.marks };
    });
    writeFileSync(resolve(dir, 'shots.json'), JSON.stringify(info, null, 1));
    console.log(`seed ${info.seed}: ${info.total} frames (${(info.total / FPS).toFixed(2)} s), ${info.shots.length} shots`);
    for (const s of info.shots) console.log(`  ${(s.from / FPS).toFixed(2).padStart(6)} s  ${String(s.from).padStart(5)}-${String(s.to - 1).padEnd(5)} ${((s.to - s.from) / FPS).toFixed(2)} s  ${s.name}`);
    if (flag('list')) return;

    // Which frames to draw.
    const wanted = new Set<number>();
    const names = values('shot');
    const from = Number(value('from', '0')), to = Number(value('to', String(info.total - 1)));
    if (!flag('audio')) {
      for (const s of info.shots) {
        if (names.length > 0 && !names.some((n) => s.name.includes(n))) continue;
        for (let i = s.from; i < s.to; i++) if (i >= from && i <= to && (i - s.from) % step === phase) wanted.add(i);
      }
    }
    const frames = [...wanted].sort((a, b) => a - b);
    if (frames.length > 0) {
      const n = Math.min(jobs, Math.ceil(frames.length / 40));
      const pages = [first, ...(await Promise.all(Array.from({ length: n - 1 }, () => open())))];
      await drawFrames(pages, 'trailer', frames, frameFile);
    }

    if (flag('sheet')) {
      // A contact sheet of what was just drawn (or of every `step`th frame already on disk).
      const have = (frames.length > 0 ? frames : readdirSync(frameDir).map((f) => Number(f.slice(1, 6))).filter((i) => i % step === phase)).filter((i) => existsSync(frameFile(i)));
      for (const out of contactSheets(have.map(frameFile), (s) => resolve(dir, `sheet-${String(s + 1).padStart(2, '0')}.jpg`), resolve(dir, 'sheet.txt'))) console.log(`  ${out}`);
    }
    if (step > 1) return;

    // The film needs every frame; a partial run stops here.
    const missing = Array.from({ length: info.total }, (_, i) => i).filter((i) => !existsSync(frameFile(i)));
    if (missing.length > 0) {
      console.log(`${missing.length} frames not drawn yet (first: ${missing[0]}); no video written.`);
      return;
    }
    const cues = await first.evaluate(() => (window as unknown as { __trailer: { cues(): Cue[] } }).__trailer.cues());
    writeFileSync(resolve(dir, 'cues.json'), JSON.stringify(cues));
    const wavFile = resolve(dir, 'sound.wav');
    const levels = buildSoundtrack(info, cues, wavFile);
    writeFileSync(resolve(dir, 'levels.txt'), levelsText(levels));
    encode(resolve(frameDir, 'f%05d.jpg'), wavFile, outFile, value('crf', draft ? '24' : '26'));
    console.log(`wrote ${outFile}`);
  } finally {
    await studio.close();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
