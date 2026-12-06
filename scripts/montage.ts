/**
 * Renders the gameplay montage: what the game looks like to a player in the arena view, cut from a recorded bot
 * match. Like the trailer it is drawn frame by frame in headless Chromium (`?shot=montage`, see
 * packages/client/src/shots/montage.ts), with a soundtrack placed offline from the game's own sounds as the
 * followed hero hears them. No music: what is quiet in the game is quiet here.
 *
 *   npm run montage                       every frame at 1280x720, soundtrack, docs/media/arena-montage.mp4,
 *                                         the contact sheet and the stills next to it
 *   npm run montage -- --draft            640x360 into artifacts/montage/draft.mp4
 *   npm run montage -- --shot fight       only the shots whose names contain this (then re-encodes)
 *   npm run montage -- --step 30 --sheet  one frame a second and a contact sheet, no video
 *   npm run montage -- --audio            rebuild the soundtrack and re-encode from the frames already drawn
 *   npm run montage -- --list             print the shot list and stop
 *
 * Other options: --seed N, --jobs N, --size WxH, --quality low|medium|high, --crf N, --out file.mp4, --from, --to.
 * Frames are kept in artifacts/montage/<size>/ so a later run only redraws what was asked for.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { FFMPEG, FPS, ROOT, contactSheets, drawFrames, encode, levelsText, master, openScene, openStudio, placeCues, type Cue } from './film';

const PORT = 5391;

interface ShotInfo { name: string; kind: string; from: number; to: number; hero: string; caption: string; sub: string; notes: { at: number; text: string }[] }
interface Info { total: number; fps: number; seed: number; shots: ShotInfo[]; shown: Record<string, number[]>; missing: string[] }

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const values = (name: string): string[] => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]!] : []));
const value = (name: string, fallback: string): string => values(name)[0] ?? fallback;
const draft = flag('draft');
const [W, H] = value('size', draft ? '640x360' : '1280x720').split('x').map(Number) as [number, number];
const quality = value('quality', 'medium');
const seed = value('seed', '');
const step = Math.max(1, Number(value('step', '1')));
const phase = step > 1 ? Math.min(step - 1, Number(value('phase', String(Math.floor(step / 2))))) : 0;
const jobs = Math.max(1, Number(value('jobs', '3')));
const dir = resolve(ROOT, 'artifacts/montage');
const frameDir = resolve(dir, `${W}x${H}`);
const media = resolve(ROOT, 'docs/media');
const outFile = resolve(ROOT, value('out', draft ? 'artifacts/montage/draft.mp4' : 'docs/media/arena-montage.mp4'));
const frameFile = (i: number): string => resolve(frameDir, `f${String(i).padStart(5, '0')}.jpg`);

const main = async (): Promise<void> => {
  mkdirSync(frameDir, { recursive: true });
  mkdirSync(resolve(outFile, '..'), { recursive: true });
  const studio = await openStudio(PORT);
  try {
    const open = (): Promise<Page> => openScene(studio.browser, studio.base, 'montage', [W, H], `&quality=${quality}${seed ? `&seed=${seed}` : ''}`);
    const first = await open();
    const info = await first.evaluate(() => {
      const t = (window as unknown as { __montage: Info }).__montage;
      return { total: t.total, fps: t.fps, seed: t.seed, shots: t.shots, shown: t.shown, missing: t.missing };
    });
    writeFileSync(resolve(dir, 'shots.json'), JSON.stringify(info, null, 1));
    console.log(`seed ${info.seed}: ${info.total} frames (${(info.total / FPS).toFixed(2)} s), ${info.shots.length} shots`);
    for (const s of info.shots) {
      console.log(`  ${(s.from / FPS).toFixed(1).padStart(5)} s  ${((s.to - s.from) / FPS).toFixed(1).padStart(4)} s  ${s.name.padEnd(24)} ${s.caption}${s.sub ? ` / ${s.sub}` : ''}`);
      for (const n of s.notes) console.log(`${' '.repeat(18)}+${n.at.toFixed(1)} s  ${n.text}`);
    }
    console.log(`  abilities seen: ${Object.entries(info.shown).map(([h, s]) => `${h} ${[...s].sort().join('')}`).join(', ')}${info.missing.length ? `; none found for ${info.missing.join(', ')}` : ''}`);
    if (flag('list')) return;

    const wanted = new Set<number>();
    const names = values('shot');
    const from = Number(value('from', '0')), to = Number(value('to', String(info.total - 1)));
    if (!flag('audio')) {
      for (const s of info.shots) {
        if (names.length > 0 && !names.some((n) => s.name.includes(n))) continue;
        for (let i = s.from; i < s.to; i++) if (i >= from && i <= to && i % step === phase) wanted.add(i);
      }
    }
    const frames = [...wanted].sort((a, b) => a - b);
    if (frames.length > 0) {
      const n = Math.min(jobs, Math.ceil(frames.length / 40));
      const pages = [first, ...(await Promise.all(Array.from({ length: n - 1 }, () => open())))];
      await drawFrames(pages, 'montage', frames, frameFile);
    }
    if (flag('sheet')) {
      for (const out of contactSheets(frames.filter((i) => existsSync(frameFile(i))).map(frameFile), (s) => resolve(dir, `sheet-${String(s + 1).padStart(2, '0')}.jpg`), resolve(dir, 'sheet.txt'))) console.log(`  ${out}`);
    }
    if (step > 1) return;

    const missing = Array.from({ length: info.total }, (_, i) => i).filter((i) => !existsSync(frameFile(i)));
    if (missing.length > 0) {
      console.log(`${missing.length} frames not drawn yet (first: ${missing[0]}); no video written.`);
      return;
    }
    const cues = await first.evaluate(() => (window as unknown as { __montage: { cues(): Cue[] } }).__montage.cues());
    writeFileSync(resolve(dir, 'cues.json'), JSON.stringify(cues));
    const seconds = info.total / FPS;
    const sfx = placeCues(cues, seconds);
    const wavFile = resolve(dir, 'sound.wav');
    // Effects only, with headroom: peaks stay under -1.5 dB.
    const levels = master({ music: null, sfx: sfx.mix, seconds, file: wavFile, sfxGain: 0.7, drive: 1.1, ceiling: 0.84 });
    writeFileSync(resolve(dir, 'levels.txt'), levelsText(levels));
    console.log(`  soundtrack: ${sfx.placed} of ${cues.length} cues placed, ${seconds.toFixed(2)} s`);
    encode(resolve(frameDir, 'f%05d.jpg'), wavFile, outFile, value('crf', '27'));
    console.log(`wrote ${outFile}`);
    if (draft || names.length > 0) return;

    // One frame a second as a contact sheet, and a still from the middle of a shot of each kind.
    const each = Array.from({ length: Math.floor(info.total / FPS) }, (_, s) => frameFile(s * FPS + 15));
    const cols = 10;
    const [sheet] = contactSheets(each, () => resolve(media, 'arena-montage-contact-sheet.jpg'), resolve(dir, 'sheet.txt'), cols, Math.ceil(each.length / cols), 256);
    console.log(`wrote ${sheet}`);
    const picks = ['fight', 'ult', 'slow', 'ko-respawn', 'hero', 'fight'].map((k, i) => info.shots.filter((s) => s.name.startsWith(k))[i === 5 ? 1 : 0]).filter((s): s is ShotInfo => !!s);
    picks.forEach((s, i) => {
      // Where the shot's first label is up, if it has one; otherwise its middle.
      const at = s.notes[0] ? Math.min(s.to - 1, s.from + Math.round((s.notes[0].at + 0.8) * FPS)) : Math.floor((s.from + s.to) / 2);
      const file = resolve(media, `arena-montage-still-${i + 1}-${s.name}.jpg`);
      copyFileSync(frameFile(at), file);
      console.log(`wrote ${file}`);
    });
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels', '-of', 'compact', outFile], { stdio: 'inherit' });
    execFileSync(FFMPEG, ['-hide_banner', '-nostats', '-i', outFile, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { stdio: 'inherit' });
  } finally {
    await studio.close();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
