import { secToTicks } from '../constants';
import type { Effect } from '../heroes/types';
import type { Vec3 } from '../math/vec';
import { SLOT_PRIMARY } from './events';
import { SLOT_NONE, hasStatus, statusMag, type PlayerState, type StatusType } from './types';
import { findPlayer, statsOf, type SimCtx, type SimEnv } from './world';

/** Ticks a dead player waits before respawning. */
export const RESPAWN_TICKS = secToTicks(6);
/** Spawn protection lasts until the player leaves the spawn room or fires, but never longer than this. */
const SPAWN_PROTECTION_TICKS = secToTicks(30);

/** Add or refresh a status. Statuses of one type do not stack: the strongest wins and the duration refreshes. */
export const addStatus = (p: PlayerState, type: StatusType, mag: number, ticks: number, src: number): void => {
  for (const s of p.statuses) {
    if (s.type === type) {
      if (mag >= s.mag) {
        s.mag = mag;
        s.src = src;
      }
      if (ticks > s.ticks) s.ticks = ticks;
      return;
    }
  }
  p.statuses.push({ type, mag, ticks, src });
};

export const removeStatus = (p: PlayerState, type: StatusType): void => {
  if (p.statuses.length === 0) return;
  p.statuses = p.statuses.filter((s) => s.type !== type);
};

export const maxHealthOf = (env: SimEnv, p: PlayerState): number => env.heroes[p.hero]!.stats.health;

export interface DamageOpts {
  crit?: boolean;
  critMult?: number;
  /** Combined falloff and other source-side multipliers. */
  mult?: number;
  /** Ability slot credited with the damage (for the elimination feed). */
  slot?: number;
  /** Where the damage came from, for the victim's direction indicator. */
  from?: Vec3;
  /** Self-damage is allowed only when the ability says so. */
  allowSelf?: boolean;
}

/**
 * The one place damage is applied. Order of multipliers:
 * base x source multiplier (falloff) x critical x attacker boost x target vulnerability x target reduction.
 * Bonus health absorbs damage before health. Returns the damage actually dealt.
 */
export const applyDamage = (ctx: SimCtx, attackerId: number, victim: PlayerState, base: number, opts: DamageOpts = {}): number => {
  if (!victim.alive || base <= 0) return 0;
  const attacker = findPlayer(ctx.w, attackerId);
  const self = attackerId === victim.id;
  if (self && !opts.allowSelf) return 0;
  if (attacker && !self && attacker.team === victim.team) return 0; // no friendly fire
  if (hasStatus(victim, 'spawnProtection')) return 0;

  let dmg = base * (opts.mult ?? 1);
  if (opts.crit) dmg *= opts.critMult ?? 1;
  if (attacker && !self) dmg *= 1 + statusMag(attacker, 'damageBoost');
  dmg *= 1 + statusMag(victim, 'vulnerable');
  dmg *= 1 - Math.min(0.95, statusMag(victim, 'damageReduction'));
  if (dmg <= 0) return 0;

  const available = victim.health + victim.bonusHealth;
  const dealt = Math.min(dmg, available);
  const fromBonus = Math.min(victim.bonusHealth, dmg);
  victim.bonusHealth -= fromBonus;
  victim.health -= dmg - fromBonus;
  const killed = victim.health <= 0;

  if (attacker && !self) {
    statsOf(ctx.w, attackerId).damage += dealt;
    if (attacker.ultActiveTicks === 0) attacker.ult = Math.min(ultCostOf(ctx.env, attacker), attacker.ult + dealt);
  }
  const from = opts.from ?? attacker?.pos ?? victim.pos;
  // One hit event per attacker/victim pair per tick, so rapid fire does not flood the wire.
  let merged = false;
  for (const e of ctx.w.events) {
    if (e.kind === 'hit' && e.attacker === attackerId && e.victim === victim.id) {
      e.amount += dealt;
      e.crit = e.crit || !!opts.crit;
      e.killed = e.killed || killed;
      merged = true;
      break;
    }
  }
  if (!merged) {
    ctx.w.events.push({ kind: 'hit', attacker: attackerId, victim: victim.id, amount: dealt, crit: !!opts.crit, killed, pos: { ...from }, to: self ? [victim.id] : [attackerId, victim.id] });
  }
  if (killed) killPlayer(ctx, victim, self ? victim.id : attackerId, opts.slot ?? SLOT_PRIMARY);
  return dealt;
};

