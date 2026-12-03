import * as THREE from 'three';
import { primitiveOf, type EntityView, type HeroDef } from '@game/shared';

const TEAM_COLORS = [0x2f6bff, 0xe5352b];

/** Placeholder shapes for ability-made objects. Restyled in the presentation phase. */
export class EntityViews {
  readonly group = new THREE.Group();
  private readonly items = new Map<number, THREE.Object3D>();

  constructor(private readonly heroes: readonly HeroDef[]) {}

  private make(e: EntityView): THREE.Object3D {
    const hero = this.heroes[e.hero];
    const prim = hero ? primitiveOf(hero, e.slot, e.prim) : undefined;
    const color = TEAM_COLORS[e.team] ?? 0xffffff;
    const glow = (opacity: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    switch (e.kind) {
      case 'projectile':
        return new THREE.Mesh(new THREE.SphereGeometry(prim?.kind === 'projectile' ? Math.max(0.12, prim.radius) : 0.15, 10, 8), new THREE.MeshBasicMaterial({ color }));
      case 'wall': {
        const w = prim?.kind === 'barrier' ? (prim.width ?? 4) : 4;
        const h = prim?.kind === 'barrier' ? (prim.height ?? 3) : 3;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glow(0.35));
        m.position.y = h / 2;
        const g = new THREE.Group();
        g.add(m);
        return g;
      }
      case 'dome':
        return new THREE.Mesh(new THREE.SphereGeometry(prim?.kind === 'barrier' ? (prim.radius ?? 5) : 5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), glow(0.22));
      case 'zone': {
        const r = prim?.kind === 'zone' ? prim.radius : 4;
        const m = new THREE.Mesh(new THREE.CircleGeometry(r, 40), glow(0.28));
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.05;
        const g = new THREE.Group();
        g.add(m);
        return g;
      }
      case 'mine':
        return new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 0.15, 12), new THREE.MeshBasicMaterial({ color }));
    }
  }

  update(entities: EntityView[]): void {
    const seen = new Set<number>();
    for (const e of entities) {
      seen.add(e.id);
      let o = this.items.get(e.id);
      if (!o) {
        o = this.make(e);
        this.items.set(e.id, o);
        this.group.add(o);
      }
      o.position.set(e.pos.x, e.pos.y, e.pos.z);
      o.rotation.y = e.yaw;
    }
    for (const [id, o] of this.items) {
      if (seen.has(id)) continue;
      this.group.remove(o);
      this.items.delete(id);
    }
  }

  get count(): number {
    return this.items.size;
  }
}
