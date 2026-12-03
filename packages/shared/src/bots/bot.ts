import { DT, TICK_RATE, secToTicks } from '../constants';
import type { AbilityDef, Effect, HeroDef, Primitive } from '../heroes/types';
import type { MapDef } from '../maps/types';
import { onPoint } from '../match/match';
import { Prng } from '../math/prng';
import { datan2, dcos, dsin } from '../math/trig';
import { pitchFromDir, wrapAngle, yawFromDir, type Vec3 } from '../math/vec';
import { inSpawnRoom } from '../sim/combat';
import { TUNING } from '../sim/tuning';
import { Btn, SLOT_NONE, hasStatus, isDisabled, type PlayerState } from '../sim/types';
import type { SimEnv, WorldState } from '../sim/world';
import type { BotInput, Brain } from './brain';
import { clearWalk, findPath, followRoute, homeSideWeight, nearestWaypoint, pathLength, routeBackVia, routeTo, waypointsTagged, type NodeWeight, type Route } from './nav';

/** How good a bot is. All of it is data. */
export interface BotLevel {
  name: string;
  /** Ticks between first seeing an enemy and being able to fire at it. */
  reactionTicks: number;
  /** Size of the aim wobble, radians. */
  aimError: number;
  /** How fast the aim follows, radians per second. */
  turnRate: number;
  /** Ticks between looks at whether an ability should be used. */
  abilityEvery: number;
  /** 0..1: how much of the needed lead on a moving target is applied. */
  lead: number;
  /** Chance of aiming for the head when choosing where to shoot. */
  headshots: number;
}

export const BOT_LEVELS: readonly BotLevel[] = [
  { name: 'Easy', reactionTicks: 36, aimError: 0.06, turnRate: 3.5, abilityEvery: 80, lead: 0.3, headshots: 0 },
  { name: 'Medium', reactionTicks: 20, aimError: 0.025, turnRate: 6, abilityEvery: 36, lead: 0.7, headshots: 0.1 },
  { name: 'Hard', reactionTicks: 10, aimError: 0.01, turnRate: 10, abilityEvery: 14, lead: 1, headshots: 0.35 },
];

/** What an ability is for, worked out from its primitives. This is all a bot knows about a kit. */
export type AbilityUse =
  /** Aim at an enemy and use it. */
  | 'attack'
  /** Lobbed or placed at an enemy's feet. */
  | 'bombard'
  /** Jump or dash at an enemy. */
  | 'engage'
  /** Movement with no target: close distance, dodge or escape. */
  | 'mobility'
  /** Use when taking fire. */
  | 'defend'
  /** Use when fighting. */
  | 'boost'
  /** Use when you are hurt. */
  | 'recover'
  /** Heals allies around a spot. */
  | 'healArea'
  /** Aim at an ally who needs it. */
  | 'healAlly'
  /** Helps allies around you fight. */
  | 'rally'
  /** Affects enemies around you. */
  | 'disrupt'
  /** Left somewhere for an enemy to find. */
  | 'trap'
  /** A place of safety for the team. */
  | 'sanctuary';

const has = (effects: readonly Effect[], kind: Effect['kind']): boolean => effects.some((e) => e.kind === kind);
const hasStatusEffect = (effects: readonly Effect[], names: readonly string[]): boolean => effects.some((e) => e.kind === 'status' && names.includes(e.status));

export const abilityUse = (a: AbilityDef): AbilityUse => {
  const p = a.primitives[0];
  if (!p) return 'boost';
  switch (p.kind) {
    case 'hitscan':
    case 'beam':
    case 'melee':
      return 'attack';
    case 'projectile':
      return p.gravity > 0 || p.splash ? 'bombard' : 'attack';
    case 'dash':
      return p.direction === 'aim' ? 'engage' : 'mobility';
    case 'leap':
      return p.mode === 'toPoint' ? 'engage' : 'mobility';
    case 'barrier':
      return p.shape === 'dome' ? 'sanctuary' : 'defend';
    case 'zone':
      if (p.affects === 'allies') return 'healArea';
      return p.placement === 'groundPoint' ? 'bombard' : 'disrupt';
    case 'mine':
      return 'trap';
    case 'selfBuff':
      if (hasStatusEffect(p.effects, ['damageReduction'])) return 'defend';
      if (has(p.effects, 'heal') || hasStatusEffect(p.effects, ['regen']) || has(p.effects, 'bonusHealth')) return 'recover';
      return 'boost';
    case 'allyBuff':
      return 'healAlly';
    case 'areaBuff':
      if (p.affects === 'enemies') return 'disrupt';
      return has(p.effects, 'heal') ? 'healArea' : 'rally';
  }
};

/** Past this a single-shot weapon stops closing in, however far its full damage reaches. */
const RIFLE_RANGE = 15;

