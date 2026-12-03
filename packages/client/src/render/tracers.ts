import * as THREE from 'three';
import type { Vec3 } from '@game/shared';

const A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(), V = new THREE.Vector3(), S = new THREE.Vector3();

/**
 * Shot streaks: flat ribbons turned to face the camera, bright at the head and fading behind.
 * A fixed pool in one mesh, so firing never allocates and costs one draw call.
 */
export class Tracers {
  readonly object: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly ends: Float32Array;
  private readonly rgb: Float32Array;
  private readonly width: Float32Array;
  private readonly life: Float32Array;
  private readonly bornAt: Float64Array;
  private next = 0;
  /** Total tracers ever shown, for tests. */
  count = 0;

  constructor(private readonly capacity = 128) {
    this.positions = new Float32Array(capacity * 12);
    this.colors = new Float32Array(capacity * 16);
    this.ends = new Float32Array(capacity * 6);
    this.rgb = new Float32Array(capacity * 3);
    this.width = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.bornAt = new Float64Array(capacity).fill(-1e9);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('color', new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage));
    const index = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    geom.setIndex(new THREE.BufferAttribute(index, 1));
    this.object = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
  }

  add(from: Vec3, to: Vec3, now: number, color = 0xfff2b0, width = 0.045, life = 110): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.ends.set([from.x, from.y, from.z, to.x, to.y, to.z], i * 6);
    this.rgb[i * 3] = ((color >> 16) & 255) / 255;
    this.rgb[i * 3 + 1] = ((color >> 8) & 255) / 255;
    this.rgb[i * 3 + 2] = (color & 255) / 255;
    this.width[i] = width;
    this.life[i] = life;
    this.bornAt[i] = now;
    this.count++;
  }

  update(now: number, camera?: THREE.Camera): void {
    const P = this.positions, C = this.colors;
    for (let i = 0; i < this.capacity; i++) {
      const t = (now - this.bornAt[i]!) / this.life[i]!;
      const o = i * 12;
      if (!(t < 1)) {
        if (P[o + 1] !== -999) P.fill(-999, o, o + 12);
        continue;
      }
      A.fromArray(this.ends, i * 6);
      B.fromArray(this.ends, i * 6 + 3);
      // The streak's tail catches up with its head as it fades.
      A.lerp(B, t * 0.7);
      D.subVectors(B, A);
      if (camera) V.subVectors(camera.position, A);
      else V.set(0, 1, 0);
      S.crossVectors(D, V).normalize().multiplyScalar(this.width[i]! * (1 - t * 0.5));
      P[o] = A.x + S.x * 0.3; P[o + 1] = A.y + S.y * 0.3; P[o + 2] = A.z + S.z * 0.3;
      P[o + 3] = A.x - S.x * 0.3; P[o + 4] = A.y - S.y * 0.3; P[o + 5] = A.z - S.z * 0.3;
      P[o + 6] = B.x + S.x; P[o + 7] = B.y + S.y; P[o + 8] = B.z + S.z;
      P[o + 9] = B.x - S.x; P[o + 10] = B.y - S.y; P[o + 11] = B.z - S.z;
      const a = 1 - t;
      for (let v = 0; v < 4; v++) {
        const c = i * 16 + v * 4;
        C[c] = this.rgb[i * 3]!; C[c + 1] = this.rgb[i * 3 + 1]!; C[c + 2] = this.rgb[i * 3 + 2]!;
        C[c + 3] = v < 2 ? a * 0.15 : a;
      }
    }
    this.object.geometry.getAttribute('position').needsUpdate = true;
    this.object.geometry.getAttribute('color').needsUpdate = true;
  }
}