export const ultCostOf = (env: SimEnv, p: PlayerState): number => env.heroes[p.hero]!.ultimate.chargeCost;

export const killPlayer = (ctx: SimCtx, victim: PlayerState, killerId: number, slot: number): void => {
  if (!victim.alive) return;
  victim.alive = false;
  victim.health = 0;
  victim.bonusHealth = 0;
  victim.bonusTicks = 0;
  victim.respawnTicks = RESPAWN_TICKS;
  victim.statuses = [];
  victim.vel = { x: 0, y: 0, z: 0 };
  victim.dashTicks = 0;
  victim.leaping = false;
  victim.castSlot = SLOT_NONE;
  victim.castTicks = 0;
  victim.chargeTicks = 0;
  victim.ultActiveTicks = 0;
  statsOf(ctx.w, victim.id).deaths++;
  if (killerId !== victim.id) statsOf(ctx.w, killerId).kills++;
  ctx.w.events.push({ kind: 'kill', killer: killerId, victim: victim.id, slot });
};

/** Heal up to maximum health. Returns the amount that actually landed. */
export const applyHeal = (ctx: SimCtx, healerId: number, target: PlayerState, amount: number, announce = true): number => {
  if (!target.alive || amount <= 0) return 0;
  const max = maxHealthOf(ctx.env, target);
  const healed = Math.min(amount, max - target.health);
  if (healed <= 0) return 0;
  target.health += healed;
  if (healerId !== target.id) {
    const healer = findPlayer(ctx.w, healerId);
    if (healer && healer.team === target.team) {
      statsOf(ctx.w, healerId).healing += healed;
      if (healer.ultActiveTicks === 0) healer.ult = Math.min(ultCostOf(ctx.env, healer), healer.ult + healed);
    }
  } else {
    statsOf(ctx.w, healerId).healing += healed;
  }
  if (announce && healed >= 1) ctx.w.events.push({ kind: 'heal', healer: healerId, target: target.id, amount: healed, to: healerId === target.id ? [target.id] : [healerId, target.id] });
  return healed;
};

export interface EffectOpts extends DamageOpts {
  /** Scales damage and healing amounts (per-tick rates, splash falloff). */
  amountMult?: number;
  /** Point that knockback pushes away from. */
  origin?: Vec3;
  /** Skip statuses (already applied by the caster's own predicted step). */
  skipStatuses?: boolean;
  /** Suppress heal events (continuous healing). */
  quiet?: boolean;
}

/** Apply a list of data-defined effects from a source player to a target. */
export const applyEffects = (ctx: SimCtx, sourceId: number, target: PlayerState, effects: readonly Effect[], opts: EffectOpts = {}): void => {
  const k = opts.amountMult ?? 1;
  for (const e of effects) {
    if (!target.alive) return;
    switch (e.kind) {
      case 'damage':
        applyDamage(ctx, sourceId, target, e.amount * k, opts);
        break;
      case 'heal':
        applyHeal(ctx, sourceId, target, e.amount * k, !opts.quiet);
        break;
      case 'bonusHealth':
        if (e.amount > target.bonusHealth) target.bonusHealth = e.amount;
        target.bonusTicks = Math.max(target.bonusTicks, secToTicks(e.duration));
        break;
      case 'status':
        if (!opts.skipStatuses) applyStatusEffect(target, e, sourceId);
        break;
      case 'knockback': {
        if (hasStatus(target, 'spawnProtection')) break;
        const o = opts.origin ?? target.pos;
        let dx = target.pos.x - o.x;
        let dz = target.pos.z - o.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > 1e-6) {
          dx /= d;
          dz /= d;
        } else {
          dx = 0;
          dz = 0;
        }
        target.vel.x = dx * e.speed;
        target.vel.z = dz * e.speed;
        target.vel.y = e.up;
        target.grounded = false;
        target.dashTicks = 0;
        break;
      }
    }
  }
};

