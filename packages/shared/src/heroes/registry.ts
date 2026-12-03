import { trainee } from './trainee';
import type { HeroDef } from './types';

/**
 * Every hero, in a fixed order. A hero's index here is its id on the wire, so only append.
 * Index 0 is the engine test hero and is never offered in hero select.
 */
export const HEROES: readonly HeroDef[] = [trainee];

/** Heroes players can pick. */
export const PLAYABLE_HEROES: readonly HeroDef[] = HEROES.filter((h) => h.id !== 'trainee');

export const heroIndex = (id: string): number => {
  const i = HEROES.findIndex((h) => h.id === id);
  if (i < 0) throw new Error(`unknown hero: ${id}`);
  return i;
};
