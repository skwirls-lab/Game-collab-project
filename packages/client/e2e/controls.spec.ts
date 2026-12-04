import { expect, test, type Page } from '@playwright/test';
import { watchErrors } from './helpers';

const game = <T>(page: Page, expr: string): Promise<T> => page.evaluate(`window.__game.${expr}`) as Promise<T>;
const CENTER = { x: 640, y: 360 };
/** What a real click at a point lands on: hit-testing honours pointer-events, as the browser does for the click itself. */
const hitAt = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const e = document.elementFromPoint(x, y);
    return e ? e.id || e.className : '';
  }, at);

test('mouse: a real click in the game view reaches the game and asks for the mouse; panels release it and hand it back', async ({ page }) => {
  const errors = watchErrors(page);
  // No autoplay: this is the page a person plays on.
  await page.goto('/?range=1&hero=skirmisher');
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  await expect(page.getByTestId('click-hint')).toBeVisible();

  // Nothing drawn over the game view takes the click: hit-testing goes straight to the canvas,
  // in the middle and over every part of the HUD.
  const spots = [CENTER, { x: 120, y: 660 }, { x: 640, y: 660 }, { x: 1180, y: 660 }, { x: 640, y: 40 }, { x: 1180, y: 40 }, { x: 640, y: 470 }];
  for (const at of spots) expect(await hitAt(page, at), `hit test at ${at.x},${at.y}`).toBe('game');

  expect(await game(page, 'lockRequests')).toBe(0);
  await page.mouse.click(CENTER.x, CENTER.y);
  expect(await game(page, 'lockRequests')).toBe(1);

  // A headless browser may refuse the lock itself. Where it is granted, the mouse now looks and fires.
  const locked = await page.waitForFunction(() => (window as any).__game.locked, undefined, { timeout: 2000 }).then(() => true, () => false);
  test.info().annotations.push({ type: 'pointer lock', description: locked ? 'granted: look and fire checked' : 'refused by this browser: request checked only' });
  if (locked) {
    await expect(page.getByTestId('click-hint')).toBeHidden();
    const before = await game<{ yaw: number; pitch: number }>(page, 'look');
    // Keep moving until the view turns: the first moves after a lock is granted can arrive before the
    // browser reports movement for them.
    let dx = 0;
    await expect.poll(async () => {
      dx += 40;
      await page.mouse.move(CENTER.x + dx, CENTER.y + 40, { steps: 4 });
      return (await game<{ yaw: number }>(page, 'look')).yaw;
    }).not.toBe(before.yaw);
    const shots = await game<number>(page, 'self.shotSeq');
    await page.mouse.down();
    await page.waitForFunction((n) => (window as any).__game.self.shotSeq > n, shots);
    await page.mouse.up();
  }

  // A panel takes the mouse back: clicks on it and around it do not grab the lock.
  await page.keyboard.press('KeyH');
  await expect(page.getByTestId('hero-select')).toBeVisible();
  await page.waitForFunction(() => !(window as any).__game.locked);
  await expect(page.getByTestId('click-hint')).toBeHidden();
  const asked = await game<number>(page, 'lockRequests');
  await page.mouse.click(8, 300);
  const title = (await page.getByTestId('hero-select').boundingBox())!;
  await page.mouse.click(title.x + title.width / 2, title.y + 6);
  expect(await game(page, 'lockRequests')).toBe(asked);

  // Buttons on a panel still work with a real click, and closing the panel asks for the mouse again.
  const card = (await page.getByTestId('hero-card-mender').boundingBox())!;
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await page.waitForFunction(() => (window as any).__game.self.heroId === 'mender');
  await expect(page.getByTestId('hero-select')).toBeHidden();
  await page.waitForFunction((n) => (window as any).__game.lockRequests > n, asked);
  if (!(await game(page, 'locked'))) await expect(page.getByTestId('click-hint')).toBeVisible();

  // Settings the same: open, no grabbing; closed, the game wants the mouse again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('click-hint')).toBeHidden();
  const asked2 = await game<number>(page, 'lockRequests');
  await page.getByTestId('setting-words').click();
  expect(await game(page, 'lockRequests')).toBe(asked2);
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings')).toBeHidden();
  await page.waitForFunction((n) => (window as any).__game.lockRequests > n, asked2);
  expect(await hitAt(page, CENTER)).toBe('game');
  expect(errors).toEqual([]);
});

test('mouse: lobby buttons take real clicks, and the lobby never grabs the mouse', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?mode=control&name=Ann');
  await page.waitForFunction(() => (window as any).__game?.state === 'joined');
  await expect(page.getByTestId('lobby-team-0')).toContainText('Ann (you)');
  const click = async (testid: string): Promise<void> => {
    await expect(page.getByTestId(testid)).toBeVisible();
    const box = (await page.getByTestId(testid).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await click('switch-team');
  await expect(page.getByTestId('lobby-team-1')).toContainText('Ann (you)');
  await click('bots-button');
  await expect(page.getByTestId('bots-button')).toHaveText('Bots: Hard');
  // A click beside the panel lands on the game view, but there is no hero to control yet.
  expect(await hitAt(page, { x: 20, y: 360 })).toBe('game');
  await page.mouse.click(20, 360);
  expect(await game(page, 'lockRequests')).toBe(0);
  await click('start-button');
  await expect(page.getByTestId('hero-select')).toBeVisible();
  expect(await game(page, 'lockRequests')).toBe(0);
  expect(errors).toEqual([]);
});
