import { secToTicks } from '../constants';
import type { AbilityDef, HeroDef, Primitive } from '../heroes/types';
import { aimDir, forwardXZ, rightXZ } from '../math/vec';
import { addStatus, removeStatus } from './combat';
import { SLOT_PRIMARY } from './events';
import { stepMovement } from './movement';
import { TUNING } from './tuning';
import { Btn, SLOT_ABILITY1, SLOT_ABILITY2, SLOT_NONE, SLOT_ULTIMATE, hasStatus, isDisabled, statusMag, type InputCmd, type PlayerState } from './types';
import type { SimEnv } from './world';

/**
 * Something a player did this tick that affects the world beyond themselves.
 * The server resolves intents with authority; the client uses them only for immediate visuals.
 */
export interface Intent {
  kind: 'primary' | 'ability' | 'land';
  /** Ability slot, or SLOT_PRIMARY. */
  slot: number;
  /** Damage multiplier (charged shots). */
  mult: number;
  /** The shot counter at the time, which seeds spread. */
  seq: number;
  viewTick: number;
}

const NO_INTENTS: readonly Intent[] = [];

export const abilityOf = (hero: HeroDef, slot: number): AbilityDef =>
  slot === SLOT_ABILITY1 ? hero.ability1 : slot === SLOT_ABILITY2 ? hero.ability2 : hero.ultimate;

/** Resolve the primitive an intent or entity refers to. */
export const primitiveOf = (hero: HeroDef, slot: number, prim: number): Primitive =>
  slot === SLOT_PRIMARY ? hero.primary.primitive : abilityOf(hero, slot).primitives[prim]!;

const SLOT_BUTTONS = [Btn.Ability1, Btn.Ability2, Btn.Ultimate];

/**
 * Advance one player by one tick from their input. This is the function the client predicts with:
 * it only touches state the player owns (movement, timers, ammo, cooldowns, self-applied statuses).
 * Anything that affects the wider world is returned as an intent for the server to resolve.
 */
export const stepPlayer = (p: PlayerState, input: InputCmd, env: SimEnv): readonly Intent[] => {
  if (!p.alive) {
    p.prevButtons = input.buttons;
    return NO_INTENTS;
  }
  const hero = env.heroes[p.hero]!;
  let intents: Intent[] | null = null;
  const pressed = input.buttons & ~p.prevButtons;

  // --- Timers ---
  if (p.cd[0] > 0) p.cd[0]--;
  if (p.cd[1] > 0) p.cd[1]--;
  if (p.ultActiveTicks > 0) p.ultActiveTicks--;
  if (p.fireTicks > 0) p.fireTicks--;
  if (p.reloadTicks > 0 && --p.reloadTicks === 0) p.ammo = hero.primary.ammo;

  const stunned = isDisabled(p);
  // Aim is applied before abilities so that anything cast this tick uses this tick's view.
  p.yaw = input.yaw;
  p.pitch = input.pitch;

  // --- Abilities ---
  if (p.castSlot !== SLOT_NONE) {
    if (--p.castTicks <= 0) {
      const slot = p.castSlot;
      p.castSlot = SLOT_NONE;
      p.castTicks = 0;
      executeAbility(p, hero, slot, input, env);
      (intents ??= []).push({ kind: 'ability', slot, mult: 1, seq: p.shotSeq, viewTick: input.viewTick });
    }
  } else if (!stunned && pressed !== 0) {
    for (let slot = 0; slot < 3; slot++) {
      if ((pressed & SLOT_BUTTONS[slot]!) === 0) continue;
      const def = abilityOf(hero, slot);
      if (slot === SLOT_ULTIMATE) {
        if (p.ult < hero.ultimate.chargeCost || p.ultActiveTicks > 0) continue;
        p.ult = 0;
        p.ultActiveTicks = secToTicks(def.activeTime ?? 0) + secToTicks(def.castTime ?? 0);
      } else {
        if (p.cd[slot]! > 0) continue;
        p.cd[slot] = secToTicks(def.cooldown);
      }
      p.chargeTicks = 0;
      removeStatus(p, 'spawnProtection');
      if (def.castTime) {
        p.castSlot = slot;
        p.castTicks = secToTicks(def.castTime);
        if (def.castSlow) addStatus(p, 'castSlow', def.castSlow, p.castTicks, p.id);
      } else {
        executeAbility(p, hero, slot, input, env);
        (intents ??= []).push({ kind: 'ability', slot, mult: 1, seq: p.shotSeq, viewTick: input.viewTick });
      }
      break; // one activation per tick
    }
  }

  // --- Primary weapon ---
  if (stunned || p.castSlot !== SLOT_NONE) {
    p.chargeTicks = 0;
  } else {
    const fired = stepWeapon(p, hero, input);
    if (fired > 0) (intents ??= []).push({ kind: 'primary', slot: SLOT_PRIMARY, mult: fired, seq: p.shotSeq, viewTick: input.viewTick });
  }

  // --- Movement ---
  const landed = stepMovement(p, input, env.col, hero.stats.speed);
  if (landed && p.leapSlot !== SLOT_NONE) {
    (intents ??= []).push({ kind: 'land', slot: p.leapSlot, mult: 1, seq: p.shotSeq, viewTick: input.viewTick });
    p.leapSlot = SLOT_NONE;
  }

  // Statuses count down after they have applied for this tick, so a status of N ticks affects N steps.
  if (p.statuses.length > 0) {
    let expired = false;
    for (const s of p.statuses) if (--s.ticks <= 0) expired = true;
    if (expired) p.statuses = p.statuses.filter((s) => s.ticks > 0);
  }

  p.prevButtons = input.buttons;
  return intents ?? NO_INTENTS;
};

