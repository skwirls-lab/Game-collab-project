import {
  Cmd, DRAW, MATCH_RULES, NO_WINNER, createBot, beaconYard, createEnv, heroIndex, initPhysics,
  type GameEvent, type ModeId, type SimEnv,
} from '@game/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { Harness, mean, percentile, type SimClient } from './harness';

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(beaconYard);
});

/**
 * Two real clients on laggy links, one per team, take a room from the lobby through hero select
 * into a match. They are then played by scripts through the full network path while bots fill the
 * other four seats.
 */
const startMatch = (mode: ModeId, seed: number): { h: Harness; a: SimClient; b: SimClient; seen: { a: GameEvent[]; b: GameEvent[] } } => {
  const h = new Harness(beaconYard, env, { mode });
  const a = h.addClient({ name: 'Ada', lag: { rttMs: 40, jitterMs: 5 } });
  const b = h.addClient({ name: 'Bo', lag: { rttMs: 90, jitterMs: 10, loss: 0.01 } });
  const seen = { a: [] as GameEvent[], b: [] as GameEvent[] };
  a.net.onEvent = (e) => seen.a.push(e);
  b.net.onEvent = (e) => seen.b.push(e);
  h.run(600);
  expect(a.net.match).toMatchObject({ phase: 'lobby', mode });
  expect(a.net.roster.map((e) => [e.name, e.team])).toEqual([['Ada', 0], ['Bo', 1]]);

  a.net.command(Cmd.Start);
  h.run(300);
  expect(b.net.match!.phase).toBe('heroSelect');
  a.net.command(Cmd.Hero, heroIndex('skirmisher'));
  b.net.command(Cmd.Hero, heroIndex('skirmisher'));
  a.net.command(Cmd.Ready, 1);
  h.run(300);
  expect(a.net.match!.phase).toBe('heroSelect'); // Bo is not ready yet
  b.net.command(Cmd.Ready, 1);
  h.run(400);
  expect(a.net.match!.phase).toBe('countdown');
  expect(a.net.roster).toHaveLength(6);
  expect(a.net.roster.filter((e) => e.bot)).toHaveLength(4);
  expect(a.net.predicted).toMatchObject({ alive: true, hero: heroIndex('skirmisher') });

  // From here each client is played by a script that reads the server's world and answers with inputs.
  for (const [c, k] of [[a, 1], [b, 2]] as const) {
    const brain = createBot(1, seed * 10 + k);
    c.input = (_tick, cl) => brain.think(h.room.world, env, cl.server);
  }
  h.run(MATCH_RULES.countdownSec * 1000 + 200);
  expect(a.net.match!.phase).toBe('playing');
  expect(seen.a.some((e) => e.kind === 'announce' && e.code === 'matchStart')).toBe(true);
  return { h, a, b, seen };
};

const playOut = (h: Harness, capSec: number): void => {
  for (let s = 0; s < capSec + 5 && h.room.world.match.phase === 'playing'; s++) h.run(1000);
};

