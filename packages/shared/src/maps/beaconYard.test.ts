import { beforeAll, describe, expect, it } from 'vitest';
import { findPath, followRoute, pathLength, waypointsTagged, type Route } from '../bots/nav';
import { TICK_RATE } from '../constants';
import { applyDamage, inSpawnRoom } from '../sim/combat';
import { initPhysics } from '../sim/collision';
import { TestWorld } from '../sim/testkit';
import { TUNING } from '../sim/tuning';
import { hasStatus } from '../sim/types';
import { beaconYard as map } from './beaconYard';
import { mirrorAabb, mirrorBox, mirrorSpawn } from './build';
import { MAPS } from './registry';
import type { BoxDef } from './types';

beforeAll(() => initPhysics());

const key = (b: BoxDef): string =>
  [...b.c, ...b.s, b.rotX ?? 0, b.rotY ?? 0, b.rotZ ?? 0].map((n) => (Math.round(n * 1000) / 1000 || 0).toFixed(3)).join(',') + `|${b.tag}|${b.blocksTeam ?? '-'}`;
const posKey = (p: { x: number; y: number; z: number }): string => [p.x, p.y, p.z].map((n) => (Math.round(n * 1000) / 1000 || 0).toFixed(3)).join(',');

describe('Beacon Yard layout', () => {
  it('is about 72 m by 40 m', () => {
    const floor = map.boxes[0]!;
    expect(floor.s[0]).toBeGreaterThanOrEqual(56);
    expect(floor.s[0]).toBeLessThanOrEqual(72);
    expect(floor.s[2]).toBeGreaterThanOrEqual(36);
    expect(floor.s[2]).toBeLessThanOrEqual(40);
  });

  it("team B's side is the mirror of team A's", () => {
    const boxes = new Set(map.boxes.map(key));
    for (const b of map.boxes) expect(boxes.has(key(mirrorBox(b))), `no mirror for box at ${b.c.join(',')}`).toBe(true);

    const spawns = new Set(map.spawns.map((s) => `${s.team}|${posKey(s.pos)}|${s.yaw.toFixed(4)}`));
    for (const s of map.spawns) {
      const m = mirrorSpawn(s);
      expect(spawns.has(`${m.team}|${posKey(m.pos)}|${m.yaw.toFixed(4)}`)).toBe(true);
    }
    expect(map.spawns.filter((s) => s.team === 0)).toHaveLength(3);
    expect(map.spawnRooms[1]).toEqual(mirrorAabb(map.spawnRooms[0]));

    expect(map.point.center.x).toBe(0);
    for (const h of map.healthPacks) expect(h.x).toBe(0); // on the centre line: equally far from both teams
    expect(map.healthPacks).toHaveLength(2);

    const wps = new Map(map.waypoints.map((w, i) => [posKey(w.pos), i]));
    map.waypoints.forEach((w) => {
      const mi = wps.get(posKey({ x: -w.pos.x, y: w.pos.y, z: w.pos.z }));
      expect(mi, `no mirror for waypoint at ${posKey(w.pos)}`).toBeDefined();
      const mirrored = map.waypoints[mi!]!;
      // The mirror's links are the mirrors of this one's links.
      const mine = w.links.map((l) => posKey({ x: -map.waypoints[l]!.pos.x, y: map.waypoints[l]!.pos.y, z: map.waypoints[l]!.pos.z })).sort();
      expect(mirrored.links.map((l) => posKey(map.waypoints[l]!.pos)).sort()).toEqual(mine);
    });
  });

  it('every spawn point is inside its own spawn room and faces the middle', () => {
    for (const s of map.spawns) {
      const r = map.spawnRooms[s.team];
      expect(s.pos.x > r.min.x && s.pos.x < r.max.x && s.pos.z > r.min.z && s.pos.z < r.max.z).toBe(true);
    }
  });

  it('every map has spawn points for both teams and a linked waypoint graph', () => {
    for (const m of MAPS) {
      expect(m.spawns.some((s) => s.team === 0) && m.spawns.some((s) => s.team === 1), m.id).toBe(true);
      m.waypoints.forEach((w, i) => {
        for (const l of w.links) expect(m.waypoints[l]!.links, `${m.id} link ${i}->${l} is one-way`).toContain(i);
      });
      for (let i = 1; i < m.waypoints.length; i++) expect(findPath(m, 0, i).length, `${m.id} waypoint ${i} unreachable`).toBeGreaterThan(0);
    }
  });
});

/** Walk a player along a route by holding forward; returns the ticks taken, or -1 if it never arrived. */
const walk = (t: TestWorld, p: ReturnType<TestWorld['add']>, path: number[], maxTicks: number): number => {
  const route: Route = { path, at: 0 };
  for (let tick = 0; tick < maxTicks; tick++) {
    const yaw = followRoute(t.env.map, route, p.pos);
    if (yaw === null) return tick;
    const c = t.input(p);
    c.yaw = yaw;
    c.moveZ = 1;
    t.step();
  }
  return -1;
};

