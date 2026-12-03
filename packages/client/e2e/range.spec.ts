import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers';

const HEROES = [
  { id: 'bulwark', name: 'Brakka Stonehull', a1: 'Harbour Gate', a2: 'Dig In', ult: 'Safe Harbour' },
  { id: 'skirmisher', name: 'Pip Quickwater', a1: 'Shortcut', a2: 'Special Delivery', ult: 'Rush Hour' },
  { id: 'mender', name: 'Odalys Wren', a1: 'Flare Up', a2: 'Glass Coat', ult: 'Guiding Light' },
  { id: 'ravager', name: 'Korrin Maul', a1: 'Cannonball', a2: 'Catch Breath', ult: 'Hull Breaker' },
  { id: 'longshot', name: 'Sable Finch', a1: 'Updraft', a2: 'Snag Buoy', ult: 'Horizon Line' },
  { id: 'hexer', name: 'Thistle Marrow', a1: 'Hum', a2: 'Discord', ult: 'Crescendo' },
];

for (const hero of HEROES) {
  test(`practice range: ${hero.name} can be chosen and every ability used`, async ({ page }) => {
    const errors = watchErrors(page);
    // Arrive as a different hero so the choice below is a real change.
    const other = HEROES.find((h) => h.id !== hero.id)!;
    await page.goto(`/?range=1&hero=${other.id}`);
    await page.waitForFunction(() => (window as any).__game?.state === 'joined' && (window as any).__game.self?.alive);
    expect(await page.evaluate(() => (window as any).__game.mapId)).toBe('practice-range');
    expect(await page.evaluate(() => (window as any).__game.self.heroId)).toBe(other.id);

    // Targets and the wounded ally are there; no lobby in the range.
    await expect(page.getByTestId('lobby')).toBeHidden();
    await page.waitForFunction(() => (window as any).__game.remotes.filter((r: any) => r.alive).length === 4);
    const remotes = await page.evaluate(() => (window as any).__game.remotes as { team: number }[]);
    expect(remotes.filter((r) => r.team === 1)).toHaveLength(3);
    expect(await page.evaluate(() => (window as any).__game.packsShown)).toBe(1);

    // Choose the hero at the firing line.
    await page.keyboard.press('KeyH');
    await expect(page.getByTestId('hero-select')).toBeVisible();
    await page.getByTestId(`hero-card-${hero.id}`).click();
    await page.waitForFunction((id) => (window as any).__game.self.heroId === id, hero.id);
    await expect(page.getByTestId('hero-select')).toBeHidden();
    await expect(page.getByTestId('hud-cd1')).toContainText(hero.a1);
    await expect(page.getByTestId('hud-cd2')).toContainText(hero.a2);
    await expect(page.getByTestId('hud-ult')).toContainText(hero.ult);

    // Both abilities: the server accepts them (cooldowns start) and they are shown and heard.
    await page.keyboard.press('ShiftLeft');
    await page.waitForFunction(() => (window as any).__game.self.cd[0] > 0);
    await page.waitForFunction((id) => ((window as any).__game.cues[`ability.${id}.0`] ?? 0) > 0, hero.id);
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => (window as any).__game.self.cd[1] > 0);
    await page.waitForFunction((id) => ((window as any).__game.cues[`ability.${id}.1`] ?? 0) > 0, hero.id);

    // The ultimate charges quickly here; use it when the meter says so.
    await expect(page.getByTestId('hud-ult')).toContainText('READY', { timeout: 30_000 });
    await expect(page.getByTestId('hud-ult')).toHaveClass(/ready/);
    expect(await page.evaluate(() => (window as any).__game.cues['ult.ready'])).toBe(1);
    await page.keyboard.press('KeyQ');
    await page.waitForFunction((id) => ((window as any).__game.cues[`ability.${id}.2`] ?? 0) > 0, hero.id);
    await page.waitForFunction(() => (window as any).__game.self.ult < 100);
    expect(errors).toEqual([]);
  });
}