export const applyStatusEffect = (target: PlayerState, e: Extract<Effect, { kind: 'status' }>, src: number): void => {
  if (e.status === 'stun' || e.status === 'slow' || e.status === 'vulnerable') {
    if (hasStatus(target, 'spawnProtection')) return;
  }
  addStatus(target, e.status, e.mag, secToTicks(e.duration), src);
  if (e.status === 'stun') {
    // A stun interrupts whatever the target was doing.
    target.castSlot = SLOT_NONE;
    target.castTicks = 0;
    target.chargeTicks = 0;
    target.dashTicks = 0;
  }
};

/** Put a player (back) into the world at one of their team's spawn points, at full strength. */
export const spawnPlayer = (ctx: SimCtx, p: PlayerState): void => {
  const env = ctx.env;
  const hero = env.heroes[p.hero]!;
  const spawns = env.map.spawns.filter((s) => s.team === p.team);
  // Teammates take the spawn points in id order.
  let rank = 0;
  for (const o of ctx.w.players) if (o.team === p.team && o.id < p.id) rank++;
  const s = spawns[rank % spawns.length]!;
  p.alive = true;
  p.pos = { ...s.pos };
  p.vel = { x: 0, y: 0, z: 0 };
  p.yaw = s.yaw;
  p.pitch = 0;
  p.grounded = false;
  p.dashTicks = 0;
  p.leaping = false;
  p.leapSlot = SLOT_NONE;
  p.health = hero.stats.health;
  p.bonusHealth = 0;
  p.bonusTicks = 0;
  p.respawnTicks = 0;
  p.ammo = hero.primary.ammo;
  p.reloadTicks = 0;
  p.fireTicks = 0;
  p.chargeTicks = 0;
  p.cd = [0, 0];
  p.ultActiveTicks = 0;
  p.castSlot = SLOT_NONE;
  p.castTicks = 0;
  p.statuses = [{ type: 'spawnProtection', mag: 1, ticks: SPAWN_PROTECTION_TICKS, src: p.id }];
  ctx.w.events.push({ kind: 'respawn', player: p.id });
};

export const inSpawnRoom = (env: SimEnv, p: PlayerState): boolean => {
  const r = env.map.spawnRooms[p.team === 1 ? 1 : 0];
  return p.pos.x >= r.min.x && p.pos.x <= r.max.x && p.pos.z >= r.min.z && p.pos.z <= r.max.z && p.pos.y >= r.min.y - 0.5 && p.pos.y <= r.max.y;
};

/** Per-tick upkeep of vitals that only the server performs: regeneration, expiry, respawn, hazards. */
export const stepVitals = (ctx: SimCtx, p: PlayerState): void => {
  if (!p.alive) {
    if (ctx.w.autoRespawn && p.respawnTicks > 0 && --p.respawnTicks === 0) spawnPlayer(ctx, p);
    return;
  }
  for (const s of p.statuses) {
    if (s.type === 'regen') applyHeal(ctx, s.src, p, s.mag / 60, false);
  }
  if (p.bonusTicks > 0 && --p.bonusTicks === 0) p.bonusHealth = 0;
  if (p.bonusHealth <= 0) p.bonusTicks = 0;
  if (hasStatus(p, 'spawnProtection') && !inSpawnRoom(ctx.env, p)) removeStatus(p, 'spawnProtection');
  if (p.pos.y < ctx.env.map.killY) killPlayer(ctx, p, p.id, SLOT_PRIMARY);
};
