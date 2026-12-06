/**
 * Captures pictures of the game with a headless browser.
 *
 *   npm run shots            review screenshots to artifacts/shots/ (see docs/INSTRUCTIONS.md 8.5)
 *   npm run shots -- heroes  only scenes whose name contains "heroes"
 *   npm run art              regenerates the placeholder art slot images in assets/art/
 *
 * Starts its own client and game server on spare ports, so it does not disturb `npm run dev`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const CLIENT_PORT = 5273;
const SERVER_PORT = 8180;
const HEROES = ['bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer'];

interface Scene { name: string; query: string; w?: number; h?: number; waitMs?: number; setup?: (page: Page) => Promise<void> }

const studio = (name: string): Scene => ({ name, query: `shot=${name}&still=1` });
const match = (name: string, query: string, waitMs: number, setup?: Scene['setup']): Scene => ({ name, query: `${query}&name=Shot&quality=medium`, waitMs, setup });

type GameWindow = { __game: { counts: { hitsDealt: number }; match: { phase: string } | null; self: { alive: boolean } | null; pos: { x: number; y: number; z: number } | null; remotes: { team: number; alive: boolean; pos: { x: number; y: number; z: number } }[]; screenOf(p: { x: number; y: number; z: number }): { x: number; y: number } | null } };

/**
 * Arena view in the practice range, played as a person would: walk up the screen to the firing
 * line, put the cursor on the nearest target, hold fire and use an ability.
 */
const arenaRange = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => (window as unknown as GameWindow).__game.self?.alive, null, { timeout: 60_000 });
  await page.mouse.move(700, 200);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => ((window as unknown as GameWindow).__game.pos?.z ?? 9) < -0.5, null, { timeout: 60_000 });
  await page.keyboard.up('KeyW');
  const at = await page.evaluate(() => {
    const g = (window as unknown as GameWindow).__game;
    const d = g.remotes.filter((r) => r.team === 1 && r.alive).sort((a, b) => b.pos.z - a.pos.z)[0];
    return d ? g.screenOf({ x: d.pos.x, y: d.pos.y + 1.1, z: d.pos.z }) : null;
  });
  if (at) await page.mouse.move(at.x, at.y, { steps: 3 });
  // The camera leans toward the cursor; let it settle and put the cursor back on the target, as a hand would.
  await page.waitForTimeout(900);
  const again = await page.evaluate(() => {
    const g = (window as unknown as GameWindow).__game;
    const d = g.remotes.filter((r) => r.team === 1 && r.alive).sort((a, b) => b.pos.z - a.pos.z)[0];
    return d ? g.screenOf({ x: d.pos.x, y: d.pos.y + 1.1, z: d.pos.z }) : null;
  });
  if (again) await page.mouse.move(again.x, again.y, { steps: 2 });
  await page.mouse.down();
  await page.keyboard.press('KeyE');
};
/** A place on Beacon Yard to stand the hero for an arena-view picture: `?at=` draws hero and camera there. */
const arenaSpot = (name: string, at: string, phase = 'playing'): Scene =>
  match(name, `autoplay=bot&bots=medium&mode=control&short=1&hero=skirmisher&view=arena&at=${at}`, 2500, async (page) => {
    await page.waitForFunction((ph) => { const g = (window as unknown as GameWindow).__game; return g.match?.phase === ph && g.self?.alive; }, phase, { timeout: 120_000 });
  });
/** A bot plays the hero in a real match; the picture is taken in the middle of an exchange of fire. */
const arenaFight = (name: string, query: string): Scene =>
  match(name, `autoplay=bot&bots=hard&short=1&view=arena&${query}`, 350, async (page) => {
    const hits = (): Promise<number> => page.evaluate(() => (window as unknown as GameWindow).__game.counts.hitsDealt);
    await page.waitForFunction(() => (window as unknown as GameWindow).__game.match?.phase === 'playing', null, { timeout: 120_000 });
    const before = await hits();
    await page.waitForFunction((n) => { const g = (window as unknown as GameWindow).__game; return g.self?.alive && g.counts.hitsDealt >= n + 2; }, before, { timeout: 120_000 });
  });

