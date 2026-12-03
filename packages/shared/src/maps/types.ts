import type { Vec3 } from '../math/vec';

/** Visual material hint for the client; has no gameplay meaning. */
export type MaterialTag = 'floor' | 'wall' | 'trim' | 'metal' | 'accent' | 'crate' | 'platform' | 'spawnA' | 'spawnB';

/**
 * A static box. `rotX` / `rotZ` (radians) tilt it into a ramp; `rotY` turns it.
 * `blocksTeam` makes it solid for one team only (spawn-room doors).
 */
export interface BoxDef {
  c: [number, number, number];
  s: [number, number, number];
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  tag: MaterialTag;
  blocksTeam?: 0 | 1;
  /** Purely visual boxes are skipped by collision. */
  noCollide?: boolean;
}

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export interface SpawnPoint {
  team: 0 | 1;
  pos: Vec3;
  yaw: number;
}

export interface Waypoint {
  pos: Vec3;
  links: number[];
  /** Hints for bots. */
  tags?: ('point' | 'high' | 'flank' | 'spawnA' | 'spawnB' | 'pack')[];
}

export interface PosterSlot {
  pos: Vec3;
  yaw: number;
  w: number;
  h: number;
  slot: string;
}

export interface MapDef {
  id: string;
  name: string;
  boxes: BoxDef[];
  spawns: SpawnPoint[];
  /** One per team: the protected room each team spawns in. */
  spawnRooms: [Aabb, Aabb];
  /** Control point: a cylinder standing on `center`. */
  point: { center: Vec3; radius: number; height: number };
  healthPacks: Vec3[];
  waypoints: Waypoint[];
  posters?: PosterSlot[];
  /** Falling below this height is fatal. */
  killY: number;
}
