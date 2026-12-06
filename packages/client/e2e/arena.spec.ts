import { expect, test, type Page } from '@playwright/test';
import { watchErrors } from './helpers';

/**
 * The arena view: the same game from an angled top-down camera, with a visible cursor.
 * Every address asks for `view=arena`; without it an automated browser stays in first person.
 */
const game = <T>(page: Page, expr: string): Promise<T> => page.evaluate(`window.__game.${expr}`) as Promise<T>;
const RANGE = '/?range=1&hero=skirmisher&view=arena';
type P3 = { x: number; y: number; z: number };
interface Remote { id: number; team: number; alive: boolean; pos: P3 }

const enter = async (page: Page, url = RANGE): Promise<void> => {
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__game?.state === 'joined' && (window as any).__game.self?.alive);
  await page.waitForFunction(() => (window as any).__game.remotes.filter((r: any) => r.alive).length === 4);
  // The own hero is on screen once the camera has found it.
  await page.waitForFunction(() => (window as any).__game.ownBody?.shown);
};
const screenOf = (page: Page, p: P3) => page.evaluate((q) => (window as any).__game.screenOf(q) as { x: number; y: number }, p);
const heroOnScreen = async (page: Page) => screenOf(page, await game<P3>(page, 'pos'));
/** Hold a key until the hero's position satisfies `until` (an expression on `p`), then let go. */
const walk = async (page: Page, key: string, until: string): Promise<void> => {
  await page.keyboard.down(key);
  await page.waitForFunction((cond) => new Function('p', `return ${cond}`)((window as any).__game.pos), until);
  await page.keyboard.up(key);
};
const frames = async (page: Page, n = 3): Promise<void> => {
  const from = await game<number>(page, 'frames');
  await page.waitForFunction(([start, count]) => (window as any).__game.frames >= start! + count!, [from, n]);
};
/** Put the cursor on a point of the world, following it as the camera settles, until `done` holds. */
const pointAt = async (page: Page, world: () => Promise<P3>, done: () => Promise<boolean>): Promise<void> => {
  await expect
    .poll(async () => {
      const s = await screenOf(page, await world());
      await page.mouse.move(s.x, s.y, { steps: 2 });
      await frames(page, 2);
      return done();
    })
    .toBe(true);
};
const angleDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

