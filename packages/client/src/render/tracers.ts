import * as THREE from 'three';
import type { Vec3 } from '@game/shared';

const LIFE_MS = 90;

/** Short-lived shot lines. A fixed pool, so firing never allocates. */
export class Tracers {
  readonly object: THREE.LineSegments;
  private readonly positions: Float32Array;
  private readonly bornAt: Float64Array;
  private next = 0;
  /** Total tracers ever shown, for tests. */
  count = 0;

  constructor(private readonly capacity = 96) {
    this.positions = new Float32Array(capacity * 6);
    this.bornAt = new Float64Array(capacity).fill(-1e9);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.object = new THREE.LineSegments(geom, new THREE.LineBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.9 }));
    this.object.frustumCulled = false;
  }

  add(from: Vec3, to: Vec3, now: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.positions.set([from.x, from.y, from.z, to.x, to.y, to.z], i * 6);
    this.bornAt[i] = now;
    this.count++;
  }

  update(now: number): void {
    for (let i = 0; i < this.capacity; i++) {
      if (now - this.bornAt[i]! > LIFE_MS && this.positions[i * 6 + 1] !== -999) {
        // Park expired lines below the world.
        this.positions.fill(-999, i * 6, i * 6 + 6);
      }
    }
    (this.object.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
