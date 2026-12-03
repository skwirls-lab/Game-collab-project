import { datan2, dcos, dsin } from '../math/trig';
import type { Vec3 } from '../math/vec';
import type { Aabb, BoxDef, MaterialTag, SpawnPoint, Waypoint } from './types';

/** Helpers for writing maps as data. Team A is built on the -X side and mirrored to +X for team B. */

export const box = (min: [number, number, number], max: [number, number, number], tag: MaterialTag, extra: Partial<BoxDef> = {}): BoxDef => ({
  c: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
  s: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  tag,
  ...extra,
});

const RAMP_THICKNESS = 0.2;
/** A ramp whose top surface rises along +X from (x0, y0) to (x1, y1), spanning z0..z1. */
export const rampX = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, tag: MaterialTag): BoxDef => {
  const dx = x1 - x0, dy = y1 - y0;
  const a = datan2(dy, dx);
  const len = Math.sqrt(dx * dx + dy * dy);
  return {
    c: [(x0 + x1) / 2 + (RAMP_THICKNESS / 2) * dsin(a), (y0 + y1) / 2 - (RAMP_THICKNESS / 2) * dcos(a), (z0 + z1) / 2],
    s: [len, RAMP_THICKNESS, z1 - z0],
    rotZ: a,
    tag,
  };
};

const MIRROR_TAG: Partial<Record<MaterialTag, MaterialTag>> = { spawnA: 'spawnB', spawnB: 'spawnA' };

/** The same box on the other side of the X = 0 plane, for the other team. */
export const mirrorBox = (b: BoxDef): BoxDef => {
  const out: BoxDef = { ...b, c: [-b.c[0], b.c[1], b.c[2]], s: [...b.s], tag: MIRROR_TAG[b.tag] ?? b.tag };
  if (b.rotY) out.rotY = -b.rotY;
  if (b.rotZ) out.rotZ = -b.rotZ;
  if (b.blocksTeam !== undefined) out.blocksTeam = b.blocksTeam === 0 ? 1 : 0;
  return out;
};

export const mirrorPos = (p: Vec3): Vec3 => ({ x: -p.x, y: p.y, z: p.z });
export const mirrorYaw = (yaw: number): number => -yaw;
export const mirrorSpawn = (s: SpawnPoint): SpawnPoint => ({ team: s.team === 0 ? 1 : 0, pos: mirrorPos(s.pos), yaw: mirrorYaw(s.yaw) });
export const mirrorAabb = (r: Aabb): Aabb => ({ min: { x: -r.max.x, y: r.min.y, z: r.min.z }, max: { x: -r.min.x, y: r.max.y, z: r.max.z } });

export interface NamedWaypoint {
  name: string;
  pos: [number, number, number];
  links: string[];
  tags?: Waypoint['tags'];
}

const MIRROR_WP_TAG: Record<string, NonNullable<Waypoint['tags']>[number]> = { spawnA: 'spawnB', spawnB: 'spawnA' };

/**
 * Build a waypoint graph from named nodes. `side` nodes are team A's (x < 0) and are mirrored for
 * team B with a `'` suffix; `centre` nodes lie on X = 0. Links are made two-way.
 */
export const buildWaypoints = (side: NamedWaypoint[], centre: NamedWaypoint[]): Waypoint[] => {
  const prime = (n: string): string => (centre.some((c) => c.name === n) ? n : `${n}'`);
  const all: NamedWaypoint[] = [
    ...side,
    ...side.map((w): NamedWaypoint => {
      const m: NamedWaypoint = { name: `${w.name}'`, pos: [-w.pos[0], w.pos[1], w.pos[2]], links: w.links.map(prime) };
      if (w.tags) m.tags = w.tags.map((t) => MIRROR_WP_TAG[t] ?? t);
      return m;
    }),
    ...centre.flatMap((w) => [{ ...w, links: [...w.links, ...w.links.filter((l) => !centre.some((c) => c.name === l)).map(prime)] }]),
  ];
  const index = new Map(all.map((w, i) => [w.name, i]));
  const links = all.map(() => new Set<number>());
  all.forEach((w, i) => {
    for (const l of w.links) {
      const j = index.get(l);
      if (j === undefined) throw new Error(`waypoint ${w.name} links to unknown ${l}`);
      if (j === i) continue;
      links[i]!.add(j);
      links[j]!.add(i);
    }
  });
  return all.map((w, i) => {
    const out: Waypoint = { pos: { x: w.pos[0], y: w.pos[1], z: w.pos[2] }, links: [...links[i]!].sort((a, b) => a - b) };
    if (w.tags) out.tags = w.tags;
    return out;
  });
};
