import * as THREE from 'three';
import type { Vec3 } from '@game/shared';

type Kind = 'burst' | 'ring' | 'star' | 'word' | 'spark' | 'pillar';
interface Fx {
  kind: Kind;
  obj: THREE.Object3D;
  mat: THREE.Material & { opacity: number; color: THREE.Color };
  ink?: THREE.MeshBasicMaterial;
  bornAt: number;
  life: number;
  from: number;
  to: number;
  vx: number; vy: number; vz: number;
  spin: number;
  key: string;
}

/** A spiky comic starburst outline in the XY plane, radius 1. */
const starShape = (points: number, inner: number, jitter: number): THREE.ShapeGeometry => {
  const s = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 ? inner : 1 - ((i * 7) % 5) * jitter;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ShapeGeometry(s);
};

const WORD_FONT = '900 96px "Bangers", "Impact", "Arial Black", sans-serif';
const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

/**
 * Pooled comic effects: starbursts with ink outlines, ground rings, soft balls, sparks, light
 * pillars and lettered sound-effect words. Nothing is allocated once the pools are warm.
 */
export class Effects {
  readonly group = new THREE.Group();
  private readonly sphere = new THREE.SphereGeometry(1, 14, 10);
  private readonly ringGeom = new THREE.RingGeometry(0.82, 1, 40);
  private readonly starGeom = starShape(11, 0.52, 0.07);
  private readonly sparkGeom = new THREE.PlaneGeometry(1, 0.16);
  private readonly pillarGeom = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
  private readonly live: Fx[] = [];
  private readonly spare = new Map<string, Fx[]>();
  private readonly wordTextures = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();
  private seed = 1;
  /** Total effects ever started, for tests. */
  count = 0;
  /** Words can be switched off (settings) without touching callers. */
  wordsEnabled = true;

