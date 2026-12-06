import * as THREE from 'three';

/**
 * The arena camera: up and out from the hero, angled down, on a fixed heading. Every number that
 * sets how the game is framed is here. The teams start on the -X and +X sides, so a camera that
 * looks toward -Z favours neither.
 */
export const ARENA_CAM = {
  /** World heading: 0 looks toward -Z, so up the screen is -Z and right is +X. */
  yaw: 0,
  /** How far below the horizon the camera looks (degrees). */
  pitchDeg: 55,
  /** Distance from the point it looks at (m). */
  distance: 15.5,
  /** Vertical field of view (degrees). Narrow, so the picture is flat and heroes keep their shape. */
  fovDeg: 36,
  /** It looks at a point this far above the hero's feet (m). */
  focusHeight: 1.0,
  /**
   * The view leans toward the cursor: with the cursor at the edge of the screen (or the aim stick
   * pushed over) the camera has moved this far that way (m). Kept small, because the world slides
   * under a still cursor while the camera catches up.
   */
  lead: 0.9,
  /** How quickly it catches up with the hero and with the lead (per second; higher is stiffer). */
  followRate: 14,
  leadRate: 3,
  /** A jump in the hero's position larger than this is a respawn: cut, do not glide (m). */
  snapDistance: 8,
} as const;

interface P3 { x: number; y: number; z: number }

/** Follows the hero's drawn position smoothly, with a small lead toward the cursor. */
export class ArenaCamera {
  private readonly focus = new THREE.Vector3();
  private readonly lead = new THREE.Vector3();
  private started = false;

  /** Set the lens. The field of view is fixed in this view; the settings slider does not apply. */
  setup(camera: THREE.PerspectiveCamera): void {
    camera.fov = ARENA_CAM.fovDeg;
    camera.updateProjectionMatrix();
  }

  /**
   * `lean` is where the player is pointing, as a flat direction scaled 0..1 (x to the right of the
   * screen, z toward the bottom): the cursor's offset from the middle, or the aim stick.
   */
  update(camera: THREE.PerspectiveCamera, hero: P3, lean: { x: number; z: number } | null, dt: number): void {
    const C = ARENA_CAM;
    const jump = Math.hypot(hero.x - this.focus.x, hero.z - this.focus.z) > C.snapDistance;
    if (!this.started || jump) {
      this.focus.set(hero.x, hero.y, hero.z);
      this.lead.set(0, 0, 0);
      this.started = true;
    } else {
      const k = 1 - Math.exp(-C.followRate * dt);
      this.focus.x += (hero.x - this.focus.x) * k;
      this.focus.y += (hero.y - this.focus.y) * k;
      this.focus.z += (hero.z - this.focus.z) * k;
    }
    let lx = 0, lz = 0;
    if (lean) {
      const len = Math.max(1, Math.hypot(lean.x, lean.z));
      lx = (lean.x / len) * C.lead;
      lz = (lean.z / len) * C.lead;
    }
    const kl = 1 - Math.exp(-C.leadRate * dt);
    this.lead.x += (lx - this.lead.x) * kl;
    this.lead.z += (lz - this.lead.z) * kl;

    const pitch = (C.pitchDeg * Math.PI) / 180;
    const tx = this.focus.x + this.lead.x, ty = this.focus.y + C.focusHeight, tz = this.focus.z + this.lead.z;
    const back = Math.cos(pitch) * C.distance;
    // Yaw 0 looks toward -Z, so the camera stands back along +Z; positive yaw turns it left.
    camera.position.set(tx + Math.sin(C.yaw) * back, ty + Math.sin(pitch) * C.distance, tz + Math.cos(C.yaw) * back);
    camera.rotation.set(-pitch, C.yaw, 0);
  }

  /** Forget where it was, so the next update starts on the hero. */
  reset(): void {
    this.started = false;
  }
}
