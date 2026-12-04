import { expect, test, type Page } from '@playwright/test';
import { watchErrors } from './helpers';

const game = <T>(page: Page, expr: string): Promise<T> => page.evaluate(`window.__game.${expr}`) as Promise<T>;

// Standard-mapping button indices.
const A = 0, B = 1, LB = 4, RT = 7, START = 9, DPAD_UP = 12, DPAD_DOWN = 13;

/** Replace the browser's controller list with one fake pad the test drives through `window.__pad`. */
const installPad = (page: Page) =>
  page.addInitScript(() => {
    const pad = { connected: false, axes: [0, 0, 0, 0], buttons: new Array<number>(17).fill(0) };
    (window as any).__pad = pad;
    navigator.getGamepads = () =>
      pad.connected
        ? [{ id: 'Test Pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: pad.axes, buttons: pad.buttons.map((value) => ({ value, pressed: value > 0.5, touched: value > 0 })) } as unknown as Gamepad]
        : [null];
  });

const frames = async (page: Page, n = 3): Promise<void> => {
  const from = await game<number>(page, 'frames');
  await page.waitForFunction(([start, count]) => (window as any).__game.frames >= start! + count!, [from, n]);
};
const setPad = (page: Page, change: { axes?: number[]; buttons?: Record<number, number>; connected?: boolean }) =>
  page.evaluate((c) => {
    const pad = (window as any).__pad;
    if (c.connected !== undefined) pad.connected = c.connected;
    if (c.axes) pad.axes = c.axes;
    for (const [i, v] of Object.entries(c.buttons ?? {})) pad.buttons[Number(i)] = v;
  }, change);
/** Press and release one button, giving the game frames to see each state. */
const tap = async (page: Page, button: number): Promise<void> => {
  // Down for two frames, so that one whole frame sees it, and no longer: a hold auto-repeats.
  await setPad(page, { buttons: { [button]: 1 } });
  await frames(page, 2);
  await setPad(page, { buttons: { [button]: 0 } });
  await frames(page, 2);
};

test('controller in play: sticks move and look, the trigger fires, hints switch, and no mouse is needed', async ({ page }) => {
  const errors = watchErrors(page);
  await installPad(page);
  await page.goto('/?range=1&hero=skirmisher');
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  expect(await game(page, 'device')).toBe('kbm');
  await expect(page.getByTestId('click-hint')).toBeVisible();
  await expect(page.getByTestId('hud-cd1')).toContainText('Shift');

  // Plugging in is announced; the device in use only changes when the pad is touched.
  await setPad(page, { connected: true });
  await expect(page.getByTestId('pad-note')).toHaveText('Controller connected');
  await frames(page);
  expect(await game(page, 'device')).toBe('kbm');

  // D-pad up changes hero in the spawn room: move focus to a card and press A.
  expect(await game(page, 'self.inSpawn')).toBe(true);
  await tap(page, DPAD_UP);
  await expect(page.getByTestId('hero-select')).toBeVisible();
  expect(await game(page, 'device')).toBe('gamepad');
  await expect(page.getByTestId('hero-timer')).toContainText('D-pad');
  await tap(page, DPAD_DOWN);
  const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '');
  expect(focused).toMatch(/^hero-card-/);
  await tap(page, DPAD_DOWN);
  const second = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '');
  expect(second).toMatch(/^hero-card-/);
  expect(second).not.toBe(focused);
  await tap(page, A);
  await expect(page.getByTestId('hero-select')).toBeHidden();
  await page.waitForFunction((id) => `hero-card-${(window as any).__game.self.heroId}` === id, second);

  // Left stick forward walks forward (yaw 0 faces -Z).
  const start = await game<{ x: number; z: number }>(page, 'pos');
  await setPad(page, { axes: [0, -1, 0, 0] });
  await page.waitForFunction((from) => (window as any).__game.pos.z < from.z - 1, start);
  expect(await game(page, 'device')).toBe('gamepad');
  await expect(page.locator('#ui')).toHaveAttribute('data-device', 'gamepad');
  // With a controller there is nothing to click: the hint goes and the mouse is never asked for.
  await expect(page.getByTestId('click-hint')).toBeHidden();
  await expect(page.getByTestId('hud-cd1')).toContainText('LT');
  await expect(page.getByTestId('hud-cd2')).toContainText('RB');
  await expect(page.getByTestId('hud-ult')).toContainText('Y');
  await setPad(page, { axes: [0, 0, 0, 0] });

  // A half tilt is a walk: slower than a full tilt.
  const speedAt = async (tilt: number): Promise<number> => {
    await setPad(page, { axes: [tilt, 0, 0, 0] });
    await page.waitForFunction(() => (window as any).__game.metrics.snapshots > 0);
    const p0 = await game<{ x: number }>(page, 'pos');
    const f0 = await game<number>(page, 'metrics.snapshots');
    await page.waitForFunction((n) => (window as any).__game.metrics.snapshots >= n + 30, f0);
    const p1 = await game<{ x: number }>(page, 'pos');
    const f1 = await game<number>(page, 'metrics.snapshots');
    await setPad(page, { axes: [0, 0, 0, 0] });
    return Math.abs(p1.x - p0.x) / (f1 - f0);
  };
  const full = await speedAt(1);
  const half = await speedAt(-0.575);
  expect(full).toBeGreaterThan(0);
  expect(half).toBeGreaterThan(full * 0.25);
  expect(half).toBeLessThan(full * 0.8);

  // Right stick right turns right (yaw falls); stick up looks up (pitch rises).
  const look = await game<{ yaw: number; pitch: number }>(page, 'look');
  await setPad(page, { axes: [0, 0, 1, -1] });
  await page.waitForFunction((from) => (window as any).__game.look.yaw < from.yaw - 0.3 && (window as any).__game.look.pitch > from.pitch + 0.1, look);
  await setPad(page, { axes: [0, 0, 0, 0] });
  await frames(page);
  const rest = await game<{ yaw: number }>(page, 'look');
  await frames(page, 5);
  expect((await game<{ yaw: number }>(page, 'look')).yaw).toBe(rest.yaw);

  // Right trigger fires; left bumper is the first ability.
  const shots = await game<number>(page, 'self.shotSeq');
  await setPad(page, { buttons: { [RT]: 1 } });
  await page.waitForFunction((n) => (window as any).__game.self.shotSeq > n + 1, shots);
  await setPad(page, { buttons: { [RT]: 0 } });
  await setPad(page, { buttons: { [LB]: 1 } });
  await page.waitForFunction(() => (window as any).__game.self.cd[0] > 0);
  await setPad(page, { buttons: { [LB]: 0 } });
  expect(await game(page, 'lockRequests')).toBe(0);

  // Start opens settings, which names the controller and has its options; B closes it.
  await tap(page, START);
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('pad-status')).toContainText('Test Pad');
  await page.getByTestId('setting-invertY').check();
  await page.getByTestId('setting-padSensitivity').fill('2');
  expect(await game(page, 'applied')).toMatchObject({ invertY: true, padSensitivity: 2 });
  await page.getByTestId('setting-invertY').uncheck();
  // The mouse was just used for those options: the hints follow it, and follow the pad back.
  await page.waitForFunction(() => (window as any).__game.device === 'kbm');
  await expect(page.getByTestId('hud-cd1')).toContainText('Shift');
  // Let the last of the mouse activity pass: mouse and pad in the same frame keeps the current device.
  await frames(page, 2);
  await tap(page, B);
  await expect(page.getByTestId('settings')).toBeHidden();
  expect(await game(page, 'device')).toBe('gamepad');
  await expect(page.getByTestId('hud-cd1')).toContainText('LT');

  expect(errors).toEqual([]);
});

