import { beforeAll, describe, expect, it } from 'vitest';
import { bulwark } from '../heroes/bulwark';
import { hexer } from '../heroes/hexer';
import { longshot } from '../heroes/longshot';
import { mender } from '../heroes/mender';
import { ravager } from '../heroes/ravager';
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
import { emptyInput, hasStatus, type PlayerState } from '../sim/types';
import { statsOf } from '../sim/world';
import { BOT_LEVELS, abilityUse, createBot, preferredRange, weaponReach, type Bot } from './bot';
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

  it('backs away from an enemy at arm\'s length only while there is room: in a corner it sidesteps and fights', () => {
    // The corner of a dead end by the north wall of the yard, found by a bot match; the enemy stands in its mouth.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const tw = new BotWorld();
      const me = tw.add(0, -9.42, -19.58, { hero: heroIndex('bulwark'), yaw: yawFromDir(0, 1) });
      const foe = tw.add(1, -9.42, -17.5, { hero: heroIndex('ravager') });
      tw.bot(me, 2, seed);
      const from = { ...me.pos };
      let moved = 0;
      tw.run(120, () => {
        const off = Math.hypot(me.pos.x - from.x, me.pos.z - from.z);
        // While its back is against the wall it does not walk backward.
        if (off < 0.05 && tw.w.tick <= 45) expect(tw.inputs.get(me.id)!.moveZ, `seed ${seed} tick ${tw.w.tick}`).toBeGreaterThan(-0.5);
        moved = Math.max(moved, off);
      });
      expect(moved, `seed ${seed}`).toBeGreaterThan(1);
      expect(foe.health, `seed ${seed}`).toBeLessThan(maxHealthOf(tw.env, foe));
    }
    // In the open it does give ground.
    const tw = new BotWorld(testArena);
    const me = tw.add(0, 0, 20, { hero: heroIndex('bulwark'), yaw: yawFromDir(1, 0) });
    const foe = tw.add(1, 2, 20, { hero: heroIndex('ravager') });
    tw.bot(me, 2, 1);
    tw.run(60);
    expect(Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z)).toBeGreaterThan(2.8);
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

