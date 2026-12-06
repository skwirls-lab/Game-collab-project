import {
  Btn, TUNING, beginCountdown, beginHeroSelect, createBot, createEnv, emptyInput, hashCombine, mapForMode, matchViewOf, newPlayerState, newWorld, secToTicks, spawnPlayer, stepWorld, viewOf,
  HEROES, type Bot, type EntityView, type GameEvent, type InputCmd, type MatchView, type PlayerState, type PlayerView, type SimCtx, type SimEnv, type WorldState,
} from '@game/shared';

/**
 * A recorded bot match for the trailer scene: what a spectator's client would have been sent, for every
 * tick, plus a search over its events for the moments worth filming. No DOM, no renderer: it also runs in Node.
 */
export interface Tape {
  env: SimEnv;
  seed: number;
  /** Per tick, index 0 being the state after the first step. */
  players: PlayerView[][];
  entities: EntityView[][];
  match: MatchView[];
  events: GameEvent[][];
  ticks: number;
  /**
   * Per tick, every player as the simulation holds it: what that player's own client would know of itself
   * (cooldowns, ammunition, statuses). Only kept when asked for; the montage plays a hero's own view from it.
   */
  states?: PlayerState[][];
}

export const TRAILER_TEAMS: [string[], string[]] = [['bulwark', 'skirmisher', 'mender'], ['ravager', 'longshot', 'hexer']];

const v3 = (v: { x: number; y: number; z: number }): { x: number; y: number; z: number } => ({ x: v.x, y: v.y, z: v.z });

/** Play a 3v3 match of hard bots on the control map and keep every tick of it. Deterministic for a seed. */
export const recordMatch = (seed: number, maxTicks = secToTicks(150), teams = TRAILER_TEAMS, keepStates = false): Tape => {
  const env = createEnv(mapForMode('control'), HEROES);
  const w = newWorld('control');
  const ctx: SimCtx = { w, env, rewind: null };
  const bots: Bot[] = [];
  for (let k = 0; k < 3; k++) {
    for (const team of [0, 1]) {
      const id = w.players.length;
      const hero = HEROES.findIndex((h) => h.id === teams[team]![k]);
      w.players.push(newPlayerState(id, team, Math.max(0, hero)));
      bots.push(createBot(2, hashCombine(seed, id)));
    }
  }
  beginHeroSelect(ctx);
  beginCountdown(ctx);
  const tape: Tape = { env, seed, players: [], entities: [], match: [], events: [], ticks: 0 };
  if (keepStates) tape.states = [];
  while (w.match.phase !== 'results' && tape.ticks < maxTicks) {
    const inputs = w.players.map((p, i) => bots[i]!.think(w, env, p));
    stepWorld(w, env, (id, tick) => ({ ...emptyInput(), ...inputs[id]!, tick, viewTick: tick }));
    keep(tape, w);
  }
  // A little of the results screen's time, so the last blow can be watched landing.
  for (let i = 0; i < 90; i++) {
    stepWorld(w, env, (_id, tick) => emptyInput(tick));
    keep(tape, w);
  }
  return tape;
};

/** Copy one tick of the world onto the tape, as the server's snapshot would describe it, and drain its events. */
const keep = (tape: Tape, w: WorldState): void => {
  const env = tape.env;
  tape.players.push(w.players.map((p) => {
    const h = env.heroes[p.hero]!;
    const v = viewOf(p, h.ultimate.chargeCost, h.primary.charge ? secToTicks(h.primary.charge.maxTime) : 0);
    return { ...v, pos: v3(v.pos), vel: v3(v.vel) };
  }));
  tape.states?.push(w.players.map((p) => ({ ...p, pos: v3(p.pos), vel: v3(p.vel), cd: [p.cd[0], p.cd[1]], statuses: p.statuses.map((x) => ({ ...x })) })));
  tape.entities.push(w.entities.map((e) => ({ id: e.id, kind: e.kind, team: e.team, owner: e.owner, hero: e.hero, slot: e.slot, prim: e.prim, pos: v3(e.pos), vel: v3(e.vel), yaw: e.yaw, ttl: e.ttl, hp: e.hp })));
  tape.match.push({ ...matchViewOf(w.match, w.packs), score: [w.match.score[0], w.match.score[1]] });
  tape.events.push(w.events.map((e) => ('pos' in e ? { ...e, pos: v3(e.pos) } : { ...e })));
  w.events.length = 0;
  tape.ticks++;
};

/** A staged scene for a hero's introduction: the real simulation, with scripted inputs instead of bots. */
export interface StageSpec {
  hero: string;
  team: number;
  at: [number, number, number];
  /** Forward input, 0..1, and the tick it starts on. */
  run: number;
  runFrom?: number;
  runUntil?: number;
  /** How the primary weapon is worked: held down, charged and released, or left alone. */
  primary: 'hold' | 'charge' | 'none';
  /** Button presses: [tick, button bit, ticks held]. */
  actions: [number, number, number][];
  /** Opponents to aim at; the hero looks at the first one still standing. */
  dummies: { hero: string; at: [number, number, number]; /** The tick from which it holds its trigger. */ fireFrom?: number; run?: number }[];
  ticks: number;
}

