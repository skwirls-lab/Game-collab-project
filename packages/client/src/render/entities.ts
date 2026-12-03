import * as THREE from 'three';
import { primitiveOf, type EntityView, type HeroDef } from '@game/shared';
import { glowMaterial, hullMaterial, toonMaterial } from './toon';

const TEAM_COLORS = [0x5ce1ff, 0xff9a3c];
const TEAM_DEEP = [0x2f6bff, 0xe5352b];

/** A hex-panel energy screen: bright edges, faint fill, scrolling bands. */
const screenMaterial = (color: number, opacity: number): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uOpacity: { value: opacity } },
    vertexShader: /* glsl */ `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main() { vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uTime; uniform float uOpacity; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      float hex(vec2 p) { p.x *= 0.57735 * 2.0; p.y += mod(floor(p.x), 2.0) * 0.5; p = abs(fract(p) - 0.5); return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0); }
      void main() {
        vec2 uv = vec2(vP.x + vP.z, vP.y) * 1.6;
        float edge = smoothstep(0.12, 0.02, hex(uv));
        float band = step(0.9, fract(vP.y * 0.7 - uTime * 0.6));
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float a = uOpacity * (0.35 + edge * 0.9 + band * 0.5 + rim * 1.2);
        gl_FragColor = vec4(uColor * (0.7 + edge * 0.6), a);
      }`,
  });

interface Item { obj: THREE.Object3D; kind: EntityView['kind']; spin: number; tick?: (t: number) => void; dispose: () => void }

/** Ability-made objects: shots in flight, barriers, ground zones and mines. */
export class EntityViews {
  readonly group = new THREE.Group();
  private readonly items = new Map<number, Item>();

  constructor(private heroes: readonly HeroDef[]) {}

