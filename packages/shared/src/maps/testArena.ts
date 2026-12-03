import { datan2 } from '../math/trig';
import type { BoxDef, MapDef } from './types';

const boxes: BoxDef[] = [
  // Floor: top surface at y = 0.
  { c: [0, -0.5, 0], s: [60, 1, 60], tag: 'floor' },
  // Perimeter walls.
  { c: [0, 3, -30.5], s: [62, 6, 1], tag: 'wall' },
  { c: [0, 3, 30.5], s: [62, 6, 1], tag: 'wall' },
  { c: [-30.5, 3, 0], s: [1, 6, 60], tag: 'wall' },
  { c: [30.5, 3, 0], s: [1, 6, 60], tag: 'wall' },
  // A tall block, a low step (climbable) and a crate just too high to step onto.
  { c: [6, 1.5, 0], s: [2, 3, 2], tag: 'crate' },
  { c: [-6, 0.125, 0], s: [2, 0.25, 2], tag: 'trim' },
  { c: [-6, 0.4, 6], s: [2, 0.8, 2], tag: 'crate' },
  // A 2 m high platform reached by a ramp rising along +X (about 22 degrees).
  { c: [0, 1, -12], s: [6, 2, 6], tag: 'platform' },
  { c: [-5.5, 0.905, -12], s: [5.4, 0.2, 4], rotZ: datan2(2, 5), tag: 'trim' },
  // A wall too steep to climb (60 degrees).
  { c: [14, 1.5, -12], s: [6, 0.2, 4], rotZ: Math.PI / 3, tag: 'metal' },
  // A thin wall for tunnelling tests.
  { c: [0, 1.5, 12], s: [8, 3, 0.2], tag: 'wall' },
];

/** A flat arena with a few obstacles, used by movement and netcode tests. */
export const testArena: MapDef = {
  id: 'test-arena',
  name: 'Test Arena',
  boxes,
  spawns: [
    { team: 0, pos: { x: -20, y: 0, z: 0 }, yaw: -Math.PI / 2 },
    { team: 0, pos: { x: -20, y: 0, z: 3 }, yaw: -Math.PI / 2 },
    { team: 0, pos: { x: -20, y: 0, z: -3 }, yaw: -Math.PI / 2 },
    { team: 1, pos: { x: 20, y: 0, z: 0 }, yaw: Math.PI / 2 },
    { team: 1, pos: { x: 20, y: 0, z: 3 }, yaw: Math.PI / 2 },
    { team: 1, pos: { x: 20, y: 0, z: -3 }, yaw: Math.PI / 2 },
  ],
  spawnRooms: [
    { min: { x: -30, y: 0, z: -6 }, max: { x: -18, y: 4, z: 6 } },
    { min: { x: 18, y: 0, z: -6 }, max: { x: 30, y: 4, z: 6 } },
  ],
  point: { center: { x: 0, y: 0, z: 4 }, radius: 4, height: 3 },
  healthPacks: [
    { x: -10, y: 0, z: 10 },
    { x: 10, y: 0, z: -10 },
  ],
  waypoints: [
    { pos: { x: -20, y: 0, z: 0 }, links: [1], tags: ['spawnA'] },
    { pos: { x: -10, y: 0, z: 4 }, links: [0, 2] },
    { pos: { x: 0, y: 0, z: 4 }, links: [1, 3], tags: ['point'] },
    { pos: { x: 10, y: 0, z: 4 }, links: [2, 4] },
    { pos: { x: 20, y: 0, z: 0 }, links: [3], tags: ['spawnB'] },
  ],
  killY: -20,
};
