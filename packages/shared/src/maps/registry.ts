import type { ModeId } from '../match/match';
import { beaconYard } from './beaconYard';
import { practiceRange } from './practiceRange';
import { testArena } from './testArena';
import type { MapDef } from './types';

export const MAPS: readonly MapDef[] = [testArena, beaconYard, practiceRange];

export const mapById = (id: string): MapDef | undefined => MAPS.find((m) => m.id === id);

/** The map each mode is played on. */
export const mapForMode = (mode: ModeId): MapDef => (mode === 'range' ? practiceRange : mode === 'free' ? testArena : beaconYard);
