import * as THREE from 'three';
import type { HeroDef } from '@game/shared';
import { hullMaterial, toonMaterial } from '../render/toon';
import { buildCharacter } from './build';
import { createRig, type BoneName, type Proportions, type Rig } from './rig';

/** What the animator needs to know about a player each frame. */
export interface AnimState {
  /** Velocity in the character's own frame: x to its right, z forward, y up (m/s). */
  right: number;
  forward: number;
  up: number;
  pitch: number;
  grounded: boolean;
  alive: boolean;
  reloading: boolean;
  dashing: boolean;
  leaping: boolean;
  stunned: boolean;
  ultActive: boolean;
}

export const idleAnim = (): AnimState => ({ right: 0, forward: 0, up: 0, pitch: 0, grounded: true, alive: true, reloading: false, dashing: false, leaping: false, stunned: false, ultActive: false });

/** How a hero holds its weapon; chosen from the weapon name in its look. */
type Stance = 'rifle' | 'cannon' | 'fists' | 'focus';
const STANCES: Record<string, Stance> = { carbine: 'rifle', lanternLauncher: 'rifle', spyglassRifle: 'rifle', rivetCannon: 'cannon', breakerFists: 'fists', shardFocus: 'focus' };

export const TEAM_INK = [0x0a1f6e, 0x6e0d0a];
export const TEAM_RIM = [0x5ce1ff, 0xff9a3c];
export const TEAM_MAIN = [0x2f6bff, 0xe5352b];

const geometryCache = new Map<string, { geometry: THREE.BufferGeometry; proportions: Proportions }>();
const builtFor = (hero: HeroDef, firstPerson: boolean): { geometry: THREE.BufferGeometry; proportions: Proportions } => {
  const key = `${hero.id}:${firstPerson ? 'fp' : 'full'}`;
  let b = geometryCache.get(key);
  if (!b) {
    b = buildCharacter(hero.display.look, firstPerson);
    geometryCache.set(key, b);
  }
  return b;
};

const damp = (current: number, target: number, rate: number, dt: number): number => current + (target - current) * (1 - Math.exp(-rate * dt));
const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), EUL = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * One hero on screen: a skinned body with an ink outline, moved by layered procedural animation
 * (locomotion, aim, recoil, reload, ability poses, flinch, stun, death).
 */
export class CharacterView {
  readonly group = new THREE.Group();
  readonly rig: Rig;
  readonly mesh: THREE.SkinnedMesh;
  readonly hull: THREE.SkinnedMesh;
  private readonly body: THREE.ShaderMaterial;
  private readonly ink: THREE.ShaderMaterial;
  /** Arena view: a flat silhouette drawn only where scenery hides the character, so nobody is lost behind a wall. */
  private readonly ghost: THREE.SkinnedMesh | null = null;
  private readonly stance: Stance;
  private readonly p: Proportions;
  private readonly rest = new Map<BoneName, THREE.Vector3>();
  // Animation state.
  private phase = 0;
  private moveAmt = 0;
  private air = 0;
  private recoil = 0;
  private flinchAmt = 0;
  private flashAmt = 0;
  private castAmt = 0;
  private castSlot = -1;
  private reloadAmt = 0;
  private stunAmt = 0;
  private dashAmt = 0;
  private ultAmt = 0;
  private death = 0;
  private turn = 0;
  private tailLift = 0;
  private landKick = 0;
  private wasGrounded = true;
  private time = 0;
  /** Extra uniform scale on top of the hero's size. */
  readonly size: number;