test('controller in menus: from the title screen into a match without touching the mouse or keyboard', async ({ page }) => {
  const errors = watchErrors(page);
  await installPad(page);
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  await page.waitForFunction(() => (window as any).__game?.frames > 2);
  await expect(page.getByTestId('how-to-play')).toContainText('Mouse');

  // Touching the pad switches the how-to-play panel to its layout.
  await setPad(page, { connected: true });
  await tap(page, DPAD_DOWN);
  const how = page.getByTestId('how-to-play');
  for (const text of ['L-stick', 'R-stick', 'RT', 'LT', 'RB', 'D-pad', 'View', 'Start']) await expect(how).toContainText(text);
  await expect(how).not.toContainText('Mouse');
  // The first press of a direction lands on the main button.
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid)).toBe('landing-play');

  // A on Play: the page loads again as a lobby.
  await setPad(page, { buttons: { [A]: 1 } });
  await page.waitForURL(/play=1|room=/);
  await page.waitForFunction(() => (window as any).__game?.state === 'joined');
  await expect(page.getByTestId('lobby')).toBeVisible();

  // Start presses the big button on every screen: Start, then (after choosing a hero) Ready.
  await setPad(page, { connected: true });
  await tap(page, START);
  await expect(page.getByTestId('hero-select')).toBeVisible();
  await tap(page, DPAD_DOWN);
  await tap(page, DPAD_DOWN);
  const card = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '');
  expect(card).toMatch(/^hero-card-/);
  await tap(page, A);
  await expect(page.getByTestId(card)).toHaveClass(/picked/);
  await tap(page, START);
  await page.waitForFunction(() => ['countdown', 'playing'].includes((window as any).__game.match?.phase), undefined, { timeout: 15_000 });
  await page.waitForFunction(() => (window as any).__game.match.phase === 'playing', undefined, { timeout: 15_000 });
  await page.waitForFunction((id) => `hero-card-${(window as any).__game.self?.heroId}` === id, card);

  // In the match the stick moves the hero, and nothing asked for a click.
  const start = await game<{ x: number; z: number }>(page, 'pos');
  await setPad(page, { axes: [0, -1, 0, 0] });
  await page.waitForFunction((from) => Math.hypot((window as any).__game.pos.x - from.x, (window as any).__game.pos.z - from.z) > 1, start);
  await setPad(page, { axes: [0, 0, 0, 0] });
  await expect(page.getByTestId('click-hint')).toBeHidden();
  expect(await game(page, 'lockRequests')).toBe(0);
  expect(errors).toEqual([]);
});