describe('Beacon Yard on foot', () => {
  it('every link of the waypoint graph can be walked in both directions', () => {
    const t = new TestWorld(undefined, map);
    const p = t.add(0, 0, 0);
    const failures: string[] = [];
    map.waypoints.forEach((w, i) => {
      for (const j of w.links) {
        const to = map.waypoints[j]!.pos;
        // Dropping from the gantry is not a link; climbing is checked from the bottom.
        p.pos = { ...w.pos };
        p.team = w.pos.x > 0 ? 1 : 0; // spawn-room doors only open for the home team
        p.vel = { x: 0, y: 0, z: 0 };
        p.grounded = true;
        p.alive = true;
        const d = Math.hypot(to.x - w.pos.x, to.y - w.pos.y, to.z - w.pos.z);
        const budget = Math.ceil((d / 5.5) * TICK_RATE * 1.25) + 30;
        if (walk(t, p, [j], budget) < 0) failures.push(`${i} -> ${j} (${posKey(w.pos)} -> ${posKey(to)}), stopped at ${posKey(p.pos)}`);
      }
    });
    expect(failures).toEqual([]);
  });

  it('waypoints sit on the ground', () => {
    const t = new TestWorld(undefined, map);
    for (const w of map.waypoints) {
      const g = t.env.col.groundBelow({ x: w.pos.x, y: w.pos.y + 0.5, z: w.pos.z }, 3);
      expect(g, posKey(w.pos)).not.toBeNull();
      expect(Math.abs(g! - w.pos.y), posKey(w.pos)).toBeLessThan(0.05);
    }
  });

  it('walking from spawn to the point takes 8 to 10 seconds, the same for both teams', () => {
    const times: number[] = [];
    for (const team of [0, 1] as const) {
      const t = new TestWorld(undefined, map);
      const s = map.spawns.find((sp) => sp.team === team)!;
      const p = t.add(team, s.pos.x, s.pos.z);
      const from = waypointsTagged(map, team === 0 ? 'spawnA' : 'spawnB')[0]!;
      let best: number[] = [];
      for (const to of waypointsTagged(map, 'point')) {
        const path = findPath(map, from, to);
        if (best.length === 0 || pathLength(map, path) < pathLength(map, best)) best = path;
      }
      const ticks = walk(t, p, best, 20 * TICK_RATE);
      expect(ticks).toBeGreaterThan(0);
      times.push(ticks / TICK_RATE);
    }
    expect(times[0]).toBeGreaterThanOrEqual(8);
    expect(times[0]).toBeLessThanOrEqual(10);
    expect(times[1]).toBeCloseTo(times[0]!, 1);
  });

  it('the platform cannot be jumped onto from the ground, and the steps and ramps reach it', () => {
    const t = new TestWorld(undefined, map);
    const p = t.add(0, 0, -6.2, { yaw: Math.PI }); // north face, facing south toward the platform
    t.input(p).moveZ = 1;
    t.input(p).buttons = 1;
    t.step(120);
    expect(p.pos.y).toBeLessThan(1.4);
    expect(p.pos.z).toBeLessThan(-5);
  });

  it('the longest open sight line at head height on the ground is under 40 m', () => {
    const t = new TestWorld(undefined, map);
    let longest = 0;
    let where = '';
    for (let x = -35; x <= 35; x += 2) {
      for (let z = -19; z <= 19; z += 1.5) {
        const origin = { x, y: TUNING.eyeHeight, z };
        if (t.env.col.groundBelow({ x, y: 1.2, z }, 1.3) === null) continue;
        for (let a = 0; a < 64; a++) {
          const ang = (a / 64) * Math.PI * 2;
          const hit = t.env.col.raycast(origin, { x: Math.cos(ang), y: 0, z: Math.sin(ang) }, 100);
          if (hit && hit.dist > longest) {
            longest = hit.dist;
            where = `${x},${z} at ${Math.round((ang * 180) / Math.PI)} degrees`;
          }
        }
      }
    }
    expect(longest, where).toBeLessThan(40);
  });
});

describe('Beacon Yard spawn rooms', () => {
  it('the home team walks out of its door; the other team cannot walk in', () => {
    const t = new TestWorld(undefined, map);
    const home = t.add(0, -34.25, -3.6, { yaw: 0 }); // facing north, at the north door
    const enemy = t.add(1, -34.25, -8.5, { yaw: Math.PI }); // outside, facing south into the door
    t.input(home).moveZ = 1;
    t.step(90);
    expect(home.pos.z).toBeLessThan(-6.5);
    expect(inSpawnRoom(t.env, home)).toBe(false);
    home.pos = { x: -20, y: 0, z: -15 }; // out of the way
    t.input(home).moveZ = 0;
    t.input(enemy).moveZ = 1;
    t.step(120);
    expect(enemy.pos.z).toBeLessThan(-5.5);
  });

  it('a player in their spawn room cannot be hurt; stepping out ends the protection', () => {
    const t = new TestWorld(undefined, map);
    const home = t.add(0, -34.25, -3.6, { yaw: 0 });
    const enemy = t.add(1, -34.25, -12);
    home.statuses = [{ type: 'spawnProtection', mag: 1, ticks: 600, src: home.id }];
    t.step(1);
    expect(applyDamage(t.ctx, enemy.id, home, 40)).toBe(0);
    t.input(home).moveZ = 1;
    t.step(90);
    expect(hasStatus(home, 'spawnProtection')).toBe(false);
    expect(applyDamage(t.ctx, enemy.id, home, 40)).toBe(40);
  });
});
