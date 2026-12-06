import * as THREE from 'three';
import { TUNING, secToTicks, type GameEvent, type HeroDef, type PlayerState, type PlayerView, type SimEnv, type Vec3 } from '@game/shared';
import type { RawInput } from './core/netClient';
import { ARENA_AIM, aimAt, aimAtGround, groundAimButtons, groundAimSlot, rayToPlane, screenMoveToSim, stickAim, stickAimPoint, withoutJump, yawDir, type Aim } from './input/aim';
import type { Input } from './input/input';
import { ARENA_CAM, ArenaCamera } from './render/arenaCamera';
import { isCutAway, screenOf, updateCutout } from './render/cutout';
import { OwnBody } from './render/ownBody';
import { Reticle, type ReticleKind } from './render/reticle';
import { h, setText } from './ui/dom';
import { WorldBars, type BarTarget } from './ui/worldBars';

/** How aiming with the cursor behaves. */
const CURSOR = {
  /** The cursor takes a character as its target when it is within this of the character's middle on screen (fraction of screen height). */
  snap: 0.055,
  /** A surface the cursor is on counts as ground to aim at when its top is no higher than this above the hero's feet (m). */
  maxStepUp: 2,
  /** Twin-stick: an enemy within this angle of the stick's direction is aimed at (degrees). */
  stickAssistDeg: 9,
} as const;

export interface ArenaDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  ui: HTMLElement;
  input: Input;
  env: () => SimEnv;
  nameOf: (id: number) => string;
}

const chestOf = (p: { pos: Vec3 }, hero: HeroDef | undefined): Vec3 => ({ x: p.pos.x, y: p.pos.y + ARENA_AIM.chestHeight * (hero?.stats.hitboxScale ?? 1), z: p.pos.z });
const heightOf = (hero: HeroDef | undefined): number => TUNING.capsuleHeight * (hero?.stats.hitboxScale ?? 1);

/**
 * The angled top-down way of playing the same game: the camera, the player's own hero, aiming
 * with a visible cursor (or twin sticks), screen-relative movement, the ground reticle, the
 * see-through cutout and the bars over characters. Nothing here is a gameplay rule: it turns what
 * the player does into the same yaw, pitch, movement and buttons the first-person view sends.
 */
export class ArenaView {
  readonly cam = new ArenaCamera();
  readonly body = new OwnBody();
  readonly reticle = new Reticle();
  readonly bars: WorldBars;
  /** Where on the ground the hero is aiming. */
  aimPoint: Vec3 = { x: 0, y: 0, z: 0 };
  /** The point the shot is aimed through: chest height over the aim point, or a character's chest. */
  private target: Vec3 = { x: 0, y: ARENA_AIM.chestHeight, z: -ARENA_AIM.stickDistance };
  /** The player the cursor has picked out, or -1. */
  aimTarget = -1;
  private aimKind: ReticleKind = 'ground';
  private hasAim = false;
  private stickDir = { x: 0, z: -1 };
  /** Something in the arena stands between the camera and the hero (so the cutout is doing work). */
  occluding = false;
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private width = 1;
  private height = 1;
  /** How to play, in one line, until the first shot. */
  private readonly hint: HTMLDivElement;

