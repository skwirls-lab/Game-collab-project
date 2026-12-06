# Playtest checklist

What only people can check. Everything else is covered by automated tests (`npm run verify`).

**Play link:** https://test-hero-shooter.web.app

The first visit after a quiet spell takes a few seconds longer while the server wakes up.

## Controls

The game opens in the arena view: a camera above and behind your hero, looking down at an angle. Add `?view=fp` to the address for the older first-person view.

| Keyboard and mouse | Controller | Action |
|---|---|---|
| W A S D | Left stick (a half tilt walks) | Move. W is always up the screen, D is always right |
| Mouse | Right stick | Aim. Point the cursor (a ring on the ground) where you want to shoot; the hero turns to face it. The stick sets a direction and the hero keeps it |
| Left mouse button | RT | Fire |
| Shift | LT or LB | First ability |
| E | RB | Second ability |
| Q | Y | Ultimate, once the meter is full |
| R | X | Reload |
| H | D-pad up | Change hero (in your spawn room, or while waiting to respawn) |
| Tab | Back / View (hold) | Scoreboard |
| Esc | B or Start | Settings (volume, quality) |
| F3 | none | Network statistics and the lag simulator |

There is no jump in the arena view. Put the cursor on or near an enemy and the aim locks to their chest. Abilities that land on the ground (a leap, a zone, a mine) land under the ring.

In first person (`?view=fp`) the mouse turns the view after a click, Space or A jumps, and settings also has mouse speed, stick look speed, invert look and field of view.

Both work at once: the game follows whichever was touched last and relabels the on-screen hints to match. A controller needs no click to start: pick it up and play. In menus, the D-pad or left stick moves the highlight, A chooses, B goes back, and Start presses the main button (Play, Start, Ready). Controllers use the browser's standard layout (Xbox-style; a PlayStation pad's Cross is A, Circle is B, Square is X, Triangle is Y). In the arena view a controller gets a small pull toward an enemy near the aim direction; first person has no aim assist.

## Solo script (15 minutes, one person)

1. Open the play link. The landing page shows the title and the controls. **Checks D8 (menus).**
2. Press **Practice range**. Pick each of the six heroes in turn (H to change). For each one: fire, use Shift, E and Q, and watch your own hero and its health bar. Each hero should look and sound different. **Checks D4, D5, D8.**
3. Go back and press **Play**. In the lobby, set bots to Medium and press Start. Pick a hero and press Ready. **Checks D6.**
4. Play the whole match. Look for: bots on both teams fighting, using abilities and ultimates, and going for the control point; the point changing colour when captured; respawning after an elimination; a win or lose screen; a new match starting by itself. **Checks D2, D6.**
5. During the match, look at the other characters and the bars over their heads (allies blue, enemies red). They should be people with arms and legs that walk, aim and fall over, not boxes, and you should be able to tell heroes apart by shape. **Checks D8.**
6. Look for the art slots: portraits and icons in hero select, team emblems in the lobby and on the spawn room floors, posters on the long walls. **Checks D12.**
7. Press F3. Set lag to 100 and jitter to 20. Stand behind a wall and check that it fades so you can still see your hero. Run around and shoot bots for a minute. Your own movement should stay smooth, and shots that looked on target should count. Set lag back to 0. **Checks D3.**
8. Still with F3 open, read the frames-per-second figure on the laptop you care about, at 1080p, default quality. It should hold near 60. If it does not, try Low quality in settings and note both numbers. **Checks D9.**

## Group script (20 minutes, two to six people on different networks)

1. One person opens the play link, presses **Play** and reads out the four-letter room code (or copies the page address).
2. Everyone else opens the link and enters the code. Everyone should appear in the same lobby. Try this with at least one person on a phone hotspot or a different house. **Checks D1.**
3. Split into two teams with **Switch team**. Empty seats fill with bots.
4. Play one Control match and one Team Deathmatch (change the mode in the lobby). **Checks D2.**
5. During play, one person closes the tab and reopens the link with the same room code. They should get their seat back.
6. Afterwards, compare notes: did anyone see other players teleport or stutter? Did hits feel fair to both the shooter and the target? **Checks D3.**
7. With the lobby full of six humans, a seventh person tries to join. They should see a clear "room is full" message.

## What to write down

For each numbered step: worked, or what happened instead. Screenshots help. Useful extra notes:

- Which hero felt too strong or too weak, and against whom.
- Anything you could not read at a glance mid-fight (who is on which team, your health, where the point is).
- The frames-per-second figure and the laptop it was measured on.

## Owner-only checks

| Check | Where |
|---|---|
| **D11** A budget alert exists | Google Cloud console → Billing → Budgets & alerts. Create one for the `test-hero-shooter` project if there is none (for example 5 USD a month with alerts at 50%, 90% and 100%) |
| **D11** The month's cost | Google Cloud console → Billing → Reports, filtered to the project, after about 20 hours of play |
| **D10** CI time | GitHub → Actions → the latest `ci` run on the branch: under 10 minutes |

## Shutting it down

When the test is over: Google Cloud console → Cloud Run → delete the service; Firebase console → Hosting → disable the site. Or delete the whole `test-hero-shooter` project, which removes everything and stops all charges.
