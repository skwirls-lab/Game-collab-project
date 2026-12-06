import * as THREE from 'three';

/**
 * Arena view: nothing may hide the hero. Arena geometry that stands between the camera and the
 * hero is not drawn inside a soft circle on screen around the hero (and a smaller one around the
 * aim point). The arena is a handful of merged meshes, so this is done in their shaders.
 *
 * A fragment is cut when it is inside the circle, on the camera's side of the hero, and above the
 * ground the hero stands on. The edge is an ordered dither, so no blending or sorting is needed.
 */
export const CUTOUT_LOOK = {
  /** Radius of the hole around the hero, as a fraction of the screen height. */
  heroRadius: 0.17,
  /** Radius of the hole around the aim point. */
  aimRadius: 0.075,
  /** How far toward the camera from the hero a surface must be before it can be cut (m). */
  ahead: 0.3,
  /** Surfaces lower than this above the hero's feet are never cut: the floor stays, and walls keep a footprint (m). */
  above: 0.35,
  /** Where the soft edge begins, as a fraction of the radius. */
  soft: 0.72,
} as const;

/** One set of uniforms shared by every material that takes part. */
export const CUTOUT = {
  uCutOn: { value: 0 },
  /** Centre of each hole in drawing-buffer pixels. */
  uCutHeroPx: { value: new THREE.Vector2() },
  uCutAimPx: { value: new THREE.Vector2() },
  /** Feet of the hero, and the aim point, in the world. */
  uCutHero: { value: new THREE.Vector3() },
  uCutAim: { value: new THREE.Vector3() },
  /** Radii of the two holes in drawing-buffer pixels. */
  uCutRadius: { value: new THREE.Vector2(1, 1) },
  /** Flat unit direction from the scene toward the camera. */
  uCutDir: { value: new THREE.Vector2(0, 1) },
};

/** Fragment shader code. Expects a `vec3` world position named by `world`. */
export const cutoutFragment = (world: string): string => /* glsl */ `
uniform float uCutOn;
uniform vec2 uCutHeroPx;
uniform vec2 uCutAimPx;
uniform vec3 uCutHero;
uniform vec3 uCutAim;
uniform vec2 uCutRadius;
uniform vec2 uCutDir;
float cutBayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float cutBayer4(vec2 a) { return cutBayer2(0.5 * a) * 0.25 + cutBayer2(a); }
float cutHole(vec3 c, vec2 px, float radius) {
  vec3 w = ${world};
  if (dot(w.xz - c.xz, uCutDir) < ${CUTOUT_LOOK.ahead.toFixed(2)} || w.y < c.y + ${CUTOUT_LOOK.above.toFixed(2)}) return 0.0;
  return 1.0 - smoothstep(${CUTOUT_LOOK.soft.toFixed(2)}, 1.0, length(gl_FragCoord.xy - px) / radius);
}
void cutoutDiscard() {
  if (uCutOn < 0.5) return;
  float hole = max(cutHole(uCutHero, uCutHeroPx, uCutRadius.x), cutHole(uCutAim, uCutAimPx, uCutRadius.y));
  if (hole > cutBayer4(gl_FragCoord.xy)) discard;
}`;

/** Give one of three.js's own materials (posters, frames) the cutout too. */
export const applyCutout = <M extends THREE.Material>(material: M): M => {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, CUTOUT);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCutWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCutWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCutWorld;\n${cutoutFragment('vCutWorld')}`)
      .replace('void main() {', 'void main() {\ncutoutDiscard();');
  };
  material.customProgramCacheKey = () => 'cutout';
  return material;
};

const V = new THREE.Vector3();

/** Where a world point is on screen, in CSS pixels from the top left. `z` is above 1 when it is behind the camera. */
export const screenOf = (camera: THREE.Camera, p: { x: number; y: number; z: number }, width: number, height: number, out = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } => {
  V.set(p.x, p.y, p.z).project(camera);
  out.x = (V.x * 0.5 + 0.5) * width;
  out.y = (0.5 - V.y * 0.5) * height;
  out.z = V.z;
  return out;
};

const S = { x: 0, y: 0, z: 0 };

/**
 * Point the holes at the hero and the aim point for this frame. `width` and `height` are the
 * window in CSS pixels and `pixelRatio` the renderer's, because the shader works in buffer pixels.
 */
export const updateCutout = (camera: THREE.Camera, width: number, height: number, pixelRatio: number, hero: { x: number; y: number; z: number } | null, aim: { x: number; y: number; z: number } | null): void => {
  CUTOUT.uCutOn.value = hero ? 1 : 0;
  if (!hero) return;
  const h = height * pixelRatio;
  // The hole is centred on the chest, so head and feet are both inside it.
  screenOf(camera, { x: hero.x, y: hero.y + 0.95, z: hero.z }, width, height, S);
  CUTOUT.uCutHeroPx.value.set(S.x * pixelRatio, h - S.y * pixelRatio);
  CUTOUT.uCutHero.value.set(hero.x, hero.y, hero.z);
  camera.getWorldDirection(V);
  const flat = Math.hypot(V.x, V.z) || 1;
  CUTOUT.uCutDir.value.set(-V.x / flat, -V.z / flat);
  CUTOUT.uCutRadius.value.set(CUTOUT_LOOK.heroRadius * h, aim ? CUTOUT_LOOK.aimRadius * h : 0.0001);
  if (aim) {
    screenOf(camera, aim, width, height, S);
    CUTOUT.uCutAimPx.value.set(S.x * pixelRatio, h - S.y * pixelRatio);
    // The aim point's own floor (a platform top) is kept; what stands in front of it is cut.
    CUTOUT.uCutAim.value.set(aim.x, aim.y, aim.z);
  }
};

/**
 * The same test the shader makes, for one world point with its place on screen (CSS pixels): is
 * this bit of the arena cut away right now? Used so the cursor aims through a hole, as it looks.
 */
export const isCutAway = (world: { x: number; y: number; z: number }, screen: { x: number; y: number }, pixelRatio: number, bufferHeight: number): boolean => {
  if (CUTOUT.uCutOn.value < 0.5) return false;
  const px = screen.x * pixelRatio, py = bufferHeight - screen.y * pixelRatio;
  const dir = CUTOUT.uCutDir.value;
  const inside = (c: THREE.Vector3, at: THREE.Vector2, radius: number): boolean =>
    (world.x - c.x) * dir.x + (world.z - c.z) * dir.y >= CUTOUT_LOOK.ahead && world.y >= c.y + CUTOUT_LOOK.above && Math.hypot(px - at.x, py - at.y) < radius * 0.9;
  return inside(CUTOUT.uCutHero.value, CUTOUT.uCutHeroPx.value, CUTOUT.uCutRadius.value.x) || inside(CUTOUT.uCutAim.value, CUTOUT.uCutAimPx.value, CUTOUT.uCutRadius.value.y);
};