export const recordStage = (spec: StageSpec): Tape => {
  const env = createEnv(mapForMode('control'), HEROES);
  const w = newWorld('free');
  const ctx: SimCtx = { w, env, rewind: null };
  const add = (heroId: string, team: number, at: [number, number, number]): void => {
    const p = newPlayerState(w.players.length, team, Math.max(0, HEROES.findIndex((h) => h.id === heroId)));
    w.players.push(p);
    spawnPlayer(ctx, p);
    p.pos = { x: at[0], y: at[1], z: at[2] };
    p.statuses = [];
    p.ult = env.heroes[p.hero]!.ultimate.chargeCost;
  };
  add(spec.hero, spec.team, spec.at);
  for (const d of spec.dummies) add(d.hero, 1 - spec.team, d.at);
  const aim = (from: number, to: number): { yaw: number; pitch: number } => {
    const a = w.players[from]!, b = w.players[to]!;
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
    const dy = b.pos.y + 1.0 - (a.pos.y + TUNING.eyeHeight);
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  };
  const tape: Tape = { env, seed: 0, players: [], entities: [], match: [], events: [], ticks: 0 };
  let lastAim = { yaw: 0, pitch: 0 };
  for (let t = 0; t < spec.ticks; t++) {
    const input = (id: number, tick: number): InputCmd => {
      const cmd = emptyInput(tick);
      cmd.viewTick = tick;
      if (id === 0) {
        const target = w.players.findIndex((p, i) => i > 0 && p.alive && Math.hypot(p.pos.x - w.players[0]!.pos.x, p.pos.z - w.players[0]!.pos.z) < 45);
        if (target > 0) lastAim = aim(0, target);
        cmd.yaw = lastAim.yaw;
        cmd.pitch = lastAim.pitch;
        cmd.moveZ = t >= (spec.runFrom ?? 0) && t < (spec.runUntil ?? spec.ticks) ? spec.run : 0;
        if (spec.primary === 'hold' || (spec.primary === 'charge' && t % 50 < 46)) cmd.buttons |= Btn.Primary;
        for (const [at, btn, hold] of spec.actions) if (t >= at && t < at + hold) cmd.buttons |= btn;
      } else {
        const d = spec.dummies[id - 1]!;
        const a = aim(id, 0);
        cmd.yaw = a.yaw;
        cmd.pitch = a.pitch;
        cmd.moveZ = d.run ?? 0;
        if (d.fireFrom !== undefined && t >= d.fireFrom) cmd.buttons |= Btn.Primary;
      }
      return cmd;
    };
    stepWorld(w, env, input);
    keep(tape, w);
  }
  return tape;
};

export interface Kill { tick: number; killer: number; victim: number; pos: { x: number; y: number; z: number }; dist: number }
export interface Cast { tick: number; player: number; slot: number; /** Kills and damage by the caster's team in the seconds after. */ kills: number; damage: number }
export interface Hit { tick: number; attacker: number; victim: number; amount: number; killed: boolean; pos: { x: number; y: number; z: number } }
export interface Moments {
  start: number;
  /** The tick the match was decided on, or the last tick of the tape. */
  end: number;
  hits: Hit[];
  kills: Kill[];
  ults: Cast[];
  casts: Cast[];
  explosions: { tick: number; pos: { x: number; y: number; z: number }; team: number; damage: number }[];
  captures: { tick: number; team: number }[];
  lands: { tick: number; player: number }[];
  /** For each second of the match: how much is going on near the point. */
  heat: number[];
}

const AFTER = 240;

/** Read the tape for the things a trailer wants to show. */
export const findMoments = (tape: Tape): Moments => {
  const m: Moments = { start: 0, end: tape.ticks - 1, hits: [], kills: [], ults: [], casts: [], explosions: [], captures: [], lands: [], heat: [] };
  const hits = m.hits;
  const c = tape.env.map.point.center;
  for (let t = 0; t < tape.ticks; t++) {
    for (const e of tape.events[t]!) {
      if (e.kind === 'hit') {
        // The event's own position is where the damage came from; the victim is where it shows.
        const at = tape.players[Math.max(0, t - 1)]![e.victim]?.pos ?? e.pos;
        hits.push({ tick: t, attacker: e.attacker, victim: e.victim, amount: e.amount, killed: e.killed, pos: v3(at) });
        if (e.killed) {
          const a = tape.players[t]![e.attacker];
          const dist = a ? Math.hypot(a.pos.x - at.x, a.pos.z - at.z) : 0;
          m.kills.push({ tick: t, killer: e.attacker, victim: e.victim, pos: v3(at), dist });
        }
        const sec = Math.floor(t / 60);
        const near = Math.hypot(at.x - c.x, at.z - c.z) < 9 ? 1 : 0.3;
        m.heat[sec] = (m.heat[sec] ?? 0) + (e.amount + (e.killed ? 120 : 0)) * near;
      } else if (e.kind === 'cast') {
        (e.slot === 2 ? m.ults : m.casts).push({ tick: t, player: e.player, slot: e.slot, kills: 0, damage: 0 });
      } else if (e.kind === 'explode') {
        m.explosions.push({ tick: t, pos: e.pos, team: e.team, damage: 0 });
      } else if (e.kind === 'land') {
        m.lands.push({ tick: t, player: e.player });
      } else if (e.kind === 'announce') {
        if (e.code === 'matchStart') m.start = t;
        if (e.code === 'matchEnd') m.end = t;
        if (e.code === 'pointCaptured') m.captures.push({ tick: t, team: e.team });
      }
    }
  }
  for (let s = 0; s < Math.ceil(tape.ticks / 60); s++) m.heat[s] ??= 0;
  const teamOf = (id: number): number => tape.players[0]![id]?.team ?? -1;
  for (const u of [...m.ults, ...m.casts]) {
    for (const h of hits) {
      if (h.tick < u.tick || h.tick > u.tick + AFTER || teamOf(h.attacker) !== teamOf(u.player)) continue;
      u.damage += h.amount;
      if (h.killed) u.kills++;
    }
  }
  for (const x of m.explosions) {
    for (const h of hits) if (h.tick >= x.tick && h.tick <= x.tick + 2 && Math.hypot(h.pos.x - x.pos.x, h.pos.z - x.pos.z) < 6) x.damage += h.amount + (h.killed ? 100 : 0);
  }
  return m;
};
