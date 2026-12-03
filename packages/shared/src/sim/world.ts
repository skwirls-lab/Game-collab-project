import { HEROES } from '../heroes/registry';
import type { HeroDef } from '../heroes/types';
import type { MapDef } from '../maps/types';
import { newMatch, type MatchState, type ModeId } from '../match/match';
import type { Vec3 } from '../math/vec';
import { createCollisionWorld, type CollisionWorld } from './collision';
import type { GameEvent } from './events';
import type { InputCmd, PlayerState } from './types';

/** Everything the simulation reads but never changes. */
export interface SimEnv {
  map: MapDef;
  col: CollisionWorld;
  heroes: readonly HeroDef[];
}

export const createEnv = (map: MapDef, heroes: readonly HeroDef[] = HEROES): SimEnv => ({
  map,
  col: createCollisionWorld(map),
  heroes,
});

/**
 * Where a player's hitboxes were at an earlier (fractional) tick. The server supplies this from
 * its history for lag compensation; when it returns null, the current position is used.
 */
export type RewindFn = (playerId: number, viewTick: number) => Vec3 | null;

export interface PlayerStats {
  kills: number;
  deaths: number;
  damage: number;
  healing: number;
}

export type EntityKind = 'projectile' | 'wall' | 'dome' | 'zone' | 'mine';
export const ENTITY_KINDS: readonly EntityKind[] = ['projectile', 'wall', 'dome', 'zone', 'mine'];

/** A server-simulated object created by an ability. */
export interface Entity {
  id: number;
  kind: EntityKind;
  owner: number;
  team: number;
  /** Which ability made it: hero index, slot (0..2, or SLOT_PRIMARY) and primitive index. */
  hero: number;
  slot: number;
  prim: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  /** Ticks left to live. */
  ttl: number;
  /** Remaining health (barriers), 0 when not destructible. */
  hp: number;
  /** Ticks since creation. */
  age: number;
  /** Damage multiplier carried from the shot that made it (charged shots). */
  power: number;
}

export interface WorldState {
  tick: number;
  players: PlayerState[];
  entities: Entity[];
  nextEntityId: number;
  /** Per health pack: ticks until it is available again (0 = available). */
  packs: number[];
  stats: Record<number, PlayerStats>;
  /** Events raised during the current tick. The server drains this after each step. */
  events: GameEvent[];
  /** When false, dead players stay dead until the mode respawns them. */
  autoRespawn: boolean;
  match: MatchState;
  /** Practice range: the ally dummy kept wounded so healing can be tried (-1: none), and its timer. */
  woundedDummy: number;
  woundedTicks: number;
}

export const newWorld = (mode: ModeId = 'free'): WorldState => ({
  tick: 0,
  players: [],
  entities: [],
  nextEntityId: 1,
  packs: [],
  stats: {},
  events: [],
  autoRespawn: true,
  match: newMatch(mode),
  woundedDummy: -1,
  woundedTicks: 0,
});

export const findPlayer = (w: WorldState, id: number): PlayerState | undefined => {
  for (const p of w.players) if (p.id === id) return p;
  return undefined;
};

export const statsOf = (w: WorldState, id: number): PlayerStats => (w.stats[id] ??= { kills: 0, deaths: 0, damage: 0, healing: 0 });

export type InputSource = (playerId: number, tick: number) => InputCmd;

/** Per-step context handed to world-affecting code. */
export interface SimCtx {
  w: WorldState;
  env: SimEnv;
  rewind: RewindFn | null;
}