  constructor(private readonly d: ArenaDeps) {
    d.scene.add(this.body.group, this.reticle.group);
    this.bars = new WorldBars(d.ui);
    this.hint = h('div', d.ui, 'click-hint arena-hint', 'arena-hint');
    this.hint.hidden = true;
    d.input.freeAim = true;
    this.cam.setup(d.camera);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  /** Where a world point is on screen, in CSS pixels. */
  screenOf(p: Vec3): { x: number; y: number; z: number } {
    return screenOf(this.d.camera, p, this.width, this.height);
  }

  /**
   * Work out what the hero is aiming at, from the cursor or the right stick. Called once a frame
   * before the simulation samples input; the camera is still where the last frame drew it, which
   * is what the player was looking at when they put the cursor there.
   */
  aim(self: PlayerState | null, others: readonly PlayerView[]): void {
    const input = this.d.input;
    if (!self || !self.alive || !input.enabled) return;
    const heroes = this.d.env().heroes;
    const support = heroes[self.hero]?.role === 'support';
    const feet = self.pos;
    this.aimTarget = -1;
    this.aimKind = 'ground';
    if (input.device === 'gamepad') {
      this.stickDir = stickAim(input.padAim.x, input.padAim.y) ?? (this.hasAim ? this.stickDir : yawDir(input.yaw));
      this.aimPoint = stickAimPoint(feet, this.stickDir);
      this.target = { x: this.aimPoint.x, y: this.aimPoint.y + ARENA_AIM.chestHeight, z: this.aimPoint.z };
      // A little help: an enemy close to the line the stick points along is aimed at, height included.
      let best = Math.cos((CURSOR.stickAssistDeg * Math.PI) / 180);
      for (const o of others) {
        if (!o.alive || o.id === self.id || o.team === self.team) continue;
        const dx = o.pos.x - feet.x, dz = o.pos.z - feet.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.5 || dist > 30) continue;
        const along = (dx * this.stickDir.x + dz * this.stickDir.z) / dist;
        if (along > best) {
          best = along;
          this.pick(o, heroes[o.hero], 'enemy');
        }
      }
      this.hasAim = true;
    } else if (input.mouse.seen) {
      this.ndc.set((input.mouse.x / this.width) * 2 - 1, 1 - (input.mouse.y / this.height) * 2);
      this.ray.setFromCamera(this.ndc, this.d.camera);
      this.aimPoint = this.groundUnderCursor(feet);
      this.target = { x: this.aimPoint.x, y: this.aimPoint.y + ARENA_AIM.chestHeight, z: this.aimPoint.z };
      // The cursor on or near a character aims at that character's chest.
      let best = CURSOR.snap * this.height;
      for (const o of others) {
        if (!o.alive || o.id === self.id) continue;
        const enemy = o.team !== self.team;
        if (!enemy && !support) continue;
        const s = this.screenOf(chestOf(o, heroes[o.hero]));
        const dist = Math.hypot(s.x - input.mouse.x, s.y - input.mouse.y);
        if (s.z < 1 && dist < best) {
          best = dist;
          this.pick(o, heroes[o.hero], enemy ? 'enemy' : 'ally');
        }
      }
      this.hasAim = true;
    } else if (!this.hasAim) {
      // Nothing has pointed anywhere yet: straight ahead of the hero.
      this.aimPoint = stickAimPoint(feet, yawDir(input.yaw));
      this.target = { x: this.aimPoint.x, y: this.aimPoint.y + ARENA_AIM.chestHeight, z: this.aimPoint.z };
    }
    const a = this.aimFrom(self, 0);
    input.yaw = a.yaw;
    input.pitch = a.pitch;
  }

  private pick(o: PlayerView, hero: HeroDef | undefined, kind: ReticleKind): void {
    this.aimTarget = o.id;
    this.aimKind = kind;
    this.target = chestOf(o, hero);
    this.aimPoint = { x: o.pos.x, y: o.pos.y, z: o.pos.z };
  }

  /** The spot on the arena under the cursor: the ground, or the top of something low enough to matter. */
  private groundUnderCursor(feet: Vec3): Vec3 {
    const col = this.d.env().col;
    const dir = this.ray.ray.direction;
    const origin = { x: this.ray.ray.origin.x, y: this.ray.ray.origin.y, z: this.ray.ray.origin.z };
    const plane = rayToPlane(origin, dir, feet.y) ?? { x: feet.x, y: feet.y, z: feet.z };
    const ratio = this.d.renderer.getPixelRatio();
    for (let i = 0; i < 6; i++) {
      const hit = col.raycast(origin, dir, 200);
      if (!hit) break;
      const p = { x: origin.x + dir.x * hit.dist, y: origin.y + dir.y * hit.dist, z: origin.z + dir.z * hit.dist };
      // What the cutout has removed from the picture is not there to point at: look through it.
      if (isCutAway(p, this.screenOf(p), ratio, this.height * ratio)) {
        origin.x = p.x + dir.x * 0.05;
        origin.y = p.y + dir.y * 0.05;
        origin.z = p.z + dir.z * 0.05;
        continue;
      }
      // A floor, a platform top or a low crate is somewhere to aim. A wall, or the top of something tall, is not:
      // there the aim goes to the ground behind it, at the height the hero stands at.
      if (hit.normal.y > 0.7 && p.y <= feet.y + CURSOR.maxStepUp) return p;
      break;
    }
    return plane;
  }

  /** Yaw and pitch from where the hero is now to what it is aiming at. `buttons` are the ones held this tick. */
  private aimFrom(self: PlayerState, buttons: number): Aim {
    const hero = this.d.env().heroes[self.hero];
    const yaw = this.d.input.yaw;
    // An ability that lands on the ground is aimed at the ground point itself, so it lands under the reticle.
    if (hero && ((buttons & groundAimButtons(hero)) !== 0 || groundAimSlot(hero, self.castSlot))) return aimAtGround(self.pos, this.aimPoint, yaw, 0);
    return aimAt({ x: self.pos.x, y: self.pos.y + TUNING.eyeHeight, z: self.pos.z }, this.target, yaw);
  }

