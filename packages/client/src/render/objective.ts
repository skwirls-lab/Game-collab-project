import * as THREE from 'three';
import type { MapDef, MatchView } from '@game/shared';
import { glowMaterial, hullMaterial, toonMaterial } from './toon';

const TEAM = [0x2f9bff, 0xff5a2b];
const NEUTRAL = 0xf4ebd6;

/** The control point (ring, light curtain, beacon and progress wedge) and the health packs. */
export class ObjectiveView {
  readonly group = new THREE.Group();
  private readonly point = new THREE.Group();
  private readonly ringMat = glowMaterial(NEUTRAL, 0.95, false);
  private readonly dashMat = glowMaterial(NEUTRAL, 0.9);
  private readonly curtainMat = glowMaterial(NEUTRAL, 0.14);
  private readonly fillMat = glowMaterial(NEUTRAL, 0.3);
  private readonly lampMat = glowMaterial(NEUTRAL, 1);
  private readonly dashes: THREE.Mesh;
  private readonly curtain: THREE.Mesh;
  private readonly fill: THREE.Mesh;
  private readonly lamp: THREE.Mesh;
  private readonly radius: number;
  private shownProgress = -1;
  private readonly packs: THREE.Group[] = [];

  constructor(map: MapDef) {
    const p = map.point;
    const r = (this.radius = p.radius);
    this.point.position.set(p.center.x, p.center.y, p.center.z);
    const flat = (m: THREE.Mesh, y: number): THREE.Mesh => {
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      return m;
    };
    const ink = flat(new THREE.Mesh(new THREE.RingGeometry(r - 0.36, r + 0.08, 64), new THREE.MeshBasicMaterial({ color: 0x141826 })), 0.035);
    const ring = flat(new THREE.Mesh(new THREE.RingGeometry(r - 0.28, r, 64), this.ringMat), 0.045);
    // Dashes that march round the ring.
    const dashGeo = new THREE.RingGeometry(r - 0.75, r - 0.5, 48, 1, 0, Math.PI * 2);
    const idx = dashGeo.getIndex()!;
    const keep: number[] = [];
    for (let i = 0; i < idx.count; i += 6) if ((i / 6) % 4 < 2) for (let k = 0; k < 6; k++) keep.push(idx.getX(i + k));
    dashGeo.setIndex(keep);
    this.dashes = flat(new THREE.Mesh(dashGeo, this.dashMat), 0.05);
    this.fill = flat(new THREE.Mesh(new THREE.CircleGeometry(r - 0.8, 48), this.fillMat), 0.04);
    this.curtain = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 2.6, 48, 1, true), this.curtainMat);
    this.curtain.position.y = 1.3;
    // The beacon the yard is named for: a lamp over the point that takes the owner's colour.
    this.lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), this.lampMat);
    this.lamp.position.y = 3.6;
    this.point.add(ink, ring, this.dashes, this.fill, this.curtain, this.lamp);
    this.group.add(this.point);

    const crossBar = new THREE.BoxGeometry(0.62, 0.2, 0.2);
    const crossMat = toonMaterial({ color: 0xffffff, glow: 0.4 });
    const caseGeo = new THREE.BoxGeometry(0.8, 0.62, 0.36);
    const caseMat = toonMaterial({ color: 0x2fbf8a, rim: 0xb8ffe6 });
    const caseInk = hullMaterial(0x0c3b2b, 0.035);
    const haloMat = glowMaterial(0x7fe3c0, 0.5);
    for (const at of map.healthPacks) {
      const g = new THREE.Group();
      const spinner = new THREE.Group();
      const a = new THREE.Mesh(crossBar, crossMat), b = new THREE.Mesh(crossBar, crossMat);
      b.rotation.z = Math.PI / 2;
      a.position.z = b.position.z = 0.19;
      const a2 = a.clone(), b2 = b.clone();
      a2.position.z = b2.position.z = -0.19;
      spinner.add(new THREE.Mesh(caseGeo, caseMat), new THREE.Mesh(caseGeo, caseInk), a, b, a2, b2);
      spinner.position.y = 0.95;
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.7, 24), haloMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.05;
      g.add(spinner, halo);
      g.position.set(at.x, at.y, at.z);
      this.packs.push(g);
      this.group.add(g);
    }
  }

  get packsShown(): number {
    return this.packs.filter((p) => p.children[0]!.visible).length;
  }

  update(match: MatchView | null, now: number): void {
    const control = match?.mode === 'control';
    this.point.visible = control;
    if (match && control) {
      const owner = match.owner >= 0 ? TEAM[match.owner]! : NEUTRAL;
      const capturing = match.capTeam >= 0 && match.capProgress > 0;
      const pulse = match.contested ? 0.5 + 0.5 * Math.sin(now / 70) : 1;
      this.ringMat.color.setHex(owner);
      this.lampMat.color.setHex(owner);
      this.curtainMat.color.setHex(owner);
      this.curtainMat.opacity = (match.owner >= 0 ? 0.16 : 0.08) * (0.7 + 0.3 * pulse);
      this.dashMat.color.setHex(capturing ? TEAM[match.capTeam]! : owner);
      this.dashes.rotation.z = (now / 1000) * (capturing ? 1.2 : 0.25);
      this.fillMat.color.setHex(capturing ? TEAM[match.capTeam]! : owner);
      this.fillMat.opacity = match.contested ? 0.2 + 0.25 * pulse : capturing ? 0.42 : 0.2;
      // The fill is a wedge that sweeps round as the capture advances.
      const progress = capturing ? Math.max(0.02, Math.min(1, match.capProgress)) : 1;
      if (Math.abs(progress - this.shownProgress) > 0.004) {
        this.shownProgress = progress;
        this.fill.geometry.dispose();
        this.fill.geometry = new THREE.CircleGeometry(this.radius - 0.8, 48, Math.PI / 2, -Math.PI * 2 * progress);
      }
      this.lamp.rotation.y = now / 500;
      this.lamp.scale.setScalar(1 + 0.12 * Math.sin(now / 200) * (match.owner >= 0 ? 1 : 0.3));
    }
    this.packs.forEach((g, i) => {
      const there = !match || (match.packs & (1 << i)) !== 0;
      const spinner = g.children[0]!;
      spinner.visible = there;
      spinner.rotation.y = now / 700;
      spinner.position.y = 0.95 + Math.sin(now / 400 + i) * 0.08;
      (g.children[1] as THREE.Mesh).scale.setScalar(there ? 1 : 0.6);
    });
  }
}
