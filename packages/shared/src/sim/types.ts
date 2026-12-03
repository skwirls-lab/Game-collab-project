import type { Vec3 } from '../math/vec';

/** Button bits in an input command. */
export const Btn = {
  Jump: 1,
  Primary: 2,
  Ability1: 4,
  Ability2: 8,
  Ultimate: 16,
  Reload: 32,
} as const;

/**
 * One tick of player input. `tick` is the simulation tick this input is for.
 * `viewTick` is the (fractional) server tick the player was looking at when it was made;
 * the server uses it to rewind other players for hit tests.
 */
export interface InputCmd {
  tick: number;
  /** Strafe, -1 (left) to 1 (right). */
  moveX: number;
  /** Forward, -1 (back) to 1 (forward). */
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
  viewTick: number;
}

export const emptyInput = (tick = 0): InputCmd => ({ tick, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0, viewTick: 0 });

/** After this many consecutive ticks without real input, a repeated input stops moving and firing. */
export const MAX_REPEAT_TICKS = 12;
/**
 * The input assumed for a tick whose real input never arrived: the previous one, held briefly.
 * Server and client use the same rule so prediction stays aligned through gaps.
 */
export const repeatInput = (last: InputCmd, tick: number, missingRun: number): InputCmd => {
  const viewTick = last.viewTick + (tick - last.tick);
  if (missingRun > MAX_REPEAT_TICKS) return { ...last, tick, moveX: 0, moveZ: 0, buttons: 0, viewTick };
  return { ...last, tick, viewTick };
};

export type StatusType =
  | 'slow'
  | 'haste'
  | 'damageBoost'
  | 'damageReduction'
  | 'vulnerable'
  | 'stun'
  | 'spawnProtection'
  | 'regen'
  | 'rapidFire'
  | 'freeAmmo'
  | 'castSlow'
  /** Held in place (countdown, results): no movement, weapons or abilities, but free to look around. */
  | 'hold';

export const STATUS_TYPES: readonly StatusType[] = [
  'slow',
  'haste',
  'damageBoost',
  'damageReduction',
  'vulnerable',
  'stun',
  'spawnProtection',
  'regen',
  'rapidFire',
  'freeAmmo',
  'castSlow',
  'hold',
];

export interface StatusInst {
  type: StatusType;
  /** Meaning depends on type: a fraction for slow/haste/boosts, health per second for regen. */
  mag: number;
  /** Ticks remaining. */
  ticks: number;
  /** Player id that applied it (for ultimate charge and credit). */
  src: number;
}

/** Slot indices for abilities. */
export const SLOT_ABILITY1 = 0;
export const SLOT_ABILITY2 = 1;
export const SLOT_ULTIMATE = 2;
export const SLOT_NONE = -1;

export interface PlayerState {
  id: number;
  team: number;
  /** Index into the hero registry. */
  hero: number;
  alive: boolean;

  // Movement
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  /** Remaining ticks of a dash, and its fixed velocity. */
  dashTicks: number;
  dashVx: number;
  dashVz: number;
  /** In a leap: air control is disabled until landing. */
  leaping: boolean;
  /** Slot whose leap is in flight (for landing effects), or SLOT_NONE. */
  leapSlot: number;

  // Vitals (server-owned)
  health: number;
  bonusHealth: number;
  bonusTicks: number;
  respawnTicks: number;

  // Weapon
  ammo: number;
  reloadTicks: number;
  fireTicks: number;
  chargeTicks: number;
  /** Counts shots fired; seeds the spread pattern and pairs predicted effects with server results. */
  shotSeq: number;

  // Abilities
  cd: [number, number];
  ult: number;
  ultActiveTicks: number;
  /** Ability being cast (wind-up), or SLOT_NONE. */
  castSlot: number;
  castTicks: number;

  statuses: StatusInst[];
  prevButtons: number;
}

export const newPlayerState = (id: number, team: number, hero = 0): PlayerState => ({
  id,
  team,
  hero,
  alive: true,
  pos: { x: 0, y: 0, z: 0 },
  vel: { x: 0, y: 0, z: 0 },
  yaw: 0,
  pitch: 0,
  grounded: false,
  dashTicks: 0,
  dashVx: 0,
  dashVz: 0,
  leaping: false,
  leapSlot: SLOT_NONE,
  health: 200,
  bonusHealth: 0,
  bonusTicks: 0,
  respawnTicks: 0,
  ammo: 0,
  reloadTicks: 0,
  fireTicks: 0,
  chargeTicks: 0,
  shotSeq: 0,
  cd: [0, 0],
  ult: 0,
  ultActiveTicks: 0,
  castSlot: SLOT_NONE,
  castTicks: 0,
  statuses: [],
  prevButtons: 0,
});

export const clonePlayerState = (p: PlayerState): PlayerState => ({
  ...p,
  pos: { ...p.pos },
  vel: { ...p.vel },
  cd: [p.cd[0], p.cd[1]],
  statuses: p.statuses.map((s) => ({ ...s })),
});

/** Sum of a status type's strongest instance (statuses of one type do not stack). */
export const statusMag = (p: PlayerState, type: StatusType): number => {
  let m = 0;
  for (const s of p.statuses) if (s.type === type && s.mag > m) m = s.mag;
  return m;
};
export const hasStatus = (p: PlayerState, type: StatusType): boolean => {
  for (const s of p.statuses) if (s.type === type) return true;
  return false;
};
/** Stunned or held: the player's input does nothing but turn the view. */
export const isDisabled = (p: PlayerState): boolean => {
  for (const s of p.statuses) if (s.type === 'stun' || s.type === 'hold') return true;
  return false;
};
