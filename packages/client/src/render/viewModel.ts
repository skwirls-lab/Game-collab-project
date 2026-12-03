import * as THREE from 'three';
import { TUNING, type HeroDef } from '@game/shared';
import { CharacterView, idleAnim } from '../characters/character';

/** How much smaller than life the first-person arms are drawn, so they sit close to the eye and never poke through walls. */
const SCALE = 0.3;

/** The local player's own arms and weapon, drawn from the eye. */
export class ViewModel {
  readonly group = new THREE.Group();
  private view: CharacterView | null = null;
  private heroId = '';
  private team = -1;
  private readonly state = idleAnim();
  private swayX = 0;
  private swayY = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private bob = 0;

  /** Make sure the arms shown are this hero's. */
  set(hero: HeroDef | null, team: number): void {
    if (hero?.id === this.heroId && team === this.team) return;
    if (this.view) {
      this.group.remove(this.view.group);
      this.view.dispose();
      this.view = null;
    }
    this.heroId = hero?.id ?? '';
    this.team = team;
    if (!hero) return;
    this.view = new CharacterView(hero, team, true);
    this.view.group.scale.setScalar(SCALE);
    this.group.add(this.view.group);
  }

  get character(): CharacterView | null {
    return this.view;
  }

  update(camera: THREE.Camera, s: { speed: number; grounded: boolean; alive: boolean; reloading: boolean; dashing: boolean; stunned: boolean; ultActive: boolean; yaw: number; pitch: number }, dt: number): void {
    const v = this.view;
    this.group.visible = !!v && s.alive;
    if (!v || !s.alive) return;
    // The weapon lags a little behind a turning view, and bobs with each step.
    let dy = s.yaw - this.lastYaw;
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    const k = 1 - Math.exp(-10 * dt);
    this.swayX += (Math.max(-0.06, Math.min(0.06, dy * 0.6)) - this.swayX) * k;
    this.swayY += (Math.max(-0.05, Math.min(0.05, (s.pitch - this.lastPitch) * 0.6)) - this.swayY) * k;
    this.lastYaw = s.yaw;
    this.lastPitch = s.pitch;
    this.bob += dt * (s.grounded ? Math.min(1, s.speed / 5) : 0) * 11;
    const st = this.state;
    st.grounded = true;
    st.alive = true;
    st.reloading = s.reloading;
    st.dashing = false;
    st.stunned = s.stunned;
    st.ultActive = s.ultActive;
    v.update(st, dt);
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(camera.quaternion);
    this.group.rotateY(this.swayX);
    this.group.rotateX(this.swayY);
    const amt = s.grounded ? Math.min(1, s.speed / 5) : 0;
    v.group.position.set(0.012 + Math.sin(this.bob) * 0.004 * amt, -TUNING.eyeHeight * SCALE - 0.026 + Math.abs(Math.cos(this.bob)) * 0.004 * amt + (s.dashing ? -0.01 : 0), -0.03);
  }
}
