import * as THREE from 'three';
import { CUTOUT, cutoutFragment } from './cutout';

/**
 * The comic-book look: a cel-shaded material with two or three tone bands, halftone dots in the
 * middle band, a rim light, optional inked surface patterns, and an inverted-hull ink outline.
 *
 * Every toon material shares one set of lighting uniforms, so the whole scene changes together.
 */
export const TOON = {
  sunDir: { value: new THREE.Vector3(0.45, 0.8, 0.4).normalize() },
  /** Light level (half-Lambert, 0..1) where the shadow band ends and where the lit band begins. */
  bandLow: { value: 0.36 },
  bandHigh: { value: 0.58 },
  /** Colour multipliers for the shadow and middle bands. */
  shadowTint: { value: new THREE.Color(0.42, 0.44, 0.66) },
  midTint: { value: new THREE.Color(0.8, 0.8, 0.9) },
  /** Halftone dot pitch in pixels, and how strongly dots show (0 turns them off). */
  dotSize: { value: 7 },
  halftone: { value: 1 },
  time: { value: 0 },
};

export type SurfacePattern = 'none' | 'planks' | 'bricks' | 'panels' | 'crate' | 'hazard' | 'concrete';
const PATTERN_ID: Record<SurfacePattern, number> = { none: 0, planks: 1, bricks: 2, panels: 3, crate: 4, hazard: 5, concrete: 6 };

const VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
#ifdef USE_VCOL
attribute vec4 aCol;
#endif
varying vec4 vCol;
varying vec3 vN;
varying vec3 vWorld;
varying vec3 vObj;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
  #else
  vN = normalize(mat3(modelMatrix) * objectNormal);
  #endif
  vWorld = wp.xyz;
  vObj = position;
  #ifdef USE_VCOL
  vCol = aCol;
  #else
  vCol = vec4(1.0, 1.0, 1.0, 0.0);
  #endif
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform vec3 uSunDir;
uniform float uBandLow;
uniform float uBandHigh;
uniform vec3 uShadowTint;
uniform vec3 uMidTint;
uniform float uDot;
uniform float uHalftone;
uniform vec3 uRim;
uniform float uRimPower;
uniform vec3 uEmissive;
uniform float uGlow;
uniform float uFlash;
uniform float uDissolve;
uniform vec3 uDissolveEdge;
uniform float uOpacity;
uniform int uPattern;
uniform float uPatternScale;
uniform vec3 uInk;
uniform float uTime;
varying vec4 vCol;
varying vec3 vN;
varying vec3 vWorld;
varying vec3 vObj;
#ifdef USE_CUTOUT
${cutoutFragment('vWorld')}
#endif

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// An antialiased ink line: 1 on the line at coordinate 0 (repeating every 1), 0 away from it.
float inkLine(float x, float width) {
  float d = abs(fract(x + 0.5) - 0.5);
  float a = fwidth(x) * 1.2;
  return 1.0 - smoothstep(width - a, width + a, d);
}
// Surface detail drawn as ink, in world space so neighbouring boxes line up. Returns (ink, tint).
vec2 surfacePattern(vec3 p, vec3 n) {
  vec3 an = abs(n);
  vec2 uv = an.y > 0.6 ? p.xz : (an.x > an.z ? p.zy : p.xy);
  uv *= uPatternScale;
  float ink = 0.0, tint = 0.0;
  if (uPattern == 1) {        // planks: long boards with staggered ends
    float row = floor(uv.y / 0.45);
    ink = max(inkLine(uv.y / 0.45, 0.035), inkLine((uv.x + mod(row, 2.0) * 1.3) / 2.6, 0.008) );
    tint = (hash3(vec3(row, floor((uv.x + mod(row, 2.0) * 1.3) / 2.6), 1.0)) - 0.5) * 0.12;
  } else if (uPattern == 2) { // bricks
    float row = floor(uv.y / 0.5);
    float off = mod(row, 2.0) * 0.6;
    ink = max(inkLine(uv.y / 0.5, 0.04), inkLine((uv.x + off) / 1.2, 0.018));
    tint = (hash3(vec3(row, floor((uv.x + off) / 1.2), 2.0)) - 0.5) * 0.16;
  } else if (uPattern == 3) { // metal panels with a rivet in each corner
    vec2 g = uv / 2.0;
    ink = max(inkLine(g.x, 0.012), inkLine(g.y, 0.012));
    vec2 c = abs(fract(g) - 0.5);
    float rivet = length(c - vec2(0.42)) * 2.0;
    ink = max(ink, 1.0 - smoothstep(0.05, 0.07, rivet));
    tint = (hash3(vec3(floor(g), 3.0)) - 0.5) * 0.08;
  } else if (uPattern == 4) { // crate: a frame and a diagonal brace on each face
    vec2 g = fract(uv / 2.5);
    vec2 e = min(g, 1.0 - g);
    float frame = 1.0 - smoothstep(0.07, 0.08, min(e.x, e.y));
    float edge = max(inkLine(uv.x / 2.5, 0.006), inkLine(uv.y / 2.5, 0.006));
    float diag = 1.0 - smoothstep(0.03, 0.04, abs(g.x - g.y));
    ink = max(edge, max(1.0 - smoothstep(0.004, 0.012, abs(min(e.x, e.y) - 0.08)), diag * 0.6 * (1.0 - frame)));
    tint = frame * 0.1;
  } else if (uPattern == 5) { // hazard stripes
    float s = fract((uv.x + uv.y) / 0.9);
    tint = step(0.5, s) * -0.75;
  } else if (uPattern == 6) { // concrete slabs with speckle
    vec2 g = uv / 4.0;
    ink = max(inkLine(g.x, 0.006), inkLine(g.y, 0.006)) * 0.8;
    tint = (noise3(p * 1.7) - 0.5) * 0.1;
  }
  return vec2(ink, tint);
}