describe('the second trio', () => {
  it('works out what the new kits are for', () => {
    expect([ravager.ability1, ravager.ability2, ravager.ultimate].map(abilityUse)).toEqual(['engage', 'recover', 'disrupt']);
    expect([longshot.ability1, longshot.ability2, longshot.ultimate].map(abilityUse)).toEqual(['mobility', 'trap', 'attack']);
    expect([hexer.ability1, hexer.ability2, hexer.ultimate].map(abilityUse)).toEqual(['healAlly', 'bombard', 'rally']);
  });

  it('fists fight at arm\'s length, a beam close in, and a charged rifle from further off than a carbine', () => {
    expect(preferredRange(ravager)).toBeLessThan(ravager.primary.primitive.kind === 'melee' ? ravager.primary.primitive.range : 0);
    expect(preferredRange(hexer)).toBeLessThan(weaponReach(hexer));
    expect(preferredRange(longshot)).toBeGreaterThan(preferredRange(skirmisher) * 1.5);
    expect(weaponReach(mender)).toBe(90);
  });

  it('a brawler closes with its enemy and beats on it', () => {
    const tw = new BotWorld(testArena);
    const me = tw.add(0, -6, 20, { hero: heroIndex('ravager'), yaw: yawFromDir(12, 0) });
    const foe = tw.add(1, 6, 20, { hero: heroIndex('bulwark') });
    tw.bot(me, 1);
    // The enemy is kept on its feet, so that there is someone to beat on for as long as the test watches.
    const dealt = (): number => statsOf(tw.w, me.id).damage;
    const patchUp = (): void => {
      if (foe.health < 200) foe.health = maxHealthOf(tw.env, foe);
    };
    tw.run(300, patchUp);
    expect(Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z)).toBeLessThan(3.2);
    expect(dealt()).toBeGreaterThanOrEqual(160);
    // Once in reach it stays there and keeps swinging: at least three of the next four swings land.
    const before = dealt();
    tw.run(120, () => {
      patchUp();
      expect(Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z)).toBeLessThan(4.5);
    });
    expect(dealt() - before).toBeGreaterThanOrEqual(3 * 45);
  });

  it('a brawler on its way to the point turns aside for an enemy its fists cannot reach; a rifle shoots and walks on', () => {
    const pass = (hero: string): { hurt: number; nearest: number } => {
      const tw = new BotWorld(testArena);
      Object.assign(tw.w.match, newMatch('control'), { phase: 'playing' });
      // The way to the point runs along z = 4; the enemy stands seven metres to one side of it.
      const me = tw.add(0, -20, 0, { hero: heroIndex(hero), yaw: yawFromDir(1, 0) });
      const foe = tw.add(1, -10, -3, { hero: heroIndex('bulwark') });
      tw.bot(me, 1);
      let nearest = Infinity;
      tw.run(300, () => {
        me.cd[0] = 600; // on foot: the leap would cover the gap by itself
        nearest = Math.min(nearest, Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z));
      });
      return { hurt: maxHealthOf(tw.env, foe) - foe.health, nearest };
    };
    const brawler = pass('ravager');
    expect(brawler.nearest).toBeLessThan(3);
    expect(brawler.hurt).toBeGreaterThanOrEqual(4 * 45);
    const rifle = pass('skirmisher');
    expect(rifle.nearest).toBeGreaterThan(6);
    expect(rifle.hurt).toBeGreaterThan(100);
  });

  it('a brawler holding the point goes for an enemy who steps onto it, and stays on it', () => {
    const tw = new BotWorld();
    Object.assign(tw.w.match, newMatch('control'), { phase: 'playing' });
    const c = beaconYard.point.center;
    const me = tw.add(0, c.x - 3.5, c.z, { hero: heroIndex('ravager'), y: c.y, yaw: yawFromDir(1, 0) });
    const foe = tw.add(1, c.x + 3.5, c.z, { hero: heroIndex('bulwark'), y: c.y });
    const bot = tw.bot(me, 1);
    const uses = bot.info.abilityUses;
    // Watch the fists alone: the leap would cover the gap by itself.
    tw.run(240, () => {
      me.cd[0] = 600;
      expect(Math.hypot(me.pos.x - c.x, me.pos.z - c.z)).toBeLessThan(beaconYard.point.radius + 0.5);
    });
    expect(uses[0]).toBe(0);
    expect(Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z)).toBeLessThan(3.2);
    expect(foe.health).toBeLessThan(maxHealthOf(tw.env, foe) - 100);
  });

  it('a brawler holding the point spends its slam on a single enemy contesting it, but keeps it for two out in the open', () => {
    const slam = (onThePoint: boolean): number => {
      const tw = new BotWorld();
      Object.assign(tw.w.match, newMatch(onThePoint ? 'control' : 'tdm'), { phase: 'playing' });
      const c = onThePoint ? beaconYard.point.center : { x: -20, y: 0, z: 12 };
      const me = tw.add(0, c.x - 1.5, c.z, { hero: heroIndex('ravager'), y: c.y, yaw: yawFromDir(1, 0) });
      tw.add(1, c.x + 1.5, c.z, { hero: heroIndex('bulwark'), y: c.y });
      me.ult = ravager.ultimate.chargeCost;
      const bot = tw.bot(me, 2);
      tw.run(120);
      expect(me.health).toBe(ravager.stats.health); // nothing made it desperate
      return bot.info.abilityUses[2];
    };
    expect(slam(true)).toBe(1);
    expect(slam(false)).toBe(0);
  });

  it('a sharpshooter charges every shot to the full, lets go only when it will hit, and does not close in', () => {
    const tw = new BotWorld(testArena);
    const me = tw.add(0, -12, 20, { hero: heroIndex('longshot'), yaw: yawFromDir(24, 0) });
    const foe = tw.add(1, 12, 20, { hero: heroIndex('bulwark') });
    const bot = tw.bot(me, 2, 3);
    let aimed = 0, seq = 0, nearest = Infinity;
    tw.run(300, () => {
      if (me.shotSeq !== seq && bot.info.targetId === foe.id) {
        // A shot at an enemy in view: it lands, with the whole charge behind it.
        aimed++;
        const hit = tw.events('hit').filter((e) => e.attacker === me.id);
        expect(hit).toHaveLength(1);
        expect(hit[0]!.crit ? hit[0]!.amount / 2 : hit[0]!.amount).toBeCloseTo(120, 4);
      }
      seq = me.shotSeq;
      tw.drain();
      nearest = Math.min(nearest, Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z));
      foe.health = maxHealthOf(tw.env, foe);
    });
    expect(aimed).toBeGreaterThanOrEqual(2);
    expect(nearest).toBeGreaterThan(18);
  });

  it('a sharpshooter backs away from an enemy who gets close', () => {
    const tw = new BotWorld(testArena);
    const me = tw.add(0, -4, 20, { hero: heroIndex('longshot'), yaw: yawFromDir(8, 0) });
    const foe = tw.add(1, 4, 20, { hero: heroIndex('bulwark') });
    tw.bot(me, 1);
    tw.run(180);
    expect(Math.hypot(me.pos.x - foe.pos.x, me.pos.z - foe.pos.z)).toBeGreaterThan(12);
  });

  it('a debuffing support drops its field on the enemy and sets its healing note on a hurt teammate', () => {
    const tw = new BotWorld(testArena);
    const me = tw.add(0, -6, 20, { hero: heroIndex('hexer'), yaw: yawFromDir(12, 0) });
    const ally = tw.add(0, -3, 22, { hero: heroIndex('bulwark') });
    const foe = tw.add(1, 6, 20, { hero: heroIndex('bulwark') });
    ally.health = 150;
    const bot = tw.bot(me, 1);
    let weakened = false, mending = false;
    tw.run(360, () => {
      weakened ||= hasStatus(foe, 'vulnerable');
      mending ||= ally.statuses.some((s) => s.type === 'regen' && s.src === me.id);
    });
    expect(bot.info.abilityUses[0]).toBeGreaterThan(0);
    expect(bot.info.abilityUses[1]).toBeGreaterThan(0);
    expect(weakened).toBe(true);
    expect(mending).toBe(true);
    expect(foe.health).toBeLessThan(maxHealthOf(tw.env, foe)); // and sings at them besides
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

  it('a hurt support under fire keeps its ally-or-self ability for itself when its teammate does not need it', () => {
    for (const hero of ['mender', 'hexer']) {
      const tw = new BotWorld(testArena);
      // Walking up behind its tank, so the tank is what the crosshair rests on.
      const me = tw.add(0, -6, 20, { hero: heroIndex(hero), yaw: yawFromDir(1, 0) });
      const tank = tw.add(0, 2, 20, { hero: heroIndex('bulwark') });
      me.health = 110;
      const bot = tw.bot(me, 1);
      const slot = [HEROES[me.hero]!.ability1, HEROES[me.hero]!.ability2].findIndex((a) => abilityUse(a) === 'healAlly');
      let mine = false, theirs = false;
      tw.run(120, () => {
        if (bot.info.abilityUses[slot] === 0) me.health -= 0.6; // something is shooting at it
        mine ||= me.bonusHealth > 0 || hasStatus(me, 'regen');
        theirs ||= tank.bonusHealth > 0 || hasStatus(tank, 'regen');
      });
      expect(bot.info.abilityUses[slot], hero).toBe(1);
      expect(mine, hero).toBe(true);
      expect(theirs, hero).toBe(false);
    }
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
