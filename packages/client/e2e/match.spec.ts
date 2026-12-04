import { expect, test, type Page } from '@playwright/test';
import { watchErrors } from './helpers';

const game = <T>(page: Page, expr: string): Promise<T> => page.evaluate(`window.__game.${expr}`) as Promise<T>;

test('lobby, hero select, countdown and the match HUD', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?mode=control&name=Ann');
  await page.waitForFunction(() => (window as any).__game?.state === 'joined');

  // Lobby: the room code, our name on a team, and the options.
  await expect(page.getByTestId('lobby')).toBeVisible();
  await expect(page.getByTestId('lobby-code')).toHaveText(/^Room [A-Z]{4}$/);
  await expect(page.getByTestId('lobby-team-0')).toContainText('Tidewardens');
  await expect(page.getByTestId('lobby-team-0')).toContainText('Ann (you)');
  await page.getByTestId('switch-team').click();
  await expect(page.getByTestId('lobby-team-1')).toContainText('Ann (you)');
  await page.getByTestId('switch-team').click();
  await expect(page.getByTestId('lobby-team-0')).toContainText('Ann (you)');
  await expect(page.getByTestId('mode-button')).toHaveText('Mode: Control');
  await page.getByTestId('mode-button').click();
  await expect(page.getByTestId('mode-button')).toHaveText('Mode: Team Deathmatch');
  await page.getByTestId('mode-button').click();
  await expect(page.getByTestId('mode-button')).toHaveText('Mode: Control');
  await page.getByTestId('bots-button').click();
  await expect(page.getByTestId('bots-button')).toHaveText('Bots: Hard');
  await page.getByTestId('length-button').click();
  await expect(page.getByTestId('length-button')).toHaveText('Length: Short');
  expect(await game(page, 'mapId')).toBe('beacon-yard');

  // Hero select: three heroes by their names from the fiction; pick one, change it, ready up.
  await page.getByTestId('start-button').click();
  await expect(page.getByTestId('hero-select')).toBeVisible();
  await expect(page.getByTestId('lobby')).toBeHidden();
  await expect(page.getByTestId('hero-timer')).toHaveText(/^0:(1\d|20)$/);
  await expect(page.getByTestId('hero-card-bulwark')).toContainText('Brakka Stonehull');
  await expect(page.getByTestId('hero-card-skirmisher')).toContainText('Pip Quickwater');
  await expect(page.getByTestId('hero-card-mender')).toContainText('Odalys Wren');
  await expect(page.getByTestId('hero-card-mender')).toContainText('Flare Up');
  await page.getByTestId('hero-card-bulwark').click();
  await expect(page.getByTestId('hero-card-bulwark')).toHaveClass(/picked/);
  await page.getByTestId('hero-card-mender').click();
  await expect(page.getByTestId('hero-card-mender')).toHaveClass(/picked/);
  await expect(page.getByTestId('hero-card-bulwark')).not.toHaveClass(/picked/);
  await page.getByTestId('ready-button').click();

  // Countdown, then play: bots have filled the room and we are the hero we chose.
  await expect(page.getByTestId('countdown')).toBeVisible();
  await expect(page.getByTestId('hero-select')).toBeHidden();
  await page.waitForFunction(() => (window as any).__game.match?.phase === 'playing', undefined, { timeout: 15_000 });
  expect(await game(page, 'self.heroId')).toBe('mender');
  const roster = await game<{ bot: boolean; team: number }[]>(page, 'roster');
  expect(roster).toHaveLength(6);
  expect(roster.filter((e) => e.bot)).toHaveLength(5);
  expect(await game<string[]>(page, 'announced')).toContain('GO!');
  // Each sound cue plays once per event: one tick per countdown number, one "go", and the menu clicks.
  const cues = await game<Record<string, number>>(page, 'cues');
  expect(cues['countdown.go']).toBe(1);
  expect(cues['countdown.tick']).toBeGreaterThanOrEqual(1);
  expect(cues['countdown.tick']).toBeLessThanOrEqual(5);
  expect(cues['ui.click']).toBeGreaterThan(0);
  expect(cues['ui.ready']).toBeGreaterThan(0);

  // The HUD: health, ammo, objective, timer, ability timers and the ultimate meter.
  await expect(page.getByTestId('hud-health')).toContainText('/ 200');
  await expect(page.getByTestId('hud-ammo')).toBeVisible();
  await expect(page.getByTestId('objective')).toBeVisible();
  await expect(page.getByTestId('score-0')).toHaveText(/^\d+%$/);
  await expect(page.getByTestId('point-state')).toBeVisible();
  await expect(page.getByTestId('match-timer')).toHaveText(/^[67]:\d\d$/);
  await expect(page.getByTestId('hud-cd1')).toContainText('Flare Up');
  await expect(page.getByTestId('hud-cd1')).toContainText('READY');
  await expect(page.getByTestId('hud-cd2')).toContainText('Glass Coat');
  await expect(page.getByTestId('hud-ult')).toHaveText(/Guiding Light\s+\d+%/);

  // Using an ability starts its timer on the HUD.
  await page.keyboard.press('ShiftLeft');
  await expect(page.getByTestId('hud-cd1')).toHaveText(/Flare Up\s+\d+\.\d/);

  // The scoreboard shows while Tab is held.
  await expect(page.getByTestId('scoreboard')).toBeHidden();
  await page.keyboard.down('Tab');
  await expect(page.getByTestId('scoreboard')).toBeVisible();
  await expect(page.getByTestId('scoreboard')).toContainText('Ann');
  await expect(page.getByTestId('scoreboard')).toContainText('(bot)');
  await expect(page.getByTestId('scoreboard')).toContainText('Odalys Wren');
  await page.keyboard.up('Tab');
  await expect(page.getByTestId('scoreboard')).toBeHidden();

  // In the spawn room the hero panel opens with H; out of heroes to take on a full team, it still shows who has what.
  expect(await game(page, 'self.inSpawn')).toBe(true);
  await page.keyboard.press('KeyH');
  await expect(page.getByTestId('hero-select')).toBeVisible();
  await expect(page.getByTestId('hero-card-bulwark')).toBeDisabled();
  await page.keyboard.press('KeyH');
  await expect(page.getByTestId('hero-select')).toBeHidden();

  // The bots go for the point: the objective bar follows the match.
  await page.waitForFunction(() => (window as any).__game.match.owner >= 0, undefined, { timeout: 60_000 });
  await expect(page.getByTestId('objective')).toHaveAttribute('data-owner', /^[01]$/);
  const [announced, heard] = await page.evaluate(() => [(window as any).__game.announced as string[], (window as any).__game.cues as Record<string, number>]);
  const captures = announced.filter((l) => l.includes('took the point')).length;
  expect(captures).toBeGreaterThan(0);
  expect((heard['point.captured'] ?? 0) + (heard['point.lost'] ?? 0)).toBe(captures);
  expect(errors).toEqual([]);
});

