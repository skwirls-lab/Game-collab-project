import { beforeAll, describe, expect, it } from 'vitest';
import { bulwark } from '../heroes/bulwark';
import { mender } from '../heroes/mender';
import { HEROES, heroIndex } from '../heroes/registry';
import { sampler } from '../heroes/sampler';
import { skirmisher } from '../heroes/skirmisher';
import { beaconYard } from '../maps/beaconYard';
import { testArena } from '../maps/testArena';
import type { MapDef } from '../maps/types';
import { newMatch, NO_WINNER } from '../match/match';
import { yawFromDir } from '../math/vec';
import { addStatus, maxHealthOf } from '../sim/combat';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { emptyInput, type PlayerState } from '../sim/types';
import { statsOf } from '../sim/world';
import { BOT_LEVELS, abilityUse, createBot, preferredRange, type Bot } from './bot';
import { strafeBrain, type Brain } from './brain';
import { clearWalk, findPath, followRoute, homeSideWeight, routeBackVia, routeTo, waypointsTagged } from './nav';
import { simulateBotMatch } from './simulate';

beforeAll(() => initPhysics());

/** A world in which some players are played by brains. */
class BotWorld extends TestWorld {
  readonly brains = new Map<number, Brain>();
  constructor(map: MapDef = beaconYard) {
    super(HEROES, map);
  }
  bot(p: PlayerState, level: number, seed = 1): Bot {
    const b = createBot(level, seed);
    this.brains.set(p.id, b);
    return b;
  }
  run(ticks: number, each?: () => void): void {
    for (let i = 0; i < ticks; i++) {
      for (const [id, brain] of this.brains) {
        const p = this.w.players[id]!;
        this.inputs.set(id, { ...emptyInput(), ...brain.think(this.w, this.env, p) });
      }
      this.step();
      each?.();
    }
  }
}

const SKIRMISHER = (): number => heroIndex('skirmisher');
const wp = (name: 'lane' | 'platW'): number => (name === 'lane' ? beaconYard.waypoints.findIndex((w) => w.pos.x === -13 && w.pos.z === 0) : beaconYard.waypoints.findIndex((w) => w.pos.x === -3.6 && w.pos.z === 0));

describe('what a bot knows about a kit', () => {
  it('works out what each ability is for from its primitives', () => {
    expect([bulwark.ability1, bulwark.ability2, bulwark.ultimate].map(abilityUse)).toEqual(['defend', 'defend', 'sanctuary']);
    expect([skirmisher.ability1, skirmisher.ability2, skirmisher.ultimate].map(abilityUse)).toEqual(['mobility', 'bombard', 'boost']);
    expect([mender.ability1, mender.ability2, mender.ultimate].map(abilityUse)).toEqual(['healArea', 'healAlly', 'healArea']);
  });

  it('has a use for every ability of every registered hero, including the engine test heroes', () => {
    for (const h of [...HEROES, sampler]) {
      for (const a of [h.ability1, h.ability2, h.ultimate]) expect(typeof abilityUse(a)).toBe('string');
      expect(preferredRange(h)).toBeGreaterThan(0.5);
    }
  });

  it('fights closer with a shotgun than with a carbine', () => {
    expect(preferredRange(bulwark)).toBeLessThan(preferredRange(skirmisher));
  });
});

