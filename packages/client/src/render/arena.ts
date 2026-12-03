import * as THREE from 'three';
import { boxQuaternion, type MapDef, type MaterialTag } from '@game/shared';

const TAG_COLORS: Record<MaterialTag, number> = {
  floor: 0x566270,
  wall: 0x3c4654,
  trim: 0xd9c7a0,
  metal: 0x7d8a99,
  accent: 0xffc83d,
  crate: 0xb5793c,
  platform: 0x6b7f94,
  spawnA: 0x2f6bff,
  spawnB: 0xe5352b,
};

/** Build the static arena geometry from map data. */
export const buildArena = (map: MapDef): THREE.Group => {
  const group = new THREE.Group();
  group.name = 'arena';
  const materials = new Map<MaterialTag, THREE.Material>();
  for (const b of map.boxes) {
    let mat = materials.get(b.tag);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: TAG_COLORS[b.tag], roughness: 0.9, transparent: b.blocksTeam !== undefined, opacity: b.blocksTeam !== undefined ? 0.35 : 1 });
      materials.set(b.tag, mat);
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.s[0], b.s[1], b.s[2]), mat);
    mesh.position.set(b.c[0], b.c[1], b.c[2]);
    const q = boxQuaternion(b);
    mesh.quaternion.set(q.x, q.y, q.z, q.w);
    group.add(mesh);
  }
  return group;
};
