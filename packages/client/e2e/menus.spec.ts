import { expect, test, type Page } from '@playwright/test';
import { Msg, decodeServerMsg, encodeHello } from '@game/shared';
import { watchErrors } from './helpers';

const game = <T>(page: Page, expr: string): Promise<T> => page.evaluate(`window.__game.${expr}`) as Promise<T>;
interface Applied {
  fov: number;
  volume: number;
  sensitivity: number;
  words: boolean;
}
const joined = (page: Page) => page.waitForFunction(() => (window as any).__game?.state === 'joined');

test('landing: a bare address shows the title, the controls and a way in; Play opens a lobby', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  await expect(page.getByTestId('landing-title')).toHaveText('Shattered Coast');
  // Nothing is joined until the player chooses.
  await page.waitForFunction(() => (window as any).__game?.frames > 2);
  expect(await game(page, 'state')).toBe('idle');
  await expect(page.getByTestId('lobby')).toBeHidden();
  await expect(page.getByTestId('net-status')).toBeHidden();

  // The how-to-play panel names every control.
  const how = page.getByTestId('how-to-play');
  for (const text of ['W', 'A', 'S', 'D', 'Move', 'Mouse', 'Aim', 'LMB', 'Fire', 'Shift', 'First ability', 'Second ability', 'Ultimate', 'Reload', 'Space', 'Jump', 'Change hero', 'Tab', 'Scoreboard', 'F3', 'Network stats', 'Esc', 'Settings']) {
    await expect(how).toContainText(text);
  }

  // The gear opens settings here too.
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings')).toBeHidden();

  // Play: a new room, our name on a team, and the room code in the address for sharing.
  await page.getByTestId('landing-name').fill('Nell');
  await page.getByTestId('landing-play').click();
  await joined(page);
  await expect(page.getByTestId('landing')).toHaveCount(0);
  await expect(page.getByTestId('lobby')).toBeVisible();
  await expect(page.getByTestId('lobby-team-0')).toContainText('Nell (you)');
  await expect(page).toHaveURL(/[?&]room=[A-Z]{4}(&|$)/);
  await expect(page.getByTestId('net-status')).toHaveText(/^room [A-Z]{4}$/);

  // Hero cards carry a portrait slot, role groups, the kit and a colour swatch.
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('hero-select')).toBeVisible();
  for (const role of ['tank', 'damage', 'support']) await expect(page.getByTestId(`hero-role-${role}`).locator('.hero-card')).toHaveCount(2);
  for (const id of ['bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer']) {
    const card = page.getByTestId(`hero-card-${id}`);
    await expect(card.locator('img.hero-portrait')).toHaveAttribute('src', `/art/portrait-${id}.png`);
    await expect(card.locator('img.ability-img')).toHaveCount(3);
    await expect(page.getByTestId(`hero-swatch-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId('hero-card-longshot')).toContainText('Sable Finch');
  await expect(page.getByTestId('hero-card-longshot')).toContainText('Damage');

  // The name is remembered for next time.
  await page.goto('/');
  await expect(page.getByTestId('landing-name')).toHaveValue('Nell');
  expect(errors).toEqual([]);
});

test('landing: join a friend by room code, or walk into the practice range', async ({ browser }) => {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  const errors = [...watchErrors(host), ...watchErrors(guest)];
  await host.goto('/?mode=control&name=Ann');
  await joined(host);
  const room = await game<string>(host, 'room');

  await guest.goto('/');
  // Half a code is caught on the spot.
  await guest.getByTestId('landing-room').fill('ab');
  await guest.getByTestId('landing-join').click();
  await expect(guest.getByTestId('landing-error')).toContainText('four letters');
  await expect(guest.getByTestId('landing')).toBeVisible();

  // The code is accepted in any case.
  await guest.getByTestId('landing-name').fill('Bea');
  await guest.getByTestId('landing-room').fill(room.toLowerCase());
  await expect(guest.getByTestId('landing-room')).toHaveValue(room);
  await guest.getByTestId('landing-join').click();
  await joined(guest);
  expect(await game(guest, 'room')).toBe(room);
  await expect(guest.getByTestId('lobby-code')).toHaveText(`Room ${room}`);
  await expect(host.getByTestId('lobby')).toContainText('Bea');
  await expect(guest.getByTestId('lobby')).toContainText('Ann');
  await expect(guest.getByTestId('lobby')).toContainText('Bea (you)');
  await host.close();

  await guest.goto('/');
  await guest.getByTestId('landing-range').click();
  await joined(guest);
  expect(await game(guest, 'mapId')).toBe('practice-range');
  await expect(guest.getByTestId('hud-health')).toBeVisible();
  expect(errors).toEqual([]);
  await guest.close();
});

test('settings: open with Esc, apply live, and persist across a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?range=1&hero=mender');
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  await expect(page.getByTestId('settings')).toBeHidden();
  expect(await game(page, 'applied')).toEqual({ fov: 80, volume: 0.8, sensitivity: 1, words: true, padSensitivity: 1, invertY: false });

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('setting-fov').fill('95');
  await page.getByTestId('setting-sensitivity').fill('2');
  await page.getByTestId('setting-volume').fill('0.3');
  await page.getByTestId('setting-words').uncheck();
  await expect(page.getByTestId('setting-fov-value')).toHaveText('95°');
  await expect(page.getByTestId('setting-sensitivity-value')).toHaveText('2.00×');
  await expect(page.getByTestId('setting-volume-value')).toHaveText('30%');
  const applied = await game<Applied>(page, 'applied');
  expect(applied.fov).toBe(95);
  expect(applied.volume).toBeCloseTo(0.3, 5);
  expect(applied.sensitivity).toBeCloseTo(2, 5);
  expect(applied.words).toBe(false);

  // While the panel is up the game does not take input; Esc closes it again.
  await page.keyboard.press('ShiftLeft');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toBeHidden();
  expect(await game<number[]>(page, 'self.cd')).toEqual([0, 0]);

  await page.reload();
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  const after = await game<Applied>(page, 'applied');
  expect(after.fov).toBe(95);
  expect(after.volume).toBeCloseTo(0.3, 5);
  expect(after.sensitivity).toBeCloseTo(2, 5);
  expect(after.words).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('setting-fov')).toHaveValue('95');
  await expect(page.getByTestId('setting-words')).not.toBeChecked();

  // Quality needs a new renderer: applying it reloads the page at that tier.
  expect(await game(page, 'quality')).toBe('low');
  await expect(page.getByTestId('setting-quality-apply')).toBeHidden();
  await page.getByTestId('setting-quality-medium').click();
  await page.getByTestId('setting-quality-apply').click();
  await expect(page).toHaveURL(/[?&]quality=medium(&|$)/);
  await page.waitForFunction(() => (window as any).__game?.quality === 'medium' && (window as any).__game.self?.alive);
  expect(await game<{ quality: string }>(page, 'settings')).toMatchObject({ quality: 'medium', fov: 95 });
  expect(errors).toEqual([]);
});

test('the HUD follows the hero: crosshair per weapon, ability tiles with icons, and the room pill clear of the health box', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?range=1&hero=mender');
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  await expect(page.getByTestId('crosshair')).toHaveAttribute('data-kind', 'projectile');
  await expect(page.getByTestId('hud-hero')).toHaveText('Odalys Wren');
  await expect(page.getByTestId('hud-health-bar')).toBeVisible();
  await expect(page.getByTestId('hud-cd1').locator('img.ability-img')).toHaveAttribute('src', '/art/icon-mender-0.png');
  await expect(page.getByTestId('hud-ult').locator('img.ability-img')).toHaveAttribute('src', '/art/icon-mender-2.png');
  await expect(page.getByTestId('hud-cd1')).toHaveAttribute('data-ready', '1');
  await page.keyboard.press('ShiftLeft');
  await expect(page.getByTestId('hud-cd1')).toHaveAttribute('data-ready', '0');

  for (const [hero, kind] of [['longshot', 'charge'], ['ravager', 'melee'], ['hexer', 'beam'], ['skirmisher', 'auto']] as const) {
    await page.keyboard.press('KeyH');
    await page.getByTestId(`hero-card-${hero}`).click();
    await expect(page.getByTestId('crosshair')).toHaveAttribute('data-kind', kind);
  }
  await expect(page.getByTestId('hud-health')).toHaveText('200 / 200');
  await expect(page.getByTestId('hud-ammo')).toHaveText('30 / 30');

  // The room pill and the health box do not overlap.
  const pill = (await page.getByTestId('net-status').boundingBox())!;
  const health = (await page.getByTestId('hud-health').boundingBox())!;
  const apart = pill.x + pill.width <= health.x || health.x + health.width <= pill.x || pill.y + pill.height <= health.y || health.y + health.height <= pill.y;
  expect(apart).toBe(true);
  expect(errors).toEqual([]);
});

test('friendly errors: a bad code, a full room and a lost connection each explain themselves', async ({ page }) => {
  const errors = watchErrors(page);

  // A code that cannot be a room.
  await page.goto('/?room=ABC');
  await expect(page.getByTestId('net-error')).toBeVisible();
  await expect(page.getByTestId('net-error-title')).toHaveText('No such room');
  await expect(page.getByTestId('net-error-retry')).toBeHidden();
  await page.getByTestId('net-error-back').click();
  await expect(page.getByTestId('landing')).toBeVisible();

  // Six players fill a room; the seventh is told so.
  const serverUrl = await game<string>(page, 'serverUrl');
  const room = Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const sockets: WebSocket[] = [];
  for (let i = 0; i < 6; i++) {
    const ws = new WebSocket(serverUrl);
    ws.binaryType = 'arraybuffer';
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => ws.send(encodeHello({ name: `Seat ${i + 1}`, room, token: 0 }) as Uint8Array<ArrayBuffer>);
      ws.onerror = () => reject(new Error('socket failed'));
      ws.onmessage = (e) => {
        const msg = decodeServerMsg(new Uint8Array(e.data as ArrayBuffer));
        if (msg.type === Msg.Welcome) resolve();
        if (msg.type === Msg.Reject) reject(new Error(`seat ${i + 1} was refused: ${msg.reason}`));
      };
    });
  }
  await page.goto(`/?room=${room}&name=Late`);
  await expect(page.getByTestId('net-error-title')).toHaveText('Room full!');
  await expect(page.getByTestId('net-error-body')).toContainText(room);
  await expect(page.getByTestId('net-error-retry')).toBeVisible();
  expect(await game(page, 'state')).toBe('rejected');
  for (const ws of sockets) ws.close();

  // A dropped connection.
  await page.goto('/?range=1');
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  await expect(page.getByTestId('net-error')).toBeHidden();
  await page.evaluate(() => (window as any).__game.disconnect());
  await expect(page.getByTestId('net-error-title')).toHaveText('Connection lost');
  await page.getByTestId('net-error-retry').click();
  await page.waitForFunction(() => (window as any).__game?.self?.alive);
  await expect(page.getByTestId('net-error')).toBeHidden();
  expect(errors).toEqual([]);
});