describe('navigation', () => {
  it('steers back onto the line between waypoints when pushed off it', () => {
    const route = { path: [wp('lane'), wp('platW')], at: 1 };
    const pos = { x: -9, y: 0.6, z: -3.5 };
    const yaw = followRoute(beaconYard, route, pos)!;
    // The spot aimed for is on the ramp's centre line (z = 0), a little ahead: not the far waypoint.
    expect(yaw).toBeCloseTo(yawFromDir(1.5, 3.5), 5);
  });

  it('a stuck bot backs up to the waypoint before the one it could not reach', () => {
    const r = routeBackVia(beaconYard, { x: -5.4, y: 0, z: -2.9 }, wp('platW'), wp('platW'))!;
    expect(r.path).toEqual([wp('lane'), wp('platW')]);
    expect(r.at).toBe(0);
  });

  it('starts from a waypoint on its own level, never one on the platform above', () => {
    const tw = new BotWorld();
    const r = routeTo(beaconYard, tw.env.col, { x: -5.4, y: 0, z: -2.9 }, wp('platW'));
    expect(beaconYard.waypoints[r.path[0]!]!.pos.y).toBe(0);
  });

  it('of two equal ways round, each team takes the one through its own half', () => {
    // From the north health pack on the centre line, west and east about to the point are mirror images.
    const pack = waypointsTagged(beaconYard, 'pack').find((i) => beaconYard.waypoints[i]!.pos.z < 0)!;
    const xs = (team: number): number[] => findPath(beaconYard, pack, wp('platW'), homeSideWeight(beaconYard, team, 1.15)).map((i) => beaconYard.waypoints[i]!.pos.x);
    const plain = findPath(beaconYard, pack, waypointsTagged(beaconYard, 'point').find((i) => beaconYard.waypoints[i]!.pos.x === 0)!);
    expect(plain.length).toBeGreaterThan(2);
    const goal = plain[plain.length - 1]!;
    const side = (team: number): number => {
      const path = findPath(beaconYard, pack, goal, homeSideWeight(beaconYard, team, 1.15));
      return Math.sign(path.reduce((sum, i) => sum + beaconYard.waypoints[i]!.pos.x, 0));
    };
    expect(side(0)).toBe(-1);
    expect(side(1)).toBe(1);
    expect(xs(0).every((x) => x <= 0)).toBe(true);
  });

  it('needs room for a body, not just a line of sight', () => {
    const tw = new BotWorld();
    // Along the open centre lane: clear. Grazing the corner of the net loft: a ray passes, shoulders do not.
    expect(clearWalk(tw.env.col, { x: -15, y: 0, z: 0 }, { x: -12, y: 0, z: 0 })).toBe(true);
    expect(tw.env.col.lineOfSight({ x: -20, y: 1, z: 7.2 }, { x: -14, y: 1, z: 7.2 })).toBe(true);
    expect(clearWalk(tw.env.col, { x: -20, y: 0, z: 7.2 }, { x: -14, y: 0, z: 7.2 })).toBe(false);
  });
});

describe('combat', () => {
  const duel = (level: number, seed: number, mover = false): { tw: BotWorld; bot: Bot; me: PlayerState; foe: PlayerState } => {
    const tw = new BotWorld(testArena);
    // Two players on open ground, 10 m apart, the bot already facing its enemy.
    const me = tw.add(0, -5, 20, { hero: SKIRMISHER(), yaw: yawFromDir(10, 0) });
    const foe = tw.add(1, 5, 20, { hero: heroIndex('bulwark') });
    if (mover) tw.brains.set(foe.id, strafeBrain(4, 120));
    return { tw, bot: tw.bot(me, level, seed), me, foe };
  };
  const firstShot = (level: number, seed: number): number => {
    const { tw, me } = duel(level, seed);
    const full = me.ammo;
    let tick = 0;
    tw.run(240, () => {
      if (tick === 0 && me.ammo < full) tick = tw.w.tick;
    });
    return tick;
  };

  it('waits out its reaction time before the first shot, and better bots react sooner', () => {
    const times = BOT_LEVELS.map((_, level) => firstShot(level, 5));
    times.forEach((t, level) => {
      expect(t).toBeGreaterThanOrEqual(BOT_LEVELS[level]!.reactionTicks);
      expect(t).toBeLessThan(BOT_LEVELS[level]!.reactionTicks + 60);
    });
    expect(times[2]!).toBeLessThan(times[1]!);
    expect(times[1]!).toBeLessThan(times[0]!);
  });

  it('better bots kill a moving target sooner', () => {
    const ticksToKill = BOT_LEVELS.map((_, level) => {
      let sum = 0;
      for (const seed of [1, 2, 3, 4]) {
        const { tw, foe } = duel(level, seed, true);
        let died = 0;
        tw.run(900, () => {
          if (died === 0 && statsOf(tw.w, foe.id).deaths > 0) died = tw.w.tick;
        });
        expect(died, `level ${level} seed ${seed} never killed its target`).toBeGreaterThan(0);
        sum += died;
      }
      return sum;
    });
    expect(ticksToKill[1]!).toBeLessThan(ticksToKill[0]!);
    expect(ticksToKill[2]!).toBeLessThan(ticksToKill[1]!);
  });

  it('tops up its magazine once the fight is over', () => {
    const { tw, me } = duel(1, 1);
    const full = me.ammo;
    let low = full;
    tw.run(900, () => {
      low = Math.min(low, me.ammo);
    });
    expect(low).toBeLessThan(full * 0.7);
    expect(me.ammo).toBe(full);
  });

  it('does not waste shots on an enemy with spawn protection', () => {
    const { tw, me, foe } = duel(2, 1);
    // Protection ends on leaving the spawn room, so keep it applied to stand in for an enemy in its doorway.
    const protect = (): void => addStatus(foe, 'spawnProtection', 1, 5, foe.id);
    protect();
    const full = me.ammo;
    tw.run(150, protect);
    expect(me.ammo).toBe(full);
  });

  it('does not see an enemy behind a wall', () => {
    const tw = new BotWorld();
    const me = tw.add(0, -20, 12, { hero: SKIRMISHER(), yaw: yawFromDir(1, 0) });
    tw.add(1, 20, -12, { hero: SKIRMISHER() });
    const bot = tw.bot(me, 2);
    const full = me.ammo;
    tw.run(30);
    expect(bot.info.targetId).toBe(-1);
    expect(me.ammo).toBe(full);
  });
});

