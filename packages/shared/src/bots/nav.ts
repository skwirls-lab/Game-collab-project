import type { MapDef } from '../maps/types';
import { yawFromDir, type Vec3 } from '../math/vec';
import type { CollisionWorld } from '../sim/collision';

/** Waypoint navigation shared by every bot. Pure functions over map data. */

const flatDist = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
};
const dist3 = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};
const CHEST = 1.0;
const SHOULDER = 0.45;

/** Whether a body, not just a ray, can go straight from `a` to `b`: both shoulders must have a clear line. */
export const clearWalk = (col: CollisionWorld, a: Vec3, b: Vec3): boolean => {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len < 0.01) return true;
  const ox = (-dz / len) * SHOULDER, oz = (dx / len) * SHOULDER;
  for (const k of [-1, 1]) {
    if (!col.lineOfSight({ x: a.x + ox * k, y: a.y + CHEST, z: a.z + oz * k }, { x: b.x + ox * k, y: b.y + CHEST, z: b.z + oz * k })) return false;
  }
  return true;
};

/** The waypoint to start from: the nearest one on our level that can be walked to in a straight line, else the nearest on our level, else simply the nearest. */
export const nearestWaypoint = (map: MapDef, col: CollisionWorld | null, pos: Vec3): number => {
  let best = -1, bestD = Infinity, bestLevel = -1, bestLevelD = Infinity, bestSeen = -1, bestSeenD = Infinity;
  for (let i = 0; i < map.waypoints.length; i++) {
    const w = map.waypoints[i]!;
    // Height counts double, so a bot under the gantry does not pick a node on top of it.
    const d = flatDist(pos, w.pos) + Math.abs(pos.y - w.pos.y) * 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
    if (Math.abs(pos.y - w.pos.y) >= 1.2) continue;
    if (d < bestLevelD) {
      bestLevelD = d;
      bestLevel = i;
    }
    if (d < bestSeenD && col && clearWalk(col, pos, w.pos)) {
      bestSeenD = d;
      bestSeen = i;
    }
  }
  // Never start from a node on another level (a platform edge beside us) while one on ours exists.
  return bestSeen >= 0 ? bestSeen : bestLevel >= 0 ? bestLevel : best;
};

/** How much longer a step onto waypoint `i` should count than its length (1 or more). */
export type NodeWeight = (i: number) => number;

/**
 * Shortest path over the waypoint graph (A*), as waypoint indices from `from` to `to` inclusive.
 * Empty when unreachable. `weight` makes some waypoints dearer to step onto, which also settles
 * ties between mirror-image routes that would otherwise fall to whichever has the lower index.
 */
export const findPath = (map: MapDef, from: number, to: number, weight?: NodeWeight): number[] => {
  const wps = map.waypoints;
  if (!wps[from] || !wps[to]) return [];
  const n = wps.length;
  const g = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  g[from] = 0;
  for (;;) {
    let cur = -1, curF = Infinity;
    for (let i = 0; i < n; i++) {
      if (done[i] || g[i] === Infinity) continue;
      const f = g[i]! + dist3(wps[i]!.pos, wps[to]!.pos);
      if (f < curF) {
        curF = f;
        cur = i;
      }
    }
    if (cur < 0) return [];
    if (cur === to) break;
    done[cur] = true;
    for (const j of wps[cur]!.links) {
      const d = g[cur]! + dist3(wps[cur]!.pos, wps[j]!.pos) * (weight ? weight(j) : 1);
      if (d < g[j]!) {
        g[j] = d;
        prev[j] = cur;
      }
    }
  }
  const path: number[] = [];
  for (let i = to; i >= 0; i = prev[i]!) path.push(i);
  return path.reverse();
};

export const pathLength = (map: MapDef, path: readonly number[]): number => {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += dist3(map.waypoints[path[i - 1]!]!.pos, map.waypoints[path[i]!]!.pos);
  return d;
};