  constructor(
    readonly hero: HeroDef,
    team: number,
    readonly firstPerson = false,
    ghost = false,
  ) {
    const built = builtFor(hero, firstPerson);
    this.p = built.proportions;
    this.rig = createRig(this.p);
    for (const [name, bone] of Object.entries(this.rig.bones)) {
      this.rest.set(name as BoneName, bone.position.clone());
      bone.rotation.order = 'YXZ';
    }
    this.stance = STANCES[hero.display.look.weapon] ?? 'rifle';
    this.body = toonMaterial({ vertexColors: true, rim: TEAM_RIM[team] ?? 0xffffff, rimPower: 2.4 });
    this.ink = hullMaterial(firstPerson ? 0x141826 : (TEAM_INK[team] ?? 0x141826), firstPerson ? 0.0014 : 0.012, true);
    this.mesh = new THREE.SkinnedMesh(built.geometry, this.body);
    this.hull = new THREE.SkinnedMesh(built.geometry, this.ink);
    for (const m of [this.mesh, this.hull]) {
      if (!this.rig.root.parent) m.add(this.rig.root);
      m.bind(this.rig.skeleton, new THREE.Matrix4());
      m.frustumCulled = false;
    }
    if (ghost) {
      // Drawn after the arena and before the character itself, and only where something is nearer the camera.
      this.ghost = new THREE.SkinnedMesh(built.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, depthFunc: THREE.GreaterDepth, depthWrite: false, fog: false }));
      this.ghost.bind(this.rig.skeleton, new THREE.Matrix4());
      this.ghost.frustumCulled = false;
      this.ghost.renderOrder = 1;
      this.mesh.renderOrder = this.hull.renderOrder = 2;
    }
    this.mesh.castShadow = true;
    this.size = firstPerson ? 1 : hero.stats.hitboxScale * hero.display.look.height;
    this.group.scale.setScalar(this.size);
    this.group.add(this.mesh, this.hull);
    if (this.ghost) this.group.add(this.ghost);
  }

  /** Colour of the silhouette shown through scenery (arena view). */
  setGhostColor(color: number): void {
    (this.ghost?.material as THREE.MeshBasicMaterial | undefined)?.color.setHex(color);
  }

  setTeam(team: number): void {
    (this.body.uniforms.uRim!.value as THREE.Color).setHex(TEAM_RIM[team] ?? 0xffffff);
    if (!this.firstPerson) (this.ink.uniforms.uColor!.value as THREE.Color).setHex(TEAM_INK[team] ?? 0x141826);
  }

  /** A shot was fired: kick the weapon. */
  fire(strength = 1): void {
    this.recoil = Math.min(1.6, this.recoil + strength);
  }
  /** Took a hit: flinch and flash. */
  flinch(strength = 1): void {
    this.flinchAmt = Math.min(1, this.flinchAmt + 0.6 * strength);
    this.flashAmt = 1;
  }
  /** Began an ability (0, 1) or the ultimate (2). */
  cast(slot: number): void {
    this.castSlot = slot;
    this.castAmt = 1;
  }
  /** Back to life: clear the death collapse. */
  revive(): void {
    this.death = 0;
    this.flinchAmt = 0;
    this.stunAmt = 0;
  }
  get dying(): number {
    return this.death;
  }
  /** World position of a bone, for effects (muzzle, hands, head). */
  bonePos(name: BoneName, out: THREE.Vector3): THREE.Vector3 {
    return this.rig.bones[name].getWorldPosition(out);
  }
  /** Where the weapon's muzzle is, roughly: ahead of the prop bone along its aim. */
  muzzle(out: THREE.Vector3, ahead = 0.6): THREE.Vector3 {
    const b = this.rig.bones.prop;
    b.getWorldPosition(out);
    b.getWorldQuaternion(Q);
    return out.add(new THREE.Vector3(0, 0.04, -ahead).applyQuaternion(Q));
  }

  /** Pose the skeleton for this frame. `dt` in seconds. */
  update(s: AnimState, dt: number): void {
    this.time += dt;
    const t = this.time;
    const b = this.rig.bones;
    const P = this.p;
    const speed = Math.hypot(s.right, s.forward);
    const moving = s.alive && s.grounded && speed > 0.4;

    // --- Smoothed drivers ---------------------------------------------------------------------
    this.moveAmt = damp(this.moveAmt, moving ? Math.min(1, speed / 5) : 0, 10, dt);
    this.air = damp(this.air, s.grounded || !s.alive ? 0 : 1, 12, dt);
    this.recoil = damp(this.recoil, 0, 14, dt);
    this.flinchAmt = damp(this.flinchAmt, 0, 7, dt);
    this.flashAmt = damp(this.flashAmt, 0, 12, dt);
    this.castAmt = Math.max(0, this.castAmt - dt / 0.45);
    this.reloadAmt = damp(this.reloadAmt, s.reloading ? 1 : 0, 9, dt);
    this.stunAmt = damp(this.stunAmt, s.stunned ? 1 : 0, 8, dt);
    this.dashAmt = damp(this.dashAmt, s.dashing || s.leaping ? 1 : 0, 16, dt);
    this.ultAmt = damp(this.ultAmt, s.ultActive ? 1 : 0, 6, dt);
    this.death = s.alive ? 0 : Math.min(1, this.death + dt / 1.1);
    if (s.grounded && !this.wasGrounded) this.landKick = 1;
    this.wasGrounded = s.grounded;
    this.landKick = damp(this.landKick, 0, 9, dt);
    // The hips turn toward the direction of travel; walking backwards runs the cycle in reverse.
    const back = s.forward < -0.3;
    const heading = moving ? Math.atan2(back ? -s.right : s.right, Math.abs(s.forward) + 0.001) : 0;
    this.turn = damp(this.turn, Math.max(-0.8, Math.min(0.8, heading)), 9, dt);
    const stride = 1.9 * (0.6 + 0.4 * (P.hipY / 0.93));
    this.phase += ((speed * dt) / stride) * Math.PI * 2 * (back ? -1 : 1) * (moving ? 1 : 0);
    this.tailLift = damp(this.tailLift, Math.min(1, speed / 6) + this.dashAmt * 0.6 + this.air * 0.3, 5, dt);

    const m = this.moveAmt;
    const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
    const breathe = Math.sin(t * 1.7);
    const pitch = s.pitch;
    const cast = Math.sin(Math.min(1, (1 - this.castAmt) * 1.6) * Math.PI) * (this.castAmt > 0 ? 1 : 0);
    const c0 = this.castSlot === 0 ? cast : 0, c1 = this.castSlot === 1 ? cast : 0, c2 = this.castSlot === 2 ? cast : 0;
    const ult = Math.max(c2, this.ultAmt * 0.25);
    const stun = this.stunAmt;
    const dead = this.death;
    const collapse = Math.min(1, dead / 0.45);
    const fall = collapse * collapse;

    // --- Root and trunk -----------------------------------------------------------------------
    const bob = Math.abs(sw) * 0.045 * m + this.landKick * 0.07 + this.air * -0.02;
    const crouch = this.stance === 'fists' ? 0.05 : 0;
    b.pelvis.position.copy(this.rest.get('pelvis')!);
    b.pelvis.position.y -= bob + crouch + fall * (P.hipY - 0.22) + stun * 0.03;
    b.pelvis.position.z += fall * 0.25;
    b.root.rotation.set(0, 0, 0);
    b.pelvis.rotation.set(-0.1 * m - this.dashAmt * 0.55 + fall * 1.35 + (this.stance === 'fists' ? -0.12 : 0), -this.turn, cw * 0.05 * m + Math.sin(t * 2.3) * 0.06 * stun);
    b.spine.rotation.set(pitch * 0.22 - this.flinchAmt * 0.18 + 0.03 * breathe * (1 - m) + stun * -0.2 + this.dashAmt * 0.2 + ult * 0.12, this.turn * 0.6 + sw * 0.07 * m, -cw * 0.04 * m);
    b.chest.rotation.set(pitch * 0.22 + this.recoil * 0.035 - this.flinchAmt * 0.2 + ult * 0.2 - fall * 0.2, this.turn * 0.4 + (this.stance === 'rifle' ? -0.28 : this.stance === 'cannon' ? -0.18 : 0) * (1 - dead), 0);
    b.head.rotation.set(pitch * 0.35 + this.flinchAmt * 0.25 - stun * 0.45 + Math.sin(t * 3.1) * 0.08 * stun - fall * 0.4, (this.stance === 'rifle' ? 0.28 : this.stance === 'cannon' ? 0.18 : 0) * (1 - dead) + Math.sin(t * 0.6) * 0.05 * (1 - m), Math.sin(t * 2.3 + 1) * 0.12 * stun);

    // --- Legs ---------------------------------------------------------------------------------
    const lean = this.stance === 'fists' ? 0.18 : 0.05;
    for (const [side, sgn] of [['L', 1], ['R', -1]] as const) {
      const swing = sw * sgn, lift = Math.max(0, cw * sgn);
      const tuck = this.air * (sgn > 0 ? 0.75 : 0.25) + this.dashAmt * (sgn > 0 ? 0.9 : -0.5);
      b[`thigh${side}`].rotation.set(swing * 0.75 * m + lean + tuck + 0.1 * m - fall * (sgn > 0 ? 1.1 : 0.7), 0, sgn * -0.05 - sgn * fall * 0.25);
      b[`shin${side}`].rotation.set(-(0.12 + lift * 1.15 * m + lean * 1.6 + this.air * (sgn > 0 ? 1.2 : 0.5) + this.dashAmt * 0.5 + this.landKick * 0.5) - fall * (sgn > 0 ? 0.3 : 1.2), 0, 0);
      b[`foot${side}`].rotation.set(0.1 + lift * 0.3 * m - swing * 0.25 * m + lean * 0.6 + this.air * 0.5 + fall * 0.6, 0, 0);
    }

    // --- Arms: the stance, then aim, recoil, reload, casts --------------------------------------
    const aim = pitch * 0.55;
    const droop = Math.max(stun, collapse);
    let aL: [number, number, number], fL: number, aR: [number, number, number], fR: number;
    if (this.stance === 'rifle') {
      aR = [0.55, 0.15, 0.18];
      fR = 1.45;
      aL = [1.05, -0.75, 0.1];
      fL = 0.75;
    } else if (this.stance === 'cannon') {
      aR = [1.25, 0.2, 0.1];
      fR = 0.25;
      aL = [1.15, -0.95, 0.0];
      fL = 0.85;
    } else if (this.stance === 'fists') {
      const jab = this.recoil;
      aR = [0.42 + jab * 0.95, 0.3, 0.3];
      fR = 1.75 - jab * 1.4;
      aL = [0.55, -0.3, -0.3];
      fL = 1.7;
    } else {
      aR = [1.2, 0.25, 0.1];
      fR = 0.35;
      aL = [0.75, -0.25, -0.35];
      fL = 0.9;
    }
    const swingArm = sw * 0.12 * m;
    // Casting: ability 1 thrusts the off hand forward, ability 2 lifts it high, the ultimate throws both arms up.
    const lX = aL[0] + aim + c0 * (1.5 - aL[0]) + c1 * (2.7 - aL[0]) + ult * (2.5 - aL[0]) + this.reloadAmt * -0.35 - swingArm;
    const lY = aL[1] * (1 - c0 * 0.9 - c1 * 0.7 - ult * 0.6);
    const lF = fL * (1 - c0 * 0.9) * (1 - c1 * 0.6) + this.reloadAmt * 0.5 + Math.sin(t * 16) * 0.12 * this.reloadAmt;
    b.armL.rotation.set(lX * (1 - droop) + droop * 0.1, lY * (1 - droop), (aL[2] - c1 * 0.4 - ult * 0.5) * (1 - droop) + droop * 0.15);
    b.foreL.rotation.set(lF * (1 - droop) + droop * 0.2, 0, 0);
    b.handL.rotation.set(0, 0, 0);
    b.armR.rotation.set((aR[0] + aim + this.recoil * 0.07 + ult * (2.2 - aR[0]) * 0.8 + swingArm * 0.5) * (1 - droop) + droop * 0.1, aR[1] * (1 - droop), (aR[2] + ult * 0.4) * (1 - droop) - droop * 0.15);
    b.foreR.rotation.set((fR + this.recoil * 0.1 - this.reloadAmt * 0.35) * (1 - droop) + droop * 0.2, 0, 0);
    b.handR.rotation.set(0, 0, 0);

    // --- Cloth: scarf and cape tails stream behind ----------------------------------------------
    const flutter = Math.sin(t * 9) * 0.1 * this.tailLift + Math.sin(t * 2.1) * 0.04;
    b.tail.rotation.set(-0.08 - this.tailLift * 0.55 + flutter - pitch * 0.2, Math.sin(t * 5) * 0.12 * this.tailLift - s.right * 0.04, 0);
    b.tail2.rotation.set(-this.tailLift * 0.2 - flutter * 0.8, Math.sin(t * 6 + 1) * 0.15 * this.tailLift, 0);
    // The floating focus bobs and spins beside the off hand.
    b.offhand.rotation.set(0, t * 2.2 * (this.stance === 'focus' ? 1 : 0), Math.sin(t * 2) * 0.15 * (this.stance === 'focus' ? 1 : 0));

    // --- The weapon points where the player aims, whatever the arm is doing ---------------------
    this.group.updateMatrixWorld(true);
    b.handR.getWorldQuaternion(Q);
    this.group.getWorldQuaternion(Q2);
    EUL.set(pitch + this.recoil * 0.13 + this.reloadAmt * 0.75 + ult * 0.5 - droop * 1.2, this.reloadAmt * 0.35, this.reloadAmt * -0.5 + droop * 0.4);
    b.prop.quaternion.copy(Q.invert()).multiply(Q2).multiply(Q.setFromEuler(EUL));
    b.prop.updateMatrixWorld(true);

    // --- Hit flash and death dissolve -----------------------------------------------------------
    this.body.uniforms.uFlash!.value = this.flashAmt * 0.7;
    const dissolve = Math.max(0, (dead - 0.5) / 0.5);
    this.body.uniforms.uDissolve!.value = dissolve * 1.05;
    this.ink.uniforms.uDissolve!.value = dissolve * 1.05;
    this.group.visible = dead < 1;
    if (this.ghost) this.ghost.visible = dead < 0.5;
  }

  dispose(): void {
    this.body.dispose();
    this.ink.dispose();
    (this.ghost?.material as THREE.Material | undefined)?.dispose();
    this.rig.skeleton.dispose();
  }
}
