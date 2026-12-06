import type { BoxDef, MapDef } from '@game/shared';

/** Arena view: the wall along the camera's side of the yard is drawn as a kerb this high (m). */
export const KERB_HEIGHT = 0.5;

/**
 * The boxes to *draw* in the arena view. The camera looks down from the +Z side, so scenery that is
 * only ever in its way is left out: the roofs of the spawn rooms, and all but a kerb of the boundary
 * wall on the camera's side. Everything else stays and is cut away around the hero by the shader.
 * Collision still uses `map.boxes`; this changes nothing about how the map plays.
 */
export const arenaViewBoxes = (map: MapDef): BoxDef[] => {
  let floorMaxZ = -Infinity, floorArea = 0;
  for (const b of map.boxes) {
    if (b.tag === 'floor' && b.s[0] * b.s[2] > floorArea) {
      floorArea = b.s[0] * b.s[2];
      floorMaxZ = b.c[2] + b.s[2] / 2;
    }
  }
  const out: BoxDef[] = [];
  for (const b of map.boxes) {
    const flat = b.blocksTeam === undefined && !b.rotX && !b.rotY && !b.rotZ;
    const bottom = b.c[1] - b.s[1] / 2;
    // A thin slab lying on top of a spawn room is its roof.
    const roof = flat && b.s[1] <= 0.6 && map.spawnRooms.some((r) => b.c[0] > r.min.x && b.c[0] < r.max.x && b.c[2] > r.min.z && b.c[2] < r.max.z && bottom >= r.max.y - 0.1);
    if (roof) continue;
    if (flat && b.tag === 'wall' && b.c[2] - b.s[2] / 2 >= floorMaxZ - 0.01 && b.s[1] > KERB_HEIGHT) {
      out.push({ ...b, c: [b.c[0], bottom + KERB_HEIGHT / 2, b.c[2]], s: [b.s[0], KERB_HEIGHT, b.s[2]] });
      continue;
    }
    out.push(b);
  }
  return out;
};
