import { expect, test } from '@playwright/test';
import { initPhysics, runDeterminismScript, testArena } from '@game/shared';
import { watchErrors } from './helpers';

test('two browsers in one room see each other move', async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  const errors = [...watchErrors(a), ...watchErrors(b)];
  await a.goto('/?mode=free&autoplay=1&name=Ann');
  await a.waitForFunction(() => (window as any).__game?.state === 'joined');
  const room = await a.evaluate(() => (window as any).__game.room as string);
  await b.goto(`/?mode=free&autoplay=1&name=Bob&room=${room}`);
  await b.waitForFunction(() => (window as any).__game?.state === 'joined');

  // Each page sees exactly one remote player, and that player moves.
  for (const [page, other] of [[a, b], [b, a]] as const) {
    await page.waitForFunction(() => (window as any).__game.remotes.length === 1);
    const otherId = await other.evaluate(() => (window as any).__game.playerId as number);
    const first = await page.evaluate(() => (window as any).__game.remotes[0]);
    expect(first.id).toBe(otherId);
    await page.waitForFunction(
      (start) => {
        const r = (window as any).__game.remotes[0];
        return r && Math.hypot(r.pos.x - start.x, r.pos.z - start.z) > 1;
      },
      first.pos,
      { timeout: 20_000 },
    );
  }

  // What A draws for B is close to where B believes it is (they differ by interpolation delay only).
  // Both are read at the same moment: the player is walking, so every tenth of a second between two
  // readings is half a metre of difference that has nothing to do with the netcode.
  const [seenByA, selfB] = await Promise.all([
    a.evaluate(() => (window as any).__game.remotes[0].pos),
    b.evaluate(() => (window as any).__game.pos),
  ]);
  expect(Math.hypot(seenByA.x - selfB.x, seenByA.z - selfB.z)).toBeLessThan(3);
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

test('lag simulator: lag=100 shows about 100 ms of ping and prediction stays accurate', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?mode=free&autoplay=1&debug=1&lag=100');
  await expect(page.getByTestId('net-overlay')).toBeVisible();
  await page.waitForFunction(() => (window as any).__game?.metrics.snapshots > 120);
  await expect.poll(() => page.evaluate(() => (window as any).__game.shownPing), { timeout: 15_000 }).toBeGreaterThan(90);
  // The figure is the best of recent samples, so on a busy machine it takes a moment to settle.
  await expect.poll(() => page.evaluate(() => (window as any).__game.shownPing as number), { timeout: 15_000 }).toBeLessThan(135);
  expect(await page.evaluate(() => (window as any).__game.shownPing as number)).toBeGreaterThan(90);
  const m = await page.evaluate(() => (window as any).__game.metrics);
  expect(m.snaps).toBe(0);
  expect(m.lastError).toBeLessThan(0.1);
  expect(errors).toEqual([]);
});

test('the simulation is bit-identical in the browser and in Node', async ({ page }) => {
  await initPhysics();
  const expected = runDeterminismScript(testArena, 20261203, 3600);
  await page.goto('/?mode=free&autoplay=1');
  await page.waitForFunction(() => (window as any).__game?.frames > 1);
  const actual = await page.evaluate(() => (window as any).__game.determinism(20261203, 3600));
  expect(actual).toBe(expected);
});