describe('a full match over the network', () => {
  it('Control: lobby to a win, results, and back to hero select', () => {
    const { h, a, b, seen } = startMatch('control', 1);
    let sawCapture = false, sawContest = false, maxProgress = 0;
    h.onServerTick = (room) => {
      const m = room.world.match;
      if (m.capProgress > 0) sawCapture = true;
      if (m.contested) sawContest = true;
      maxProgress = Math.max(maxProgress, m.score[0], m.score[1]);
    };
    playOut(h, MATCH_RULES.control.timeCapSec);
    const m = h.room.world.match;
    expect(m.phase).toBe('results');
    expect(m.winner).not.toBe(NO_WINNER);
    expect(m.winner).not.toBe(DRAW);
    expect(sawCapture && sawContest).toBe(true);
    expect(Math.max(m.score[0], m.score[1])).toBeGreaterThan(50);

    h.run(500);
    // Both clients agree with the server about how it ended.
    for (const c of [a, b]) {
      expect(c.net.match).toMatchObject({ phase: 'results', winner: m.winner, owner: m.owner });
      expect(c.net.match!.score[m.winner]).toBeCloseTo(m.score[m.winner]!, 1);
    }
    const announced = (list: GameEvent[], code: string): number => list.filter((e) => e.kind === 'announce' && e.code === code).length;
    expect(announced(seen.a, 'pointCaptured')).toBeGreaterThan(0);
    expect(announced(seen.a, 'matchEnd')).toBe(1);
    expect(announced(seen.b, 'matchEnd')).toBe(1);
    expect(seen.a.filter((e) => e.kind === 'kill').length).toBeGreaterThan(3);
    // Stats reach the scoreboard.
    const roster = a.net.roster;
    expect(roster.reduce((n, e) => n + e.kills, 0)).toBeGreaterThan(3);
    expect(roster.reduce((n, e) => n + e.damage, 0)).toBeGreaterThan(1000);
    expect(roster.reduce((n, e) => n + e.deaths, 0)).toBeGreaterThanOrEqual(roster.reduce((n, e) => n + e.kills, 0));
    // Prediction held up through a whole match of fighting, dying and respawning.
    // The only large corrections are the jumps back to spawn after dying.
    for (const c of [a, b]) {
      expect(percentile(c.net.metrics.errors, 99)).toBeLessThan(0.01);
      const deaths = roster.find((e) => e.id === c.net.playerId)!.deaths;
      expect(c.net.metrics.snaps).toBeLessThanOrEqual(deaths + 2);
    }

    // After the results, hero select opens again with just the humans.
    h.run(MATCH_RULES.resultsSec * 1000 + 500);
    expect(a.net.match).toMatchObject({ phase: 'heroSelect', score: [0, 0] });
    expect(b.net.roster.map((e) => e.name)).toEqual(['Ada', 'Bo']);
  });

  it('Team Deathmatch: plays to the elimination target or the time cap with a winner', () => {
    const { h, a, seen } = startMatch('tdm', 2);
    playOut(h, MATCH_RULES.tdm.timeCapSec);
    const m = h.room.world.match;
    expect(m.phase).toBe('results');
    expect([0, 1]).toContain(m.winner);
    const kills = seen.a.filter((e) => e.kind === 'kill').length;
    expect(m.score[0] + m.score[1]).toBeLessThanOrEqual(kills);
    expect(m.score[m.winner]).toBeGreaterThan(m.score[1 - m.winner]!);
    h.run(500);
    expect(a.net.match).toMatchObject({ phase: 'results', winner: m.winner, score: m.score });
    const roster = a.net.roster;
    for (const team of [0, 1]) {
      expect(roster.filter((e) => e.team === team).reduce((n, e) => n + e.kills, 0)).toBeGreaterThanOrEqual(m.score[team]!);
    }
  });

  it('a player who drops mid-match comes back to the same seat', () => {
    const { h, a, b } = startMatch('control', 3);
    h.run(10_000);
    const id = a.net.playerId;
    const token = a.net.token;
    a.disconnect();
    h.run(5000);
    expect(b.net.roster.find((e) => e.id === id)).toMatchObject({ connected: false, bot: false });
    const pos = { ...h.room.world.players.find((p) => p.id === id)!.pos };
    h.run(3000);
    const p = h.room.world.players.find((q) => q.id === id)!;
    expect(Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) > 0.5 || !p.alive).toBe(true); // a bot is playing the seat

    const back = h.addClient({ name: 'Ada', token, lag: { rttMs: 40 } });
    h.run(1500);
    expect(back.net.playerId).toBe(id);
    expect(back.net.state).toBe('joined');
    expect(back.net.match!.phase).toBe('playing');
    expect(b.net.roster.find((e) => e.id === id)).toMatchObject({ connected: true, bot: false, name: 'Ada' });
    // Back in control: walking forward moves the seat, and prediction settles on the server again.
    back.input = () => ({ moveX: 0, moveZ: 1, yaw: back.net.predicted?.yaw ?? 0, pitch: 0, buttons: 0 });
    back.net.metrics.errors.length = 0;
    h.run(2000);
    expect(mean(back.net.metrics.errors)).toBeLessThan(0.05);
  });
});
