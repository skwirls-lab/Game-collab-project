import type { StatusType } from '../sim/types';

/** What an ability or weapon does to a target. Durations are seconds; the engine converts to ticks. */
export type Effect =
  | { kind: 'damage'; amount: number }
  | { kind: 'heal'; amount: number }
  | { kind: 'bonusHealth'; amount: number; duration: number }
  | { kind: 'status'; status: StatusType; mag: number; duration: number }
  /** Pushes the target away from the source point. */
  | { kind: 'knockback'; speed: number; up: number };

export interface Falloff {
  /** Full damage up to this range (m). */
  start: number;
  /** Minimum damage from this range on. */
  end: number;
  minMult: number;
}

export type Affects = 'enemies' | 'allies';

/**
 * Building blocks of weapons and abilities. Each kind is implemented once in `abilities/`
 * and is already predicted and lag-compensated; heroes only choose and parameterise them.
 */
export type Primitive =
  | {
      kind: 'hitscan';
      rays: number;
      spreadDeg: number;
      range: number;
      falloff?: Falloff;
      critMult: number;
      /** Thick rays (m). 0 for a line. */
      radius?: number;
      /** Passes through heroes and barriers (still stopped by the world). */
      pierce?: boolean;
      onHit: Effect[];
    }
  | {
      kind: 'projectile';
      speed: number;
      gravity: number;
      radius: number;
      lifetime: number;
      onHitEnemy: Effect[];
      /** If set, the projectile also collides with allies and applies these. */
      onHitAlly?: Effect[];
      splash?: { radius: number; effects: Effect[]; selfMult: number };
      /** Bounces off the world with this restitution instead of stopping. */
      bounce?: number;
      explodeOnExpire?: boolean;
      /** Extra upward launch angle in degrees (lobbed projectiles). */
      loftDeg?: number;
    }
  | { kind: 'melee'; range: number; coneDeg: number; onHit: Effect[] }
  /** Continuous short ray; `onHit` amounts are per second. */
  | { kind: 'beam'; range: number; radius: number; onHit: Effect[] }
  | { kind: 'dash'; distance: number; duration: number; direction: 'move' | 'aim' }
  | {
      kind: 'leap';
      mode: 'toPoint' | 'up';
      maxRange?: number;
      flightTime?: number;
      upSpeed?: number;
      landing?: { radius: number; effects: Effect[] };
    }
  | {
      kind: 'barrier';
      shape: 'wall' | 'dome';
      /** Wall: width and height. Dome: radius. */
      width?: number;
      height?: number;
      radius?: number;
      /** 0 means indestructible. */
      health: number;
      duration: number;
      /** Wall: how far ahead it is placed. */
      distance?: number;
      /** Dome: healing per second for allies inside. */
      healInside?: number;
    }
  | {
      kind: 'zone';
      radius: number;
      duration: number;
      placement: 'self' | 'groundPoint';
      range?: number;
      affects: Affects;
      /** Heal and damage amounts are per second; statuses are held while inside. */
      effects: Effect[];
    }
  | { kind: 'mine'; /** How far away it can be placed (m). */ range: number; armTime: number; triggerRadius: number; lifetime: number; maxActive: number; effects: Effect[] }
  | { kind: 'selfBuff'; effects: Effect[] }
  /** Targets the ally under the crosshair within range, else self. */
  | { kind: 'allyBuff'; range: number; effects: Effect[] }
  | { kind: 'areaBuff'; radius: number; affects: Affects; includeSelf: boolean; effects: Effect[] };

export type PrimitiveKind = Primitive['kind'];

export interface WeaponDef {
  name: string;
  /** auto: fires while held. charge: hold to charge, release to fire. beam: continuous. */
  mode: 'auto' | 'charge' | 'beam';
  /** Seconds between shots (auto, charge). */
  fireInterval: number;
  /** Magazine size; 0 means no ammo. */
  ammo: number;
  /** Ammo used per shot, or per second for beams. */
  ammoPerShot: number;
  reloadTime: number;
  primitive: Extract<Primitive, { kind: 'hitscan' | 'projectile' | 'melee' | 'beam' }>;
  /** Charge mode: time to full charge, and the damage multiplier at zero charge. */
  charge?: { maxTime: number; minMult: number };
}

export interface AbilityDef {
  name: string;
  description: string;
  /** Seconds. Ignored for ultimates. */
  cooldown: number;
  /** Wind-up before the ability takes effect. */
  castTime?: number;
  /** Move-speed reduction during the wind-up. */
  castSlow?: number;
  /** For ultimates with a lasting effect: how long the hero counts as "in ultimate". */
  activeTime?: number;
  primitives: Primitive[];
}

export type Role = 'tank' | 'damage' | 'support';

export interface HeroLook {
  /** Rough build: multipliers on a standard humanoid. */
  bulk: number;
  height: number;
  legLength: number;
  primary: string;
  secondary: string;
  accent: string;
  skin: string;
  /** Named accessory pieces the character builder knows how to make. */
  parts: string[];
  weapon: string;
}

export interface HeroDef {
  id: string;
  role: Role;
  display: { name: string; tagline: string; look: HeroLook };
  stats: { health: number; speed: number; hitboxScale: number };
  primary: WeaponDef;
  ability1: AbilityDef;
  ability2: AbilityDef;
  ultimate: AbilityDef & { chargeCost: number };
}
