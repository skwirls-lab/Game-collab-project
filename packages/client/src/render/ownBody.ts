import * as THREE from 'three';
import type { HeroDef, PlayerState } from '@game/shared';
import { CharacterView, idleAnim } from '../characters/character';

/** Arena view: the local player's own hero, drawn in full where prediction says it is. */
export class OwnBody {
  readonly group = new THREE.Group();
  private view: CharacterView | null = null;
  private heroId = '';
  private team = -1;
  private readonly state = idleAnim();
  private wasAlive = true;

  /** Make sure the body shown is this hero's. */
  set(hero: HeroDef | null, team: number): void {
    if ((hero?.id ?? '') === this.heroId && team === this.team) return;
    if (this.view) {
      this.group.remove(this.view.group);
      this.view.dispose();
      this.view = null;
    }
    this.heroId = hero?.id ?? '';
    this.team = team;
    if (!hero) return;
    this.view = new CharacterView(hero, team);
    this.group.add(this.view.group);
    this.wasAlive = true;
  }

  get character(): CharacterView | null {
    return this.view;
  }

  /** True while the hero is on screen (a body that has finished falling over is not). */
  get shown(): boolean {
    return !!this.view && this.group.visible && this.view.group.visible;
  }

  update(self: PlayerState | null, pos: { x: number; y: number; z: number } | null, yaw: number, pitch: number, dt: number): void {
    const v = this.view;
    this.group.visible = !!v && !!self && !!pos;
    if (!v || !self || !pos) return;
    this.group.position.set(pos.x, pos.y, pos.z);
    v.group.rotation.y = yaw;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const s = this.state;
    // Velocity in the character's frame: forward is -Z turned by yaw.
    s.forward = -self.vel.x * sin - self.vel.z * cos;
    s.right = self.vel.x * cos - self.vel.z * sin;
    s.up = self.vel.y;
    s.pitch = pitch;
    s.grounded = self.grounded;
    s.alive = self.alive;
    s.reloading = self.reloadTicks > 0;
    s.dashing = self.dashTicks > 0;
    s.leaping = self.leaping;
    s.stunned = self.statuses.some((x) => x.type === 'stun');
    s.ultActive = self.ultActiveTicks > 0;
    if (self.alive && !this.wasAlive) v.revive();
    this.wasAlive = self.alive;
    v.update(s, dt);
  }
}