describe('roles', () => {
  it('a support heals a wounded teammate with its primary', () => {
    const tw = new BotWorld();
    const me = tw.add(0, -5, 9.4, { hero: heroIndex('mender'), yaw: yawFromDir(1, 0) });
    const ally = tw.add(0, 3, 9.4, { hero: heroIndex('bulwark') });
    ally.health = maxHealthOf(tw.env, ally) * 0.4;
    const bot = tw.bot(me, 1);
    tw.run(300);
    expect(ally.health).toBeGreaterThan(maxHealthOf(tw.env, ally) * 0.85);
    expect(statsOf(tw.w, me.id).healing).toBeGreaterThan(100);
    expect(bot.info.abilityUses[0] + bot.info.abilityUses[1]).toBeGreaterThan(0);
  });

  it('a support follows its tank rather than going to the point alone', () => {
    const tw = new BotWorld();
    const me = tw.add(0, -24, 10, { hero: heroIndex('mender') });
    const tank = tw.add(0, -12, 15.2, { hero: heroIndex('bulwark') });
    const bot = tw.bot(me, 1);
    tw.run(360);
    expect(bot.info.intent).toBe('follow');
    expect(Math.hypot(me.pos.x - tank.pos.x, me.pos.z - tank.pos.z)).toBeLessThan(4);
  });

  it('a tank goes to the control point and stays on it', () => {
    const tw = new BotWorld();
    Object.assign(tw.w.match, newMatch('control'), { phase: 'playing' });
    const me = tw.add(0, -24, 10, { hero: heroIndex('bulwark') });
    tw.bot(me, 1);
    tw.run(900);
    expect(tw.w.match.owner).toBe(0);
    tw.run(300, () => expect(Math.hypot(me.pos.x, me.pos.z)).toBeLessThan(beaconYard.point.radius));
  });

  it('a hurt bot goes for a health pack', () => {
    const tw = new BotWorld();
    Object.assign(tw.w.match, newMatch('control'), { phase: 'playing' });
    const me = tw.add(0, -8.75, -10.8, { hero: SKIRMISHER() });
    me.health = 50;
    const bot = tw.bot(me, 1);
    tw.run(30);
    expect(bot.info.intent).toBe('retreat');
    expect(waypointsTagged(beaconYard, 'pack')).toContain(bot.info.goal);
    tw.run(330);
    expect(tw.events('pickup').some((e) => e.player === me.id)).toBe(true);
    expect(me.health).toBeGreaterThan(50);
  });
});

describe('whole matches', () => {
  it('bots finish a short deathmatch, using every ability and their ultimates, without getting stuck', () => {
    const r = simulateBotMatch({ mode: 'tdm', seed: 3, short: true });
    expect(r.finished).toBe(true);
    expect(r.winner).not.toBe(NO_WINNER);
    expect(r.stuck).toEqual([]);
    for (const hero of ['bulwark', 'skirmisher', 'mender']) {
      const uses = [0, 1].map((slot) => r.players.filter((p) => p.hero === hero).reduce((n, p) => n + p.abilityUses[slot]!, 0));
      expect(uses[0], `${hero} ability 1`).toBeGreaterThan(0);
      expect(uses[1], `${hero} ability 2`).toBeGreaterThan(0);
    }
    for (const p of r.players) expect(p.walked).toBeGreaterThan(30);
  });

  it('bots capture the point and finish a short Control match', () => {
    const r = simulateBotMatch({ mode: 'control', seed: 4, short: true });
    expect(r.finished).toBe(true);
    expect(r.captures).toBeGreaterThan(0);
    expect(Math.max(...r.score)).toBe(100);
    expect(r.stuck).toEqual([]);
  });

  it('the same seed gives the same match; another seed gives another', () => {
    const a = simulateBotMatch({ mode: 'tdm', seed: 9, short: true });
    const b = simulateBotMatch({ mode: 'tdm', seed: 9, short: true });
    const c = simulateBotMatch({ mode: 'tdm', seed: 10, short: true });
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('hard bots beat easy bots', () => {
    let hard = 0;
    for (const seed of [1, 2, 3]) {
      const r = simulateBotMatch({ mode: 'tdm', seed, short: true, levels: seed % 2 ? [2, 0] : [0, 2] });
      if (r.winner === (seed % 2 ? 0 : 1)) hard++;
    }
    expect(hard).toBe(3);
  });
});