void main() {
  #ifdef USE_CUTOUT
  cutoutDiscard();
  #endif
  vec3 base = uColor * vCol.rgb;
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  if (uPattern != 0) {
    vec2 pat = surfacePattern(vWorld, n);
    base *= 1.0 + pat.y;
    base = mix(base, uInk, pat.x * 0.75);
  }
  float l = dot(n, uSunDir) * 0.5 + 0.5;
  float aa = fwidth(l) + 0.004;
  float lit = smoothstep(uBandHigh - aa, uBandHigh + aa, l);
  float mid = smoothstep(uBandLow - aa, uBandLow + aa, l);

  // Halftone: dots in the middle band that grow toward the shadow.
  vec2 hp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * (gl_FragCoord.xy / uDot);
  float hd = length(fract(hp) - 0.5);
  float deep = clamp((uBandHigh - l) / max(uBandHigh - uBandLow, 0.001), 0.0, 1.0);
  float radius = 0.12 + 0.42 * deep;
  float dots = (1.0 - smoothstep(radius - 0.06, radius + 0.06, hd)) * uHalftone;

  vec3 shadowCol = base * uShadowTint;
  vec3 midCol = mix(base * uMidTint, shadowCol, dots);
  vec3 col = mix(shadowCol, midCol, mid);
  col = mix(col, base, lit);

  // Rim light on the lit side, as a hard band.
  vec3 v = normalize(cameraPosition - vWorld);
  float rim = pow(1.0 - max(dot(n, v), 0.0), uRimPower);
  col += uRim * smoothstep(0.5, 0.56, rim) * (0.35 + 0.65 * mid);

  // Glowing parts ignore the light.
  float glow = clamp(vCol.a + uGlow, 0.0, 1.0);
  col = mix(col, base * 1.9, glow);
  col += uEmissive;
  col = mix(col, vec3(1.6), uFlash);

  if (uDissolve > 0.0) {
    float nz = noise3(vObj * 9.0 + 3.0);
    if (nz < uDissolve) discard;
    col = mix(col, uDissolveEdge * 2.5, 1.0 - smoothstep(0.0, 0.08, nz - uDissolve));
  }
  gl_FragColor = vec4(col, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface ToonOptions {
  color?: THREE.ColorRepresentation;
  /** Read colour and glow from the `aCol` vertex attribute. */
  vertexColors?: boolean;
  rim?: THREE.ColorRepresentation;
  rimPower?: number;
  emissive?: THREE.ColorRepresentation;
  /** 0..1: how far the surface ignores lighting. */
  glow?: number;
  pattern?: SurfacePattern;
  patternScale?: number;
  opacity?: number;
  side?: THREE.Side;
  /** Arena view: let the hero be seen through this surface (see `cutout.ts`). */
  cutout?: boolean;
}

const INK = new THREE.Color(0x141826);

/** A cel-shaded material. Works on plain, skinned and instanced meshes. */
export const toonMaterial = (o: ToonOptions = {}): THREE.ShaderMaterial => {
  const opacity = o.opacity ?? 1;
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    fog: true,
    transparent: opacity < 1,
    depthWrite: opacity >= 1,
    side: o.side ?? THREE.FrontSide,
    defines: { ...(o.vertexColors ? { USE_VCOL: '' } : {}), ...(o.cutout ? { USE_CUTOUT: '' } : {}) },
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...CUTOUT,
      uColor: { value: new THREE.Color(o.color ?? 0xffffff) },
      uSunDir: TOON.sunDir,
      uBandLow: TOON.bandLow,
      uBandHigh: TOON.bandHigh,
      uShadowTint: TOON.shadowTint,
      uMidTint: TOON.midTint,
      uDot: TOON.dotSize,
      uHalftone: TOON.halftone,
      uTime: TOON.time,
      uRim: { value: new THREE.Color(o.rim ?? 0x000000) },
      uRimPower: { value: o.rimPower ?? 2.2 },
      uEmissive: { value: new THREE.Color(o.emissive ?? 0x000000) },
      uGlow: { value: o.glow ?? 0 },
      uFlash: { value: 0 },
      uDissolve: { value: 0 },
      uDissolveEdge: { value: new THREE.Color(0xffffff) },
      uOpacity: { value: opacity },
      uPattern: { value: PATTERN_ID[o.pattern ?? 'none'] },
      uPatternScale: { value: o.patternScale ?? 1 },
      uInk: { value: INK },
    },
  });
  return m;
};

