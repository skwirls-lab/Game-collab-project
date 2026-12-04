import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers';

// The client budgets of INSTRUCTIONS 8.4, measured on the built client.

test('budgets: draw calls, triangles and memory in a full bot match at medium quality', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await page.goto('/?mode=control&short=1&autoplay=bot&quality=medium&name=Budget');
  await page.waitForFunction(() => (window as any).__game?.match?.phase === 'playing', undefined, { timeout: 90_000 });
  const cdp = await page.context().newCDPSession(page);
  const heap = async (): Promise<number> => {
    await cdp.send('HeapProfiler.collectGarbage');
    return page.evaluate(() => (performance as any).memory.usedJSHeapSize as number);
  };
  // Watch every frame of the next 25 s of play (1500 ticks), after 5 s for pools and shaders to settle.
  const playTicks = (): Promise<number> => page.evaluate(() => (window as any).__game.match.playTicks as number);
  const start = await playTicks();
  await page.waitForFunction((t) => (window as any).__game.match.playTicks >= t + 300 || (window as any).__game.match.phase !== 'playing', start);
  const heapBefore = await heap();
  const peak = await page.evaluate((until) => new Promise<{ draws: number; tris: number; frames: number; players: number }>((resolve) => {
    const g = (window as any).__game;
    const out = { draws: 0, tris: 0, frames: 0, players: 0 };
    const look = (): void => {
      out.draws = Math.max(out.draws, g.drawCalls);
      out.tris = Math.max(out.tris, g.triangles);
      out.players = Math.max(out.players, g.roster?.length ?? 0);
      out.frames++;
      if (g.match.playTicks >= until || g.match.phase !== 'playing') resolve(out);
      else requestAnimationFrame(look);
    };
    look();
  }), start + 1800);
  const heapAfter = await heap();
  test.info().annotations.push({ type: 'budgets', description: JSON.stringify({ ...peak, heapBeforeMB: +(heapBefore / 1e6).toFixed(1), heapAfterMB: +(heapAfter / 1e6).toFixed(1) }) });
  console.log('BUDGETS', JSON.stringify({ ...peak, heapBefore, heapAfter }));
  expect(peak.players).toBe(6);
  // Enough frames to have seen the fight; a machine drawing in software manages about one a second here.
  expect(peak.frames).toBeGreaterThan(10);
  expect(peak.draws).toBeLessThan(300);
  expect(peak.tris).toBeLessThan(250_000);
  // No steady growth: after a collection, 25 s of fighting leaves the heap within a fifth of where it was.
  expect(heapAfter).toBeLessThan(heapBefore * 1.2);
  expect(errors).toEqual([]);
});

test('budgets: a cold load reaches the menu in under three seconds', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  // Time since the navigation began, read on the page's own clock.
  const ms = await page.evaluate(() => performance.now());
  test.info().annotations.push({ type: 'cold load', description: `${Math.round(ms)} ms` });
  console.log('COLDLOAD', Math.round(ms));
  expect(ms).toBeLessThan(3000);
});
