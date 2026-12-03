import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers';

test('page loads, renders and joins a room', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?mode=free&autoplay=1');
  await page.waitForFunction(() => (window as any).__game?.frames > 5);
  await page.waitForFunction(() => (window as any).__game.state === 'joined' && (window as any).__game.pos !== null);
  await expect(page.getByTestId('net-status')).toHaveText(/^room [A-Z]{4}$/);

  // The canvas must contain a real picture, not a flat colour.
  const png = await page.locator('#game').screenshot();
  expect(png.byteLength).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
});
