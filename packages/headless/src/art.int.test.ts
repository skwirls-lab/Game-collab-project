import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PLAYABLE_HEROES } from '@game/shared';

const ROOT = resolve(import.meta.dirname, '../../..');
const ART = join(ROOT, 'assets/art');
const FIXTURE = join(ROOT, 'packages/headless/fixtures/swap-fixture.png');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('art slots (criterion D12)', () => {
  const temp = mkdtempSync(join(tmpdir(), 'art-swap-'));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  it('has an image file for every slot', () => {
    const names = [
      ...PLAYABLE_HEROES.flatMap((h) => [`portrait-${h.id}`, `icon-${h.id}-0`, `icon-${h.id}-1`, `icon-${h.id}-2`]),
      'emblem-a', 'emblem-b', 'poster-1', 'poster-2', 'poster-3', 'poster-4',
    ];
    for (const name of names) {
      const file = join(ART, `${name}.png`);
      expect(existsSync(file), `${name}.png is missing: run npm run art`).toBe(true);
      expect(readFileSync(file).subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    }
    // Nothing in the folder that no slot uses.
    expect(readdirSync(ART).filter((f) => f.endsWith('.png')).sort()).toEqual(names.map((n) => `${n}.png`).sort());
  });

  it('a drawing dropped over a slot file is what the built game serves', () => {
    // A copy of the assets folder with one portrait replaced by a different picture.
    const assets = join(temp, 'assets');
    cpSync(join(ROOT, 'assets'), assets, { recursive: true });
    cpSync(FIXTURE, join(assets, 'art/portrait-skirmisher.png'));
    const out = join(temp, 'dist');
    execFileSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: join(ROOT, 'packages/client'), env: { ...process.env, ASSETS_DIR: assets }, stdio: 'pipe' });
    expect(readFileSync(join(out, 'art/portrait-skirmisher.png')).equals(readFileSync(FIXTURE))).toBe(true);
    // The other slots are untouched, and the page still loads them by the same names.
    expect(readFileSync(join(out, 'art/portrait-bulwark.png')).equals(readFileSync(join(ART, 'portrait-bulwark.png')))).toBe(true);
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    expect(js).toContain('/art/');
  }, 120_000);
});