const HULL_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <fog_pars_vertex>
#ifdef USE_HULL_NORMAL
attribute vec3 aHullN;
#endif
uniform float uWidth;
#ifdef USE_CUTOUT
varying vec3 vCutWorld;
#endif
void main() {
  #ifdef USE_HULL_NORMAL
  vec3 objectNormal = aHullN;
  #else
  vec3 objectNormal = normal;
  #endif
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vec3 vn = normalize(normalMatrix * objectNormal);
  // A little wider with distance, so the line does not vanish across the yard.
  float w = uWidth * (1.0 + clamp(-mvPosition.z, 0.0, 60.0) * 0.045);
  mvPosition.xyz += vn * w;
  gl_Position = projectionMatrix * mvPosition;
  #ifdef USE_CUTOUT
  vCutWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif
  #include <fog_vertex>
}`;

const HULL_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform float uDissolve;
#ifdef USE_CUTOUT
varying vec3 vCutWorld;
${cutoutFragment('vCutWorld')}
#endif
void main() {
  #ifdef USE_CUTOUT
  cutoutDiscard();
  #endif
  if (uDissolve > 0.6) discard;
  gl_FragColor = vec4(uColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/**
 * The ink outline: the same mesh drawn inside-out and pushed along its normals. Geometry with an
 * `aHullN` attribute (smoothed normals) is pushed along that instead, so hard edges stay closed.
 */
export const hullMaterial = (color: THREE.ColorRepresentation = INK, width = 0.022, smoothNormals = false, cutout = false): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: HULL_VERT,
    fragmentShader: HULL_FRAG,
    side: THREE.BackSide,
    fog: true,
    defines: { ...(smoothNormals ? { USE_HULL_NORMAL: '' } : {}), ...(cutout ? { USE_CUTOUT: '' } : {}) },
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...CUTOUT,
      uColor: { value: new THREE.Color(color) },
      uWidth: { value: width },
      uDissolve: { value: 0 },
    },
  });

/**
 * Normals averaged over every vertex at the same place, stored as `aHullN`. An outline pushed
 * along these stays in one piece around hard-edged shapes.
 */
export const addHullNormals = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const sums = new Map<string, [number, number, number]>();
  const keys: string[] = [];
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
    keys.push(k);
    const s = sums.get(k) ?? [0, 0, 0];
    s[0] += nor.getX(i);
    s[1] += nor.getY(i);
    s[2] += nor.getZ(i);
    sums.set(k, s);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(keys[i]!)!;
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    out[i * 3] = s[0] / len;
    out[i * 3 + 1] = s[1] / len;
    out[i * 3 + 2] = s[2] / len;
  }
  g.setAttribute('aHullN', new THREE.BufferAttribute(out, 3));
  return g;
};

/** Paint a whole geometry one colour (and glow amount) through the `aCol` vertex attribute. */
export const paint = (g: THREE.BufferGeometry, color: THREE.ColorRepresentation, glow = 0): THREE.BufferGeometry => {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    a[i * 4] = c.r;
    a[i * 4 + 1] = c.g;
    a[i * 4 + 2] = c.b;
    a[i * 4 + 3] = glow;
  }
  g.setAttribute('aCol', new THREE.BufferAttribute(a, 4));
  return g;
};

/** Unlit, additive, for beams, flashes and anything that should bloom. */
export const glowMaterial = (color: THREE.ColorRepresentation, opacity = 1, additive = true): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
  });

export const INK_COLOR = INK;
