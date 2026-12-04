# How three people (and their agents) work on this together

This is the working agreement for a parent and two sons, each directing an AI agent, on one repository. It assumes nobody reads code for a living. The rules exist so that three agents can work at once without breaking each other's work.

## The short version

1. One idea, one issue, one branch, one pull request.
2. Nobody pushes to `main`. Everything arrives by pull request.
3. A pull request merges itself once the `verify` check is green.
4. `main` deploys itself. If `main` is broken, fixing it comes before anything else.

## One-time setup (owner)

These were left off during the proof of concept, which was built in one run on one branch. Turn them on before the three of you start.

### Protect `main`

GitHub → the repository → **Settings → Rules → Rulesets → New branch ruleset**.

- Name: `main`. Enforcement: Active. Target: the default branch.
- Tick **Restrict deletions** and **Block force pushes**.
- Tick **Require a pull request before merging**. Required approvals: `0` (the check is the reviewer; raise it to `1` if you want a person to look at every change).
- Tick **Require status checks to pass**, add the check named `verify`, and tick **Require branches to be up to date before merging**.
- Leave the bypass list empty, so the rules apply to you too.

### Allow auto-merge

**Settings → General → Pull Requests**:

- Tick **Allow auto-merge**.
- Tick **Allow squash merging** and untick the other two merge styles. Every change becomes one commit on `main`, which keeps the history readable and makes a bad change easy to undo.
- Tick **Automatically delete head branches**.

### Give each person access

**Settings → Collaborators** → add each son's GitHub account with the **Write** role. Each person connects their own GitHub account to their own agent. Do not share logins.

### Labels

Create these labels under **Issues → Labels**: `hero`, `map`, `art`, `sound`, `ui`, `bug`, `balance`, `engine`. The `engine` label marks changes to shared machinery (see "Who may change what").

## The loop for one change

1. **Write an issue.** One or two sentences on what you want and how you will know it works. "Add a hero who throws boomerangs. Done when I can pick her in the range and all four of her buttons do something." Add a label.
2. **Hand the issue to your agent.** Ask it to read `CLAUDE.md` and the relevant how-to (`add-a-hero.md`, `add-a-primitive.md`, `add-art.md`), work on a new branch, and open a pull request that says `Closes #<issue number>`.
3. **The agent runs `npm run verify` before opening the pull request.** If it cannot get it green, it says so in the pull request instead of weakening a test.
4. **Turn on auto-merge** on the pull request (the agent can do this, or press **Enable auto-merge → Squash**). It merges the moment the check passes.
5. **Play it.** `main` deploys in about five minutes. Open the play link and try what you asked for. If it is wrong, write a new issue; do not reopen the old branch.

Keep changes small. A pull request that adds one hero merges in an hour. A pull request that adds three heroes and a map collides with everyone else's work for a week.

## Who may change what

Most ideas are data, and data changes rarely collide.

| Kind of change | Where it lives | Collision risk |
|---|---|---|
| A new hero, or tuning one | One file in `packages/shared/src/heroes/` plus one line in `registry.ts` | Low. Two new heroes on the same day both add a line to `registry.ts`; the second pull request needs updating (see below) |
| A hero's look | The `look` block in the hero file; new costume pieces in `packages/client/src/characters/build.ts` | Low |
| Art | A PNG in `assets/art/` | None |
| A map | One file in `packages/shared/src/maps/` | Low |
| Sounds | `packages/client/src/audio/sounds.ts` | Low |
| HUD and menus | `packages/client/src/ui/` | Medium |
| A new ability primitive | `packages/shared/src/sim/` and `heroes/types.ts` | High |
| Netcode, movement, match rules, bots | `packages/shared/src/` and `packages/server/` | High |

For anything in the two "High" rows, label the issue `engine` and tell the other two before starting. Only one `engine` change should be in flight at a time, and it should merge before the next one begins. Everything else can run in parallel freely.

Wire ids are permanent: a hero's position in `registry.ts` and its id string never change once merged. New heroes go at the end.

## When two changes collide

GitHub will say "This branch has conflicts" or "This branch is out-of-date". Tell your agent:

> Update this branch from main, resolve the conflicts keeping both changes, run `npm run verify`, and push.

If the agent cannot keep both changes, the second person's change waits and the two of you decide together. Never ask an agent to force-push over somebody else's branch.

## When `main` is broken

The deployed game is `main`. If the play link is broken:

1. Whoever notices says so to the others.
2. Find the last merged pull request and press **Revert** on it. That opens a pull request that undoes it; merge that.
3. Fix the original idea in a fresh branch, with a test that would have caught the break.

Reverting first and fixing second gets everyone playing again in minutes.

## Rules for the agents

Give each agent these as standing instructions (they are also in `CLAUDE.md`):

- Read `CLAUDE.md` first. Gameplay rules go in `packages/shared` only.
- Balance numbers are data in hero, map and mode files, never numbers inside logic.
- Never weaken, skip or delete a test to get a green check. If a test is wrong, say why in the pull request and fix the test in its own commit.
- New behaviour comes with a test at the lowest level that can prove it.
- No new dependency without saying so in the pull request description.
- One issue per pull request. Do not tidy unrelated files.
- Never commit a key, token or service-account file. Deployment needs none.

## Balance changes

Changing a number is the easiest change to make and the hardest to judge. Before a balance pull request, ask the agent to run `npm run sim:balance -- --matches 200` on `main` and on the branch (about three minutes each), and paste both tables into the pull request. Differences under about 8 points between two runs are noise. Change one hero at a time.

## Costs and deployment

- Every merge to `main` deploys the server to Cloud Run and the site to Firebase Hosting. A commit message containing `[deploy]` on any branch also deploys, so use that only on purpose.
- The server scales to zero when nobody is playing. A budget alert on the Google Cloud project is the safety net: create one if you have not (Billing → Budgets & alerts), and check it is still there every few months.
- To take the game offline: Google Cloud console → Cloud Run → the service → **Delete**, and Firebase console → Hosting → **Disable**.

## A sensible first week

- Day 1: each person changes one number on one hero through the full loop (issue, branch, pull request, auto-merge, play). The point is to learn the loop.
- Day 2 to 3: each person designs one hero from existing ability primitives using `add-a-hero.md`.
- Day 4 onward: replace placeholder art with your own drawings using `add-art.md`, one slot at a time.
- Save the first `engine` change (a new ability primitive, a second map) for when the loop feels routine.