/** The distance a hero likes to fight at, from its weapon. */
export const preferredRange = (hero: HeroDef): number => {
  const p = hero.primary.primitive;
  switch (p.kind) {
    case 'hitscan':
      // Well inside full damage, and near enough to hit: pellets want to be closer than a rifle.
      if (p.falloff) return p.rays > 1 ? p.falloff.start * 0.7 : Math.min(RIFLE_RANGE, p.falloff.start * 0.8);
      return Math.min(30, p.range * 0.5);
    case 'projectile':
      return p.gravity > 0 ? 10 : 14;
    case 'beam':
      return p.range * 0.65;
    case 'melee':
      return p.range * 0.7;
  }
};

/** How far a hero's weapon can hurt anyone at all. */
export const weaponReach = (hero: HeroDef): number => {
  const p = hero.primary.primitive;
  return p.kind === 'projectile' ? p.speed * p.lifetime : p.range;
};

/** A slow, charged shot is worth lining up on the head: added to the level's chance of trying. */
const CHARGED_HEADSHOTS = 0.4;
/** How much of the target's half-width the aim may be off by when a charged shot is let go. */
const CHARGED_AIM = 0.8;
/** A charged weapon is kept charged this long after the target is lost, then let go. */
const CHARGE_HOLD_TICKS = 2 * TICK_RATE;

/** Counters a bot keeps about itself, for tests and balance statistics. */
export interface BotInfo {
  /** Uses of ability 1, ability 2 and the ultimate. */
  abilityUses: [number, number, number];
  /** What the bot is trying to do, in a word. */
  intent: 'idle' | 'objective' | 'follow' | 'fight' | 'heal' | 'retreat' | 'hunt';
  targetId: number;
  goal: number;
  repaths: number;
}

export interface Bot extends Brain {
  readonly info: BotInfo;
  readonly level: BotLevel;
}

const eyeOf = (p: PlayerState): Vec3 => ({ x: p.pos.x, y: p.pos.y + TUNING.eyeHeight, z: p.pos.z });
const chestOf = (p: PlayerState, scale: number): Vec3 => ({ x: p.pos.x, y: p.pos.y + 1.0 * scale, z: p.pos.z });
const headOf = (p: PlayerState, scale: number): Vec3 => ({ x: p.pos.x, y: p.pos.y + TUNING.headCenter * scale, z: p.pos.z });
const flat = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
};
const healthFrac = (env: SimEnv, p: PlayerState): number => p.health / env.heroes[p.hero]!.stats.health;

const SLOT_BTN = [Btn.Ability1, Btn.Ability2, Btn.Ultimate] as const;
const UNDER_FIRE_TICKS = 90;
const LOW_HEALTH = 0.35;
/** A support spends an ally-or-self ability on itself below this share of its health. */
const SELF_CARE = 0.7;
const SEE_RANGE = 55;
/** A detour may be at most this many times the length of the direct way. */
const DETOUR_LIMIT = 1.5;
/** A support walks straight to a teammate it can see within this distance, and stops this close. */
/** Routes through the enemy's half count this much longer, so equal ways round go by our own side. */
const ENEMY_HALF_COST = 1.15;
/** How far a wedged bot looks for the most open way out. */
const ESCAPE_LOOK = 8;
/** Backing away from an enemy needs this much clear floor behind. */
const BACK_ROOM = 1.5;
/** An enemy the weapon cannot reach is run down when it is no further off than this and the way is clear. */
const CHASE_RANGE = 12;
const FOLLOW_SIGHT = 18;
const FOLLOW_GAP = 3.5;

/**
 * A bot: a pure, seeded decision-maker that turns the world into one tick of input for its hero.
 * It plays any hero from the hero's data alone (role, weapon, what each ability is for).
 */
