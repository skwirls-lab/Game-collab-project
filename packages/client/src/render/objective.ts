import * as THREE from 'three';
import type { MapDef, MatchView } from '@game/shared';

const TEAM = [0x2f6bff, 0xe5352b];
const NEUTRAL = 0xf4ebd6;

/** The control point's ring and the health packs: simple markers until the presentation phase. */
export class ObjectiveView {
  readonly group = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly fill: THREE.Mesh;
  private readonly fillMat: THREE.MeshBasicMaterial;
  private readonly packs: THREE.Mesh[] = [];

  constructor(map: MapDef) {
    const p = map.point;
    this.ringMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(p.radius - 0.25, p.radius, 48), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.set(p.center.x, p.center.y + 0.04, p.center.z);
    this.fillMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.25, side: THREE.DoubleSide });
    this.fill = new THREE.Mesh(new THREE.CircleGeometry(p.radius - 0.25, 48), this.fillMat);
    this.fill.rotation.x = -Math.PI / 2;
    this.fill.position.set(p.center.x, p.center.y + 0.03, p.center.z);
    this.group.add(this.ring, this.fill);
    for (const at of map.healthPacks) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), new THREE.MeshStandardMaterial({ color: 0x7fe3c0, emissive: 0x2a8f6a }));
      m.position.set(at.x, at.y + 0.9, at.z);
      this.packs.push(m);
      this.group.add(m);
    }
  }

  get packsShown(): number {
    return this.packs.filter((p) => p.visible).length;
  }

  update(match: MatchView | null, now: number): void {
    const control = match?.mode === 'control';
    this.ring.visible = this.fill.visible = control;
    if (match && control) {
      this.ringMat.color.setHex(match.owner >= 0 ? TEAM[match.owner]! : NEUTRAL);
      const capturing = match.capTeam >= 0 && match.capProgress > 0;
      this.fillMat.color.setHex(capturing ? TEAM[match.capTeam]! : match.owner >= 0 ? TEAM[match.owner]! : NEUTRAL);
      this.fill.scale.setScalar(capturing ? Math.max(0.05, match.capProgress) : 1);
      this.fillMat.opacity = match.contested ? 0.25 + 0.2 * Math.sin(now / 80) : 0.25;
    }
    this.packs.forEach((m, i) => {
      m.visible = !match || (match.packs & (1 << i)) !== 0;
      m.rotation.y = now / 600;
    });
  }
}
