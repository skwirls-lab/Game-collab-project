import { bulwark } from './bulwark';
import { hexer } from './hexer';
import { longshot } from './longshot';
import { mender } from './mender';
import { ravager } from './ravager';
import { sampler } from './sampler';
import { skirmisher } from './skirmisher';
import { trainee } from './trainee';
import type { HeroDef } from './types';

/**
 * Every hero, in a fixed order. A hero's index here is its id on the wire, so only append.
 * The first two are engine test heroes and are never offered in hero select.
 */
export const HEROES: readonly HeroDef[] = [trainee, sampler, bulwark, skirmisher, mender, ravager, longshot, hexer];

const TEST_HERO_IDS = new Set(['trainee', 'sampler']);
/** Heroes players can pick. */
export const PLAYABLE_HEROES: readonly HeroDef[] = HEROES.filter((h) => !TEST_HERO_IDS.has(h.id));

export const heroIndex = (id: string): number => {
  const i = HEROES.findIndex((h) => h.id === id);
  if (i < 0) throw new Error(`unknown hero: ${id}`);
  return i;
};