const arenaScenes = (): Scene[] => [
  ...HEROES.map((h) => match(`top-${h}`, `range=1&hero=${h}&view=arena`, 1800, arenaRange)),
  arenaFight('top-fight', 'mode=control&hero=skirmisher'),
  arenaFight('top-fight-tank', 'mode=tdm&hero=bulwark'),
  arenaFight('top-fight-mender', 'mode=control&hero=mender'),
  arenaSpot('top-wall', '-22,0,-8.3'),
  arenaSpot('top-spawn', '-31,0,2.6'),
  arenaSpot('top-gantry', '-5,0,-11.5'),
  arenaSpot('top-point', '1.5,1.8,1'),
  // Team-mates still in the spawn room, seen from outside its wall: silhouettes show through.
  arenaSpot('top-through-wall', '-31.5,0,8.6', 'countdown'),
];

const reviewScenes = (): Scene[] => [
  studio('heroes'),
  ...HEROES.flatMap((h) => [studio(`turn-${h}`), studio(`poses-${h}`), studio(`silhouette-${h}`)]),
  ...HEROES.map((h) => match(`fp-${h}`, `range=1&hero=${h}&autoplay=kit`, 9000)),
  ...[0, 1, 2, 3, 4, 5].map((i) => studio(`arena-${i}`)),
  ...['neutral', 'capturing', 'owned', 'contested'].map((s) => studio(`point-${s}`)),
  match('fight-control', 'autoplay=bot&bots=hard&mode=control&short=1&hero=skirmisher', 26000),
  match('fight-tdm', 'autoplay=bot&bots=hard&mode=tdm&short=1&hero=bulwark', 22000),
  match('fight-mender', 'autoplay=bot&bots=hard&mode=control&short=1&hero=mender', 30000),
  ...arenaScenes(),
];

const waitReady = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => (window as unknown as { __shot?: { frame: number } }).__shot && (window as unknown as { __shot: { frame: number } }).__shot.frame >= 60, null, { timeout: 60_000 });
};

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const art = args.includes('--art');
  const filter = args.filter((a) => !a.startsWith('--'));
  const outDir = resolve(ROOT, art ? 'assets/art' : 'artifacts/shots');
  mkdirSync(outDir, { recursive: true });

  let vite: ViteDevServer | undefined;
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({ root: resolve(ROOT, 'packages/client'), server: { port: CLIENT_PORT, strictPort: true },
      // Point the page at this script's own game server.
      define: { 'import.meta.env.VITE_SERVER_URL': JSON.stringify(`ws://localhost:${SERVER_PORT}`) },
      logLevel: 'error',
    });
    await vite.listen();
    const preinstalled = '/opt/pw-browsers/chromium';
    browser = await chromium.launch({
      executablePath: process.env.PW_CHROMIUM ?? (existsSync(preinstalled) ? preinstalled : undefined),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--mute-audio'],
    });
    const base = `http://localhost:${CLIENT_PORT}/`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error(`  page error: ${e.message}`));

    let scenes: Scene[];
    if (art) {
      await page.goto(`${base}?shot=art-list`);
      await waitReady(page);
      const slots = await page.evaluate(() => (window as unknown as { __art: { name: string; w: number; h: number }[] }).__art);
      scenes = slots.map((s) => ({ name: s.name, query: `shot=art-${s.name}`, w: s.w, h: s.h }));
    } else {
      scenes = reviewScenes();
    }
    scenes = scenes.filter((s) => filter.length === 0 || filter.some((f) => s.name.includes(f)));
    if (scenes.some((s) => s.waitMs)) {
      server = spawn('npx', ['tsx', 'packages/server/src/main.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(SERVER_PORT) }, stdio: 'ignore' });
      await new Promise((r) => setTimeout(r, 3000));
    }

    for (const s of scenes) {
      await page.setViewportSize({ width: s.w ?? 1280, height: s.h ?? 720 });
      await page.goto(`${base}?${s.query}`);
      if (s.waitMs) {
        // A live match: let it run, then take the frame as it is.
        await page.waitForFunction(() => (window as unknown as { __game?: { frames: number } }).__game !== undefined, null, { timeout: 60_000 });
        await s.setup?.(page);
        await page.waitForTimeout(s.waitMs);
      } else {
        await waitReady(page);
      }
      // Emblems keep their transparent corners.
      await page.screenshot({ path: resolve(outDir, `${s.name}.png`), omitBackground: s.name.startsWith('emblem') });
      console.log(`  ${s.name}.png`);
    }
    console.log(`${scenes.length} image${scenes.length === 1 ? '' : 's'} written to ${outDir}`);
  } finally {
    await browser?.close();
    await vite?.close();
    server?.kill();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
