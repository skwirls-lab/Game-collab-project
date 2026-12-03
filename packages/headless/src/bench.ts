/**
 * Prints netcode measurements from the virtual-time harness: prediction error, input timing and
 * bandwidth under a range of network conditions. Run with `npm run bench`.
 */
import { Cmd, MATCH_RULES, beaconYard, createBot, createEnv, initPhysics, testArena } from '@game/shared';
import { Harness, mean, percentile, wanderInput } from './harness';

const main = async (): Promise<void> => {
  await initPhysics();
  const env = createEnv(testArena);
  const cases = [
    { rttMs: 0 },
    { rttMs: 100 },
    { rttMs: 200 },
    { rttMs: 100, jitterMs: 60 },
    { rttMs: 100, loss: 0.05 },
    { rttMs: 100, loss: 0.02, ordered: true },
  ];
  console.log('Prediction (one client, 60 s after warm-up)');
  for (const lag of cases) {
    const h = new Harness(testArena, env);
    const c = h.addClient({ lag, input: wanderInput(3) });
    h.run(3000);
    c.net.metrics.errors.length = 0;
    const bytesIn = c.net.metrics.bytesIn;
    const bytesOut = c.net.metrics.bytesOut;
    h.run(60_000);
    const e = c.net.metrics.errors;
    console.log(
      `  ${JSON.stringify(lag).padEnd(44)} err mean ${(mean(e) * 100).toFixed(3)} cm  p99 ${(percentile(e, 99) * 100).toFixed(3)} cm  max ${(Math.max(...e) * 100).toFixed(2)} cm` +
        `  snaps ${c.net.metrics.snaps}  missing ${c.conn!.stats.missing}  late ${c.conn!.stats.late}  margin ${c.net.metrics.inputMargin}` +
        `  down ${((c.net.metrics.bytesIn - bytesIn) / 60 / 1000).toFixed(2)} kB/s  up ${((c.net.metrics.bytesOut - bytesOut) / 60 / 1000).toFixed(2)} kB/s`,
    );
  }

  console.log('Server tick (6 clients, 30 s)');
  const h = new Harness(testArena, env);
  for (let i = 0; i < 6; i++) h.addClient({ lag: { rttMs: 60 }, input: wanderInput(100 + i) });
  h.run(2000);
  const times: number[] = [];
  const step = h.room.step.bind(h.room);
  h.room.step = () => {
    const t0 = performance.now();
    step();
    times.push(performance.now() - t0);
  };
  const before = h.clients.map((c) => c.net.metrics.bytesIn);
  h.run(30_000);
  console.log(`  mean ${mean(times).toFixed(3)} ms  p99 ${percentile(times, 99).toFixed(3)} ms  max ${Math.max(...times).toFixed(3)} ms`);
  const down = h.clients.map((c, i) => (c.net.metrics.bytesIn - before[i]!) / 30 / 1000);
  console.log(`  bandwidth per client: down ${mean(down).toFixed(2)} kB/s`);

  // The budget case: a full 3v3 Control match on Beacon Yard, two clients and four bots, all fighting.
  console.log('Full 3v3 match (2 clients + 4 bots, Control, 60 s of play)');
  const yard = createEnv(beaconYard);
  const m = new Harness(beaconYard, yard, { mode: 'control' });
  const players = [m.addClient({ name: 'A', lag: { rttMs: 60 } }), m.addClient({ name: 'B', lag: { rttMs: 60 } })];
  m.run(500);
  players[0]!.net.command(Cmd.Start);
  m.run(300);
  for (const c of players) c.net.command(Cmd.Ready, 1);
  m.run(500);
  players.forEach((c, k) => {
    const brain = createBot(1, 900 + k);
    c.input = (_tick, cl) => brain.think(m.room.world, yard, cl.server);
  });
  m.run(MATCH_RULES.countdownSec * 1000 + 15_000); // into the first fight
  const matchTimes: number[] = [];
  const matchStep = m.room.step.bind(m.room);
  m.room.step = () => {
    const t0 = performance.now();
    matchStep();
    matchTimes.push(performance.now() - t0);
  };
  const inBefore = players.map((c) => c.net.metrics.bytesIn), outBefore = players.map((c) => c.net.metrics.bytesOut);
  m.run(60_000);
  const tickMean = mean(matchTimes), tickP99 = percentile(matchTimes, 99);
  const downKb = mean(players.map((c, i) => (c.net.metrics.bytesIn - inBefore[i]!) / 60 / 1000));
  const upKb = mean(players.map((c, i) => (c.net.metrics.bytesOut - outBefore[i]!) / 60 / 1000));
  const verdict = (ok: boolean): string => (ok ? 'ok' : 'OVER BUDGET');
  console.log(`  phase ${m.room.world.match.phase}, players ${m.room.world.players.length}, entities now ${m.room.world.entities.length}`);
  console.log(`  tick mean ${tickMean.toFixed(3)} ms (budget 1.5) ${verdict(tickMean < 1.5)}   p99 ${tickP99.toFixed(3)} ms (budget 4) ${verdict(tickP99 < 4)}   max ${Math.max(...matchTimes).toFixed(3)} ms`);
  console.log(`  bandwidth per client: down ${downKb.toFixed(2)} kB/s (budget 10) ${verdict(downKb < 10)}   up ${upKb.toFixed(2)} kB/s (budget 3) ${verdict(upKb < 3)}`);
  if (tickMean >= 1.5 || tickP99 >= 4 || downKb >= 10 || upKb >= 3) process.exitCode = 1;
};

main();
