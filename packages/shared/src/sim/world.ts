import { HEROES } from '../heroes/registry';
import type { HeroDef } from '../heroes/types';
import type { MapDef } from '../maps/types';
import type { Vec3 } from '../math/vec';
import { createCollisionWorld, type CollisionWorld } from './collision';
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
 * its history for lag compensation; when absent, current positions are used.
 */
export type RewindFn = (playerId: number, viewTick: number) => Vec3 | null;

export interface WorldState {
  tick: number;
  players: PlayerState[];
}

export const newWorld = (): WorldState => ({ tick: 0, players: [] });

export const findPlayer = (w: WorldState, id: number): PlayerState | undefined => {
  for (const p of w.players) if (p.id === id) return p;
  return undefined;
};

export type InputSource = (playerId: number, tick: number) => InputCmd;
