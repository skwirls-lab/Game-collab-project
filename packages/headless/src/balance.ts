/**
 * Plays batches of bot matches and prints balance statistics. Run with `npm run sim:balance`.
 *
 * Designs (`--design`):
 * - `mixed` (default): every team is one seeded random hero per role. Matches come in pairs with
 *   the same two teams on opposite sides of the map, so the side of the map cancels out. A hero's
 *   win rate is counted over the matches in which only one team has it.
 * - `split`: every match fields all the heroes of a two-hero role once (one team's pick is random,
 *   the other team takes the role-mate), so every match counts for every hero.
 * - `swap`: for each pair of heroes that share a role, hero X plays against hero Y with the other
 *   two roles the same on both sides (seeded random, sides alternated). `--matches` is per pair;
 *   `--role tank|damage|support` plays one role's pairs only.
 * - `trios`: fixed teams given with `--a bulwark,skirmisher,mender --b ravager,longshot,hexer`.
 *
 * Other options: `--matches 200` `--mode control|tdm|both` `--level 1` `--seed 1` `--short`
 * `--workers 4` (processes; results do not depend on it).
 *
 * Every figure is seeded and repeatable. Win rates come with a 95% Wilson interval.
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DRAW, HEROES, PLAYABLE_HEROES, Prng, TICK_RATE, hashCombine, initPhysics, simulateBotMatch, type BotMatchResult, type ModeId, type Role } from '@game/shared';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};

interface Job {
  mode: ModeId;
  seed: number;
  teams: [string[], string[]];
  swapSeats: boolean;
  level: number;
  short: boolean;
  /** Swap design: the pair this match measures. */
  pair?: [string, string];
}

interface Played extends Job {
  r: BotMatchResult;
  /** Seconds of play before each player's first ultimate was ready (-1: never). */
  firstUlt: number[];
}

const ROLES: readonly Role[] = ['tank', 'damage', 'support'];
const pools = ROLES.map((role) => PLAYABLE_HEROES.filter((h) => h.role === role).map((h) => h.id));

const play = (job: Job): Played => {
  const firstUlt: number[] = [];
  const r = simulateBotMatch({
    mode: job.mode, seed: job.seed, levels: [job.level, job.level], teams: job.teams, short: job.short, swapSeats: job.swapSeats,
    onTick: (w) => {
      if (w.match.phase !== 'playing') return;
      for (const p of w.players) {
        firstUlt[p.id] ??= -1;
        if (firstUlt[p.id]! < 0 && p.ult >= HEROES[p.hero]!.ultimate.chargeCost) firstUlt[p.id] = w.match.playTicks / TICK_RATE;
      }
    },
  });
  return { ...job, r, firstUlt };
};

/** 95% Wilson score interval for a proportion. */
export const wilson = (wins: number, n: number): [number, number] => {
  if (n === 0) return [0, 1];
  const z = 1.96, p = wins / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};

const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
const rate = (wins: number, n: number): string => {
  if (n === 0) return 'n/a';
  const [lo, hi] = wilson(wins, n);
  return `${pct(wins / n).padStart(4)} [${pct(lo)}-${pct(hi)}] n=${n}`;
};
const median = (xs: number[]): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

const makeJobs = (design: string, mode: ModeId, matches: number, seed0: number, level: number, short: boolean): Job[] => {
  const jobs: Job[] = [];
  const base = { mode, level, short };
  if (design === 'swap') {
    const only = arg('role', '');
    for (let k = 0; k < ROLES.length; k++) {
      if (only && ROLES[k] !== only) continue;
      const pool = pools[k]!;
      for (let i = 0; i < pool.length; i++) {
        for (let j = i + 1; j < pool.length; j++) {
          const rng = new Prng(hashCombine(seed0, 7001, k, i, j));
          let rest: string[] = [];
          for (let m = 0; m < matches; m++) {
            // The other two roles are the same on both sides; a fresh draw every second match.
            if (m % 2 === 0) rest = pools.map((p) => rng.pick(p));
            const x = rest.slice(), y = rest.slice();
            x[k] = pool[i]!;
            y[k] = pool[j]!;
            // Seats (who acts first in a tick) change every second pair, so each side has both.
            jobs.push({ ...base, seed: hashCombine(seed0, 7002, k * 100 + i * 10 + j, m), teams: m % 2 === 0 ? [x, y] : [y, x], swapSeats: (m >> 1) % 2 === 1, pair: [pool[i]!, pool[j]!] });
          }
        }
      }
    }
    return jobs;
  }
  if (design === 'trios') {
    const a = arg('a', pools.map((p) => p[0]!).join(',')).split(','), b = arg('b', pools.map((p) => p[p.length - 1]!).join(',')).split(',');
    for (let m = 0; m < matches; m++) jobs.push({ ...base, seed: hashCombine(seed0, 7003, m), teams: m % 2 === 0 ? [a, b] : [b, a], swapSeats: (m >> 1) % 2 === 1 });
    return jobs;
  }
  const rng = new Prng(hashCombine(seed0, 7004));
  for (let m = 0; m < matches; m++) {
    if (m % 2 === 1) {
      // The same two teams from the other sides of the map.
      const prev = jobs[m - 1]!;
      jobs.push({ ...base, seed: hashCombine(seed0, 7005, m), teams: [prev.teams[1], prev.teams[0]], swapSeats: prev.swapSeats });
      continue;
    }
    const a = pools.map((p) => rng.pick(p));
    const b = pools.map((p, k) => (design === 'split' && p.length === 2 ? p.find((id) => id !== a[k])! : rng.pick(p)));
    jobs.push({ ...base, seed: hashCombine(seed0, 7005, m), teams: [a, b], swapSeats: (m >> 1) % 2 === 1 });
  }
  return jobs;
};

