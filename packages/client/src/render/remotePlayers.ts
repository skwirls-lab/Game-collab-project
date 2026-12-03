import * as THREE from 'three';
import { TUNING, type PlayerView } from '@game/shared';

const TEAM_COLORS = [0x2f6bff, 0xe5352b];

/** Stand-in bodies for other players: a capsule with a nose showing where they face. Replaced by characters in the presentation phase. */
export class RemotePlayers {
  readonly group = new THREE.Group();
  private readonly bodies = new Map<number, THREE.Group>();

  private make(team: number): THREE.Group {
    const g = new THREE.Group();
    const r = TUNING.capsuleRadius;
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(r, TUNING.capsuleHeight - 2 * r, 6, 12),
      new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team] ?? 0x888888, roughness: 0.6 }),
    );
    body.position.y = TUNING.capsuleHeight / 2;
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.5), new THREE.MeshStandardMaterial({ color: 0xf4ebd6 }));
    nose.position.set(0, TUNING.eyeHeight, -0.45);
    g.add(body, nose);
    return g;
  }

  update(players: PlayerView[]): void {
    const seen = new Set<number>();
    for (const p of players) {
      seen.add(p.id);
      let g = this.bodies.get(p.id);
      if (!g) {
        g = this.make(p.team);
        this.bodies.set(p.id, g);
        this.group.add(g);
      }
      g.visible = p.alive;
      g.position.set(p.pos.x, p.pos.y, p.pos.z);
      g.rotation.y = p.yaw;
    }
    for (const [id, g] of this.bodies) {
      if (!seen.has(id)) {
        this.group.remove(g);
        this.bodies.delete(id);
      }
    }
  }
}
