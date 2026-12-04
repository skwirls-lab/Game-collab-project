import {
  Cmd, MATCH_RULES, Msg, RECONNECT_GRACE_TICKS, beaconYard, createEnv, decodeServerMsg, encodeCommand, heroIndex, initPhysics, inSpawnRoom, PLAYABLE_HEROES,
  hasStatus, practiceRange, secToTicks, type RosterMsg, type ServerMsg, type SimEnv, type SnapshotMsg,
} from '@game/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { Room, type Conn, type Transport } from './room';

class Wire implements Transport {
  sent: Uint8Array[] = [];
  closed: string | null = null;
  send(data: Uint8Array): void {
    this.sent.push(data.slice());
  }
  close(reason?: string): void {
    this.closed = reason ?? '';
  }
  last<T extends ServerMsg>(type: number): T | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i]![0] === type) return decodeServerMsg(this.sent[i]!) as T;
    }
    return undefined;
  }
}

let env: SimEnv;
let rangeEnv: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(beaconYard);
  rangeEnv = createEnv(practiceRange);
});

const make = (mode: 'control' | 'tdm' | 'range' = 'control'): Room => {
  let tok = 100;
  return new Room({ code: 'FLOW', env: mode === 'range' ? rangeEnv : env, mode, now: () => 0, randomToken: () => tok++ });
};
const join = (room: Room, name: string, hero = '', token = 0): { conn: Conn; wire: Wire } => {
  const wire = new Wire();
  const conn = room.join(wire, name, hero, token);
  if (!conn) throw new Error('no seat');
  return { conn, wire };
};
const cmd = (room: Room, conn: Conn, c: number, arg = 0): void => room.handleMessage(conn, encodeCommand(c, arg));
const steps = (room: Room, n: number): void => {
  for (let i = 0; i < n; i++) room.step();
};
const phase = (room: Room): string => room.world.match.phase;
const BUL = heroIndex('bulwark'), SKI = heroIndex('skirmisher'), MEN = heroIndex('mender');

/** A room with `n` humans taken through to play. */
const playing = (n = 1, mode: 'control' | 'tdm' = 'control'): { room: Room; seats: { conn: Conn; wire: Wire }[] } => {
  const room = make(mode);
  const seats = Array.from({ length: n }, (_, i) => join(room, `p${i}`));
  cmd(room, seats[0]!.conn, Cmd.Start);
  for (const s of seats) cmd(room, s.conn, Cmd.Ready, 1);
  steps(room, 1 + secToTicks(MATCH_RULES.countdownSec));
  expect(phase(room)).toBe('playing');
  return { room, seats };
};

