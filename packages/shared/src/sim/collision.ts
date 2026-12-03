import RAPIER from '@dimforge/rapier3d-compat';
import type { BoxDef, MapDef } from '../maps/types';
import { dcos, dsin } from '../math/trig';
import type { Vec3 } from '../math/vec';
import { TUNING } from './tuning';

export interface MoveResult {
  pos: Vec3;
  grounded: boolean;
  /** True when the move was shortened or deflected by geometry. */
  collided: boolean;
}

export interface RayHit {
  dist: number;
  normal: Vec3;
}

/** Static-world collision queries. Positions are the character's feet. */
export interface CollisionWorld {
  readonly map: MapDef;
  moveCharacter(pos: Vec3, delta: Vec3, team: number, wasGrounded: boolean): MoveResult;
  /** Nearest hit of a ray against static geometry (team doors ignored), or null. `dir` must be unit length. */
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null;
  /** True when nothing static lies between the two points. */
  lineOfSight(a: Vec3, b: Vec3): boolean;
  /** Height of the ground below a point, or null when there is none within `maxDrop`. */
  groundBelow(pos: Vec3, maxDrop: number): number | null;
}

let ready: Promise<void> | null = null;
/** Load the physics library. Must resolve before `createCollisionWorld` is called. */
export const initPhysics = (): Promise<void> => (ready ??= RAPIER.init());

// Collision group bits: static geometry, and doors that block one team.
const G_STATIC = 0x0001;
const G_BLOCKS_TEAM = [0x0002, 0x0004];
const groups = (membership: number, filter: number): number => ((membership << 16) | filter) >>> 0;

const quatFromEuler = (x: number, y: number, z: number): { x: number; y: number; z: number; w: number } => {
  // Rotation order: Y, then X, then Z (applied to the box in its local frame).
  const cx = dcos(x / 2), sx = dsin(x / 2);
  const cy = dcos(y / 2), sy = dsin(y / 2);
  const cz = dcos(z / 2), sz = dsin(z / 2);
  return {
    x: sx * cy * cz + cx * sy * sz,
    y: cx * sy * cz - sx * cy * sz,
    z: cx * cy * sz - sx * sy * cz,
    w: cx * cy * cz + sx * sy * sz,
  };
};
/** Quaternion for a box definition, in the same order three.js uses for Euler 'YXZ'. Exported for the renderer. */
export const boxQuaternion = (b: BoxDef): { x: number; y: number; z: number; w: number } =>
  quatFromEuler(b.rotX ?? 0, b.rotY ?? 0, b.rotZ ?? 0);

export const createCollisionWorld = (map: MapDef): CollisionWorld => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  for (const b of map.boxes) {
    if (b.noCollide) continue;
    const desc = RAPIER.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2)
      .setTranslation(b.c[0], b.c[1], b.c[2])
      .setRotation(boxQuaternion(b))
      .setCollisionGroups(groups(b.blocksTeam === undefined ? G_STATIC : G_BLOCKS_TEAM[b.blocksTeam]!, 0xffff));
    world.createCollider(desc);
  }

  const radius = TUNING.capsuleRadius;
  const halfHeight = TUNING.capsuleHeight / 2 - radius;
  const centerY = TUNING.capsuleHeight / 2;
  const SKIN = 0.02;
  // The character capsule belongs to no group, so no query ever returns it.
  const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(groups(0, 0)));
  const controller = world.createCharacterController(SKIN);
  controller.setUp({ x: 0, y: 1, z: 0 });
  controller.enableAutostep(TUNING.stepHeight, 0.15, false);
  controller.setMaxSlopeClimbAngle((TUNING.slopeLimitDeg * Math.PI) / 180);
  controller.setMinSlopeSlideAngle((TUNING.slopeLimitDeg * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(false);
  // Build the acceleration structures used by queries.
  world.step();

  const teamFilter = [groups(0xffff, G_STATIC | G_BLOCKS_TEAM[0]!), groups(0xffff, G_STATIC | G_BLOCKS_TEAM[1]!)];
  const staticFilter = groups(0xffff, G_STATIC);
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  const SNAP = 0.35;

  const raycast = (origin: Vec3, dir: Vec3, maxDist: number): RayHit | null => {
    ray.origin.x = origin.x; ray.origin.y = origin.y; ray.origin.z = origin.z;
    ray.dir.x = dir.x; ray.dir.y = dir.y; ray.dir.z = dir.z;
    const hit = world.castRayAndGetNormal(ray, maxDist, true, undefined, staticFilter);
    if (!hit) return null;
    return { dist: hit.timeOfImpact, normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z } };
  };

  return {
    map,
    moveCharacter(pos, delta, team, wasGrounded) {
      capsule.setTranslation({ x: pos.x, y: pos.y + centerY, z: pos.z });
      // Snap to ground only when walking (not when jumping or being launched upward).
      if (wasGrounded && delta.y <= 0) controller.enableSnapToGround(SNAP);
      else controller.disableSnapToGround();
      controller.computeColliderMovement(capsule, delta, undefined, teamFilter[team === 1 ? 1 : 0]);
      const m = controller.computedMovement();
      const dx = m.x - delta.x, dy = m.y - delta.y, dz = m.z - delta.z;
      return {
        pos: { x: pos.x + m.x, y: pos.y + m.y, z: pos.z + m.z },
        grounded: controller.computedGrounded(),
        collided: dx * dx + dz * dz > 1e-10 || dy > 1e-6,
      };
    },
    raycast,
    lineOfSight(a, b) {
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-6) return true;
      return raycast(a, { x: dx / d, y: dy / d, z: dz / d }, d) === null;
    },
    groundBelow(pos, maxDrop) {
      const hit = raycast({ x: pos.x, y: pos.y + 0.1, z: pos.z }, { x: 0, y: -1, z: 0 }, maxDrop + 0.1);
      return hit ? pos.y + 0.1 - hit.dist : null;
    },
  };
};
