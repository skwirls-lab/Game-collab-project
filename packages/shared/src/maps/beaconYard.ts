import { box, buildWaypoints, mirrorAabb, mirrorBox, mirrorSpawn, rampX, type NamedWaypoint } from './build';
import type { Aabb, BoxDef, MapDef, SpawnPoint } from './types';

/**
 * Beacon Yard: a dockyard around a broken lighthouse. Team A (Tidewardens) holds the west
 * boathouse, team B (Emberjacks) the east; everything on one side is mirrored across X = 0.
 *
 * Three lanes run west to east:
 *  - centre: up a ramp onto the loading platform that carries the control point;
 *  - north:  the harbourmaster's gantry, high ground that looks down on the point;
 *  - south:  the cargo yard, low and full of cover, with steps up the platform's side.
 *
 * A health pack sits on the centre line of each flank, where both teams can reach it.
 */
const X = 36; // half length
const Z = 20; // half width
const WALL_H = 7;
const PLAT = 1.8; // platform height: too high to jump onto
const GANTRY = 3.2;

// --- pieces on the centre line (their own mirror image) -------------------------------------
const STEPS = 6;
const steps: BoxDef[] = [];
for (let i = 0; i < STEPS; i++) {
  // Steps up the south face of the platform, each low enough to walk up.
  steps.push(box([-1.5, 0, 5 + i * 0.5], [1.5, PLAT - (PLAT / (STEPS + 1)) * (i + 1), 5.5 + i * 0.5], 'trim'));
}
const centre: BoxDef[] = [
  box([-X, -1, -Z], [X, 0, Z], 'floor'),
  box([-X - 1, 0, -Z - 1], [X + 1, WALL_H, -Z], 'wall'),
  box([-X - 1, 0, Z], [X + 1, WALL_H, Z + 1], 'wall'),
  // The loading platform and the Lumen shard at its heart.
  box([-5, 0, -5], [5, PLAT, 5], 'platform'),
  box([-0.6, PLAT, -0.6], [0.6, PLAT + 2.4, 0.6], 'accent'),
  ...steps,
  // The stump of the lighthouse, the gantry deck in front of it and a ledge to jump from.
  box([-9, 0, -Z], [9, 5.5, -13.2], 'wall'),
  box([-10, GANTRY - 0.2, -13], [10, GANTRY, -10], 'metal'),
  box([-2.5, GANTRY - 0.2, -10], [2.5, GANTRY, -8.8], 'metal'),
  // Walls on the centre line break the long views down each lane; the gaps hold the health packs.
  box([-0.4, 0, -13.2], [0.4, GANTRY - 0.2, -9.6], 'wall'),
  box([-0.4, 0, -7], [0.4, 2.6, -5], 'wall'),
  box([-0.3, 0, 10.6], [0.3, 2.6, 15.8], 'wall'),
  box([-3, 0, 15.8], [3, 4, Z], 'crate'),
];

// --- team A's side; mirrored below ----------------------------------------------------------
const DOOR_X0 = -35.5, DOOR_X1 = -33;
const ROOM: Aabb = { min: { x: -X, y: 0, z: -5 }, max: { x: -29, y: 4, z: 5 } };
const doorWall = (z0: number, z1: number): BoxDef[] => [
  box([-X, 0, z0], [DOOR_X0, 4, z1], 'spawnA'),
  box([DOOR_X1, 0, z0], [-29, 4, z1], 'spawnA'),
  box([DOOR_X0, 3, z0], [DOOR_X1, 4, z1], 'spawnA'),
  // Only the home team can pass.
  box([DOOR_X0, 0, z0 + 0.15], [DOOR_X1, 3, z1 - 0.15], 'spawnA', { blocksTeam: 1 }),
];
const sideA: BoxDef[] = [
  box([-X - 1, 0, -Z], [-X, WALL_H, Z], 'wall'),
  // Boathouse (spawn room): doors north and south, a solid front, a roof.
  ...doorWall(-5.6, -5),
  ...doorWall(5, 5.6),
  box([-29, 0, -5.6], [-28.4, 4, 5.6], 'spawnA'),
  box([-X, 4, -5.6], [-28.4, 4.4, 5.6], 'spawnA'),
  // The net loft in front of the boathouse splits the yard into its lanes.
  box([-28.4, 0, -7], [-16, 5, 7], 'wall'),
  // Centre lane: the ramp onto the platform, and cover on the platform.
  rampX(-11, 0, -5, PLAT, -2.5, 2.5, 'trim'),
  box([-3.25, PLAT, -3.75], [-1.75, PLAT + 1.5, -2.25], 'crate'),
  box([-3.25, PLAT, 2.25], [-1.75, PLAT + 1.2, 3.75], 'crate'),
  // North lane: ramp up to the gantry, a post, a railing panel, and cover in the yard and under the deck.
  rampX(-18, 0, -10, GANTRY, -13, -10, 'metal'),
  box([-9.9, 0, -13], [-9.5, GANTRY - 0.2, -12.6], 'metal'),
  box([-8, GANTRY, -10.2], [-5, GANTRY + 1.1, -10], 'trim'),
  box([-9.5, 0, -9.7], [-8, 2.6, -5], 'crate'),
  box([-24, 0, -Z], [-17, 3, -15], 'crate'),
  box([-14, 0, -13], [-11.2, 1.8, -10], 'metal'),
  box([-13.5, 0, -Z], [-11.5, 3.5, -15], 'crate'),
  // South lane: cargo.
  box([-23, 0, 11.4], [-17, 3, 16.5], 'crate'),
  box([-12.5, 0, 16.8], [-7.5, 3, Z], 'crate'),
  box([-10.25, 0, 7.4], [-7.75, 3, 13], 'crate'),
  box([-7.75, 0, 5.5], [-5.25, 2.4, 7.5], 'crate'),
  box([-30, 0, 16.5], [-27, 2.5, Z], 'crate'),
];

