import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers';

test('a scripted duel: shots, hit feedback, an elimination in the feed, and a respawn', async ({ browser }) => {
  const a = await browser.newPage();
  const b = await browser.newPage();
  const errors = [...watchErrors(a), ...watchErrors(b)];
  await a.goto('/?mode=free&autoplay=duel&name=Ann');
  await a.waitForFunction(() => (window as any).__game?.state === 'joined');
  const room = await a.evaluate(() => (window as any).__game.room as string);
  await b.goto(`/?mode=free&autoplay=duel&name=Bob&room=${room}`);
  await b.waitForFunction(() => (window as any).__game?.state === 'joined');

  // The functional HUD is up and shows full health.
  await expect(a.getByTestId('hud-health')).toContainText('200');
  await expect(a.getByTestId('hud-ammo')).toBeVisible();

  // Both fire (predicted tracers), and each sees the other's shots.
  for (const page of [a, b]) {
    await page.waitForFunction(() => (window as any).__game.self?.shotSeq > 3, undefined, { timeout: 30_000 });
    await page.waitForFunction(() => (window as any).__game.counts.tracers > (window as any).__game.self.shotSeq, undefined, { timeout: 30_000 });
  }

  // Somebody is eliminated; both feeds say so with the same line.
  await a.waitForFunction(() => (window as any).__game.feed.length > 0, undefined, { timeout: 60_000 });
  await b.waitForFunction(() => (window as any).__game.feed.length > 0, undefined, { timeout: 10_000 });
  const feedA = await a.evaluate(() => (window as any).__game.feed[0] as string);
  const feedB = await b.evaluate(() => (window as any).__game.feed[0] as string);
  expect(feedA).toMatch(/^(Ann ▸ Bob|Bob ▸ Ann)$/);
  expect(feedB).toBe(feedA);
  await expect(a.getByTestId('kill-feed')).toContainText('▸');

  // The winner got hit markers and a kill; the loser took hits, died and comes back.
  const ca = await a.evaluate(() => (window as any).__game.counts);
  const cb = await b.evaluate(() => (window as any).__game.counts);
  const [winner, loser, loserPage] = ca.kills > 0 ? [ca, cb, b] : [cb, ca, a];
  expect(winner.kills).toBeGreaterThan(0);
  expect(winner.hitsDealt).toBeGreaterThan(0);
  expect(loser.hitsTaken).toBeGreaterThan(0);
  await loserPage.waitForFunction(() => (window as any).__game.counts.deaths > 0);
  // Being hit drew an arc toward the attacker.
  expect(await loserPage.evaluate(() => (window as any).__game.arcsSeen)).toBeGreaterThan(0);
  await loserPage.waitForFunction(() => (window as any).__game.counts.respawns > 0 && (window as any).__game.self.alive && (window as any).__game.self.health === 200, undefined, { timeout: 20_000 });

  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

test('every primitive has a visual and a sound cue, and fires without errors', async ({ browser }) => {
  // The fixture hero uses one primitive of every kind. A second player stands by as an observer.
  const a = await browser.newPage();
  const b = await browser.newPage();
  const errors = [...watchErrors(a), ...watchErrors(b)];
  await a.goto('/?mode=free&autoplay=kit&hero=sampler');
  await a.waitForFunction(() => (window as any).__game?.state === 'joined');
  const room = await a.evaluate(() => (window as any).__game.room as string);
  await b.goto(`/?mode=free&room=${room}`);
  await b.waitForFunction(() => (window as any).__game?.state === 'joined');

  const kinds = ['hitscan', 'projectile', 'melee', 'beam', 'dash', 'leap', 'barrier', 'zone', 'mine', 'selfBuff', 'allyBuff', 'areaBuff'];
  for (const page of [a, b]) {
    await page.waitForFunction(
      (want) => {
        const g = (window as any).__game;
        return want.every((k: string) => (g.presented[k] ?? 0) > 0 && (g.cues[`primitive.${k}`] ?? 0) > 0);
      },
      kinds,
      { timeout: 45_000 },
    );
  }
  // Both saw ability-made objects appear in the world.
  await a.waitForFunction(() => (window as any).__game.counts.effects > 5);
  await b.waitForFunction(() => (window as any).__game.counts.effects > 5);
  const seen = new Set<string>();
  await expect
    .poll(async () => {
      for (const k of (await b.evaluate(() => (window as any).__game.entityKinds)) as string[]) seen.add(k);
      return ['projectile', 'wall', 'zone', 'mine'].every((k) => seen.has(k));
    }, { timeout: 30_000, intervals: [50] })
    .toBe(true);
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});
