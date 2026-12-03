import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * The fixed skeleton every hero shares, and the assembler that turns a list of shaped parts into
 * one skinned mesh (each part rigidly bound to one bone), so a character costs two draw calls:
 * the body and its ink outline.
 *
 * The model stands at the origin, feet on y = 0, facing -Z, +X to its right.
 */
export const BONES = [
  'root', 'pelvis', 'spine', 'chest', 'head',
  'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
  'prop', 'tail', 'tail2', 'offhand',
] as const;
export type BoneName = (typeof BONES)[number];
const PARENT: Record<BoneName, BoneName | null> = {
  root: null, pelvis: 'root', spine: 'pelvis', chest: 'spine', head: 'chest',
  armL: 'chest', foreL: 'armL', handL: 'foreL', armR: 'chest', foreR: 'armR', handR: 'foreR',
  thighL: 'pelvis', shinL: 'thighL', footL: 'shinL', thighR: 'pelvis', shinR: 'thighR', footR: 'shinR',
  prop: 'handR', tail: 'chest', tail2: 'tail', offhand: 'handL',
};

/** Body measurements in metres, derived from a hero's look. */
export interface Proportions {
  bulk: number;
  hipY: number;
  chestY: number;
  shoulderY: number;
  shoulderX: number;
  neckY: number;
  headY: number;
  headR: number;
  hipX: number;
  kneeY: number;
  ankleY: number;
  elbowY: number;
  wristY: number;
  handY: number;
  /** Where each joint sits in the bind pose. */
  joints: Record<BoneName, THREE.Vector3>;
}