  /**
   * One simulation tick of input, from what the keys, mouse and pad say: aim from where the hero
   * stands at this tick, movement turned from screen-relative to hero-relative, and no jump.
   */
  sample(raw: RawInput, self: PlayerState | null): RawInput {
    const input = this.d.input;
    if (!self || !input.enabled) return { ...raw, buttons: withoutJump(raw.buttons) };
    const buttons = withoutJump(raw.buttons);
    const a = self.alive ? this.aimFrom(self, buttons) : { yaw: input.yaw, pitch: input.pitch };
    input.yaw = a.yaw;
    input.pitch = a.pitch;
    const move = screenMoveToSim(raw.moveX, raw.moveZ, a.yaw - ARENA_CAM.yaw);
    return { moveX: move.moveX, moveZ: move.moveZ, yaw: a.yaw, pitch: a.pitch, buttons };
  }

  /**
   * Draw this frame: camera, own hero, reticle, cutout and bars. `pos` is where the hero is drawn
   * (null when there is no hero to play); `facing` is its yaw and pitch.
   */
  update(now: number, dt: number, self: PlayerState | null, pos: Vec3 | null, facing: Aim, others: readonly PlayerView[], scripted: boolean, playing: boolean): void {
    const env = this.d.env();
    const hero = self ? (env.heroes[self.hero] ?? null) : null;
    const live = !!self && !!pos && !!hero;
    this.body.set(live ? hero : null, self?.team ?? 0);
    this.body.update(self, pos, facing.yaw, facing.pitch, dt);
    this.d.canvas.style.cursor = playing && live ? 'none' : '';
    this.hint.hidden = !playing || !live || !self || !self.alive || self.shotSeq > 0;
    if (!this.hint.hidden) setText(this.hint, this.d.input.device === 'gamepad' ? 'LEFT STICK MOVES · RIGHT STICK AIMS · RT FIRES' : 'W A S D MOVES · MOUSE AIMS · CLICK FIRES');
    if (!self || !pos || !hero) {
      this.reticle.update(null, null, 'ground', -1, now);
      updateCutout(this.d.camera, this.width, this.height, 1, null, null);
      this.bars.update(this.d.camera, this.width, this.height, [], now);
      this.occluding = false;
      this.cam.reset();
      return;
    }
    if (scripted) {
      // An autoplay input source aims for itself: show where it is facing.
      this.aimPoint = stickAimPoint(pos, yawDir(facing.yaw));
      this.aimKind = 'ground';
      this.aimTarget = -1;
    }
    const aim = self.alive ? this.aimPoint : null;
    // The view leans a little toward where the player points: the cursor's place on screen, or the aim stick.
    const input = this.d.input;
    const lean = !self.alive || scripted ? null : input.device === 'gamepad' ? this.stickDir : input.mouse.seen ? { x: (input.mouse.x / this.width) * 2 - 1, z: (input.mouse.y / this.height) * 2 - 1 } : null;
    this.cam.update(this.d.camera, pos, lean, dt);
    this.d.camera.updateMatrixWorld();

    const charge = hero.primary.charge && self.chargeTicks > 0 ? self.chargeTicks / Math.max(1, secToTicks(hero.primary.charge.maxTime)) : -1;
    this.reticle.update(aim, pos, this.aimKind, charge, now);
    // A hero that is down has nothing to be seen through walls for.
    updateCutout(this.d.camera, this.width, this.height, this.d.renderer.getPixelRatio(), self.alive ? pos : null, aim);

    // Is anything actually in the way? Three sight lines from the camera: feet, chest and head.
    const eye = this.d.camera.position;
    const from = { x: eye.x, y: eye.y, z: eye.z };
    this.occluding = [0.4, ARENA_AIM.chestHeight, heightOf(hero) - 0.1].some((h) => !env.col.lineOfSight(from, { x: pos.x, y: pos.y + h, z: pos.z }));

    const targets: BarTarget[] = [];
    if (self.alive) targets.push({ id: self.id, name: this.d.nameOf(self.id), pos, height: heightOf(hero), health: self.health, bonus: self.bonusHealth, maxHealth: hero.stats.health, rel: 'self' });
    for (const o of others) {
      if (!o.alive || o.id === self.id) continue;
      const h = env.heroes[o.hero];
      targets.push({ id: o.id, name: this.d.nameOf(o.id), pos: o.pos, height: heightOf(h), health: o.health, bonus: o.bonusHealth, maxHealth: h?.stats.health ?? 200, rel: o.team === self.team ? 'ally' : 'enemy' });
    }
    this.bars.update(this.d.camera, this.width, this.height, targets, now);
  }

  /** Numbers for what the local player did to others. */
  onEvent(e: GameEvent, selfId: number, now: number, posOf: (id: number) => Vec3 | undefined): void {
    if (e.kind === 'hit' && e.attacker === selfId && e.victim !== selfId) {
      this.bars.number(e.victim, e.amount, e.crit ? 'crit' : 'dmg', posOf(e.victim) ?? e.pos, now);
    } else if (e.kind === 'heal' && e.healer === selfId && e.amount >= 0.5) {
      const at = posOf(e.target);
      if (at) this.bars.number(e.target, e.amount, 'heal', at, now);
    }
  }
}
