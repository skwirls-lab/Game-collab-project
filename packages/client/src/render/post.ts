import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type Quality = 'low' | 'medium' | 'high';

/** What each quality tier turns on. */
export const QUALITY: Record<Quality, { pixelRatio: number; bloom: boolean; comic: boolean; shadows: boolean; halftone: number }> = {
  low: { pixelRatio: 1, bloom: false, comic: false, shadows: false, halftone: 1 },
  medium: { pixelRatio: 1.5, bloom: true, comic: true, shadows: false, halftone: 1 },
  high: { pixelRatio: 2, bloom: true, comic: true, shadows: true, halftone: 1 },
};

/** The printed-page finish: a vignette, a paper tint, a little colour punch and hit/heal screen tints. */
const ComicShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTint: { value: new THREE.Vector4(1, 0, 0, 0) },
    uSpeed: { value: 0 },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec4 uTint; uniform float uSpeed; uniform float uAspect; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // Punch: lift saturation a little, as four-colour print does.
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(l), c.rgb, 1.14);
      vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
      float r = length(p);
      // Vignette toward ink blue, never to black.
      c.rgb = mix(c.rgb, c.rgb * vec3(0.55, 0.58, 0.8), smoothstep(0.45, 1.0, r) * 0.55);
      // Speed lines at the screen edge while dashing.
      float ang = atan(p.y, p.x);
      float lines = step(0.72, fract(sin(floor(ang * 40.0) * 91.7) * 43758.5));
      c.rgb = mix(c.rgb, vec3(1.0), lines * smoothstep(0.38, 0.75, r) * uSpeed * 0.55);
      // Damage or heal tint, strongest at the edges.
      c.rgb = mix(c.rgb, uTint.rgb, uTint.a * smoothstep(0.15, 0.8, r));
      gl_FragColor = c;
    }`,
};

/** Owns the render path for a quality tier: straight to screen on low, composed passes above that. */
export class Post {
  private composer: EffectComposer | null = null;
  private comic: ShaderPass | null = null;
  readonly settings;
  private tintAmt = 0;
  private readonly tintColor = new THREE.Color(1, 0, 0);
  speed = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    readonly quality: Quality,
  ) {
    this.settings = QUALITY[quality];
    // A browser driven by automation has no graphics card: draw a quarter of the pixels there.
    renderer.setPixelRatio(navigator.webdriver && quality === 'low' ? 0.5 : Math.min(window.devicePixelRatio, this.settings.pixelRatio));
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = this.settings.shadows;
    if (!this.settings.bloom && !this.settings.comic) return;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality === 'high' ? 4 : 2 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    if (this.settings.bloom) this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.45, 0.93));
    this.comic = new ShaderPass(ComicShader);
    this.composer.addPass(this.comic);
    this.composer.addPass(new OutputPass());
  }

  /** Flash the screen edges: red when hurt, green when healed. */
  tint(color: number, amount: number): void {
    this.tintColor.setHex(color);
    this.tintAmt = Math.max(this.tintAmt, amount);
  }

  setSize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    if (this.comic) this.comic.uniforms.uAspect!.value = w / h;
  }

  /** Let the tint die away by `dt` seconds without drawing (a frame-by-frame capture steps over frames it does not draw). */
  fade(dt: number): void {
    this.tintAmt = Math.max(0, this.tintAmt - dt * 1.8);
  }

  render(dt: number): void {
    this.fade(dt);
    if (this.composer && this.comic) {
      (this.comic.uniforms.uTint!.value as THREE.Vector4).set(this.tintColor.r, this.tintColor.g, this.tintColor.b, Math.min(0.6, this.tintAmt));
      this.comic.uniforms.uSpeed!.value = this.speed;
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
