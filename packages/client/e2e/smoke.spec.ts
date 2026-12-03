import { expect, test } from '@playwright/test';

test('page loads, renders and connects', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await page.waitForFunction(() => (window as any).__game?.frames > 5);
  await expect(page.getByTestId('net-status')).toHaveText('connected');

  // The canvas must contain more than one colour, i.e. the scene really rendered.
  const png = await page.locator('#game').screenshot();
  expect(png.byteLength).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
});
