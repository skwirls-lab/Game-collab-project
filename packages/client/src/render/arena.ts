import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxQuaternion, hashCombine, type BoxDef, type MapDef, type MaterialTag } from '@game/shared';
import { addHullNormals, glowMaterial, hullMaterial, toonMaterial, type SurfacePattern } from './toon';

interface TagLook { color: number; pattern: SurfacePattern; scale: number }
/** How each kind of surface is drawn. Colours are the flat base; the toon shader bands and inks them. */
export const TAG_LOOKS: Record<MaterialTag, TagLook> = {
  floor: { color: 0x8d9aa6, pattern: 'concrete', scale: 1 },
  wall: { color: 0xc96f4a, pattern: 'bricks', scale: 1 },
  trim: { color: 0xf1e2bd, pattern: 'none', scale: 1 },
  metal: { color: 0x6f8799, pattern: 'panels', scale: 1 },
  accent: { color: 0xffc83d, pattern: 'hazard', scale: 1 },
  crate: { color: 0xc98a45, pattern: 'crate', scale: 1 },
  platform: { color: 0x9c7a55, pattern: 'planks', scale: 1 },
  spawnA: { color: 0x2f6bff, pattern: 'panels', scale: 1 },
  spawnB: { color: 0xe5352b, pattern: 'panels', scale: 1 },
};

const boxGeometry = (b: BoxDef): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry(b.s[0], b.s[1], b.s[2]);
  const q = boxQuaternion(b);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(b.c[0], b.c[1], b.c[2]), new THREE.Quaternion(q.x, q.y, q.z, q.w), new THREE.Vector3(1, 1, 1)));
  return g;
};

/** The sky: a graded dome with a comic sunburst and drifting flat clouds. */
const buildSky = (): THREE.Mesh => {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uSun: { value: new THREE.Vector3(0.45, 0.5, 0.4).normalize() } },
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 uSun;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 top = vec3(0.16, 0.42, 0.78), mid = vec3(0.45, 0.78, 0.92), low = vec3(1.0, 0.86, 0.62);
        vec3 c = mix(low, mid, smoothstep(-0.02, 0.22, h));
        c = mix(c, top, smoothstep(0.2, 0.85, h));
        // Stepped bands, like printed colour separations.
        c = floor(c * 14.0 + 0.5) / 14.0;
        float s = dot(d, uSun);
        float ang = atan(d.x * uSun.z - d.z * uSun.x, d.y - uSun.y);
        float rays = step(0.5, fract(ang * 9.0 / 6.2831853));
        c += vec3(1.0, 0.9, 0.6) * rays * 0.07 * smoothstep(0.55, 0.98, s);
        c = mix(c, vec3(0.9, 0.87, 0.7), step(0.992, s));
        c = mix(c, vec3(1.0, 0.93, 0.7), step(0.985, s) * 0.5);
        // Flat clouds with a hard edge and a shaded underside.
        vec2 uv = d.xz / max(0.12, d.y + 0.25) * 1.6;
        float n = noise(uv) * 0.6 + noise(uv * 2.3) * 0.4;
        float cl = step(0.62, n) * step(0.03, d.y);
        float under = step(0.62, noise(uv + vec2(0.0, 0.07)) * 0.6 + noise((uv + vec2(0.0, 0.07)) * 2.3) * 0.4);
        c = mix(c, mix(vec3(0.72, 0.78, 0.88), vec3(0.9), under), cl * 0.92);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12), mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
};

/** A ring of far harbour shapes (sheds, cranes, towers) as flat tinted silhouettes behind the arena. */
const buildSkyline = (seed: number): THREE.Mesh => {
  const parts: THREE.BufferGeometry[] = [];
  let k = 0;
  const rnd = (): number => (hashCombine(seed, k++) >>> 0) / 4294967296;
  const n = 46;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.05;
    const r = 95 + rnd() * 40;
    const w = 8 + rnd() * 16, h = 6 + rnd() * 22, d = 8 + rnd() * 10;
    const add = (g: THREE.BufferGeometry, y: number, dx = 0): void => {
      g.translate(dx, y, 0);
      g.rotateY(-a);
      g.translate(Math.sin(a) * r, -6, -Math.cos(a) * r);
      parts.push(g);
    };
    add(new THREE.BoxGeometry(w, h, d), h / 2);
    const kind = rnd();
    if (kind < 0.3) {
      // A crane: a mast and a jib.
      add(new THREE.BoxGeometry(1.4, h + 16, 1.4), (h + 16) / 2, w * 0.2);
      add(new THREE.BoxGeometry(w * 1.6, 1.2, 1.2), h + 15, w * 0.5);
    } else if (kind < 0.55) {
      add(new THREE.CylinderGeometry(2.2, 3, h * 0.7, 8), h + h * 0.35, -w * 0.2);
    } else if (kind < 0.75) {
      const roof = new THREE.CylinderGeometry(0.01, w * 0.6, 5, 4);
      roof.rotateY(Math.PI / 4);
      add(roof, h + 2.5);
    }
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!, new THREE.MeshBasicMaterial({ color: 0x5f8fb8, fog: true }));
  mesh.name = 'skyline';
  return mesh;
};

/** Build the static arena from map data: one mesh per surface kind, one ink outline, sky and backdrop. */
export const buildArena = (map: MapDef, opts: { shadows?: boolean } = {}): THREE.Group => {
  const group = new THREE.Group();
  group.name = 'arena';
  const byTag = new Map<MaterialTag, THREE.BufferGeometry[]>();
  const solid: THREE.BufferGeometry[] = [];
  const doors: { g: THREE.BufferGeometry; team: number }[] = [];
  for (const b of map.boxes) {
    const g = boxGeometry(b);
    if (b.blocksTeam !== undefined) {
      doors.push({ g, team: b.blocksTeam });
      continue;
    }
    (byTag.get(b.tag) ?? byTag.set(b.tag, []).get(b.tag)!).push(g);
    // Big ground slabs get no outline: a thick line around the whole floor reads as noise.
    if (!(b.tag === 'floor' && b.s[0] * b.s[2] > 400)) solid.push(g);
  }
  for (const [tag, list] of byTag) {
    const look = TAG_LOOKS[tag];
    const mesh = new THREE.Mesh(mergeGeometries(list)!, toonMaterial({ color: look.color, pattern: look.pattern, patternScale: look.scale }));
    mesh.name = `arena:${tag}`;
    mesh.receiveShadow = !!opts.shadows;
    mesh.castShadow = !!opts.shadows && tag !== 'floor';
    group.add(mesh);
  }
  if (solid.length) {
    const hull = new THREE.Mesh(addHullNormals(mergeGeometries(solid.map((g) => g.clone()))!), hullMaterial(0x16182b, 0.045, true));
    hull.name = 'arena:ink';
    group.add(hull);
  }
  // Spawn-room doors: a team-coloured energy screen.
  for (const d of doors) {
    const m = new THREE.Mesh(d.g, glowMaterial(d.team === 0 ? 0x5ce1ff : 0xff9a3c, 0.22));
    m.name = 'arena:door';
    group.add(m);
  }
  group.add(buildSky(), buildSkyline(hashCombine(map.boxes.length, map.waypoints.length)));
  // The sea the yard stands in.
  const sea = new THREE.Mesh(new THREE.CircleGeometry(280, 48), toonMaterial({ color: 0x2f8fb5, pattern: 'none' }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -6;
  sea.name = 'sea';
  group.add(sea);
  return group;
};

/** Free everything a built arena holds. */
export const disposeArena = (group: THREE.Group): void => {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    (m.material as THREE.Material).dispose();
  });
};