export const proportions = (bulk: number, legLength: number): Proportions => {
  const hipY = 0.93 * legLength;
  const shoulderY = 1.4;
  const chestY = hipY + (shoulderY - hipY) * 0.5;
  const shoulderX = 0.2 * (0.55 + 0.45 * bulk) + 0.04 * (bulk - 1);
  const hipX = 0.1 * (0.6 + 0.4 * bulk);
  const ankleY = 0.09;
  const kneeY = ankleY + (hipY - ankleY) * 0.5;
  const armLen = 0.58;
  const elbowY = shoulderY - armLen * 0.52;
  const wristY = shoulderY - armLen;
  const handY = wristY - 0.07;
  const v = (x: number, y: number, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const joints: Record<BoneName, THREE.Vector3> = {
    root: v(0, 0), pelvis: v(0, hipY), spine: v(0, hipY + 0.1), chest: v(0, chestY), head: v(0, 1.47),
    armL: v(-shoulderX, shoulderY), foreL: v(-shoulderX, elbowY), handL: v(-shoulderX, wristY),
    armR: v(shoulderX, shoulderY), foreR: v(shoulderX, elbowY), handR: v(shoulderX, wristY),
    thighL: v(-hipX, hipY), shinL: v(-hipX, kneeY), footL: v(-hipX, ankleY),
    thighR: v(hipX, hipY), shinR: v(hipX, kneeY), footR: v(hipX, ankleY),
    prop: v(shoulderX, handY), tail: v(0, shoulderY, 0.12), tail2: v(0, shoulderY - 0.3, 0.2), offhand: v(-shoulderX, handY),
  };
  return { bulk, hipY, chestY, shoulderY, shoulderX, neckY: 1.47, headY: 1.62, headR: 0.13, hipX, kneeY, ankleY, elbowY, wristY, handY, joints };
};

interface Part {
  geometry: THREE.BufferGeometry;
  bone: number;
  color: THREE.Color;
  glow: number;
}

/** Collects parts in bind-pose model space. Shapes are rounded: lathes, capsules, rounded boxes, extrusions. */
export class Assembler {
  readonly parts: Part[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private static readonly UP = new THREE.Vector3(0, 1, 0);

  add(bone: BoneName, geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, glow = 0): void {
    this.parts.push({ geometry, bone: BONES.indexOf(bone), color: new THREE.Color(color), glow });
  }

  private place(g: THREE.BufferGeometry, pos: THREE.Vector3Like, rot?: THREE.Euler, scale?: THREE.Vector3Like): THREE.BufferGeometry {
    this.q.setFromEuler(rot ?? new THREE.Euler());
    this.m.compose(new THREE.Vector3(pos.x, pos.y, pos.z), this.q, new THREE.Vector3(scale?.x ?? 1, scale?.y ?? 1, scale?.z ?? 1));
    return g.applyMatrix4(this.m);
  }

  /** A limb segment: a capsule from `a` to `b` whose radius runs from `ra` to `rb`. */
  limb(bone: BoneName, a: THREE.Vector3Like, b: THREE.Vector3Like, ra: number, rb: number, color: THREE.ColorRepresentation, glow = 0): void {
    const from = new THREE.Vector3(a.x, a.y, a.z), to = new THREE.Vector3(b.x, b.y, b.z);
    const len = from.distanceTo(to);
    const pts: THREE.Vector2[] = [];
    const cap = 3;
    for (let i = 0; i <= cap; i++) {
      const t = (i / cap) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.sin(t) * ra, -Math.cos(t) * ra));
    }
    for (let i = 0; i <= cap; i++) {
      const t = (i / cap) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.cos(t) * rb, len + Math.sin(t) * rb));
    }
    const g = new THREE.LatheGeometry(pts, 8);
    this.q.setFromUnitVectors(Assembler.UP, to.clone().sub(from).normalize());
    this.m.compose(from, this.q, new THREE.Vector3(1, 1, 1));
    this.add(bone, g.applyMatrix4(this.m), color, glow);
  }

  /** An ellipsoid. */
  ball(bone: BoneName, pos: THREE.Vector3Like, radius: THREE.Vector3Like | number, color: THREE.ColorRepresentation, glow = 0, rot?: THREE.Euler): void {
    const s = typeof radius === 'number' ? { x: radius, y: radius, z: radius } : radius;
    this.add(bone, this.place(new THREE.SphereGeometry(1, 10, 7), pos, rot, s), color, glow);
  }

  /** A box with rounded edges. */
  box(bone: BoneName, pos: THREE.Vector3Like, size: THREE.Vector3Like, color: THREE.ColorRepresentation, opts: { round?: number; rot?: THREE.Euler; glow?: number } = {}): void {
    const r = Math.min(opts.round ?? 0.02, Math.min(size.x, size.y, size.z) * 0.49);
    this.add(bone, this.place(new RoundedBoxGeometry(size.x, size.y, size.z, 1, r), pos, opts.rot), color, opts.glow ?? 0);
  }

  /** A cylinder or cone along Y (turn it with `rot`). */
  tube(bone: BoneName, pos: THREE.Vector3Like, rTop: number, rBottom: number, height: number, color: THREE.ColorRepresentation, opts: { rot?: THREE.Euler; glow?: number; open?: boolean; segments?: number } = {}): void {
    this.add(bone, this.place(new THREE.CylinderGeometry(rTop, rBottom, height, opts.segments ?? 10, 1, opts.open ?? false), pos, opts.rot), color, opts.glow ?? 0);
  }

  /** A solid of revolution about Y from a profile of (radius, height) points. `arc` below a full turn leaves it open. */
  lathe(bone: BoneName, pos: THREE.Vector3Like, profile: [number, number][], color: THREE.ColorRepresentation, opts: { rot?: THREE.Euler; glow?: number; arc?: number; start?: number; scale?: THREE.Vector3Like } = {}): void {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 10, opts.start ?? 0, opts.arc ?? Math.PI * 2);
    this.add(bone, this.place(g, pos, opts.rot, opts.scale), color, opts.glow ?? 0);
  }

  /** A flat outline (x, y points) given thickness along Z, with bevelled edges. */
  extrude(bone: BoneName, pos: THREE.Vector3Like, outline: [number, number][], depth: number, color: THREE.ColorRepresentation, opts: { rot?: THREE.Euler; glow?: number; bevel?: number } = {}): void {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const bevel = opts.bevel ?? 0.012;
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 4 });
    g.translate(0, 0, -depth / 2);
    this.add(bone, this.place(g, pos, opts.rot), color, opts.glow ?? 0);
  }

  /** A torus (ring) in the XZ plane before `rot`. */
  ring(bone: BoneName, pos: THREE.Vector3Like, radius: number, thickness: number, color: THREE.ColorRepresentation, opts: { rot?: THREE.Euler; glow?: number; arc?: number } = {}): void {
    const g = new THREE.TorusGeometry(radius, thickness, 5, 12, opts.arc ?? Math.PI * 2);
    g.rotateX(Math.PI / 2);
    this.add(bone, this.place(g, pos, opts.rot), color, opts.glow ?? 0);
  }

  /** Merge every part into one geometry with colour, glow, smoothed outline normals and bone binding. */
  build(): THREE.BufferGeometry {
    let count = 0;
    const flat = this.parts.map((p) => {
      const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
      count += g.getAttribute('position').count;
      return g;
    });
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const hull = new Float32Array(count * 3);
    const col = new Float32Array(count * 4);
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    let o = 0;
    flat.forEach((g, k) => {
      const part = this.parts[k]!;
      const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
      const n = pos.count;
      // Average the normals of coincident vertices within the part, for a closed outline.
      const sums = new Map<string, number[]>();
      const keys: string[] = [];
      for (let i = 0; i < n; i++) {
        const key = `${Math.round(pos.getX(i) * 800)},${Math.round(pos.getY(i) * 800)},${Math.round(pos.getZ(i) * 800)}`;
        keys.push(key);
        const s = sums.get(key) ?? [0, 0, 0];
        s[0]! += nor.getX(i);
        s[1]! += nor.getY(i);
        s[2]! += nor.getZ(i);
        sums.set(key, s);
      }
      for (let i = 0; i < n; i++, o++) {
        position[o * 3] = pos.getX(i);
        position[o * 3 + 1] = pos.getY(i);
        position[o * 3 + 2] = pos.getZ(i);
        normal[o * 3] = nor.getX(i);
        normal[o * 3 + 1] = nor.getY(i);
        normal[o * 3 + 2] = nor.getZ(i);
        const s = sums.get(keys[i]!)!;
        const len = Math.hypot(s[0]!, s[1]!, s[2]!) || 1;
        hull[o * 3] = s[0]! / len;
        hull[o * 3 + 1] = s[1]! / len;
        hull[o * 3 + 2] = s[2]! / len;
        col[o * 4] = part.color.r;
        col[o * 4 + 1] = part.color.g;
        col[o * 4 + 2] = part.color.b;
        col[o * 4 + 3] = part.glow;
        skinIndex[o * 4] = part.bone;
        skinWeight[o * 4] = 1;
      }
      g.dispose();
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(position, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    out.setAttribute('aHullN', new THREE.BufferAttribute(hull, 3));
    out.setAttribute('aCol', new THREE.BufferAttribute(col, 4));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    out.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    out.computeBoundingSphere();
    return out;
  }
}

export interface Rig {
  bones: Record<BoneName, THREE.Bone>;
  skeleton: THREE.Skeleton;
  root: THREE.Bone;
}

/** Bones in the bind pose for the given proportions. */
export const createRig = (p: Proportions): Rig => {
  const bones = {} as Record<BoneName, THREE.Bone>;
  for (const name of BONES) {
    const b = new THREE.Bone();
    b.name = name;
    bones[name] = b;
  }
  for (const name of BONES) {
    const parent = PARENT[name];
    const at = p.joints[name];
    if (parent) {
      bones[parent].add(bones[name]);
      bones[name].position.copy(at).sub(p.joints[parent]);
    } else {
      bones[name].position.copy(at);
    }
  }
  bones.root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(BONES.map((n) => bones[n]));
  return { bones, skeleton, root: bones.root };
};
