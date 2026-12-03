import * as THREE from 'three';
import type { Vec3 } from '@game/shared';

interface Puff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  bornAt: number;
  life: number;
  from: number;
  to: number;
}

/** Simple expanding, fading shapes: the placeholder visual for casts, impacts and explosions. */
export class Effects {
  readonly group = new THREE.Group();
  private readonly sphere = new THREE.SphereGeometry(1, 12, 8);
  private readonly ringGeom = new THREE.TorusGeometry(1, 0.04, 6, 32);
  private readonly live: Puff[] = [];
  private readonly spare: { burst: Puff[]; ring: Puff[] } = { burst: [], ring: [] };
  /** Total effects ever started, for tests. */
  count = 0;

  private start(kind: 'burst' | 'ring', pos: Vec3, color: number, from: number, to: number, life: number, now: number): void {
    let p = this.spare[kind].pop();
    if (!p) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(kind === 'burst' ? this.sphere : this.ringGeom, mat);
      if (kind === 'ring') mesh.rotation.x = Math.PI / 2;
      mesh.userData.kind = kind;
      p = { mesh, mat, bornAt: 0, life: 0, from: 0, to: 0 };
    }
    p.mat.color.setHex(color);
    p.mesh.position.set(pos.x, pos.y, pos.z);
    p.bornAt = now;
    p.life = life;
    p.from = from;
    p.to = to;
    this.group.add(p.mesh);
    this.live.push(p);
    this.count++;
  }

  /** A ball that swells and fades. */
  burst(pos: Vec3, color: number, radius: number, now: number, life = 260): void {
    this.start('burst', pos, color, radius * 0.25, radius, life, now);
  }
  /** A flat ring on the ground that widens and fades. */
  ring(pos: Vec3, color: number, radius: number, now: number, life = 420): void {
    this.start('ring', { x: pos.x, y: pos.y + 0.06, z: pos.z }, color, radius * 0.2, radius, life, now);
  }

  update(now: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i]!;
      const t = (now - p.bornAt) / p.life;
      if (t >= 1) {
        this.group.remove(p.mesh);
        this.spare[p.mesh.userData.kind as 'burst' | 'ring'].push(p);
        this.live.splice(i, 1);
        continue;
      }
      const s = p.from + (p.to - p.from) * (1 - (1 - t) * (1 - t));
      p.mesh.scale.setScalar(s);
      p.mat.opacity = 0.75 * (1 - t);
    }
  }
}
