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
const lift = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + CHEST, z: p.z });

/** The waypoint to start from: the nearest one that can be walked to in a straight line, else simply the nearest. */
export const nearestWaypoint = (map: MapDef, col: CollisionWorld | null, pos: Vec3): number => {
  let best = -1, bestD = Infinity, bestSeen = -1, bestSeenD = Infinity;
  for (let i = 0; i < map.waypoints.length; i++) {
    const w = map.waypoints[i]!;
    // Height counts double, so a bot under the gantry does not pick a node on top of it.
    const d = flatDist(pos, w.pos) + Math.abs(pos.y - w.pos.y) * 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
    if (d < bestSeenD && Math.abs(pos.y - w.pos.y) < 1.2 && col && col.lineOfSight(lift(pos), lift(w.pos))) {
      bestSeenD = d;
      bestSeen = i;
    }
  }
  return bestSeen >= 0 ? bestSeen : best;
};

/** Shortest path over the waypoint graph (A*), as waypoint indices from `from` to `to` inclusive. Empty when unreachable. */
export const findPath = (map: MapDef, from: number, to: number): number[] => {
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
      const d = g[cur]! + dist3(wps[cur]!.pos, wps[j]!.pos);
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

export const routeTo = (map: MapDef, col: CollisionWorld | null, pos: Vec3, to: number): Route => {
  const path = findPath(map, nearestWaypoint(map, col, pos), to);
  // Skip the first node when the second can be walked to directly: no doubling back.
  let at = 0;
  if (path.length > 1 && col) {
    const a = map.waypoints[path[0]!]!.pos, b = map.waypoints[path[1]!]!.pos;
    if (flatDist(pos, b) < flatDist(a, b) + 0.5 && Math.abs(pos.y - b.y) < 1.2 && col.lineOfSight(lift(pos), lift(b))) at = 1;
  }
  return { path, at };
};

/**
 * Advance along a route. Returns the yaw to walk along, or null when the route is finished.
 */
export const followRoute = (map: MapDef, route: Route, pos: Vec3): number | null => {
  while (route.at < route.path.length) {
    const w = map.waypoints[route.path[route.at]!]!.pos;
    if (flatDist(pos, w) <= ARRIVE_RADIUS && Math.abs(pos.y - w.y) < 1.5) {
      route.at++;
      continue;
    }
    return yawFromDir(w.x - pos.x, w.z - pos.z);
  }
  return null;
};