test('arena view: the camera looks down on the hero, who is drawn; the cursor stays free and visible bars label everyone', async ({ page }) => {
  const errors = watchErrors(page);
  await enter(page);
  expect(await game(page, 'view')).toBe('arena');
  await expect(page.locator('#ui')).toHaveAttribute('data-view', 'arena');

  // Up and out from the hero, on a fixed heading toward -Z, pitched down about 46 degrees.
  const pos = await game<P3>(page, 'pos');
  const cam = await game<P3 & { pitch: number; yaw: number; fov: number }>(page, 'camera');
  expect(cam.y).toBeGreaterThan(pos.y + 6);
  expect(cam.z).toBeGreaterThan(pos.z + 6);
  expect(Math.abs(cam.x - pos.x)).toBeLessThan(2);
  expect(cam.yaw).toBe(0);
  expect((-cam.pitch * 180) / Math.PI).toBeGreaterThan(40);
  expect((-cam.pitch * 180) / Math.PI).toBeLessThan(52);
  expect(cam.fov).toBeLessThanOrEqual(40);

  // The player's own hero is drawn where it stands, near the middle of the screen.
  const body = await game<P3 & { shown: boolean }>(page, 'ownBody');
  expect(body.shown).toBe(true);
  expect(Math.hypot(body.x - pos.x, body.z - pos.z)).toBeLessThan(0.5);
  const on = await heroOnScreen(page);
  expect(Math.abs(on.x - 640)).toBeLessThan(120);
  expect(Math.abs(on.y - 360)).toBeLessThan(140);

  // No pointer lock: there is nothing to click first, and a click in the view does not ask for one.
  await expect(page.getByTestId('click-hint')).toBeHidden();
  await page.mouse.click(640, 200);
  await frames(page);
  expect(await game(page, 'lockRequests')).toBe(0);
  expect(await game(page, 'locked')).toBe(false);
  // Over the game the system cursor gives way to the ground reticle; over a panel it comes back.
  expect(await game(page, 'cursor')).toBe('none');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect.poll(() => game(page, 'cursor')).toBe('');
  // Settings that belong to first-person looking are not offered here.
  for (const id of ['setting-sensitivity', 'setting-fov', 'setting-invertY', 'setting-padSensitivity']) await expect(page.getByTestId(id)).toBeHidden();
  await expect(page.getByTestId('setting-volume')).toBeVisible();
  await page.getByTestId('settings-close').click();
  await expect.poll(() => game(page, 'cursor')).toBe('none');
  expect(await game(page, 'lockRequests')).toBe(0);

  // First-person instruments are gone; health and abilities sit together at the bottom centre.
  await expect(page.getByTestId('crosshair')).toBeHidden();
  const health = (await page.getByTestId('hud-health-bar').boundingBox())!;
  const tiles = (await page.getByTestId('hud-abilities').boundingBox())!;
  const ammo = (await page.getByTestId('hud-ammo').boundingBox())!;
  expect(Math.abs(health.x + health.width / 2 - 640)).toBeLessThan(120);
  expect(health.y).toBeGreaterThan(600);
  expect(tiles.y + tiles.height).toBeLessThanOrEqual(health.y + 4);
  expect(ammo.x).toBeGreaterThan(health.x + health.width);
  expect(ammo.y).toBeGreaterThan(560);

  // A health bar and a name over every living character that is in view: self, the ally, and each target as it comes into view.
  const self = await game<number>(page, 'playerId');
  const remotes = await game<Remote[]>(page, 'remotes');
  const ally = remotes.find((r) => r.team === 0)!;
  const targets = remotes.filter((r) => r.team === 1);
  expect(targets).toHaveLength(3);
  await expect(page.getByTestId(`wbar-${self}`)).toHaveAttribute('data-rel', 'self');
  await expect(page.getByTestId(`wbar-${ally.id}`)).toHaveAttribute('data-rel', 'ally');
  await expect(page.getByTestId(`wbar-${ally.id}`)).toContainText('Wounded ally');
  const seen = new Set<number>();
  await page.keyboard.down('KeyW');
  await expect
    .poll(async () => {
      for (const id of await game<number[]>(page, 'bars')) seen.add(id);
      return targets.every((t) => seen.has(t.id));
    })
    .toBe(true);
  await page.keyboard.up('KeyW');
  const inView = (await game<number[]>(page, 'bars')).find((id) => targets.some((t) => t.id === id))!;
  await expect(page.getByTestId(`wbar-${inView}`)).toBeVisible();
  await expect(page.getByTestId(`wbar-${inView}`)).toHaveAttribute('data-rel', 'enemy');
  await expect(page.getByTestId(`wbar-${inView}`)).toContainText('Target');
  expect(errors).toEqual([]);
});

test('arena view: the hero faces the cursor, W A S D follow the screen whatever way it faces, and Space does not jump', async ({ page }) => {
  const errors = watchErrors(page);
  await enter(page);

  // Cursor to the right of the hero: it turns to face +X (yaw -90 degrees). To the left: +90.
  const faceSide = async (dx: number, yaw: number): Promise<void> => {
    await expect
      .poll(async () => {
        const s = await heroOnScreen(page);
        await page.mouse.move(s.x + dx, s.y, { steps: 2 });
        await frames(page, 2);
        return angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, yaw);
      })
      .toBeLessThan(0.2);
    // The drawn hero has turned too, and the aim point is on that side of it.
    expect(angleDiff((await game<{ yaw: number }>(page, 'ownBody')).yaw, yaw)).toBeLessThan(0.3);
    const aim = await game<P3>(page, 'aimPoint');
    const pos = await game<P3>(page, 'pos');
    expect(Math.sign(aim.x - pos.x)).toBe(Math.sign(dx));
  };
  await faceSide(260, -Math.PI / 2);

  // Facing right, W still goes up the screen (toward -Z), not the way the hero faces.
  let from = await game<P3>(page, 'pos');
  await walk(page, 'KeyW', `p.z < ${from.z - 2.5}`);
  let to = await game<P3>(page, 'pos');
  expect(Math.abs(to.x - from.x)).toBeLessThan(0.35);

  await faceSide(-260, Math.PI / 2);
  from = await game<P3>(page, 'pos');
  await walk(page, 'KeyW', `p.z < ${from.z - 2.5}`);
  to = await game<P3>(page, 'pos');
  expect(Math.abs(to.x - from.x)).toBeLessThan(0.35);
  // Facing left, D still goes right (+X) and S comes back down the screen (+Z).
  from = to;
  await walk(page, 'KeyD', `p.x > ${from.x + 2}`);
  to = await game<P3>(page, 'pos');
  expect(Math.abs(to.z - from.z)).toBeLessThan(0.35);
  from = to;
  await walk(page, 'KeyS', `p.z > ${from.z + 2}`);
  to = await game<P3>(page, 'pos');
  expect(Math.abs(to.x - from.x)).toBeLessThan(0.35);
  // A diagonal goes diagonally, at walking speed and no faster.
  from = to;
  await page.keyboard.down('KeyW');
  await walk(page, 'KeyA', `p.x < ${from.x - 2}`);
  await page.keyboard.up('KeyW');
  to = await game<P3>(page, 'pos');
  expect(Math.abs(to.z - from.z - (to.x - from.x))).toBeLessThan(0.6);

  // Space does nothing: the hero stays on the ground for as long as it is held.
  const ground = (await game<P3>(page, 'pos')).y;
  await page.keyboard.down('Space');
  const highest = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const g = (window as any).__game;
        const start = g.metrics.snapshots;
        let max = -Infinity;
        const tick = (): void => {
          max = Math.max(max, g.pos.y);
          // Twenty snapshots is two thirds of a second of simulation: a jump would be at its top by then.
          if (g.metrics.snapshots >= start + 20) resolve(max);
          else requestAnimationFrame(tick);
        };
        tick();
      }),
  );
  await page.keyboard.up('Space');
  expect(highest - ground).toBeLessThan(0.05);
  expect((await game<Record<string, number>>(page, 'cues')).jump ?? 0).toBe(0);
  expect(errors).toEqual([]);
});