describe('lobby', () => {
  it('balances humans across teams and keeps everyone out of the arena', () => {
    const room = make();
    const seats = ['a', 'b', 'c', 'd'].map((n) => join(room, n));
    expect(room.roster().map((e) => e.team)).toEqual([0, 1, 0, 1]);
    steps(room, 30);
    expect(phase(room)).toBe('lobby');
    expect(room.world.players.every((p) => !p.alive)).toBe(true);
    const snap = seats[0]!.wire.last<SnapshotMsg>(Msg.Snapshot)!;
    expect(snap.match).toMatchObject({ phase: 'lobby', mode: 'control' });
    const roster = seats[3]!.wire.last<RosterMsg>(Msg.Roster)!;
    expect(roster.entries.map((e) => e.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(roster.entries.every((e) => e.connected && !e.bot)).toBe(true);
  });

  it('a player may switch teams while there is room, and the mode and bot level can be set', () => {
    const room = make();
    const a = join(room, 'a'), b = join(room, 'b'), c = join(room, 'c'), d = join(room, 'd');
    cmd(room, b.conn, Cmd.Team, 0);
    expect(room.roster().map((e) => e.team)).toEqual([0, 0, 0, 1]);
    cmd(room, d.conn, Cmd.Team, 0); // full
    expect(room.roster()[3]!.team).toBe(1);
    expect(room.world.players.map((p) => p.team)).toEqual([0, 0, 0, 1]);
    void a;
    void c;
    cmd(room, a.conn, Cmd.Mode, 1);
    expect(room.mode).toBe('tdm');
    cmd(room, a.conn, Cmd.Mode, 2); // the range is not a match mode
    expect(room.mode).toBe('tdm');
    cmd(room, a.conn, Cmd.BotLevel, 2);
    expect(room.botLevel).toBe(2);
    cmd(room, a.conn, Cmd.Short, 1);
    cmd(room, a.conn, Cmd.Mode, 0);
    expect(room.world.match).toMatchObject({ mode: 'control', short: true });
  });

  it('seats at most three a side and six in all', () => {
    const room = make();
    for (let i = 0; i < 6; i++) join(room, `p${i}`);
    expect(room.join(new Wire(), 'extra')).toBeNull();
  });

  it('leaving the lobby frees the seat', () => {
    const room = make();
    const a = join(room, 'a');
    join(room, 'b');
    room.leave(a.conn);
    expect(room.roster().map((e) => e.name)).toEqual(['b']);
    expect(room.world.players).toHaveLength(1);
  });
});

describe('hero select', () => {
  it('starts on request, lasts 20 seconds, then fills with bots and counts down', () => {
    const room = make();
    const a = join(room, 'a');
    cmd(room, a.conn, Cmd.Start);
    expect(phase(room)).toBe('heroSelect');
    cmd(room, a.conn, Cmd.Team, 1); // too late to change sides
    expect(room.roster()[0]!.team).toBe(0);
    steps(room, secToTicks(MATCH_RULES.heroSelectSec) - 1);
    expect(phase(room)).toBe('heroSelect');
    expect(room.slots.size).toBe(1);
    steps(room, 1);
    expect(phase(room)).toBe('countdown');
    const roster = room.roster();
    expect(roster).toHaveLength(6);
    expect(roster.filter((e) => e.team === 0)).toHaveLength(3);
    expect(roster.filter((e) => e.bot)).toHaveLength(5);
    expect(roster.filter((e) => e.bot).every((e) => e.name.endsWith('(bot)'))).toBe(true);
    // Everyone stands in their own spawn room, held until the countdown ends.
    for (const p of room.world.players) {
      expect(p.alive).toBe(true);
      expect(inSpawnRoom(env, p)).toBe(true);
      expect(hasStatus(p, 'hold')).toBe(true);
    }
    steps(room, secToTicks(MATCH_RULES.countdownSec));
    expect(phase(room)).toBe('playing');
  });

  it('skips the wait once every human is ready', () => {
    const room = make();
    const a = join(room, 'a'), b = join(room, 'b');
    cmd(room, a.conn, Cmd.Start);
    cmd(room, a.conn, Cmd.Ready, 1);
    steps(room, 5);
    expect(phase(room)).toBe('heroSelect');
    cmd(room, b.conn, Cmd.Ready, 1);
    steps(room, 1);
    expect(phase(room)).toBe('countdown');
  });

  it('one of each hero per team: a taken hero is refused, the other team may still take it', () => {
    const room = make();
    const a = join(room, 'a'), b = join(room, 'b'), c = join(room, 'c');
    cmd(room, a.conn, Cmd.Start);
    cmd(room, a.conn, Cmd.Hero, SKI);
    cmd(room, c.conn, Cmd.Hero, SKI); // same team as a
    cmd(room, b.conn, Cmd.Hero, SKI); // other team
    expect(room.roster().map((e) => e.hero)).toEqual([SKI, SKI, -1]);
    cmd(room, c.conn, Cmd.Hero, 0); // test heroes are not offered
    expect(room.roster()[2]!.hero).toBe(-1);
    for (const s of [a, b, c]) cmd(room, s.conn, Cmd.Ready, 1);
    steps(room, 1);
    // Unpicked seats are given heroes that fill the missing roles, with no repeats on a team.
    // (With two heroes per role, which of the pair a seat gets varies; the roles do not.)
    for (const team of [0, 1]) {
      const heroes = room.world.players.filter((p) => p.team === team).map((p) => p.hero);
      expect(new Set(heroes).size).toBe(3);
      expect(heroes.map((h) => env.heroes[h]!.role).sort()).toEqual(['damage', 'support', 'tank']);
      for (const h of heroes) expect(PLAYABLE_HEROES).toContain(env.heroes[h]!);
    }
    expect(room.world.players.find((p) => p.id === a.conn.playerId)!.hero).toBe(SKI);
  });

  it('a hero asked for when joining is pre-selected', () => {
    const room = make();
    const a = join(room, 'a', 'mender');
    expect(room.roster()[0]!.hero).toBe(MEN);
    void a;
  });
});

describe('during a match', () => {
  it('heroes can be swapped in the spawn room or while dead, not out in the yard', () => {
    const { room, seats } = playing(1);
    const me = room.world.players.find((p) => p.id === seats[0]!.conn.playerId)!;
    const mine = me.hero;
    // A hero a teammate holds is refused wherever we stand.
    const mates = room.world.players.filter((p) => p.team === me.team && p.id !== me.id);
    expect(mates).toHaveLength(2);
    for (const mate of mates) {
      cmd(room, seats[0]!.conn, Cmd.Hero, mate.hero);
      expect(me.hero).toBe(mine);
    }
    // A free hero is refused out in the yard.
    const free = PLAYABLE_HEROES.map((h) => heroIndex(h.id)).find((h) => !room.world.players.some((p) => p.team === me.team && p.hero === h))!;
    expect(free).toBeDefined();
    me.pos = { x: 0, y: 1.8, z: 0 };
    cmd(room, seats[0]!.conn, Cmd.Hero, free);
    expect(me.hero).toBe(mine);
  });

  it('a swap in the spawn room takes effect at once and costs the ultimate charge', () => {
    const room = make();
    const a = join(room, 'a', 'bulwark');
    cmd(room, a.conn, Cmd.Start);
    cmd(room, a.conn, Cmd.Ready, 1);
    steps(room, 1 + secToTicks(MATCH_RULES.countdownSec));
    const me = room.world.players.find((p) => p.id === a.conn.playerId)!;
    // Make room on the team: retire the bot playing the skirmisher's seat to another hero slot.
    const mate = [...room.slots.values()].find((s) => s.team === me.team && s.pick === SKI)!;
    mate.pick = -1;
    me.ult = 500;
    me.pos = { x: 0, y: 1.8, z: 0 }; // on the point: not in the spawn room
    cmd(room, a.conn, Cmd.Hero, SKI);
    expect(me.hero).toBe(BUL);
    me.pos = { ...env.map.spawns[0]!.pos };
    cmd(room, a.conn, Cmd.Hero, SKI);
    expect(me.hero).toBe(SKI);
    expect(me.ult).toBe(0);
    expect(me.health).toBe(200);
    expect(room.roster().find((e) => e.id === me.id)!.hero).toBe(SKI);
  });

  it('a human who joins takes over a bot on the side with fewer humans, keeping its hero', () => {
    const { room } = playing(1);
    const botsBefore = room.roster().filter((e) => e.bot).length;
    const late = join(room, 'late');
    const entry = room.roster().find((e) => e.id === late.conn.playerId)!;
    expect(entry).toMatchObject({ bot: false, name: 'late', team: 1, connected: true });
    expect(entry.hero).toBe(room.world.players.find((p) => p.id === entry.id)!.hero);
    expect(room.roster().filter((e) => e.bot)).toHaveLength(botsBefore - 1);
    expect(room.world.players).toHaveLength(6);
    // The seat now obeys the network, not a bot: with no input it stands still.
    const p = room.world.players.find((q) => q.id === entry.id)!;
    steps(room, 30);
    const at = { ...p.pos };
    steps(room, 60);
    expect(Math.hypot(p.pos.x - at.x, p.pos.z - at.z)).toBeLessThan(0.01);
  });

  it('a full match has no seat for a seventh', () => {
    const { room } = playing(1);
    for (let i = 0; i < 5; i++) join(room, `late${i}`);
    expect(room.join(new Wire(), 'extra')).toBeNull();
  });

  it('a disconnected human is covered by a bot, can reclaim the seat within 30 seconds, and loses it after', () => {
    const { room, seats } = playing(2);
    const a = seats[0]!;
    const id = a.conn.playerId;
    const token = a.conn.token;
    room.leave(a.conn);
    expect(room.roster().find((e) => e.id === id)).toMatchObject({ connected: false, bot: false });
    expect(room.world.players.some((p) => p.id === id)).toBe(true);
    const p = room.world.players.find((q) => q.id === id)!;
    const at = { ...p.pos };
    steps(room, 300);
    expect(Math.hypot(p.pos.x - at.x, p.pos.z - at.z)).toBeGreaterThan(3); // the bot walked it out of spawn

    // A stranger without the token gets a bot seat, not this one.
    const stranger = join(room, 'stranger');
    expect(stranger.conn.playerId).not.toBe(id);

    const back = join(room, 'a', '', token);
    expect(back.conn.playerId).toBe(id);
    expect(back.wire.last(Msg.Welcome)).toMatchObject({ playerId: id, token });
    expect(room.roster().find((e) => e.id === id)).toMatchObject({ connected: true, bot: false });

    room.leave(back.conn);
    steps(room, RECONNECT_GRACE_TICKS - 1);
    expect(room.roster().find((e) => e.id === id)!.bot).toBe(false);
    steps(room, 1);
    expect(room.roster().find((e) => e.id === id)).toMatchObject({ bot: true, connected: false });
    const late = room.join(new Wire(), 'a', '', token)!;
    expect(late.token).not.toBe(token); // the old token no longer names a seat; this is an ordinary takeover
  });

  it('a room is empty once nobody is connected and nobody can come back', () => {
    const { room, seats } = playing(1);
    expect(room.isEmpty).toBe(false);
    room.leave(seats[0]!.conn);
    expect(room.isEmpty).toBe(false);
    steps(room, RECONNECT_GRACE_TICKS);
    expect(room.isEmpty).toBe(true);
  });

  it('after the results the bots leave and hero select opens again with the same humans', () => {
    const { room, seats } = playing(2, 'tdm');
    room.world.match.score = [MATCH_RULES.tdm.target, 3];
    steps(room, 1);
    expect(phase(room)).toBe('results');
    expect(room.world.match.winner).toBe(0);
    expect(seats[0]!.wire.last<SnapshotMsg>(Msg.Snapshot)).toBeDefined();
    steps(room, secToTicks(MATCH_RULES.resultsSec));
    expect(phase(room)).toBe('heroSelect');
    expect(room.roster().map((e) => e.name)).toEqual(['p0', 'p1']);
    expect(room.roster().every((e) => !e.ready)).toBe(true);
    expect(room.world.match.score).toEqual([0, 0]);
    expect(room.world.players).toHaveLength(2);
    // And it runs again.
    for (const s of seats) cmd(room, s.conn, Cmd.Ready, 1);
    steps(room, 1 + secToTicks(MATCH_RULES.countdownSec));
    expect(phase(room)).toBe('playing');
    expect(room.world.players).toHaveLength(6);
  });
});

describe('practice range', () => {
  it('opens with three targets and a wounded ally, and the visitor spawns at once with a real hero', () => {
    const room = make('range');
    expect(room.roster().map((e) => e.name)).toEqual(['Wounded ally', 'Target 1', 'Target 2', 'Target 3']);
    const a = join(room, 'a');
    expect(a.conn.playerId).toBe(0);
    const me = room.world.players[0]!;
    expect(me.alive).toBe(true);
    expect(me.hero).toBe(BUL);
    expect(me.pos).toMatchObject({ x: 0, z: 5 });
    // Nobody stands where the visitor appears.
    for (const p of room.world.players) if (p !== me) expect(Math.hypot(p.pos.x - me.pos.x, p.pos.z - me.pos.z)).toBeGreaterThan(2);
    const ally = room.world.players.find((p) => p.team === 0 && p.id !== 0)!;
    expect(ally.health).toBeLessThan(env.heroes[ally.hero]!.stats.health);
    expect(room.world.players.filter((p) => p.team === 1 && p.alive)).toHaveLength(3);
    expect(a.wire.last(Msg.Welcome)).toMatchObject({ mapId: 'practice-range' });
  });

  it('one target paces from side to side, the others stand still', () => {
    const room = make('range');
    join(room, 'a');
    const targets = room.world.players.filter((p) => p.team === 1);
    const xs = targets.map(() => [Infinity, -Infinity]);
    for (let i = 0; i < 720; i++) {
      room.step();
      targets.forEach((t, k) => {
        xs[k]![0] = Math.min(xs[k]![0]!, t.pos.x);
        xs[k]![1] = Math.max(xs[k]![1]!, t.pos.x);
      });
    }
    const spans = xs.map(([lo, hi]) => hi! - lo!).sort((a, b) => a - b);
    expect(spans[0]).toBeLessThan(0.01);
    expect(spans[1]).toBeLessThan(0.01);
    expect(spans[2]).toBeGreaterThan(5);
    expect(spans[2]).toBeLessThan(12);
  });

  it('any hero can be chosen at the firing line, the ultimate charges fast, and a healed ally is wounded again', () => {
    const room = make('range');
    const a = join(room, 'a');
    const me = room.world.players[0]!;
    // Even the hero the ally dummy is playing: the one-per-team rule is for matches.
    const allyHero = room.world.players.find((p) => p.team === 0 && p.id !== 0)!.hero;
    cmd(room, a.conn, Cmd.Hero, allyHero);
    expect(me.hero).toBe(allyHero);
    cmd(room, a.conn, Cmd.Hero, MEN);
    expect(me.hero).toBe(MEN);
    steps(room, 300);
    const cost = env.heroes[MEN]!.ultimate.chargeCost;
    expect(me.ult).toBeCloseTo(cost / 2, 0); // any ultimate fills in 10 s here, whatever it costs
    steps(room, 301);
    expect(me.ult).toBe(env.heroes[MEN]!.ultimate.chargeCost);
    const ally = room.world.players.find((p) => p.team === 0 && p.id !== 0)!;
    const max = env.heroes[ally.hero]!.stats.health;
    ally.health = max;
    steps(room, 239);
    expect(ally.health).toBe(max);
    steps(room, 2);
    expect(ally.health).toBeCloseTo(max * 0.4, 5);
  });

  it('a defeated target comes back', () => {
    const room = make('range');
    join(room, 'a');
    const t = room.world.players.find((p) => p.team === 1)!;
    t.pos.y = -100;
    steps(room, 2);
    expect(t.alive).toBe(false);
    steps(room, 6 * 60 + 2);
    expect(t.alive).toBe(true);
  });
});
