/**
 * Plays batches of bot matches and prints balance statistics. Run with `npm run sim:balance`.
 * Options: `--matches 20` `--mode control|tdm|both` `--level 1` `--seed 1` `--short` `--swap alternate|yes|no`.
 */
import { HEROES, NO_WINNER, DRAW, TICK_RATE, initPhysics, isTestHero, simulateBotMatch, type BotMatchResult, type ModeId } from '@game/shared';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};

const main = async (): Promise<void> => {
  await initPhysics();
  const matches = Number(arg('matches', '20'));
  const level = Number(arg('level', '1'));
  const seed0 = Number(arg('seed', '1'));
  const short = process.argv.includes('--short');
  // Players act in id order; alternating which team has the even ids keeps that out of the statistics.
  const swap = arg('swap', 'alternate');
  const modeArg = arg('mode', 'both');
  const modes: ModeId[] = modeArg === 'both' ? ['control', 'tdm'] : [modeArg as ModeId];
  const playable = HEROES.filter((h) => !isTestHero(h));
  let bad = 0;

  for (const mode of modes) {
    const results: BotMatchResult[] = [];
    const t0 = performance.now();
    for (let m = 0; m < matches; m++) {
      // Rotate which heroes play so that every hero meets every other.
      const pick = (off: number): string[] => [0, 1, 2].map((k) => {
        const role = (['tank', 'damage', 'support'] as const)[k]!;
        const pool = playable.filter((h) => h.role === role);
        return (pool[(m + off) % Math.max(1, pool.length)] ?? playable[k]!).id;
      });
      results.push(simulateBotMatch({ mode, seed: seed0 + m, levels: [level, level], teams: [pick(0), pick(m >> 1)], short, swapSeats: swap === 'yes' || (swap === 'alternate' && m % 2 === 1) }));
    }
    const ms = performance.now() - t0;
    const done = results.filter((r) => r.finished && r.winner !== NO_WINNER);
    const wins = [0, 1].map((t) => results.filter((r) => r.winner === t).length);
    const draws = results.filter((r) => r.winner === DRAW).length;
    const stuck = results.reduce((n, r) => n + r.stuck.length, 0);
    const mins = results.map((r) => r.playTicks / TICK_RATE / 60);
    bad += results.length - done.length + stuck;
    console.log(`\n${mode}: ${done.length}/${results.length} finished, team wins ${wins[0]}-${wins[1]}, draws ${draws}, length ${Math.min(...mins).toFixed(1)}-${Math.max(...mins).toFixed(1)} min (mean ${(mins.reduce((a, b) => a + b, 0) / mins.length).toFixed(1)}), stuck spells ${stuck}, ${(ms / 1000).toFixed(1)} s to run`);
    // West against east with the same heroes should be a coin toss; say so when it is not.
    const decidedGames = wins[0]! + wins[1]!;
    const z = decidedGames > 0 ? (wins[0]! - wins[1]!) / Math.sqrt(decidedGames) : 0;
    console.log(`  side check: west ${wins[0]} - east ${wins[1]} (${Math.abs(z).toFixed(1)} standard deviations from even${Math.abs(z) > 3 ? ' - LOOK INTO THIS' : ''})`);
    console.log('  hero          played  win%   kills  deaths  damage/min  healing/min  ability uses (1, 2, ult) per match');
    for (const h of playable) {
      const rows = results.flatMap((r) => r.players.filter((p) => p.hero === h.id).map((p) => ({ p, r })));
      if (rows.length === 0) continue;
      const n = rows.length;
      const sum = (f: (x: (typeof rows)[number]) => number): number => rows.reduce((a, x) => a + f(x), 0);
      // Mirror matches (the hero on both sides) say nothing about win rate.
      const decided = rows.filter(({ p, r }) => r.winner <= 1 && !r.players.some((o) => o.team !== p.team && o.hero === p.hero));
      const winPct = decided.length > 0 ? `${((decided.filter(({ p, r }) => r.winner === p.team).length / decided.length) * 100).toFixed(0)}%` : 'n/a';
      const minutes = sum(({ r }) => r.playTicks / TICK_RATE / 60);
      console.log(
        `  ${h.id.padEnd(12)}  ${String(n).padStart(6)}  ${winPct.padStart(4)}  ${(sum(({ p }) => p.kills) / n).toFixed(1).padStart(6)}  ${(sum(({ p }) => p.deaths) / n).toFixed(1).padStart(6)}  ${(sum(({ p }) => p.damage) / minutes).toFixed(0).padStart(10)}  ${(sum(({ p }) => p.healing) / minutes).toFixed(0).padStart(11)}` +
          `  ${[0, 1, 2].map((s) => (sum(({ p }) => p.abilityUses[s]!) / n).toFixed(1)).join(', ')}`,
      );
    }
    for (const r of results) for (const s of r.stuck.slice(0, 3)) console.log(`  stuck: seed ${r.seed} ${s.hero} #${s.id} at (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}) tick ${s.tick} ${s.intent} target ${s.target}`);
  }
  if (bad > 0) {
    console.log(`\n${bad} problem(s): unfinished matches or stuck bots.`);
    process.exitCode = 1;
  }
};

main();