test('a short deathmatch played by bots reaches the results screen and a rematch', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await page.goto('/?mode=tdm&short=1&autoplay=bot&name=Auto');
  await page.waitForFunction(() => (window as any).__game?.match?.phase === 'playing', undefined, { timeout: 30_000 });
  expect(await game(page, 'match.short')).toBe(true);
  await expect(page.getByTestId('objective')).toHaveAttribute('data-mode', 'tdm');
  await expect(page.getByTestId('point-state')).toBeHidden();

  // The autoplay page fights: it moves, shoots, and eliminations reach the feed and the score.
  await page.waitForFunction(() => (window as any).__game.self?.shotSeq > 0, undefined, { timeout: 60_000 });
  await page.waitForFunction(() => (window as any).__game.feed.length > 0, undefined, { timeout: 90_000 });
  await expect(page.getByTestId('kill-feed')).not.toHaveText('');

  await page.waitForFunction(() => (window as any).__game.match.phase === 'results', undefined, { timeout: 200_000 });
  const match = await game<{ score: number[]; winner: number }>(page, 'match');
  expect(Math.max(...match.score)).toBeGreaterThanOrEqual(6);
  expect([0, 1]).toContain(match.winner);
  const myTeam = await game<number>(page, 'self.team');
  await expect(page.getByTestId('result-title')).toHaveText(match.winner === myTeam ? 'VICTORY' : 'DEFEAT');
  await expect(page.getByTestId('results')).toContainText('Next match in');
  const endCues = await game<Record<string, number>>(page, 'cues');
  expect([endCues.victory ?? 0, endCues.defeat ?? 0]).toEqual(match.winner === myTeam ? [1, 0] : [0, 1]);
  await expect(page.getByTestId('results')).toHaveAttribute('data-outcome', match.winner === myTeam ? 'victory' : 'defeat');
  await expect(page.getByTestId('scoreboard')).toBeVisible();
  // The roster arrives on change and once a second, so the last elimination may be a moment behind the results.
  const total = (key: 'kills' | 'damage') => async (): Promise<number> =>
    (await game<{ kills: number; damage: number }[]>(page, 'roster')).reduce((n, e) => n + e[key], 0);
  await expect.poll(total('kills')).toBeGreaterThanOrEqual(6);
  await expect.poll(total('damage')).toBeGreaterThan(1000);

  // After the results the room returns to hero select, and the autoplay page readies up again.
  await page.waitForFunction(() => (window as any).__game.match.phase === 'countdown', undefined, { timeout: 30_000 });
  await expect(page.getByTestId('results')).toBeHidden();
  expect(errors).toEqual([]);
});
