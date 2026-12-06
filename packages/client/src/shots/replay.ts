import * as THREE from 'three';
import { SLOT_PRIMARY, abilityOf, type EntityView, type GameEvent, type MatchView, type PlayerView, type SimEnv, type Vec3 } from '@game/shared';
import type { Cues } from '../audio/cues';
import { ultCue } from '../audio/sounds';
import type { CharacterView } from '../characters/character';
import type { Post } from '../render/post';
import type { RemotePlayers } from '../render/remotePlayers';
import type { Tracers } from '../render/tracers';
import type { Effects } from '../vfx/effects';
import { present, type PresentCtx, type PrimitiveUse } from '../vfx/hooks';
import type { Tape } from './trailerMatch';

/**
 * Playing a recorded match back through the game's own presentation: what the trailer and the gameplay
 * montage share. Nothing here follows the wall clock; the caller sets `now` as it moves along the tape.
 */

export const TEAM_HEX = [0x5ce1ff, 0xff9a3c];

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const angDiff = (a: number, b: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export interface TapeView { players: PlayerView[]; entities: EntityView[]; match: MatchView }

/** The tape at a tick, which may fall between two recorded ones (slow motion). */
export const sampleTape = (t: Tape, tick: number): TapeView => {
  const a = Math.max(0, Math.min(t.ticks - 1, Math.floor(tick))), b = Math.min(t.ticks - 1, a + 1), k = clamp01(tick - a);
  const A = t.players[a]!, B = t.players[b]!;
  if (k < 1e-4) return { players: A, entities: t.entities[a]!, match: t.match[a]! };
  const players = A.map((p, i) => {
    const n = B[i];
    if (!n || p.alive !== n.alive || Math.hypot(n.pos.x - p.pos.x, n.pos.z - p.pos.z) > 3) return p;
    return { ...p, pos: { x: lerp(p.pos.x, n.pos.x, k), y: lerp(p.pos.y, n.pos.y, k), z: lerp(p.pos.z, n.pos.z, k) }, yaw: p.yaw + angDiff(p.yaw, n.yaw) * k, pitch: lerp(p.pitch, n.pitch, k) };
  });
  const next = new Map(t.entities[b]!.map((e) => [e.id, e]));
  const entities = t.entities[a]!.map((e) => {
    const n = next.get(e.id);
    return n ? { ...e, pos: { x: lerp(e.pos.x, n.pos.x, k), y: lerp(e.pos.y, n.pos.y, k), z: lerp(e.pos.z, n.pos.z, k) } } : e;
  });
  return { players, entities, match: t.match[a]! };
};

export interface ReplayDeps {
  env: SimEnv;
  effects: Effects;
  tracers: Tracers;
  cues: Cues;
  post: Post;
  remotes: RemotePlayers;
  /** The player whose view this is, or -1 for a spectator. */
  self: () => number;
  /** The character drawn for that player (first-person arms, or the whole hero in the arena view). */
  selfBody: () => CharacterView | null;
  /** Where the camera is: big hits close to it are felt more. */
  eye: () => THREE.Vector3;
  /**
   * True when the picture is one player's own game, as `Game` shows it: their hero flinches when hit, and an
   * enemy's ultimate sounds like a threat. False for a spectator's film.
   */
  asPlayer?: boolean;
}

/** Shows the tape's shots, casts and events as the game does (see `Game.presentIntent` and `Game.onGameEvent`). */
export class ReplayFx {
  /** The effects clock, in milliseconds. */
  now = 1000;
  /** How hard the picture was just knocked, 0..1; the caller may shake its camera by it and lets it die away. */
  trauma = 0;
  private readonly lastShot = new Map<number, number>();

  constructor(private readonly d: ReplayDeps) {}

  private ctx(): PresentCtx {
    return { env: this.d.env, effects: this.d.effects, tracers: this.d.tracers, cues: this.d.cues, now: this.now };
  }

  private bodyOf(id: number): CharacterView | null {
    return id === this.d.self() ? this.d.selfBody() : (this.d.remotes.get(id) ?? null);
  }

  private near(p: Vec3, within: number): number {
    return clamp01(1 - this.d.eye().distanceTo(new THREE.Vector3(p.x, p.y, p.z)) / within);
  }

  /** Forget which shots have been seen, and take `players` as the starting point. */
  prime(players: readonly PlayerView[]): void {
    this.lastShot.clear();
    for (const v of players) this.lastShot.set(v.id, v.shotSeq);
    this.trauma = 0;
  }

  presentIntent(kind: 'primary' | 'ability' | 'land', slot: number, p: PlayerView, selfTeam = -1): void {
    const { env, effects, cues } = this.d;
    const hero = env.heroes[p.hero];
    if (!hero) return;
    const own = p.id === this.d.self();
    const ctx = this.ctx();
    const base: Omit<PrimitiveUse, 'prim'> = { hero, slot, playerId: p.id, team: p.team, pos: p.pos, yaw: p.yaw, pitch: p.pitch, shotSeq: p.shotSeq, own };
    const body = this.bodyOf(p.id);
    if (body && body.dying === 0) {
      const m = body.muzzle(new THREE.Vector3(), own && !this.d.asPlayer ? 0.2 : 0.6);
      base.muzzle = { x: m.x, y: m.y, z: m.z };
    }
    if (kind === 'primary') {
      present(ctx, { ...base, prim: hero.primary.primitive });
      body?.fire(hero.primary.mode === 'auto' ? 0.5 : 1);
    } else if (kind === 'ability') {
      const ability = abilityOf(hero, slot);
      for (const prim of ability.primitives) present(ctx, { ...base, prim });
      body?.cast(slot);
      if (slot === 2) {
        const color = TEAM_HEX[p.team] ?? 0xffffff;
        effects.pillar(p.pos, color, 1.6, 9, ctx.now, 900);
        effects.ring(p.pos, color, 5, ctx.now, 700);
        if (!own) effects.word({ x: p.pos.x, y: p.pos.y + 2.8, z: p.pos.z }, `${ability.name.toUpperCase()}!`, color, 1.1, ctx.now, 1300);
        cues.play(`ability.${hero.id}.${slot}`, p.pos, own, ultCue(hero.id, !!this.d.asPlayer && p.team !== selfTeam && !own));
        this.trauma = Math.max(this.trauma, 0.5);
      } else {
        cues.play(`ability.${hero.id}.${slot}`, p.pos, own);
      }
    } else {
      effects.ring(p.pos, 0xffffff, 2.5, ctx.now);
      effects.sparks(p.pos, 0xf4ebd6, 10, 5, ctx.now);
      effects.word({ x: p.pos.x, y: p.pos.y + 1.6, z: p.pos.z }, 'THOOM!', 0xffc83d, 1.2, ctx.now);
      cues.play('land', p.pos, own);
      this.trauma = Math.max(this.trauma, 0.6);
    }
  }

  /** One event of the tape. `before` is the tick before, for where a victim stood. Announcements are the caller's. */
  onEvent(e: GameEvent, players: readonly PlayerView[], before: readonly PlayerView[]): void {
    const { env, effects, cues, post, remotes } = this.d;
    const now = this.now;
    const self = this.d.self();
    const selfTeam = players[self]?.team ?? -1;
    switch (e.kind) {
      case 'cast':
      case 'land': {
        const v = players[e.player];
        if (v) this.presentIntent(e.kind === 'cast' ? 'ability' : 'land', e.slot, v, selfTeam);
        break;
      }
      case 'explode': {
        const color = TEAM_HEX[e.team] ?? 0xffffff;
        effects.burst(e.pos, color, 1.6, now, 320);
        effects.star(e.pos, 0xffc83d, 1.5, now, 240);
        effects.sparks(e.pos, color, 10, 6, now);
        effects.word({ x: e.pos.x, y: e.pos.y + 0.9, z: e.pos.z }, 'BOOM!', 0xffc83d, 1.25, now);
        cues.play('explode', e.pos);
        this.trauma = Math.max(this.trauma, 0.7 * this.near(e.pos, 16));
        break;
      }
      case 'hit': {
        const mine = e.attacker === self;
        if (mine) cues.play(e.killed ? 'hit.kill' : e.crit ? 'hit.crit' : 'hit', null, true);
        const victim = before[e.victim] ?? players[e.victim];
        // The event carries where the damage came from; the mark belongs on whoever was hit.
        const at = victim ? { x: victim.pos.x, y: victim.pos.y + 1.1, z: victim.pos.z } : e.pos;
        if (e.victim === self) {
          cues.play('hurt', null, true);
          post.tint(0xff2a2a, Math.min(0.55, 0.15 + e.amount / 120));
          if (this.d.asPlayer) this.d.selfBody()?.flinch(Math.min(1, e.amount / 40));
        } else {
          remotes.get(e.victim)?.flinch(Math.min(1, e.amount / 40));
        }
        if (e.killed) {
          effects.star(at, 0xffffff, 1.1, now, 260);
          effects.sparks(at, 0xffc83d, 12, 6, now, 500);
          effects.word({ x: at.x, y: at.y + 0.8, z: at.z }, 'KO!', 0xff3d6e, 1.3, now, 900);
          if (!mine && !this.d.asPlayer) cues.play('hit.kill', at);
          this.trauma = Math.max(this.trauma, 0.5 * this.near(at, 14));
        } else if (e.crit) {
          effects.star(at, 0xffe14d, 0.5, now, 160);
          if (mine) effects.word({ x: at.x, y: at.y + 0.5, z: at.z }, 'CRACK!', 0xffe14d, 0.6, now, 480);
        } else if (mine || e.amount >= 20) {
          effects.star(at, 0xfff2b0, 0.28, now, 110);
        }
        break;
      }
      case 'heal':
        if (e.target === self && e.amount >= 1) post.tint(0x4dffb0, 0.16);
        break;
      case 'respawn': {
        const v = players[e.player];
        if (v) effects.pillar(v.pos, TEAM_HEX[v.team] ?? 0xffffff, 0.9, 5, now, 700);
        cues.play('respawn', v?.pos ?? null, e.player === self);
        break;
      }
      case 'pickup': {
        const at = env.map.healthPacks[e.pack];
        if (at) {
          effects.ring(at, 0x7fe3c0, 1.6, now);
          effects.sparks({ x: at.x, y: at.y + 0.9, z: at.z }, 0x7fe3c0, 8, 3, now);
        }
        cues.play('pickup', at ?? null, e.player === self);
        break;
      }
      case 'barrierHit':
        effects.star(e.pos, 0xffffff, e.broke ? 1.6 : 0.3, now, e.broke ? 320 : 110);
        if (e.broke) {
          effects.sparks(e.pos, 0xffffff, 14, 6, now, 500);
          effects.word({ x: e.pos.x, y: e.pos.y + 1, z: e.pos.z }, 'CRASH!', 0x5ce1ff, 1.2, now);
          cues.play('shield.block', e.pos);
        }
        break;
      default:
        break;
    }
  }

  /** Everything that happened on tick `k` of the tape: shots fired, then its events. `also` sees each event too. */
  playTick(t: Tape, k: number, also?: (e: GameEvent, players: readonly PlayerView[]) => void): void {
    if (k < 0 || k >= t.ticks) return;
    const players = t.players[k]!;
    for (const v of players) {
      const last = this.lastShot.get(v.id);
      this.lastShot.set(v.id, v.shotSeq);
      if (last === undefined || last === v.shotSeq || !v.alive) continue;
      this.presentIntent('primary', SLOT_PRIMARY, v);
    }
    const before = t.players[Math.max(0, k - 1)]!;
    for (const e of t.events[k]!) {
      this.onEvent(e, players, before);
      also?.(e, players);
    }
  }
}