/** Indices of the waypoints carrying a tag. */
export const waypointsTagged = (map: MapDef, tag: NonNullable<MapDef['waypoints'][number]['tags']>[number]): number[] => {
  const out: number[] = [];
  map.waypoints.forEach((w, i) => {
    if (w.tags?.includes(tag)) out.push(i);
  });
  return out;
};

/** A route being walked. */
export interface Route {
  path: number[];
  /** Index into `path` of the waypoint being walked to. */
  at: number;
}

export const ARRIVE_RADIUS = 0.7;

export const routeTo = (map: MapDef, col: CollisionWorld | null, pos: Vec3, to: number, weight?: NodeWeight): Route => {
  const path = findPath(map, nearestWaypoint(map, col, pos), to, weight);
  // Skip the first node when the second can be walked to directly: no doubling back.
  let at = 0;
  if (path.length > 1 && col) {
    const a = map.waypoints[path[0]!]!.pos, b = map.waypoints[path[1]!]!.pos;
    if (flatDist(pos, b) < flatDist(a, b) + 0.5 && Math.abs(pos.y - b.y) < 1.2 && clearWalk(col, pos, b)) at = 1;
  }
  return { path, at };
};

/** How far ahead along the current leg a bot steers for. */
const LOOKAHEAD = 1.5;

/**
 * Advance along a route. Returns the yaw to walk along, or null when the route is finished.
 * Between two waypoints the bot steers for a spot a little ahead of itself on the line that joins
 * them, so being pushed sideways (a fight, a dash) does not walk it off a ramp or into a corner.
 */
export const followRoute = (map: MapDef, route: Route, pos: Vec3): number | null => {
  while (route.at < route.path.length) {
    const w = map.waypoints[route.path[route.at]!]!.pos;
    if (flatDist(pos, w) <= ARRIVE_RADIUS && Math.abs(pos.y - w.y) < 1.5) {
      route.at++;
      continue;
    }
    if (route.at > 0) {
      const a = map.waypoints[route.path[route.at - 1]!]!.pos;
      const sx = w.x - a.x, sz = w.z - a.z;
      const len2 = sx * sx + sz * sz;
      if (len2 > 0.01) {
        const len = Math.sqrt(len2);
        const along = Math.max(0, Math.min(1, ((pos.x - a.x) * sx + (pos.z - a.z) * sz) / len2));
        const ahead = Math.min(1, along + LOOKAHEAD / len);
        const tx = a.x + sx * ahead, tz = a.z + sz * ahead;
        if (flatDist(pos, { x: tx, y: 0, z: tz }) > 0.05) return yawFromDir(tx - pos.x, tz - pos.z);
      }
    }
    return yawFromDir(w.x - pos.x, w.z - pos.z);
  }
  return null;
};

/**
 * A route for a bot that is stuck walking to `avoid`: go back to the waypoint before it and
 * approach again along the line between them.
 */
export const routeBackVia = (map: MapDef, pos: Vec3, avoid: number, to: number, weight?: NodeWeight): Route | null => {
  const node = map.waypoints[avoid];
  if (!node) return null;
  let back = -1, backD = Infinity;
  for (const j of node.links) {
    const d = flatDist(pos, map.waypoints[j]!.pos) + Math.abs(pos.y - map.waypoints[j]!.pos.y) * 2;
    if (d < backD) {
      backD = d;
      back = j;
    }
  }
  if (back < 0) return null;
  const rest = findPath(map, avoid, to, weight);
  return rest.length > 0 ? { path: [back, ...rest], at: 0 } : null;
};

/**
 * A weight that makes a team prefer ways through its own half of the map: waypoints nearer the
 * enemy's spawn than its own count as `factor` times their length.
 */
export const homeSideWeight = (map: MapDef, team: number, factor: number): NodeWeight => {
  const mine = map.spawns.find((s) => s.team === team)?.pos;
  const theirs = map.spawns.find((s) => s.team !== team)?.pos;
  if (!mine || !theirs) return () => 1;
  const dear = map.waypoints.map((w) => flatDist(w.pos, theirs) < flatDist(w.pos, mine) - 0.01);
  return (i) => (dear[i] ? factor : 1);
};
