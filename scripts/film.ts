/**
 * What the frame-by-frame films share (`scripts/trailer.ts`, `scripts/montage.ts`): a stereo mix built offline
 * from the game's own sound library, the page that draws frames in headless Chromium, and the contact sheet.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { soundFor } from '../packages/client/src/audio/sounds';

export const ROOT = resolve(import.meta.dirname, '..');
export const FFMPEG = existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
export const SR = 44100;
export const FPS = 30;

/** One sound the film's presentation asked for. `dist` and `pan` are from whoever is listening. */
export interface Cue { t: number; name: string; dist: number; pan: number; own: boolean; rate: number; shot: string }
export interface Levels { rms: number[]; peak: number[]; music: number[]; sfx: number[] }

/** A stereo mix being built up. */
export class Mix {
  readonly l: Float32Array;
  readonly r: Float32Array;
  constructor(readonly seconds: number) {
    this.l = new Float32Array(Math.ceil(seconds * SR) + SR);
    this.r = new Float32Array(this.l.length);
  }
  /** Add a mono sound at `t` seconds. `pan` is -1 (left) to 1 (right); `rate` below 1 plays it slower and lower. */
  add(buf: Float32Array, t: number, gain = 1, pan = 0, rate = 1): void {
    const a = Math.round(t * SR);
    const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4), gr = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    const n = Math.floor(buf.length / rate);
    for (let i = 0; i < n; i++) {
      const o = a + i;
      if (o < 0 || o >= this.l.length) continue;
      const x = i * rate, j = Math.floor(x), k = x - j;
      const s = buf[j]! * (1 - k) + (buf[j + 1] ?? 0) * k;
      this.l[o]! += s * gl;
      this.r[o]! += s * gr;
    }
  }
}

export const mixBufs = (...bufs: Float32Array[]): Float32Array => {
  const out = new Float32Array(Math.max(...bufs.map((b) => b.length)));
  for (const b of bufs) for (let i = 0; i < b.length; i++) out[i]! += b[i]!;
  return out;
};
export const gainBuf = (buf: Float32Array, g: number): Float32Array => buf.map((v) => v * g);

/** Loudness of a stereo signal in windows of `win` samples. */
const envelope = (l: Float32Array, r: Float32Array, win: number): Float32Array => {
  const out = new Float32Array(Math.ceil(l.length / win));
  for (let w = 0; w < out.length; w++) {
    let s = 0;
    for (let i = w * win; i < Math.min(l.length, (w + 1) * win); i++) s += l[i]! * l[i]! + r[i]! * r[i]!;
    out[w] = Math.sqrt(s / (2 * win));
  }
  return out;
};

/**
 * Every cue placed at its time, as the game's audio engine would play it: no doubled starts, nothing from too
 * far away, quieter with distance. `rolloff` is how fast (the engine's own is 1).
 */
export const placeCues = (cues: Cue[], seconds: number, rolloff = 1): { mix: Mix; placed: number } => {
  const sfx = new Mix(seconds);
  const rendered = new Map<string, Float32Array>();
  const lastAt = new Map<string, number>();
  let placed = 0;
  for (const c of cues) {
    if (c.dist > 70 || c.t - (lastAt.get(c.name) ?? -1) < 0.03) continue;
    lastAt.set(c.name, c.t);
    const def = soundFor(c.name);
    const buf = rendered.get(c.name) ?? rendered.set(c.name, def.render(SR)).get(c.name)!;
    const ref = def.refDistance ?? 4;
    const atten = c.own || c.dist <= ref ? 1 : ref / (ref + rolloff * (c.dist - ref));
    // Slow motion drops the pitch a little, as film sound does.
    sfx.add(buf, c.t, def.gain * atten * (c.own ? 0.9 : 1), c.pan * 0.7, Math.pow(c.rate, 0.6));
    placed++;
  }
  return { mix: sfx, placed };
};

/**
 * Music (if any) and effects through a soft limiter into a 16-bit stereo WAV: the music ducks under the loudest
 * effects, loud passages are squeezed rather than clipped, and the last second fades. Returns per-second levels.
 */