export const createBot = (levelIndex: number, seed: number): Bot => {
  const level = BOT_LEVELS[Math.max(0, Math.min(BOT_LEVELS.length - 1, levelIndex))]!;
  const rng = new Prng(seed);
  const info: BotInfo = { abilityUses: [0, 0, 0], intent: 'idle', targetId: -1, goal: -1, repaths: 0 };

  let t = rng.int(30); // stagger periodic work between bots
  let yaw = 0, pitch = 0, haveAim = false;
  let errYaw = 0, errPitch = 0, errYawGoal = 0, errPitchGoal = 0, errUntil = 0;
  let route: Route | null = null;
  let goal = -1, goalUntil = 0, via = -1;
  let targetId = -1, canFireAt = 0, aimHead = false;
  const lastSeen = new Map<number, { tick: number; pos: Vec3 }>();
  let lastHealth = 0, underFireUntil = 0, attackerYaw = 0;
  let strafe = 1, strafeUntil = 0;
  let lastX = 0, lastZ = 0, lastMoveCheck = 0, stuck = 0, shoveUntil = 0, shoveDir = 1, jumpNow = false, escapeUntil = 0, escapeYaw = 0, wantedMove = false;
  let prevButtons = 0;
  let heroIndex = -1;
  let uses: AbilityUse[] = [];
  let range = 12, reach = 12;
  let chargeHoldUntil = 0;
  let wasAlive = false;
  /** What the bot is going somewhere for; a fight may interrupt it without replacing it. */
  let plan: BotInfo['intent'] = 'idle';
  let leadId = -1;
  let weight: NodeWeight | undefined, weightFor = -1, weightMap: MapDef | null = null;

  const pickGoal = (w: WorldState, env: SimEnv, self: PlayerState, hero: HeroDef, allies: PlayerState[], frac: number): number => {
    const map = env.map;
    // Hurt and a pack is waiting: go and get it.
    if (frac < LOW_HEALTH + 0.1) {
      const packs = waypointsTagged(map, 'pack');
      let best = -1, bestD = 40;
      for (const wp of packs) {
        const at = map.waypoints[wp]!.pos;
        const pack = map.healthPacks.findIndex((h) => Math.abs(h.x - at.x) < 0.5 && Math.abs(h.z - at.z) < 0.5);
        if (pack < 0 || (w.packs[pack] ?? 0) > 0) continue;
        const d = flat(self.pos, at);
        if (d < bestD) {
          bestD = d;
          best = wp;
        }
      }
      if (best >= 0) {
        plan = 'retreat';
        return best;
      }
    }
    // Supports stay with a teammate, the tank for choice.
    // (Another support is nobody to follow: two of them would trail each other in circles.)
    const leaders = hero.role === 'support' ? allies.filter((a) => env.heroes[a.hero]!.role !== 'support') : [];
    if (leaders.length > 0) {
      let lead = leaders[0]!;
      for (const a of leaders) {
        const aTank = env.heroes[a.hero]!.role === 'tank', lTank = env.heroes[lead.hero]!.role === 'tank';
        if ((aTank && !lTank) || (aTank === lTank && flat(a.pos, self.pos) < flat(lead.pos, self.pos))) lead = a;
      }
      if (!inSpawnRoom(env, lead) || inSpawnRoom(env, self)) {
        plan = 'follow';
        leadId = lead.id;
        return nearestWaypoint(map, null, lead.pos);
      }
    }
    if (w.match.mode === 'tdm') {
      // Go where an enemy was last seen; failing that, toward the middle or a flank.
      let best = -1, bestTick = -1;
      for (const [id, seen] of lastSeen) {
        const node = nearestWaypoint(map, null, seen.pos);
        // Been there and found nobody: stop looking in that spot.
        if (flat(seen.pos, self.pos) < 4 || flat(map.waypoints[node]!.pos, self.pos) < 2.5) lastSeen.delete(id);
        else if (seen.tick > bestTick && w.players.some((p) => p.id === id && p.alive)) {
          bestTick = seen.tick;
          best = node;
        }
      }
      plan = 'hunt';
      if (best >= 0 && w.tick - bestTick < 10 * TICK_RATE) return best;
      const spots = [...waypointsTagged(map, 'point'), ...waypointsTagged(map, 'flank'), ...waypointsTagged(map, 'pack')];
      return spots.length > 0 ? rng.pick(spots) : 0;
    }
    plan = 'objective';
    const points = waypointsTagged(map, 'point');
    if (points.length === 0) return 0;
    // Keep a point node already chosen; otherwise the nearest one, with some variety.
    if (goal >= 0 && points.includes(goal)) return goal;
    return rng.next() < 0.6 ? points.reduce((a, b) => (flat(self.pos, map.waypoints[a]!.pos) <= flat(self.pos, map.waypoints[b]!.pos) ? a : b)) : rng.pick(points);
  };

  const think = (w: WorldState, env: SimEnv, self: PlayerState): BotInput => {
    t++;
    const hero = env.heroes[self.hero]!;
    if (heroIndex !== self.hero) {
      heroIndex = self.hero;
      uses = [abilityUse(hero.ability1), abilityUse(hero.ability2), abilityUse(hero.ultimate)];
      range = preferredRange(hero);
      reach = weaponReach(hero);
    }
    if (!haveAim) {
      yaw = self.yaw;
      pitch = 0;
      haveAim = true;
    }
    if (!self.alive) {
      wasAlive = false;
      route = null;
      targetId = -1;
      info.intent = 'idle';
      prevButtons = 0;
      return { moveX: 0, moveZ: 0, yaw, pitch, buttons: 0 };
    }
    const map = env.map;
    if (weightFor !== self.team || weightMap !== map) {
      weight = homeSideWeight(map, self.team, ENEMY_HALF_COST);
      weightFor = self.team;
      weightMap = map;
    }
    if (!wasAlive) {
      // Fresh out of the spawn room: face the way we spawned and maybe plan a detour.
      wasAlive = true;
      yaw = self.yaw;
      pitch = 0;
      route = null;
      goal = -1;
      lastHealth = self.health;
      underFireUntil = 0;
      const detours = [...waypointsTagged(map, 'flank'), ...waypointsTagged(map, 'high')].filter((i) => (self.team === 0 ? map.waypoints[i]!.pos.x <= 0.1 : map.waypoints[i]!.pos.x >= -0.1));
      const chance = hero.role === 'damage' ? 0.55 : hero.role === 'tank' ? 0.1 : 0;
      via = w.match.mode === 'control' && detours.length > 0 && rng.next() < chance ? rng.pick(detours) : -1;
      lastX = self.pos.x;
      lastZ = self.pos.z;
      lastMoveCheck = t;
      stuck = 0;
    }
    const scaleOf = (p: PlayerState): number => env.heroes[p.hero]!.stats.hitboxScale;
    const eye = eyeOf(self);
    const frac = healthFrac(env, self);

    // --- Perception -----------------------------------------------------------------------
    const enemies: PlayerState[] = [];
    const allies: PlayerState[] = [];
    for (const o of w.players) {
      if (o.id === self.id || !o.alive) continue;
      if (o.team === self.team) {
        allies.push(o);
        continue;
      }
      const d = flat(self.pos, o.pos);
      if (d > SEE_RANGE) continue;
      // Seen if in front, close, or we are being shot.
      const off = Math.abs(wrapAngle(yawFromDir(o.pos.x - self.pos.x, o.pos.z - self.pos.z) - yaw));
      if (off > 1.2 && d > 9 && t > underFireUntil) continue;
      if (!env.col.lineOfSight(eye, chestOf(o, scaleOf(o)))) continue;
      enemies.push(o);
      lastSeen.set(o.id, { tick: w.tick, pos: { ...o.pos } });
    }
    if (self.health < lastHealth - 0.5) {
      underFireUntil = t + UNDER_FIRE_TICKS;
      // Turn toward the likeliest attacker when none is in view.
      if (enemies.length === 0) {
        let near: PlayerState | null = null;
        for (const o of w.players) if (o.alive && o.team !== self.team && (!near || flat(o.pos, self.pos) < flat(near.pos, self.pos))) near = o;
        if (near) attackerYaw = yawFromDir(near.pos.x - self.pos.x, near.pos.z - self.pos.z);
      }
    }
    lastHealth = self.health;
    const underFire = t <= underFireUntil;

    // --- Target ---------------------------------------------------------------------------
    let target: PlayerState | null = null;
    let targetD = Infinity;
    const current = enemies.find((e) => e.id === targetId) ?? null;
    for (const e of enemies) {
      // Prefer close and already-hurt enemies.
      const score = flat(self.pos, e.pos) * (0.5 + 0.5 * healthFrac(env, e)) * (e.id === targetId ? 0.7 : 1);
      if (score < targetD && !hasStatus(e, 'spawnProtection')) {
        targetD = score;
        target = e;
      }
    }
    if (!target && current && !hasStatus(current, 'spawnProtection')) target = current;
    if (target && target.id !== targetId) {
      targetId = target.id;
      canFireAt = t + level.reactionTicks + rng.int(6);
      aimHead = rng.next() < level.headshots + (hero.primary.mode === 'charge' && hero.primary.primitive.kind === 'hitscan' && hero.primary.primitive.critMult > 1 ? CHARGED_HEADSHOTS : 0);
    }
    if (!target) targetId = -1;
    info.targetId = targetId;
    const dist = target ? flat(self.pos, target.pos) : Infinity;

    // --- Who needs healing ----------------------------------------------------------------
    const prim = hero.primary.primitive;
    const healsWithPrimary = prim.kind === 'projectile' && !!prim.onHitAlly && has(prim.onHitAlly, 'heal');
    let patient: PlayerState | null = null;
    let patientFrac = 0.9;
    if (hero.role === 'support') {
      for (const a of allies) {
        const f = healthFrac(env, a);
        if (f < patientFrac && flat(a.pos, self.pos) < 30 && env.col.lineOfSight(eye, chestOf(a, scaleOf(a)))) {
          patientFrac = f;
          patient = a;
        }
      }
    }
    const healing = !!patient && healsWithPrimary && (!target || patientFrac < 0.6 || dist > range * 1.6);

    // --- Where to go ----------------------------------------------------------------------
    if (t >= goalUntil || goal < 0 || !route) {
      const want = pickGoal(w, env, self, hero, allies, frac);
      goalUntil = t + 45 + rng.int(30);
      if (want !== goal || !route) {
        goal = want;
        // A planned detour comes first, once.
        if (via >= 0 && plan === 'objective') {
          // Take the detour only if it is a real way to the goal, not a long way round.
          const from = nearestWaypoint(map, env.col, self.pos);
          const direct = pathLength(map, findPath(map, from, goal, weight));
          const round = pathLength(map, findPath(map, from, via, weight)) + pathLength(map, findPath(map, via, goal, weight));
          if (round > direct * DETOUR_LIMIT) via = -1;
        }
        const first = via >= 0 && plan === 'objective' ? via : goal;
        route = routeTo(map, env.col, self.pos, first, weight);
        info.repaths++;
      }
    }
    info.goal = goal;
    let walkYaw = route ? followRoute(map, route, self.pos) : null;
    if (walkYaw === null && via >= 0 && route) {
      // Detour reached: on to the real goal.
      via = -1;
      route = routeTo(map, env.col, self.pos, goal, weight);
      walkYaw = followRoute(map, route, self.pos);
    }
    if (walkYaw === null && via < 0 && map.waypoints[goal]) {
      // The route is walked, but a fight or a fall may have carried us away from its end: plan again.
      const g = map.waypoints[goal]!.pos;
      const there = plan === 'objective' && w.match.mode === 'control' ? onPoint(map, self) : flat(self.pos, g) < 2.5 && Math.abs(self.pos.y - g.y) < 1.2;
      if (!there) {
        route = routeTo(map, env.col, self.pos, goal, weight);
        info.repaths++;
        walkYaw = followRoute(map, route, self.pos);
      }
    }
    if (walkYaw === null && w.match.mode === 'tdm') goalUntil = Math.min(goalUntil, t + 20);
    info.intent = plan;

    // --- Unstick --------------------------------------------------------------------------
    jumpNow = false;
    if (t - lastMoveCheck >= 30) {
      const moved = flat(self.pos, { x: lastX, y: 0, z: lastZ });
      const trying = (walkYaw !== null || wantedMove) && !isDisabled(self) && !hasStatus(self, 'hold');
      stuck = trying && moved < 0.6 ? stuck + 1 : 0;
      if (wantedMove && moved < 0.3) {
        // Sidestepping into a wall: go the other way.
        strafe = -strafe;
        strafeUntil = t + 40;
      }
      lastX = self.pos.x;
      lastZ = self.pos.z;
      lastMoveCheck = t;
      const escape = (ticks: number): void => {
        // Walk off in a direction with room for a body, for a moment.
        const open: number[] = [];
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          if (clearWalk(env.col, self.pos, { x: self.pos.x - dsin(a) * 2.5, y: self.pos.y, z: self.pos.z - dcos(a) * 2.5 })) open.push(a);
        }
        if (open.length > 0) escapeYaw = rng.pick(open);
        else {
          // Wedged in a corner, no line has room for both shoulders: take the way with the most space ahead.
          const chest = chestOf(self, 1);
          let far = -1;
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            const hit = env.col.raycast(chest, { x: -dsin(a), y: 0, z: -dcos(a) }, ESCAPE_LOOK);
            const d = hit ? hit.dist : ESCAPE_LOOK;
            if (d > far) {
              far = d;
              escapeYaw = a;
            }
          }
        }
        escapeUntil = t + ticks;
      };
      if (stuck === 1) {
        // Half a second in one place: hop and sidestep.
        jumpNow = true;
        shoveUntil = t + 20;
        shoveDir = rng.pick([-1, 1]);
      } else if (stuck === 2) {
        // A second: step clear, then back up to the last waypoint and approach again.
        const heading: number | undefined = route ? route.path[Math.min(route.at, route.path.length - 1)] : undefined;
        const dest = via >= 0 ? via : goal;
        escape(25);
        if (dest >= 0) route = (heading !== undefined ? routeBackVia(map, self.pos, heading, dest, weight) : null) ?? routeTo(map, env.col, self.pos, dest, weight);
        info.repaths++;
      } else if (stuck >= 3) {
        // Still stuck: give up on this goal for now.
        via = -1;
        goal = -1;
        goalUntil = 0;
        escape(40);
        jumpNow = true;
        stuck = 0;
      }
    }

    // --- Movement -------------------------------------------------------------------------
    if (t >= strafeUntil) {
      strafe = rng.pick([-1, 1]);
      strafeUntil = t + 25 + rng.int(50);
    }
    const c = map.point.center;
    const holdingPoint = w.match.mode === 'control' && plan === 'objective' && onPoint(map, self);
    const retreating = frac < LOW_HEALTH && underFire && hero.role !== 'tank';
    if (retreating && plan !== 'retreat') {
      // Hurt and under fire: fall back toward home (a pack was already preferred if one was near).
      const home = waypointsTagged(map, self.team === 0 ? 'spawnA' : 'spawnB')[0];
      if (home !== undefined && goal !== home) {
        goal = home;
        route = routeTo(map, env.col, self.pos, goal, weight);
        goalUntil = t + 120;
        walkYaw = followRoute(map, route, self.pos);
      }
      plan = 'retreat';
    }
    // World-space direction to move in (as a yaw), plus a sideways component relative to the aim.
    let moveYaw: number | null = walkYaw;
    let side = 0;
    let speed = 1;
    if (target && !retreating) {
      info.intent = healing ? 'heal' : plan === 'follow' ? 'follow' : 'fight';
      const toTarget = yawFromDir(target.pos.x - self.pos.x, target.pos.z - self.pos.z);
      const sameLevel = Math.abs(target.pos.y - self.pos.y) < 1.2;
      const objectiveFirst = w.match.mode === 'control' && hero.role !== 'support' && !holdingPoint && walkYaw !== null && dist > range * 0.5;
      // A weapon that does not reach the enemy is no use on the way past them: go and get them.
      const chase = !holdingPoint && dist > reach * 0.9 && dist < CHASE_RANGE && sameLevel && clearWalk(env.col, self.pos, target.pos);
      if (chase) {
        moveYaw = toTarget;
        side = strafe * 0.3;
      } else if (holdingPoint && dist > range && dist > reach * 0.8 && sameLevel && onPoint(map, target)) {
        // The weapon does not reach across the point: go to them, without leaving it.
        moveYaw = toTarget;
        side = strafe * 0.4;
      } else if (holdingPoint) {
        // Stay on the point: drift back toward its middle when near the edge.
        const out = flat(self.pos, c);
        moveYaw = out > map.point.radius - 1.6 ? yawFromDir(c.x - self.pos.x, c.z - self.pos.z) : null;
        side = strafe;
      } else if (objectiveFirst) {
        side = strafe * 0.6;
      } else if (dist > range * 1.15) {
        // Close in: straight at them on level ground, otherwise by the route.
        moveYaw = sameLevel && dist < 14 ? toTarget : (walkYaw ?? toTarget);
        side = strafe * 0.5;
      } else if (dist < range * 0.55 && hero.primary.primitive.kind !== 'melee') {
        // Give ground while there is ground to give; with a wall at our back, stand and fight.
        const back = wrapAngle(toTarget + Math.PI);
        const room = clearWalk(env.col, self.pos, { x: self.pos.x - dsin(back) * BACK_ROOM, y: self.pos.y, z: self.pos.z - dcos(back) * BACK_ROOM });
        moveYaw = room ? back : null;
        side = strafe;
      } else {
        moveYaw = null;
        side = strafe;
      }
    } else if (plan === 'follow') {
      const lead = allies.find((a) => a.id === leadId);
      const gap = lead ? flat(lead.pos, self.pos) : Infinity;
      if (lead && gap < FOLLOW_SIGHT && Math.abs(lead.pos.y - self.pos.y) < 1.2 && clearWalk(env.col, self.pos, lead.pos)) {
        // In plain view: walk straight to them, then keep loose beside them.
        moveYaw = gap > FOLLOW_GAP ? yawFromDir(lead.pos.x - self.pos.x, lead.pos.z - self.pos.z) : null;
        side = gap > FOLLOW_GAP ? 0 : strafe * 0.4;
      } else if (walkYaw === null) {
        side = strafe * 0.4;
      }
    } else if (holdingPoint && walkYaw === null) {
      const out = flat(self.pos, c);
      moveYaw = out > map.point.radius - 1.6 ? yawFromDir(c.x - self.pos.x, c.z - self.pos.z) : null;
      side = strafe * 0.5;
      speed = 0.6;
    }
    if (t < shoveUntil) side = shoveDir;
    if (t < escapeUntil) {
      // Wedged somewhere the route does not account for: walk off in a fresh direction for a moment.
      moveYaw = escapeYaw;
      side = 0;
      speed = 1;
    }

    wantedMove = moveYaw !== null || side !== 0;

    // --- Aim ------------------------------------------------------------------------------
    let wantYaw: number, wantPitch = 0;
    let trueYaw = 0, truePitch = 0, haveShot = false;
    const aimPerson = healing && patient ? patient : target;
    if (aimPerson) {
      const s = scaleOf(aimPerson);
      const at = aimPerson === target && aimHead ? headOf(aimPerson, s) : chestOf(aimPerson, s);
      let lead = 0, drop = 0, loft = 0;
      if (prim.kind === 'projectile') {
        const flight = flat(self.pos, aimPerson.pos) / prim.speed;
        lead = flight * level.lead;
        drop = 0.5 * prim.gravity * flight * flight;
        loft = ((prim.loftDeg ?? 0) * Math.PI) / 180;
      }
      const d = { x: at.x + aimPerson.vel.x * lead - eye.x, y: at.y + drop - eye.y, z: at.z + aimPerson.vel.z * lead - eye.z };
      trueYaw = yawFromDir(d.x, d.z);
      truePitch = pitchFromDir(d) - loft;
      haveShot = true;
      // The wobble: a slowly wandering offset, wider against targets moving across the view.
      if (t >= errUntil) {
        const across = Math.abs(aimPerson.vel.x * dcos(trueYaw) - aimPerson.vel.z * dsin(trueYaw));
        const size = level.aimError * (1 + across * 0.12);
        errYawGoal = rng.range(-size, size);
        errPitchGoal = rng.range(-size, size) * 0.6;
        errUntil = t + 18 + rng.int(24);
      }
      errYaw += (errYawGoal - errYaw) * 0.12;
      errPitch += (errPitchGoal - errPitch) * 0.12;
      wantYaw = trueYaw + errYaw;
      wantPitch = truePitch + errPitch;
    } else if (underFire && walkYaw === null) {
      wantYaw = attackerYaw;
    } else if (moveYaw !== null) {
      wantYaw = moveYaw;
    } else {
      // Nothing to do: look about.
      wantYaw = yaw + 0.015 * strafe;
    }
    // Walking with nothing to shoot turns briskly; tracking a target is limited by skill.
    const rate = (aimPerson ? level.turnRate : Math.max(level.turnRate, 7)) * DT;
    const dyaw = wrapAngle(wantYaw - yaw);
    yaw = wrapAngle(yaw + Math.max(-rate, Math.min(rate, dyaw)));
    pitch += Math.max(-rate, Math.min(rate, wantPitch - pitch));

    // --- Buttons --------------------------------------------------------------------------
    let buttons = 0;
    const offAim = haveShot ? Math.max(Math.abs(wrapAngle(trueYaw - yaw)), Math.abs(truePitch - pitch)) : Infinity;
    if (aimPerson && haveShot && !hasStatus(self, 'hold')) {
      const d = flat(self.pos, aimPerson.pos);
      const size = datan2(TUNING.bodyRadius * scaleOf(aimPerson) * 1.4, Math.max(1, d));
      let tolerance = size + level.aimError * 0.5;
      let inReach: boolean;
      if (prim.kind === 'hitscan') {
        tolerance += (prim.spreadDeg * Math.PI) / 180 / 2;
        inReach = d < prim.range;
      } else if (prim.kind === 'melee') {
        tolerance = 0.5;
        inReach = d < prim.range * 0.95 + 0.5;
      } else if (prim.kind === 'beam') {
        inReach = d < prim.range;
      } else {
        inReach = d < prim.speed * prim.lifetime * 0.9;
      }
      const ready = healing || t >= canFireAt;
      const charge = hero.primary.mode === 'charge' ? hero.primary.charge : undefined;
      if (charge) {
        // Hold to charge; let go only when it is full and the aim is true.
        // (A shot that took this long is not let go on a near thing: the aim must be on what it is aimed at.)
        const full = self.chargeTicks >= secToTicks(charge.maxTime);
        const charging = self.chargeTicks > 0;
        const mark = aimPerson === target && aimHead ? TUNING.headRadius : TUNING.bodyRadius;
        const onMark = offAim < datan2(mark * scaleOf(aimPerson) * CHARGED_AIM, Math.max(1, d));
        if (self.reloadTicks === 0 && (charging || (ready && inReach)) && !(full && ready && inReach && onMark)) buttons |= Btn.Primary;
        chargeHoldUntil = t + CHARGE_HOLD_TICKS;
      } else if (ready && inReach && offAim < tolerance && self.reloadTicks === 0) buttons |= Btn.Primary;
    } else if (self.chargeTicks > 0 && t < chargeHoldUntil && !hasStatus(self, 'hold')) {
      // Target lost mid-charge: keep it for a moment in case they come back.
      buttons |= Btn.Primary;
    }
    if (hero.primary.ammo > 0 && self.reloadTicks === 0) {
      if (self.ammo < 1 || (!aimPerson && self.ammo < hero.primary.ammo * 0.5)) buttons |= Btn.Reload;
    }

    // --- Abilities ------------------------------------------------------------------------
    let flickYaw: number | null = null, flickPitch = 0;
    const canAct = self.castSlot === SLOT_NONE && !isDisabled(self) && t >= canFireAt - level.reactionTicks;
    if (canAct && t % level.abilityEvery === 0) {
      const nearAllies = (r: number): PlayerState[] => allies.filter((a) => flat(a.pos, self.pos) <= r);
      const hurtNear = (r: number, below: number): number => (frac < below ? 1 : 0) + nearAllies(r).filter((a) => healthFrac(env, a) < below).length;
      const defs = [hero.ability1, hero.ability2, hero.ultimate];
      for (let slot = 2; slot >= 0 && flickYaw === null && (buttons & (Btn.Ability1 | Btn.Ability2 | Btn.Ultimate)) === 0; slot--) {
        const def = defs[slot]!;
        const ready = slot === 2 ? self.ult >= hero.ultimate.chargeCost && self.ultActiveTicks === 0 : self.cd[slot as 0 | 1] === 0;
        if (!ready) continue;
        const p = def.primitives[0] as Primitive | undefined;
        const ult = slot === 2;
        let go = false;
        const aimAt = (at: Vec3, extraDrop = 0, loftDeg = 0): void => {
          const d = { x: at.x - eye.x, y: at.y + extraDrop - eye.y, z: at.z - eye.z };
          flickYaw = yawFromDir(d.x, d.z);
          flickPitch = pitchFromDir(d) - (loftDeg * Math.PI) / 180;
        };
        switch (uses[slot]!) {
          case 'attack':
            if (target && offAim < 0.08 && p && (p.kind === 'hitscan' || p.kind === 'beam' || p.kind === 'melee') && dist < p.range * 0.9) go = true;
            if (target && p?.kind === 'projectile' && dist < p.speed * p.lifetime * 0.8) {
              aimAt(chestOf(target, scaleOf(target)));
              go = true;
            }
            break;
          case 'bombard':
            if (target && p) {
              if (p.kind === 'projectile') {
                const reach = p.speed * p.lifetime * 0.95;
                const safe = p.splash ? p.splash.radius + 1 : 2;
                if (dist > safe && dist < reach) {
                  const flight = dist / p.speed;
                  aimAt({ x: target.pos.x + target.vel.x * flight * level.lead, y: target.pos.y + 0.2, z: target.pos.z + target.vel.z * flight * level.lead }, 0.5 * p.gravity * flight * flight, p.loftDeg ?? 0);
                  go = true;
                }
              } else if (p.kind === 'zone' && dist < (p.range ?? 20) * 0.95) {
                aimAt({ x: target.pos.x, y: target.pos.y + 0.05, z: target.pos.z });
                go = true;
              }
            }
            break;
          case 'engage':
            if (target && p && frac > 0.45) {
              const jump = p.kind === 'leap' ? (p.maxRange ?? 12) : p.kind === 'dash' ? p.distance * 1.3 : 10;
              // Holding the point, jump only at someone who is on it too: a leap off it gives it away.
              if (dist > 4 && dist < jump && (!holdingPoint || onPoint(map, target))) {
                aimAt({ x: target.pos.x, y: target.pos.y + (p.kind === 'leap' ? 0.05 : 1), z: target.pos.z });
                go = true;
              }
            }
            break;
          case 'mobility':
            // Dodge under fire, chase a target out of reach, or get out when hurt.
            if ((underFire && rng.next() < 0.5) || (target && dist > range * 1.4) || retreating) go = moveYaw !== null || side !== 0 || p?.kind === 'leap';
            break;
          case 'defend':
            if (p?.kind === 'barrier') go = underFire && !!target && dist < 35 && offAim < 0.5;
            else go = underFire && frac < 0.8;
            if (ult && !go) go = underFire && frac < 0.5;
            break;
          case 'boost':
            go = !!target && dist < range * 1.6 && t >= canFireAt && frac > 0.3;
            break;
          case 'recover':
            go = frac < 0.6;
            break;
          case 'healArea': {
            const r = p && (p.kind === 'areaBuff' || p.kind === 'zone') ? p.radius : 6;
            const need = hurtNear(r, ult ? 0.6 : 0.75);
            go = need >= 2 || (frac < (ult ? 0.35 : 0.5) && (underFire || !ult));
            break;
          }
          case 'healAlly': {
            const r = p?.kind === 'allyBuff' ? p.range : 15;
            let who: PlayerState | null = null;
            for (const a of allies) {
              if (flat(a.pos, self.pos) > r * 0.95 || healthFrac(env, a) > 0.75) continue;
              if (!env.col.lineOfSight(eye, chestOf(a, scaleOf(a)))) continue;
              if (!who || healthFrac(env, a) < healthFrac(env, who)) who = a;
            }
            // With nobody under the crosshair it falls to ourselves: when we are the one who needs it
            // most, look at the ground so that it does.
            const selfNeed = frac < SELF_CARE && (underFire || frac < LOW_HEALTH + 0.1);
            if (selfNeed && (!who || frac < healthFrac(env, who))) {
              flickYaw = yaw;
              flickPitch = -1.2;
              go = true;
            } else if (who) {
              aimAt(chestOf(who, scaleOf(who)));
              go = true;
            }
            break;
          }
          case 'rally':
            go = !!target && nearAllies(p?.kind === 'areaBuff' ? p.radius : 8).length >= 1;
            break;
          case 'disrupt': {
            const r = p && (p.kind === 'areaBuff' || p.kind === 'zone') ? p.radius : 6;
            go = enemies.filter((e) => flat(e.pos, self.pos) < r * 0.9).length >= (ult ? 2 : 1);
            // One is enough when we are losing, or when it is contesting the point we hold.
            if (ult && !go) go = enemies.some((e) => flat(e.pos, self.pos) < r * 0.9 && (frac < 0.5 || (holdingPoint && onPoint(map, e))));
            break;
          }
          case 'trap':
            // Leave one on the objective, or behind us when chased.
            if (!target && (holdingPoint || rng.next() < 0.15)) {
              const f = { x: -dsin(yaw), z: -dcos(yaw) };
              aimAt({ x: self.pos.x + f.x * 4, y: self.pos.y, z: self.pos.z + f.z * 4 });
              go = true;
            } else if (target && dist < 8) {
              aimAt({ x: self.pos.x, y: self.pos.y, z: self.pos.z });
              flickPitch = -1.2;
              go = true;
            }
            break;
          case 'sanctuary':
            go = (enemies.length >= 2 && nearAllies(6).length >= 1) || (underFire && frac < 0.4) || (holdingPoint && underFire && enemies.length >= 1 && frac < 0.7);
            break;
        }
        if (go) {
          buttons |= SLOT_BTN[slot]!;
          info.abilityUses[slot as 0 | 1 | 2]++;
        } else {
          flickYaw = null;
        }
      }
    }
    // An ability button must be released before it can be pressed again.
    const abilityBits = Btn.Ability1 | Btn.Ability2 | Btn.Ultimate;
    buttons &= ~(prevButtons & abilityBits);
    if (jumpNow) buttons |= Btn.Jump;
    prevButtons = buttons;

    // An aimed ability is a flick: snap to it for this tick only.
    const outYaw = flickYaw ?? yaw;
    const outPitch = flickYaw !== null ? flickPitch : pitch;
    let moveX = side, moveZ = 0;
    if (moveYaw !== null) {
      const rel = moveYaw - outYaw;
      moveZ = dcos(rel) * speed;
      moveX = -dsin(rel) * speed + side * 0.7;
    }
    const limit = Math.PI / 2 - 0.05;
    return { moveX: Math.max(-1, Math.min(1, moveX)), moveZ: Math.max(-1, Math.min(1, moveZ)), yaw: outYaw, pitch: Math.max(-limit, Math.min(limit, outPitch)), buttons };
  };

  return { think, info, level };
};
