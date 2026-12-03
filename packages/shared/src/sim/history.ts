import { LAGCOMP_HISTORY_TICKS, LAGCOMP_MAX_REWIND_TICKS, SNAPSHOT_INTERVAL } from '../constants';
import type { Vec3 } from '../math/vec';
import type { RewindFn, WorldState } from './world';

interface Frame {
  tick: number;
  /** Position per player id; undefined when that player was absent or dead. */
  pos: (Vec3 | undefined)[];
}

/** A teleport (respawn) between two snapshots is not interpolated across, matching the client. */
const TELEPORT_SQ = 36;

/**
 * Where every player was on recent ticks, so shots can be judged against what the shooter saw.
 *
 * Clients draw other players by interpolating linearly between snapshots, and snapshots are sent
 * only on ticks divisible by SNAPSHOT_INTERVAL. `rewind` reproduces exactly that: it interpolates
 * between the two snapshot ticks around the requested time, not between adjacent simulation ticks.
 */
export class HitboxHistory {
  private readonly frames: (Frame | undefined)[] = new Array(LAGCOMP_HISTORY_TICKS);
  private newest = -1;

  /** Record the world after a tick has been simulated. */
  record(w: WorldState): void {
    const pos: (Vec3 | undefined)[] = [];
    for (const p of w.players) if (p.alive) pos[p.id] = { x: p.pos.x, y: p.pos.y, z: p.pos.z };
    this.frames[w.tick % LAGCOMP_HISTORY_TICKS] = { tick: w.tick, pos };
    this.newest = w.tick;
  }

  private at(tick: number, id: number): Vec3 | undefined {
    const f = this.frames[tick % LAGCOMP_HISTORY_TICKS];
    return f && f.tick === tick ? f.pos[id] : undefined;
  }

  /** The earliest time a shot processed on `currentTick` may be rewound to. */
  static clamp(viewTick: number, currentTick: number): number {
    const min = currentTick - LAGCOMP_MAX_REWIND_TICKS;
    return viewTick < min ? min : viewTick > currentTick ? currentTick : viewTick;
  }

  /** Position of a player as a client looking at `viewTick` would have drawn it, or null if unknown. */
  rewind(id: number, viewTick: number, currentTick: number): Vec3 | null {
    if (this.newest < 0) return null;
    let v = HitboxHistory.clamp(viewTick, currentTick);
    if (v > this.newest) v = this.newest;
    const a = Math.floor(v / SNAPSHOT_INTERVAL) * SNAPSHOT_INTERVAL;
    const b = a + SNAPSHOT_INTERVAL;
    const pa = this.at(a, id);
    const pb = b <= this.newest ? this.at(b, id) : undefined;
    if (!pa) return pb ? { ...pb } : null;
    if (!pb) return { ...pa };
    const dx = pb.x - pa.x, dy = pb.y - pa.y, dz = pb.z - pa.z;
    const t = (v - a) / SNAPSHOT_INTERVAL;
    if (dx * dx + dy * dy + dz * dz > TELEPORT_SQ) return t < 0.5 ? { ...pa } : { ...pb };
    return { x: pa.x + dx * t, y: pa.y + dy * t, z: pa.z + dz * t };
  }

  /** A rewind function bound to the tick being simulated. */
  rewinder(currentTick: number): RewindFn {
    return (id, viewTick) => this.rewind(id, viewTick, currentTick);
  }
}