  private rnd(): number {
    // Presentation only: a tiny generator so effects vary without touching game randomness.
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private take(kind: Kind, key: string, make: () => Fx): Fx {
    const pool = this.spare.get(key);
    const fx = pool?.pop() ?? make();
    fx.kind = kind;
    fx.key = key;
    fx.vx = fx.vy = fx.vz = 0;
    fx.spin = 0;
    this.group.add(fx.obj);
    this.live.push(fx);
    this.count++;
    return fx;
  }

  private meshFx(kind: Kind, geom: THREE.BufferGeometry, additive: boolean, inked = false): Fx {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const mesh = new THREE.Mesh(geom, mat);
    let ink: THREE.MeshBasicMaterial | undefined;
    if (inked) {
      ink = new THREE.MeshBasicMaterial({ color: 0x141826, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
      const back = new THREE.Mesh(geom, ink);
      back.scale.setScalar(1.18);
      back.position.z = -0.01;
      back.renderOrder = -1;
      mesh.add(back);
    }
    return { kind, obj: mesh, mat, ink, bornAt: 0, life: 0, from: 0, to: 0, vx: 0, vy: 0, vz: 0, spin: 0, key: '' };
  }

  private begin(fx: Fx, pos: Vec3, color: number, from: number, to: number, life: number, now: number): Fx {
    fx.mat.color.setHex(color);
    fx.obj.position.set(pos.x, pos.y, pos.z);
    fx.obj.scale.setScalar(from);
    fx.bornAt = now;
    fx.life = life;
    fx.from = from;
    fx.to = to;
    return fx;
  }

  /** A ball of light that swells and fades. */
  burst(pos: Vec3, color: number, radius: number, now: number, life = 260): void {
    this.begin(this.take('burst', 'burst', () => this.meshFx('burst', this.sphere, true)), pos, color, radius * 0.25, radius, life, now);
  }
  /** A flat ring on the ground that widens and fades. */
  ring(pos: Vec3, color: number, radius: number, now: number, life = 420): void {
    const fx = this.begin(this.take('ring', 'ring', () => this.meshFx('ring', this.ringGeom, true)), { x: pos.x, y: pos.y + 0.06, z: pos.z }, color, radius * 0.2, radius, life, now);
    fx.obj.rotation.set(-Math.PI / 2, 0, 0);
  }
  /** A spiky inked starburst facing the camera: impacts, muzzle flashes, explosions. */
  star(pos: Vec3, color: number, radius: number, now: number, life = 140): void {
    const fx = this.begin(this.take('star', 'star', () => this.meshFx('star', this.starGeom, false, true)), pos, color, radius * 0.45, radius, life, now);
    fx.spin = this.rnd() * Math.PI * 2;
  }
  /** Small streaks thrown outward from a point. */
  sparks(pos: Vec3, color: number, n: number, speed: number, now: number, life = 320): void {
    for (let i = 0; i < n; i++) {
      const fx = this.begin(this.take('spark', 'spark', () => this.meshFx('spark', this.sparkGeom, true)), pos, color, 0.3, 0.05, life * (0.6 + this.rnd() * 0.6), now);
      const a = this.rnd() * Math.PI * 2, up = this.rnd() * 1.4 - 0.3;
      fx.vx = Math.cos(a) * speed * (0.4 + this.rnd() * 0.6);
      fx.vz = Math.sin(a) * speed * (0.4 + this.rnd() * 0.6);
      fx.vy = up * speed;
    }
  }
  /** A column of light standing on the ground: ultimates, respawns, captures. */
  pillar(pos: Vec3, color: number, radius: number, height: number, now: number, life = 700): void {
    const fx = this.begin(this.take('pillar', 'pillar', () => this.meshFx('pillar', this.pillarGeom, true)), { x: pos.x, y: pos.y + height / 2, z: pos.z }, color, radius, radius * 0.3, life, now);
    fx.obj.scale.set(radius, height, radius);
    fx.vy = height;
  }

  private wordTexture(text: string, color: number): { tex: THREE.CanvasTexture; aspect: number } {
    const key = `${text}:${color}`;
    let w = this.wordTextures.get(key);
    if (w) return w;
    const c = document.createElement('canvas');
    const g = c.getContext('2d')!;
    g.font = WORD_FONT;
    const width = Math.ceil(g.measureText(text).width) + 56;
    c.width = width;
    c.height = 150;
    g.font = WORD_FONT;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.translate(width / 2, 78);
    g.transform(1, 0, -0.18, 1, 0, 0);
    // Drop shadow, thick ink, white keyline, then the colour.
    g.fillStyle = '#141826';
    g.fillText(text, 7, 8);
    g.lineWidth = 22;
    g.strokeStyle = '#141826';
    g.strokeText(text, 0, 0);
    g.lineWidth = 8;
    g.strokeStyle = '#ffffff';
    g.strokeText(text, 0, 0);
    g.fillStyle = hex(color);
    g.fillText(text, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    w = { tex, aspect: width / 150 };
    this.wordTextures.set(key, w);
    return w;
  }

  /** A lettered sound-effect word that pops, tilts, drifts up and fades. */
  word(pos: Vec3, text: string, color: number, size: number, now: number, life = 650): void {
    if (!this.wordsEnabled) return;
    const fx = this.take('word', 'word', () => {
      const mat = new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false });
      const sprite = new THREE.Sprite(mat);
      sprite.renderOrder = 20;
      return { kind: 'word', obj: sprite, mat, bornAt: 0, life: 0, from: 0, to: 0, vx: 0, vy: 0, vz: 0, spin: 0, key: '' };
    });
    const w = this.wordTexture(text, color);
    const mat = fx.mat as unknown as THREE.SpriteMaterial;
    mat.map = w.tex;
    mat.color.setHex(0xffffff);
    mat.rotation = (this.rnd() - 0.5) * 0.5;
    fx.obj.position.set(pos.x + (this.rnd() - 0.5) * 0.3, pos.y, pos.z + (this.rnd() - 0.5) * 0.3);
    fx.bornAt = now;
    fx.life = life;
    fx.from = size;
    fx.to = w.aspect;
    fx.vy = 0.9;
  }

  /**
   * Start one of every effect far out of sight, so their shaders can be compiled before play
   * (see Game) instead of stalling the first shot. They expire on the next update.
   */
  prewarm(now: number): void {
    const far = { x: 0, y: -900, z: 0 };
    const counted = this.count;
    this.burst(far, 0xffffff, 1, now, 1);
    this.ring(far, 0xffffff, 1, now, 1);
    this.star(far, 0xffffff, 1, now, 1);
    this.sparks(far, 0xffffff, 1, 1, now, 1);
    this.pillar(far, 0xffffff, 1, 1, now, 1);
    this.word(far, 'POW!', 0xffffff, 1, now, 1);
    this.count = counted;
  }

  update(now: number, camera?: THREE.Camera, dt = 1 / 60): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i]!;
      const t = (now - p.bornAt) / p.life;
      if (t >= 1 || t < 0) {
        this.group.remove(p.obj);
        (this.spare.get(p.key) ?? this.spare.set(p.key, []).get(p.key)!).push(p);
        this.live[i] = this.live[this.live.length - 1]!;
        this.live.pop();
        continue;
      }
      const ease = 1 - (1 - t) * (1 - t);
      switch (p.kind) {
        case 'burst':
        case 'ring':
          p.obj.scale.setScalar(p.from + (p.to - p.from) * ease);
          p.mat.opacity = 0.8 * (1 - t);
          break;
        case 'star': {
          p.obj.scale.setScalar(p.from + (p.to - p.from) * Math.min(1, t * 3));
          if (camera) p.obj.quaternion.copy(camera.quaternion);
          p.obj.rotateZ(p.spin);
          const a = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
          p.mat.opacity = a;
          if (p.ink) p.ink.opacity = a;
          break;
        }
        case 'spark': {
          p.vy -= 9 * dt;
          p.obj.position.x += p.vx * dt;
          p.obj.position.y += p.vy * dt;
          p.obj.position.z += p.vz * dt;
          if (camera) p.obj.quaternion.copy(camera.quaternion);
          p.obj.rotateZ(Math.atan2(p.vy, Math.hypot(p.vx, p.vz)));
          p.obj.scale.setScalar(p.from * (1 - t * 0.6));
          p.mat.opacity = 1 - t;
          break;
        }
        case 'pillar': {
          const r = p.from * (1 - ease * 0.7);
          p.obj.scale.set(r, p.vy, r);
          p.mat.opacity = 0.55 * (1 - t);
          break;
        }
        case 'word': {
          // Pop past full size, settle, then fade.
          const pop = t < 0.18 ? (t / 0.18) * 1.25 : t < 0.3 ? 1.25 - ((t - 0.18) / 0.12) * 0.25 : 1;
          p.obj.scale.set(p.from * p.to * pop, p.from * pop, 1);
          p.obj.position.y += p.vy * dt * (1 - t);
          p.mat.opacity = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
          break;
        }
      }
    }
  }
}