test('arena view: a click fires, and a shot aimed with the cursor at a target hits it', async ({ page }) => {
  const errors = watchErrors(page);
  await enter(page);
  // Walk up to the firing line so the nearest target is in view.
  await page.mouse.move(640, 150);
  await walk(page, 'KeyW', 'p.z < -1');
  const target = (await game<Remote[]>(page, 'remotes')).filter((r) => r.team === 1).sort((a, b) => b.pos.z - a.pos.z)[0]!;

  // A click on open ground fires where the cursor is, and misses.
  const open = await screenOf(page, { x: 8, y: 0, z: -2 });
  await page.mouse.move(open.x, open.y, { steps: 2 });
  await frames(page, 3);
  const shots = await game<number>(page, 'self.shotSeq');
  await page.mouse.down();
  await page.waitForFunction((n) => (window as any).__game.self.shotSeq > n, shots);
  await page.mouse.up();
  expect(await game(page, 'counts.hitsDealt')).toBe(0);
  expect(await game(page, 'lockRequests')).toBe(0);

  // The cursor on the target takes it as the aim: the reticle moves to it and the hero turns to it.
  const where = async (): Promise<P3> => {
    const r = (await game<Remote[]>(page, 'remotes')).find((x) => x.id === target.id)!;
    return { x: r.pos.x, y: r.pos.y + 1.1, z: r.pos.z };
  };
  await pointAt(page, where, async () => (await game<number>(page, 'aimTarget')) === target.id);
  const aim = await game<P3>(page, 'aimPoint');
  expect(Math.hypot(aim.x - target.pos.x, aim.z - target.pos.z)).toBeLessThan(0.5);
  const pos = await game<P3>(page, 'pos');
  const want = Math.atan2(-(target.pos.x - pos.x), -(target.pos.z - pos.z));
  expect(angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, want)).toBeLessThan(0.1);

  // Holding the button now hits it, and the damage floats up as a number.
  await page.mouse.down();
  await page.waitForFunction(() => (window as any).__game.counts.hitsDealt > 0);
  await page.mouse.up();
  expect(await game<number>(page, 'damageNumbers')).toBeGreaterThan(0);
  await expect(page.getByTestId('damage-number').first()).toBeAttached();
  expect(errors).toEqual([]);
});

test('arena view: standing behind a wall, the wall is cut away so the hero stays in sight', async ({ page }) => {
  const errors = watchErrors(page);
  await enter(page);
  await page.mouse.move(640, 150);
  // In the open, nothing is between the camera and the hero.
  expect(await game(page, 'occluding')).toBe(false);
  // Round the end of the cover wall (x 6..10, z -12..-11.5, two metres tall) and up against its far side.
  await walk(page, 'KeyD', 'p.x > 12');
  expect(await game(page, 'occluding')).toBe(false);
  await walk(page, 'KeyW', 'p.z < -14');
  await walk(page, 'KeyA', 'p.x < 8.2');
  await walk(page, 'KeyS', 'p.z > -12.6');
  await page.waitForFunction(() => (window as any).__game.occluding === true);
  // The hero is still drawn, behind the wall as the camera sees it.
  const pos = await game<P3>(page, 'pos');
  expect(pos.z).toBeLessThan(-12.3);
  expect(pos.x).toBeGreaterThan(6);
  expect(pos.x).toBeLessThan(10);
  expect((await game<{ shown: boolean }>(page, 'ownBody')).shown).toBe(true);
  // Step back out from behind it and the view is clear again.
  await walk(page, 'KeyD', 'p.x > 11.5');
  await page.waitForFunction(() => (window as any).__game.occluding === false);
  expect(errors).toEqual([]);
});