export const master = (o: { music: Mix | null; sfx: Mix; seconds: number; file: string; musicGain?: number; sfxGain?: number; drive?: number; ceiling?: number }): Levels => {
  const { music, sfx, seconds } = o;
  const mg = o.musicGain ?? 0.5, sg = o.sfxGain ?? 0.62, drive = o.drive ?? 1.25, ceiling = o.ceiling ?? 0.92;
  const win = 1024;
  const env = envelope(sfx.l, sfx.r, win);
  let follow = 0;
  const n = Math.ceil(seconds * SR);
  const outL = new Float32Array(n), outR = new Float32Array(n);
  const fadeFrom = n - Math.round(1.05 * SR);
  for (let i = 0; i < n; i++) {
    if (i % win === 0) {
      const e = env[i / win] ?? 0;
      follow = e > follow ? e : follow * 0.9;
    }
    const duck = 1 - 0.4 * Math.min(1, follow * 4);
    const fade = i > fadeFrom ? Math.max(0, 1 - (i - fadeFrom) / (n - fadeFrom - 0.12 * SR)) : 1;
    outL[i] = Math.tanh(((music?.l[i] ?? 0) * mg * duck + sfx.l[i]! * sg) * drive) * ceiling * fade;
    outR[i] = Math.tanh(((music?.r[i] ?? 0) * mg * duck + sfx.r[i]! * sg) * drive) * ceiling * fade;
  }
  const wav = Buffer.alloc(44 + n * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + n * 4, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SR, 24);
  wav.writeUInt32LE(SR * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outL[i]!)) * 32767), 44 + i * 4);
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outR[i]!)) * 32767), 46 + i * 4);
  }
  writeFileSync(o.file, wav);
  const levels: Levels = { rms: [], peak: [], music: [], sfx: [] };
  for (let s = 0; s < Math.ceil(seconds); s++) {
    let sum = 0, pk = 0, count = 0, mu = 0, fx = 0;
    for (let i = s * SR; i < Math.min(n, (s + 1) * SR); i++) {
      if (music) mu += music.l[i]! * music.l[i]! + music.r[i]! * music.r[i]!;
      fx += sfx.l[i]! * sfx.l[i]! + sfx.r[i]! * sfx.r[i]!;
      sum += outL[i]! * outL[i]! + outR[i]! * outR[i]!;
      pk = Math.max(pk, Math.abs(outL[i]!), Math.abs(outR[i]!));
      count += 2;
    }
    levels.rms.push(Math.sqrt(sum / Math.max(1, count)));
    levels.music.push(Math.sqrt(mu / Math.max(1, count)) * mg);
    levels.sfx.push(Math.sqrt(fx / Math.max(1, count)) * sg);
    levels.peak.push(pk);
  }
  return levels;
};

export const levelsText = (l: Levels): string =>
  l.rms.map((r, s) => `${String(s).padStart(3)} s  rms ${r.toFixed(3)}  peak ${l.peak[s]!.toFixed(3)}  music ${l.music[s]!.toFixed(3)}  effects ${l.sfx[s]!.toFixed(3)}  ${'#'.repeat(Math.round(r * 120))}`).join('\n');

/** The client served without file watching, and a Chromium that draws WebGL in software. */
export const openStudio = async (port: number): Promise<{ browser: Browser; base: string; close: () => Promise<void> }> => {
  // No file watching: another edit to the repository must not reload the page halfway through a capture.
  const vite: ViteDevServer = await createServer({ root: resolve(ROOT, 'packages/client'), server: { port, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
  await vite.listen();
  const preinstalled = '/opt/pw-browsers/chromium';
  let browser: Browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.PW_CHROMIUM ?? (existsSync(preinstalled) ? preinstalled : undefined),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--mute-audio'],
    });
  } catch (e) {
    await vite.close();
    throw e;
  }
  return { browser, base: `http://localhost:${port}/`, close: async () => {
    await browser.close();
    await vite.close();
  } };
};

/** Open a film scene (`?shot=<name>`) and wait until `window.__<name>.ready`. */
export const openScene = async (browser: Browser, base: string, name: string, size: [number, number], query: string): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error(`  page error: ${e.message}`));
  await page.goto(`${base}?shot=${name}${query}`);
  await page.waitForFunction((n) => (window as unknown as Record<string, { ready: boolean } | undefined>)[`__${n}`]?.ready === true, name, { timeout: 180_000 });
  return page;
};

/** Draw `frames` of a scene, shared out over `pages`, each saved as a JPEG by `frameFile`. */
export const drawFrames = async (pages: Page[], name: string, frames: number[], frameFile: (i: number) => string): Promise<void> => {
  const started = Date.now();
  let done = 0;
  const work = async (page: Page, list: number[]): Promise<void> => {
    for (const i of list) {
      await page.evaluate(([n, f]) => (window as unknown as Record<string, { frame(i: number): string }>)[`__${n}`]!.frame(f as number), [name, i] as const);
      await page.screenshot({ path: frameFile(i), type: 'jpeg', quality: 93 });
      done++;
      if (done % 50 === 0 || done === frames.length) {
        const per = (Date.now() - started) / done;
        console.log(`  ${done}/${frames.length} frames, ${(per / 1000).toFixed(2)} s each, ${Math.round(((frames.length - done) * per) / 1000)} s left`);
      }
    }
  };
  const chunk = Math.ceil(frames.length / pages.length);
  await Promise.all(pages.map((p, k) => work(p, frames.slice(k * chunk, (k + 1) * chunk))));
  console.log(`  drew ${frames.length} frames in ${Math.round((Date.now() - started) / 1000)} s`);
};

/** Tile frames into sheets of `cols` by `rows`, each tile `width` wide. Returns the files written. */
export const contactSheets = (files: string[], out: (sheet: number) => string, listFile: string, cols = 6, rows = 6, width = 320): string[] => {
  writeFileSync(listFile, files.map((f) => `file '${f}'\nduration 1`).join('\n'));
  const per = cols * rows;
  const written: string[] = [];
  for (let s = 0; s * per < files.length; s++) {
    const file = out(s);
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `select='gte(n\\,${s * per})*lt(n\\,${(s + 1) * per})',scale=${width}:-1,tile=${cols}x${Math.ceil(Math.min(per, files.length - s * per) / cols)}`, '-frames:v', '1', '-q:v', '3', file]);
    written.push(file);
  }
  return written;
};

/** Frames and a WAV into an H.264 file that starts playing before it has finished downloading. */
export const encode = (framePattern: string, wavFile: string, outFile: string, crf: string): void => {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', framePattern, '-i', wavFile,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', outFile], { stdio: 'inherit' });
};
