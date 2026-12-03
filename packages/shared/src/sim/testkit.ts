import { HEROES } from '../heroes/registry';
import type { HeroDef } from '../heroes/types';
import { testArena } from '../maps/testArena';
import type { MapDef } from '../maps/types';
import { yawFromDir, pitchFromDir } from '../math/vec';
import { stepWorld } from './step';
import { TUNING } from './tuning';
import { emptyInput, newPlayerState, type InputCmd, type PlayerState } from './types';
import { createEnv, newWorld, type RewindFn, type SimCtx, type SimEnv, type WorldState } from './world';

/**
 * A small scripted world for tests: place players, hold inputs, step ticks.
 * `initPhysics()` must have resolved before one is made.
 */
export class TestWorld {
  readonly env: SimEnv;
  readonly w: WorldState = newWorld();
  readonly ctx: SimCtx;
  /** The input each player holds; edit between steps. */
  readonly inputs = new Map<number, InputCmd>();
  rewind: RewindFn | null = null;

  constructor(heroes: readonly HeroDef[] = HEROES, map: MapDef = testArena) {
    this.env = createEnv(map, heroes);
    this.ctx = { w: this.w, env: this.env, rewind: null };
    this.w.autoRespawn = true;
  }

  /** Add a living player standing at (x, z) on the ground, facing `yaw`. */
  add(team: number, x: number, z: number, opts: { hero?: number; yaw?: number; y?: number } = {}): PlayerState {
    const id = this.w.players.length;
    const p = newPlayerState(id, team, opts.hero ?? 0);
    const hero = this.env.heroes[p.hero]!;
    p.pos = { x, y: opts.y ?? 0, z };
    p.grounded = true;
    p.yaw = opts.yaw ?? 0;
    p.health = hero.stats.health;
    p.ammo = hero.primary.ammo;
    this.w.players.push(p);
    this.inputs.set(id, { ...emptyInput(), yaw: p.yaw });
    return p;
  }

  input(p: PlayerState): InputCmd {
    return this.inputs.get(p.id)!;
  }

  /** Point a player's held input at a world position (default: another player's chest). */
  aimAt(p: PlayerState, target: PlayerState | { x: number; y: number; z: number }, height = 1.0): void {
    const t = 'pos' in target ? { x: target.pos.x, y: target.pos.y + height, z: target.pos.z } : target;
    const d = { x: t.x - p.pos.x, y: t.y - (p.pos.y + TUNING.eyeHeight), z: t.z - p.pos.z };
    const c = this.input(p);
    c.yaw = yawFromDir(d.x, d.z);
    c.pitch = pitchFromDir(d);
  }

  /** Hold buttons for one tick, then release. */
  tap(p: PlayerState, buttons: number): void {
    this.input(p).buttons = buttons;
    this.step();
    this.input(p).buttons = 0;
  }

  step(ticks = 1): void {
    for (let i = 0; i < ticks; i++) {
      stepWorld(this.w, this.env, (id, tick) => ({ ...this.inputs.get(id)!, tick, viewTick: tick }), this.rewind);
    }
  }

  /** Events of the given kind raised since the last drain. */
  events<K extends WorldState['events'][number]['kind']>(kind: K): Extract<WorldState['events'][number], { kind: K }>[] {
    return this.w.events.filter((e) => e.kind === kind) as Extract<WorldState['events'][number], { kind: K }>[];
  }
  drain(): void {
    this.w.events.length = 0;
  }
}
