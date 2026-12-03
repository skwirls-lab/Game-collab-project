import { box } from './build';
import type { MapDef } from './types';

/**
 * The practice range: one room with a firing line. Team 1's spawn points are where the target
 * dummies stand; team 0's second spawn point is the ally dummy's.
 */
export const practiceRange: MapDef = {
  id: 'practice-range',
  name: 'Practice Range',
  boxes: [
    box([-14, -1, -22], [14, 0, 10], 'floor'),
    box([-15, 0, -23], [15, 6, -22], 'wall'),
    box([-15, 0, 10], [15, 6, 11], 'wall'),
    box([-15, 0, -22], [-14, 6, 10], 'wall'),
    box([14, 0, -22], [15, 6, 10], 'wall'),
    // Firing line, a block to practise movement on, and cover to lob things over.
    box([-14, 0, 0.9], [14, 0.08, 1.1], 'accent'),
    box([-12, 0, -6], [-9, 1.5, -3], 'crate'),
    box([-12.5, 0, -3], [-8.5, 0.25, -2], 'trim'),
    box([6, 0, -12], [10, 2, -11.5], 'wall'),
  ],
  spawns: [
    { team: 0, pos: { x: 0, y: 0, z: 5 }, yaw: 0 },
    { team: 0, pos: { x: 5, y: 0, z: 3 }, yaw: Math.PI / 2 },
    { team: 1, pos: { x: -3, y: 0, z: -7 }, yaw: Math.PI },
    { team: 1, pos: { x: 3, y: 0, z: -13 }, yaw: Math.PI },
    { team: 1, pos: { x: 0, y: 0, z: -18 }, yaw: Math.PI },
  ],
  // The whole firing side counts as the player's spawn room, so heroes can be swapped there.
  spawnRooms: [
    { min: { x: -14, y: 0, z: 1 }, max: { x: 14, y: 5, z: 10 } },
    { min: { x: -14, y: 0, z: -22 }, max: { x: 14, y: 5, z: -21.5 } },
  ],
  point: { center: { x: 9, y: 0, z: -4 }, radius: 3, height: 3 },
  healthPacks: [{ x: -6, y: 0, z: 6 }],
  waypoints: [
    { pos: { x: 0, y: 0, z: 5 }, links: [1], tags: ['spawnA'] },
    { pos: { x: 0, y: 0, z: -5 }, links: [0, 2], tags: ['point'] },
    { pos: { x: 0, y: 0, z: -18 }, links: [1], tags: ['spawnB'] },
  ],
  killY: -20,
};