const spawnsA: SpawnPoint[] = [
  { team: 0, pos: { x: -30.5, y: 0, z: 0 }, yaw: -Math.PI / 2 },
  { team: 0, pos: { x: -30.5, y: 0, z: -2.5 }, yaw: -Math.PI / 2 },
  { team: 0, pos: { x: -30.5, y: 0, z: 2.5 }, yaw: -Math.PI / 2 },
];

const wpSide: NamedWaypoint[] = [
  { name: 'spawn', pos: [-31, 0, 0], links: ['doorN', 'doorS'], tags: ['spawnA'] },
  { name: 'doorN', pos: [-34.25, 0, -3.6], links: ['outN'] },
  { name: 'doorS', pos: [-34.25, 0, 3.6], links: ['outS'] },
  { name: 'outN', pos: [-34.25, 0, -8.8], links: ['yardN'] },
  { name: 'outS', pos: [-34.25, 0, 8.8], links: ['yardS'] },
  // North yard, the gantry ramp and the low road beneath the deck.
  { name: 'yardN', pos: [-24, 0, -10], links: ['rampBase', 'gateN'] },
  { name: 'rampBase', pos: [-19, 0, -11.5], links: ['rampTop'] },
  { name: 'rampTop', pos: [-9, GANTRY, -11.5], links: ['gantry'], tags: ['high'] },
  { name: 'gateN', pos: [-15, 0, -8.4], links: ['lane', 'underN'] },
  { name: 'underN', pos: [-8.75, 0, -10.8], links: ['packN'] },
  // South yard.
  { name: 'yardS', pos: [-24, 0, 10], links: ['gateS'] },
  { name: 'gateS', pos: [-15, 0, 10], links: ['lane', 'cargo'] },
  { name: 'cargo', pos: [-12, 0, 15.2], links: ['sideS'], tags: ['flank'] },
  { name: 'sideS', pos: [-3.2, 0, 12], links: ['packS'], tags: ['flank'] },
  // Centre lane and the platform.
  { name: 'lane', pos: [-13, 0, 0], links: ['platW'] },
  { name: 'platW', pos: [-3.6, PLAT, 0], links: ['platN', 'platS'], tags: ['point'] },
];
const wpCentre: NamedWaypoint[] = [
  { name: 'gantry', pos: [0, GANTRY, -11.5], links: [], tags: ['high'] },
  { name: 'packN', pos: [0, 0, -8.3], links: [], tags: ['pack'] },
  { name: 'packS', pos: [0, 0, 9.4], links: ['platS'], tags: ['pack'] },
  { name: 'platN', pos: [0, PLAT, -2.4], links: [], tags: ['point'] },
  { name: 'platS', pos: [0, PLAT, 2.4], links: [], tags: ['point'] },
];

export const beaconYard: MapDef = {
  id: 'beacon-yard',
  name: 'Beacon Yard',
  boxes: [...centre, ...sideA, ...sideA.map(mirrorBox)],
  spawns: [...spawnsA, ...spawnsA.map(mirrorSpawn)],
  spawnRooms: [ROOM, mirrorAabb(ROOM)],
  point: { center: { x: 0, y: PLAT, z: 0 }, radius: 5, height: 4 },
  healthPacks: [
    { x: 0, y: 0, z: -8.3 },
    { x: 0, y: 0, z: 9.4 },
  ],
  waypoints: buildWaypoints(wpSide, wpCentre),
  killY: -20,
};