test('arena view with a controller: left stick moves by the screen, right stick aims twin-stick, A does not jump', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    const pad = { connected: false, axes: [0, 0, 0, 0], buttons: new Array<number>(17).fill(0) };
    (window as any).__pad = pad;
    navigator.getGamepads = () =>
      pad.connected
        ? [{ id: 'Test Pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: pad.axes, buttons: pad.buttons.map((value) => ({ value, pressed: value > 0.5, touched: value > 0 })) } as unknown as Gamepad]
        : [null];
  });
  const setPad = (change: { axes?: number[]; buttons?: Record<number, number>; connected?: boolean }) =>
    page.evaluate((c) => {
      const pad = (window as any).__pad;
      if (c.connected !== undefined) pad.connected = c.connected;
      if (c.axes) pad.axes = c.axes;
      for (const [i, v] of Object.entries(c.buttons ?? {})) pad.buttons[Number(i)] = v;
    }, change);
  await enter(page);
  await setPad({ connected: true });
  await frames(page);

  // Right stick to the right: the hero faces +X, and the aim point sits eight metres out that way.
  await setPad({ axes: [0, 0, 1, 0] });
  await page.waitForFunction(() => (window as any).__game.device === 'gamepad');
  await expect.poll(async () => angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, -Math.PI / 2)).toBeLessThan(0.05);
  let pos = await game<P3>(page, 'pos');
  let aim = await game<P3>(page, 'aimPoint');
  expect(aim.x - pos.x).toBeCloseTo(8, 0);
  expect(Math.abs(aim.z - pos.z)).toBeLessThan(0.5);
  // Let go and it keeps facing that way.
  await setPad({ axes: [0, 0, 0, 0] });
  await frames(page, 5);
  expect(angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, -Math.PI / 2)).toBeLessThan(0.05);

  // Left stick up walks up the screen (-Z) while the hero keeps facing right.
  await setPad({ axes: [0, -1, 0, 0] });
  await page.waitForFunction((from) => (window as any).__game.pos.z < from.z - 2, pos);
  await setPad({ axes: [0, 0, 0, 0] });
  const moved = await game<P3>(page, 'pos');
  expect(Math.abs(moved.x - pos.x)).toBeLessThan(0.35);
  expect(angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, -Math.PI / 2)).toBeLessThan(0.05);

  // Stick down-left: the hero faces down-left on screen (+Z, -X).
  await setPad({ axes: [0, 0, -0.8, 0.8] });
  await expect.poll(async () => angleDiff((await game<{ yaw: number }>(page, 'look')).yaw, (3 * Math.PI) / 4)).toBeLessThan(0.05);
  await setPad({ axes: [0, 0, 0, 0] });
  pos = await game<P3>(page, 'pos');
  aim = await game<P3>(page, 'aimPoint');
  expect(aim.x).toBeLessThan(pos.x - 4);
  expect(aim.z).toBeGreaterThan(pos.z + 4);

  // The trigger fires. A, which jumps in first person, does nothing here.
  const shots = await game<number>(page, 'self.shotSeq');
  await setPad({ buttons: { 7: 1 } });
  await page.waitForFunction((n) => (window as any).__game.self.shotSeq > n, shots);
  await setPad({ buttons: { 7: 0, 0: 1 } });
  const snaps = await game<number>(page, 'metrics.snapshots');
  await page.waitForFunction((n) => (window as any).__game.metrics.snapshots >= n + 20, snaps);
  await setPad({ buttons: { 0: 0 } });
  expect((await game<Record<string, number>>(page, 'cues')).jump ?? 0).toBe(0);
  expect((await game<P3>(page, 'pos')).y).toBeLessThan(0.05);
  expect(await game(page, 'lockRequests')).toBe(0);
  expect(errors).toEqual([]);
});

test('arena view: the title screen lists the controls without a jump', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?view=arena');
  await expect(page.getByTestId('landing')).toBeVisible();
  const keys = page.getByTestId('landing-controls');
  await expect(keys).toContainText('Aim');
  await expect(keys).toContainText('Move');
  await expect(keys).not.toContainText('Jump');
  expect(errors).toEqual([]);
});
