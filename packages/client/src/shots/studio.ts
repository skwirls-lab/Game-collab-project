import * as THREE from 'three';
import { PLAYABLE_HEROES, type HeroDef } from '@game/shared';
import { CharacterView, idleAnim, type AnimState } from '../characters/character';
import { TOON, toonMaterial } from '../render/toon';

/**
 * Review scenes that need no server: hero line-ups, turnarounds and pose sheets on a plain
 * backdrop. Opened with `?shot=heroes`, `?shot=turn-<heroId>` or `?shot=poses-<heroId>`.
 * Returns false when the name is not a studio scene.
 */
export const runStudioShot = (canvas: HTMLCanvasElement, name: string): boolean => {
  const [kind, heroId] = name.split('-');
  if (kind !== 'heroes' && kind !== 'turn' && kind !== 'poses') return false;
  const hero = PLAYABLE_HEROES.find((h) => h.id === heroId) ?? PLAYABLE_HEROES[0]!;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3e9d2);
  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 100);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), toonMaterial({ color: 0xe9dcc0 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  interface Slot { view: CharacterView; state: AnimState; act?: (v: CharacterView, frame: number) => void }
  const slots: Slot[] = [];
  const place = (h: HeroDef, team: number, x: number, yaw: number, state: Partial<AnimState> = {}, act?: Slot['act']): void => {
    const view = new CharacterView(h, team);
    view.group.position.set(x, 0, 0);
    view.group.rotation.y = yaw;
    scene.add(view.group);
    slots.push({ view, state: { ...idleAnim(), ...state }, act });
  };

  let width: number;
  if (kind === 'heroes') {
    PLAYABLE_HEROES.forEach((h, i) => place(h, i % 2, (i - (PLAYABLE_HEROES.length - 1) / 2) * 1.7, Math.PI + (i % 2 ? 0.35 : -0.35)));
    width = PLAYABLE_HEROES.length * 1.7;
  } else if (kind === 'turn') {
    [Math.PI, Math.PI * 0.75, Math.PI / 2, 0].forEach((yaw, i) => place(hero, 0, (i - 1.5) * 1.8, yaw));
    width = 4 * 1.8;
  } else {
    const poses: [Partial<AnimState>, Slot['act']?][] = [
      [{ forward: 5 }],
      [{ forward: 5, right: 3, pitch: 0.3 }, (v, f) => f % 6 === 0 && v.fire()],
      [{ grounded: false, up: 3, forward: 3 }],
      [{ reloading: true }],
      [{}, (v, f) => f === 50 && v.cast(0)],
      [{}, (v, f) => f === 50 && v.cast(2)],
      [{ stunned: true }],
    ];
    poses.forEach(([s, act], i) => place(hero, i % 2, (i - (poses.length - 1) / 2) * 1.7, Math.PI * 0.8, s, act));
    width = poses.length * 1.7;
  }
  const dist = Math.max(4.2, (width / 2 + 0.6) / Math.tan((camera.fov / 2) * (Math.PI / 180)) / camera.aspect);
  camera.position.set(0, 1.25, dist);
  camera.lookAt(0, 1.0, 0);
  TOON.sunDir.value.set(0.5, 0.8, 0.6).normalize();

  let frame = 0;
  const step = (): void => {
    frame++;
    TOON.time.value = frame / 60;
    for (const s of slots) {
      s.act?.(s.view, frame);
      s.view.update(s.state, 1 / 60);
    }
  };
  // Settle the poses, then keep animating so the scene can also be watched live.
  for (let i = 0; i < 58; i++) step();
  const loop = (): void => {
    step();
    renderer.render(scene, camera);
    (window as unknown as { __shot?: object }).__shot = { ready: true, frame, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (frame < 60 || !new URLSearchParams(location.search).has('still')) requestAnimationFrame(loop);
  };
  loop();
  return true;
};