  private make(e: EntityView): Item {
    const hero = this.heroes[e.hero];
    const prim = hero ? primitiveOf(hero, e.slot, e.prim) : undefined;
    const color = TEAM_COLORS[e.team] ?? 0xffffff;
    const mats: THREE.Material[] = [];
    const geos: THREE.BufferGeometry[] = [];
    const keep = <M extends THREE.Material>(m: M): M => (mats.push(m), m);
    const geo = <G extends THREE.BufferGeometry>(g: G): G => (geos.push(g), g);
    const g = new THREE.Group();
    let spin = 0;
    let tick: Item['tick'];
    switch (e.kind) {
      case 'projectile': {
        const r = prim?.kind === 'projectile' ? Math.max(0.1, prim.radius) : 0.15;
        // A bright core, a coloured shell and an ink outline, so it reads at any distance.
        g.add(new THREE.Mesh(geo(new THREE.IcosahedronGeometry(r * 0.6, 1)), keep(new THREE.MeshBasicMaterial({ color: 0xffffff }))));
        g.add(new THREE.Mesh(geo(new THREE.IcosahedronGeometry(r, 1)), keep(glowMaterial(color, 0.75))));
        g.add(new THREE.Mesh(geos[1]!, keep(hullMaterial(TEAM_DEEP[e.team] ?? 0x141826, r * 0.25))));
        const halo = new THREE.Mesh(geo(new THREE.SphereGeometry(r * 2.1, 10, 8)), keep(glowMaterial(color, 0.22)));
        g.add(halo);
        tick = (t) => halo.scale.setScalar(1 + Math.sin(t * 30) * 0.15);
        spin = 9;
        break;
      }
      case 'wall': {
        const w = prim?.kind === 'barrier' ? (prim.width ?? 4) : 4;
        const h = prim?.kind === 'barrier' ? (prim.height ?? 3) : 3;
        const mat = keep(screenMaterial(color, 0.4));
        const m = new THREE.Mesh(geo(new THREE.PlaneGeometry(w, h)), mat);
        m.position.y = h / 2;
        const frame = new THREE.LineSegments(geo(new THREE.EdgesGeometry(geos[0]!)), keep(new THREE.LineBasicMaterial({ color })));
        frame.position.y = h / 2;
        g.add(m, frame);
        // Emitter posts at each end.
        for (const s of [-1, 1]) {
          const post = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.07, 0.1, 0.5, 8)), keep(toonMaterial({ color: 0x3a4250 })));
          post.position.set((s * w) / 2, 0.25, 0);
          g.add(post);
        }
        tick = (t) => (mat.uniforms.uTime!.value = t);
        break;
      }
      case 'dome': {
        const r = prim?.kind === 'barrier' ? (prim.radius ?? 5) : 5;
        const mat = keep(screenMaterial(color, 0.3));
        g.add(new THREE.Mesh(geo(new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2)), mat));
        const foot = new THREE.Mesh(geo(new THREE.RingGeometry(r - 0.12, r, 48)), keep(glowMaterial(color, 0.8)));
        foot.rotation.x = -Math.PI / 2;
        foot.position.y = 0.05;
        g.add(foot);
        tick = (t) => (mat.uniforms.uTime!.value = t);
        break;
      }
      case 'zone': {
        const r = prim?.kind === 'zone' ? prim.radius : 4;
        const fill = new THREE.Mesh(geo(new THREE.CircleGeometry(r, 40)), keep(glowMaterial(color, 0.16)));
        const edge = new THREE.Mesh(geo(new THREE.RingGeometry(r - 0.1, r, 48)), keep(glowMaterial(color, 0.85)));
        const inner = new THREE.Mesh(geo(new THREE.RingGeometry(r * 0.55, r * 0.6, 6)), keep(glowMaterial(color, 0.5)));
        for (const m of [fill, edge, inner]) {
          m.rotation.x = -Math.PI / 2;
          m.position.y = 0.05;
          g.add(m);
        }
        const wall = new THREE.Mesh(geo(new THREE.CylinderGeometry(r, r, 0.7, 40, 1, true)), keep(glowMaterial(color, 0.12)));
        wall.position.y = 0.35;
        g.add(wall);
        tick = (t) => {
          inner.rotation.z = t * 0.8;
          wall.scale.y = 1 + Math.sin(t * 4) * 0.25;
        };
        break;
      }
      case 'mine': {
        const body = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.24, 0.3, 0.14, 10)), keep(toonMaterial({ color: 0x3a4250 })));
        const ink = new THREE.Mesh(geos[0]!, keep(hullMaterial(0x141826, 0.02)));
        const lamp = new THREE.Mesh(geo(new THREE.SphereGeometry(0.09, 8, 6)), keep(glowMaterial(color, 1)));
        lamp.position.y = 0.1;
        g.add(body, ink, lamp);
        tick = (t) => lamp.scale.setScalar(0.8 + (Math.sin(t * 8) > 0.6 ? 0.9 : 0));
        break;
      }
    }
    return { obj: g, kind: e.kind, spin, tick, dispose: () => { mats.forEach((m) => m.dispose()); geos.forEach((x) => x.dispose()); } };
  }

  setHeroes(heroes: readonly HeroDef[]): void {
    this.heroes = heroes;
  }

  update(entities: EntityView[], now = 0): void {
    const seen = new Set<number>();
    const t = now / 1000;
    for (const e of entities) {
      seen.add(e.id);
      let o = this.items.get(e.id);
      if (!o) {
        o = this.make(e);
        this.items.set(e.id, o);
        this.group.add(o.obj);
      }
      o.obj.position.set(e.pos.x, e.pos.y, e.pos.z);
      o.obj.rotation.y = o.spin ? t * o.spin : e.yaw;
      o.tick?.(t);
    }
    for (const [id, o] of this.items) {
      if (seen.has(id)) continue;
      this.group.remove(o.obj);
      o.dispose();
      this.items.delete(id);
    }
  }

  get count(): number {
    return this.items.size;
  }
}
