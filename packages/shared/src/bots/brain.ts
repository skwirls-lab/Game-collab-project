import { onPoint } from '../match/match';
import { Prng } from '../math/prng';
import { dcos, dsin } from '../math/trig';
import { pitchFromDir, yawFromDir } from '../math/vec';
import { TUNING } from '../sim/tuning';
import { Btn, type PlayerState } from '../sim/types';
import type { SimEnv, WorldState } from '../sim/world';
import { followRoute, nearestWaypoint, routeTo, waypointsTagged, type Route } from './nav';

/** What a brain decides each tick. The room stamps the tick onto it. */
export interface BotInput {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

/**
 * Something that plays a hero: reads the world, returns this tick's input. A brain may keep
 * state between ticks but must be deterministic (its own seeded `Prng`, no clocks).
 */
export interface Brain {
  think(w: WorldState, env: SimEnv, self: PlayerState): BotInput;
}

const still = (yaw: number): BotInput => ({ moveX: 0, moveZ: 0, yaw, pitch: 0, buttons: 0 });

/** Stands where it is, facing the way it spawned. */
export const idleBrain = (): Brain => ({ think: (_w, _env, self) => still(self.yaw) });

/** Paces from side to side across its spawn point: a moving target. */
export const strafeBrain = (halfWidth: number, periodTicks: number): Brain => {
  let t = 0;
  return {
    think: (_w, _env, self) => {
      t++;
      const phase = t % periodTicks;
      const dir = phase < periodTicks / 2 ? 1 : -1;
      // Slow enough to cover `halfWidth` each way in half a period.
      return { ...still(self.yaw), moveX: dir * Math.min(1, (halfWidth * 4) / (periodTicks / 60) / 5.5) };
    },
  };
};

const eye = (p: PlayerState): { x: number; y: number; z: number } => ({ x: p.pos.x, y: p.pos.y + TUNING.eyeHeight, z: p.pos.z });
const chest = (p: PlayerState): { x: number; y: number; z: number } => ({ x: p.pos.x, y: p.pos.y + 1.0, z: p.pos.z });

/**
 * A plain objective player: walks the waypoints to the control point (or toward the enemy in
 * deathmatch) and shoots whatever enemy it can see. No abilities, no finesse.
 */
export const basicBrain = (seed: number): Brain => {
  const rng = new Prng(seed);
  let route: Route | null = null;
  let goal = -1;
  let lastX = 0, lastZ = 0, stuck = 0;
  let strafe = 1, strafeUntil = 0, t = 0;

  return {
    think(w, env, self) {
      t++;
      if (!self.alive) {
        route = null;
        return still(self.yaw);
      }
      // Nearest visible enemy.
      let target: PlayerState | null = null;
      let targetD = 45;
      for (const o of w.players) {
        if (!o.alive || o.team === self.team) continue;
        const d = Math.sqrt((o.pos.x - self.pos.x) * (o.pos.x - self.pos.x) + (o.pos.z - self.pos.z) * (o.pos.z - self.pos.z));
        if (d < targetD && env.col.lineOfSight(eye(self), chest(o))) {
          targetD = d;
          target = o;
        }
      }

      // Where to walk.
      const map = env.map;
      let want = goal;
      if (w.match.mode === 'tdm') {
        if (t % 120 === 1 || goal < 0) {
          let near: PlayerState | null = null;
          let nd = Infinity;
          for (const o of w.players) {
            if (!o.alive || o.team === self.team) continue;
            const d = (o.pos.x - self.pos.x) * (o.pos.x - self.pos.x) + (o.pos.z - self.pos.z) * (o.pos.z - self.pos.z);
            if (d < nd) {
              nd = d;
              near = o;
            }
          }
          want = near ? nearestWaypoint(map, null, near.pos) : (waypointsTagged(map, 'point')[0] ?? 0);
        }
      } else if (goal < 0 || !map.waypoints[goal]?.tags?.includes('point')) {
        const points = waypointsTagged(map, 'point');
        want = points.length > 0 ? rng.pick(points) : 0;
      }
      if (want !== goal || !route) {
        goal = want;
        route = routeTo(map, env.col, self.pos, goal);
      }

      // Unstick: if barely moved for a second while trying to walk, plan again from here.
      if (t % 60 === 0) {
        const moved = Math.abs(self.pos.x - lastX) + Math.abs(self.pos.z - lastZ);
        stuck = moved < 0.5 ? stuck + 1 : 0;
        lastX = self.pos.x;
        lastZ = self.pos.z;
        if (stuck >= 2) {
          route = routeTo(map, env.col, self.pos, goal);
          stuck = 0;
        }
      }

      const walkYaw = followRoute(map, route, self.pos);
      if (t >= strafeUntil) {
        strafe = rng.pick([-1, 1]);
        strafeUntil = t + 30 + rng.int(60);
      }

      if (target) {
        const e = eye(self), c = chest(target);
        const d = { x: c.x - e.x, y: c.y - e.y, z: c.z - e.z };
        const yaw = yawFromDir(d.x, d.z);
        const out: BotInput = { moveX: strafe, moveZ: 0, yaw, pitch: pitchFromDir(d), buttons: self.reloadTicks > 0 ? 0 : Btn.Primary };
        if (walkYaw !== null && !(w.match.mode === 'control' && onPoint(map, self))) {
          // Keep walking the route while shooting: move relative to where we are looking.
          const rel = walkYaw - yaw;
          out.moveZ = dcos(rel);
          out.moveX = -dsin(rel);
        } else if (targetD > 12) {
          out.moveZ = 1;
        }
        return out;
      }
      if (walkYaw === null) {
        // Arrived with nobody in sight: hold, glancing about. In deathmatch pick a new goal.
        if (w.match.mode !== 'control') goal = -1;
        return { ...still(self.yaw + 0.02), buttons: self.ammo < 1 ? Btn.Reload : 0 };
      }
      return { moveX: 0, moveZ: 1, yaw: walkYaw, pitch: 0, buttons: 0 };
    },
  };
};