/** Run the jobs on several processes. The order of results is the order of the jobs. */
const runAll = async (jobs: Job[], workers: number): Promise<Played[]> => {
  if (workers <= 1) return jobs.map(play);
  const out: Played[] = new Array<Played>(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, jobs.length) }, () =>
      new Promise<void>((resolve, reject) => {
        const child = fork(fileURLToPath(import.meta.url), ['--worker'], { execArgv: process.execArgv });
        const give = (): void => {
          if (next >= jobs.length) {
            child.send({ done: true });
            return;
          }
          const index = next++;
          child.send({ index, job: jobs[index] });
        };
        child.on('message', (msg: { ready?: boolean; index?: number; played?: Played }) => {
          if (msg.index !== undefined && msg.played) out[msg.index] = msg.played;
          give();
        });
        child.on('error', reject);
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
      }),
    ),
  );
  return out;
};

const worker = async (): Promise<void> => {
  await initPhysics();
  process.on('message', (msg: { done?: boolean; index?: number; job?: Job }) => {
    if (msg.done) process.exit(0);
    if (msg.index !== undefined && msg.job) process.send!({ index: msg.index, played: play(msg.job) });
  });
  process.send!({ ready: true });
};

const report = (design: string, mode: ModeId, games: Played[], seconds: number): number => {
  const results = games.map((g) => g.r);
  const unfinished = results.filter((r) => !r.finished).length;
  const wins = [0, 1].map((t) => results.filter((r) => r.winner === t).length);
  const draws = results.filter((r) => r.winner === DRAW).length;
  const stuck = results.reduce((n, r) => n + r.stuck.length, 0);
  const mins = results.map((r) => r.playTicks / TICK_RATE / 60);
  const mean = mins.reduce((a, b) => a + b, 0) / mins.length;
  const notes: string[] = [];

  console.log(`\n${mode} (${design}): ${results.length - unfinished}/${results.length} finished, draws ${draws}, length ${Math.min(...mins).toFixed(1)}-${Math.max(...mins).toFixed(1)} min (mean ${mean.toFixed(1)}, median ${median(mins).toFixed(1)}), stuck spells ${stuck}, ${seconds.toFixed(0)} s to run`);
  const decidedGames = wins[0]! + wins[1]!;
  const [sLo, sHi] = wilson(wins[0]!, decidedGames);
  console.log(`  side check: west ${wins[0]} - east ${wins[1]}: west wins ${rate(wins[0]!, decidedGames)}${sLo > 0.55 || sHi < 0.45 ? '  <-- side advantage beyond 55%' : ''}`);
  if (sLo > 0.55 || sHi < 0.45) notes.push('side advantage beyond 55%');
  if (mode === 'control' && (mean < 3 || mean > 7) && !games[0]?.short) notes.push(`mean Control match length ${mean.toFixed(1)} min is outside 3-7`);

  if (design === 'swap') {
    console.log('  swap matrix: X replaces its role-mate Y, the other two roles the same on both sides');
    const pairs = new Map<string, Played[]>();
    for (const g of games) pairs.set(g.pair!.join(' vs '), [...(pairs.get(g.pair!.join(' vs ')) ?? []), g]);
    for (const [name, list] of pairs) {
      const x = list[0]!.pair![0];
      const decided = list.filter((g) => g.r.winner <= 1);
      const won = decided.filter((g) => g.teams[g.r.winner]!.includes(x)).length;
      const [lo, hi] = wilson(won, decided.length);
      console.log(`    ${name.padEnd(24)} ${x} wins ${rate(won, decided.length)}${hi < 0.4 || lo > 0.6 ? '  <-- outside 40-60%' : lo < 0.4 || hi > 0.6 ? '  (interval reaches outside 40-60%)' : ''}`);
    }
  }

  console.log('  hero        played  win rate [95% interval]    kills  deaths  dmg/min  heal/min  uses/match (1, 2, ult)  first ult (median s)');
  for (const h of PLAYABLE_HEROES) {
    const rows = games.flatMap((g) => g.r.players.filter((p) => p.hero === h.id).map((p) => ({ p, r: g.r, first: g.firstUlt[p.id] ?? -1 })));
    if (rows.length === 0) continue;
    const n = rows.length;
    const sum = (f: (x: (typeof rows)[number]) => number): number => rows.reduce((a, x) => a + f(x), 0);
    // A match with the hero on both sides says nothing about it.
    const decided = rows.filter(({ p, r }) => r.winner <= 1 && !r.players.some((o) => o.team !== p.team && o.hero === p.hero));
    const won = decided.filter(({ p, r }) => r.winner === p.team).length;
    const [lo, hi] = wilson(won, decided.length);
    const minutes = sum(({ r }) => r.playTicks / TICK_RATE / 60);
    const firsts = rows.filter((x) => x.first >= 0).map((x) => x.first);
    const uses = [0, 1, 2].map((s) => sum(({ p }) => p.abilityUses[s]!) / n);
    console.log(
      `  ${h.id.padEnd(10)}  ${String(n).padStart(6)}  ${rate(won, decided.length).padEnd(24)}  ${(sum(({ p }) => p.kills) / n).toFixed(1).padStart(6)}  ${(sum(({ p }) => p.deaths) / n).toFixed(1).padStart(6)}  ${(sum(({ p }) => p.damage) / minutes).toFixed(0).padStart(7)}  ${(sum(({ p }) => p.healing) / minutes).toFixed(0).padStart(8)}` +
        `  ${uses.map((u) => u.toFixed(1)).join(', ').padEnd(22)}  ${firsts.length > 0 ? median(firsts).toFixed(0) : 'never'} (${firsts.length}/${n} matches)`,
    );
    if (decided.length > 0 && (hi < 0.4 || lo > 0.6)) notes.push(`${h.id} win rate ${pct(won / decided.length)} is outside 40-60%`);
    else if (decided.length > 0 && (won / decided.length < 0.4 || won / decided.length > 0.6)) notes.push(`${h.id} win rate ${pct(won / decided.length)} is outside 40-60% (the interval reaches inside)`);
    if (uses.some((u) => u < 0.5)) notes.push(`${h.id} hardly uses an ability (${uses.map((u) => u.toFixed(1)).join(', ')} per match)`);
    if (!games[0]?.short && (uses[2]! < 2 || uses[2]! > 5)) notes.push(`${h.id} ultimate used ${uses[2]!.toFixed(1)} times a match (target 2-5)`);
    const first = median(firsts);
    if (!games[0]?.short && firsts.length > 0 && (first < 90 || first > 120)) notes.push(`${h.id} first ultimate ready at ${first.toFixed(0)} s (target 90-120)`);
  }
  for (const r of results) for (const s of r.stuck.slice(0, 3)) console.log(`  stuck: seed ${r.seed} ${s.hero} #${s.id} at (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}) tick ${s.tick} ${s.intent} target ${s.target}`);
  if (notes.length > 0) console.log(`  targets missed:\n${notes.map((s) => `    - ${s}`).join('\n')}`);
  return unfinished + stuck;
};

const main = async (): Promise<void> => {
  await initPhysics();
  const design = arg('design', 'mixed');
  if (!['mixed', 'split', 'swap', 'trios'].includes(design)) throw new Error(`unknown design ${design}`);
  const matches = Number(arg('matches', '200'));
  const level = Number(arg('level', '1'));
  const seed0 = Number(arg('seed', '1'));
  const short = process.argv.includes('--short');
  const workers = Number(arg('workers', String(Math.min(4, availableParallelism()))));
  const modeArg = arg('mode', 'both');
  const modes: ModeId[] = modeArg === 'both' ? ['control', 'tdm'] : [modeArg as ModeId];
  let bad = 0;
  for (const mode of modes) {
    const jobs = makeJobs(design, mode, matches, seed0, level, short);
    const t0 = performance.now();
    const games = await runAll(jobs, workers);
    bad += report(design, mode, games, (performance.now() - t0) / 1000);
  }
  if (bad > 0) {
    console.log(`\n${bad} problem(s): unfinished matches or stuck bots.`);
    process.exitCode = 1;
  }
};

if (process.argv.includes('--worker')) void worker();
else void main();