/** Run the weapon for one tick. Returns the damage multiplier of a shot fired this tick, or 0. */
const stepWeapon = (p: PlayerState, hero: HeroDef, input: InputCmd): number => {
  const w = hero.primary;
  const held = (input.buttons & Btn.Primary) !== 0;
  const usesAmmo = w.ammo > 0;
  const free = hasStatus(p, 'freeAmmo');

  if (usesAmmo && p.reloadTicks === 0 && p.ammo < w.ammo && (input.buttons & Btn.Reload) !== 0 && (p.prevButtons & Btn.Reload) === 0) {
    p.reloadTicks = secToTicks(w.reloadTime);
    p.chargeTicks = 0;
    return 0;
  }
  if (p.reloadTicks > 0) {
    p.chargeTicks = 0;
    return 0;
  }
  const perShot = w.mode === 'beam' ? w.ammoPerShot / 60 : w.ammoPerShot;
  const hasAmmo = !usesAmmo || free || p.ammo >= perShot - 1e-9;
  if (!hasAmmo) {
    p.chargeTicks = 0;
    if (held || p.ammo <= 0) p.reloadTicks = secToTicks(w.reloadTime);
    return 0;
  }

  let mult = 0;
  if (w.mode === 'beam') {
    if (held) mult = 1;
  } else if (w.mode === 'charge') {
    const maxTicks = secToTicks(w.charge!.maxTime);
    if (held && p.fireTicks === 0) {
      if (p.chargeTicks < maxTicks) p.chargeTicks++;
    } else if (!held && p.chargeTicks > 0) {
      const f = p.chargeTicks / maxTicks;
      mult = w.charge!.minMult + (1 - w.charge!.minMult) * f;
      p.chargeTicks = 0;
    }
  } else if (held && p.fireTicks === 0) {
    mult = 1;
  }
  if (mult === 0) return 0;

  if (usesAmmo && !free) p.ammo = Math.max(0, p.ammo - perShot);
  if (w.mode !== 'beam') p.fireTicks = Math.max(1, Math.round(secToTicks(w.fireInterval) / (1 + statusMag(p, 'rapidFire'))));
  p.shotSeq = (p.shotSeq + 1) >>> 0;
  removeStatus(p, 'spawnProtection');
  if (usesAmmo && !free && p.ammo < perShot - 1e-9) p.reloadTicks = secToTicks(w.reloadTime);
  return mult;
};

/** The part of an ability that changes only the caster: movement and self-applied statuses. */
const executeAbility = (p: PlayerState, hero: HeroDef, slot: number, input: InputCmd, env: SimEnv): void => {
  const def = abilityOf(hero, slot);
  for (const prim of def.primitives) {
    switch (prim.kind) {
      case 'dash': {
        let dx: number;
        let dz: number;
        const f = forwardXZ(p.yaw);
        if (prim.direction === 'move' && (input.moveX !== 0 || input.moveZ !== 0)) {
          const r = rightXZ(p.yaw);
          dx = f.x * input.moveZ + r.x * input.moveX;
          dz = f.z * input.moveZ + r.z * input.moveX;
          const l = Math.sqrt(dx * dx + dz * dz) || 1;
          dx /= l;
          dz /= l;
        } else {
          dx = f.x;
          dz = f.z;
        }
        const ticks = Math.max(1, secToTicks(prim.duration));
        const speed = prim.distance / (ticks / 60);
        p.dashTicks = ticks;
        p.dashVx = dx * speed;
        p.dashVz = dz * speed;
        break;
      }
      case 'leap': {
        if (prim.mode === 'up') {
          p.vel.y = prim.upSpeed ?? 10;
          p.grounded = false;
          p.dashTicks = 0;
        } else {
          const target = leapTarget(p, prim.maxRange ?? 12, env);
          const t = prim.flightTime ?? 0.7;
          p.vel.x = (target.x - p.pos.x) / t;
          p.vel.z = (target.z - p.pos.z) / t;
          p.vel.y = (target.y - p.pos.y) / t + 0.5 * TUNING.gravity * t;
          p.grounded = false;
          p.leaping = true;
          p.dashTicks = 0;
        }
        if (prim.landing) p.leapSlot = slot;
        break;
      }
      case 'selfBuff':
        for (const e of prim.effects) if (e.kind === 'status') addStatus(p, e.status, e.mag, secToTicks(e.duration), p.id);
        break;
      case 'areaBuff':
        if (prim.includeSelf && prim.affects === 'allies') {
          for (const e of prim.effects) if (e.kind === 'status') addStatus(p, e.status, e.mag, secToTicks(e.duration), p.id);
        }
        break;
      default:
        break;
    }
  }
};

/** The ground point a targeted leap or placement aims at: where the crosshair meets the world, limited by range. */
export const groundPointAlongAim = (p: PlayerState, maxRange: number, env: SimEnv): { x: number; y: number; z: number } => {
  const eye = { x: p.pos.x, y: p.pos.y + TUNING.eyeHeight, z: p.pos.z };
  const dir = aimDir(p.yaw, p.pitch);
  const hit = env.col.raycast(eye, dir, maxRange);
  // Stop a little short of walls so the point is somewhere a body fits.
  const d = hit ? Math.max(0, hit.dist - (hit.normal.y > 0.7 ? 0 : TUNING.capsuleRadius + 0.1)) : maxRange;
  const pt = { x: eye.x + dir.x * d, y: eye.y + dir.y * d, z: eye.z + dir.z * d };
  const ground = env.col.groundBelow(pt, 30);
  return { x: pt.x, y: ground ?? p.pos.y, z: pt.z };
};

const leapTarget = groundPointAlongAim;
