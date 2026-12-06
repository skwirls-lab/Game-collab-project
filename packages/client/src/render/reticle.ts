import * as THREE from 'three';

const INK = 0x141826;
const COLORS = { ground: 0xfff6dc, enemy: 0xff3d6e, ally: 0x4dffb0 } as const;
export type ReticleKind = keyof typeof COLORS;
/** Overall size of the mark: 1 makes the ring about 1.3 m across. */
const SIZE = 0.68;

const flatMat = (color: number, opacity = 1): THREE.MeshBasicMaterial =>
  // Drawn over everything: the reticle is an instrument, and must show even where a wall is in the way.
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide });

/**
 * Arena view: the mark on the ground where the hero is aiming. A comic target (inked ring, four
 * ticks, a dot) with a line back to the hero, and a disc that fills while a charged weapon charges.
 */
export class Reticle {
  readonly group = new THREE.Group();
  private readonly mark = new THREE.Group();
  private readonly spinner = new THREE.Group();
  private readonly fill: THREE.MeshBasicMaterial;
  private readonly charge: THREE.Mesh;
  private readonly line: THREE.Mesh;
  private kind: ReticleKind = 'ground';

  constructor() {
    this.fill = flatMat(COLORS.ground);
    const ink = flatMat(INK, 0.9);
    const add = (parent: THREE.Group, g: THREE.BufferGeometry, m: THREE.Material, order: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = order;
      parent.add(mesh);
      return mesh;
    };
    add(this.spinner, new THREE.RingGeometry(0.36, 0.64, 40), ink, 50);
    add(this.spinner, new THREE.RingGeometry(0.42, 0.56, 40), this.fill, 52);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      for (const [w, l, m, order] of [[0.2, 0.42, ink, 50], [0.1, 0.32, this.fill, 52]] as const) {
        const tick = add(this.spinner, new THREE.PlaneGeometry(w, l), m, order);
        tick.position.set(Math.cos(a) * 0.82, Math.sin(a) * 0.82, 0);
        tick.rotation.z = a - Math.PI / 2;
      }
    }
    add(this.mark, new THREE.CircleGeometry(0.15, 16), ink, 50);
    add(this.mark, new THREE.CircleGeometry(0.09, 16), this.fill, 52);
    this.charge = add(this.mark, new THREE.CircleGeometry(0.4, 32), flatMat(0xffc83d, 0.85), 51);
    this.charge.visible = false;
    this.mark.add(this.spinner);
    this.mark.rotation.x = -Math.PI / 2;
    this.line = add(this.group, new THREE.PlaneGeometry(1, 1), flatMat(COLORS.ground, 0.3), 49);
    this.line.rotation.order = 'YXZ';
    this.group.add(this.mark);
    this.group.visible = false;
  }

  /**
   * Put the mark at `at` (a point on the ground) with a line from the hero's feet.
   * `charge` is 0..1 for a weapon that is charging, or negative when there is nothing to show.
   */
  update(at: { x: number; y: number; z: number } | null, hero: { x: number; y: number; z: number } | null, kind: ReticleKind, charge: number, now: number): void {
    this.group.visible = !!at && !!hero;
    if (!at || !hero) return;
    if (kind !== this.kind) {
      this.kind = kind;
      this.fill.color.setHex(COLORS[kind]);
      (this.line.material as THREE.MeshBasicMaterial).color.setHex(COLORS[kind]);
    }
    this.mark.position.set(at.x, at.y + 0.06, at.z);
    this.mark.scale.setScalar(kind === 'ground' ? SIZE : SIZE * 1.3);
    this.spinner.rotation.z = now / 1600;
    this.charge.visible = charge >= 0;
    if (charge >= 0) this.charge.scale.setScalar(Math.max(0.05, Math.sqrt(Math.min(1, charge))));
    // The line runs from just outside the hero to just short of the mark.
    const dx = at.x - hero.x, dz = at.z - hero.z;
    const len = Math.hypot(dx, dz);
    const from = 0.8, to = len - 0.95 * SIZE;
    this.line.visible = to - from > 0.4;
    if (this.line.visible) {
      const mid = (from + to) / 2 / len;
      this.line.position.set(hero.x + dx * mid, hero.y + 0.06 + (at.y - hero.y) * mid, hero.z + dz * mid);
      this.line.rotation.set(-Math.PI / 2, Math.atan2(-dx, -dz), 0);
      this.line.scale.set(0.07, to - from, 1);
    }
  }
}
