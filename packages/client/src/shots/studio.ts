import * as THREE from 'three';
import { PLAYABLE_HEROES, mapForMode, type HeroDef, type MatchView } from '@game/shared';
import { CharacterView, idleAnim, type AnimState } from '../characters/character';
import { artPending, buildArena } from '../render/arena';
import { ObjectiveView } from '../render/objective';
import { TOON, toonMaterial } from '../render/toon';
import { runArtShot } from './art';
import { runMontage } from './montage';
import { runTrailer } from './trailer';

interface Slot { view: CharacterView; state: AnimState; act?: (v: CharacterView, frame: number) => void }

const POINT_STATES: Record<string, Partial<MatchView>> = {
  neutral: { owner: -1, capTeam: -1, capProgress: 0, contested: false },
  capturing: { owner: -1, capTeam: 0, capProgress: 0.6, contested: false },
  owned: { owner: 1, capTeam: -1, capProgress: 0, contested: false },
  contested: { owner: 0, capTeam: 1, capProgress: 0.35, contested: true },
};

/** Six fixed places to look at the arena from: [eye, target]. */
const ARENA_VIEWS: [[number, number, number], [number, number, number]][] = [
  [[0, 34, 46], [0, 0, 0]],
  [[26, 9, 20], [0, 2, 0]],
  [[-11, 7, 15], [0, 3, 0]],
  [[5, 10, -20], [0, 3, 0]],
  [[-30, 12, -6], [0, 2, 0]],
  [[0, 4.2, 8.5], [0, 4.6, -6]],
];

/**
 * Review scenes that need no server. Opened with `?shot=<name>`:
 * `heroes`, `turn-<hero>`, `poses-<hero>`, `silhouette-<hero>`, `arena-<0..5>`,
 * `point-<neutral|capturing|owned|contested>`, and the `art-...` slot pictures.
 * Returns false when the name is not one of these.
 */
export const runStudioShot = (canvas: HTMLCanvasElement, name: string): boolean => {
  if (name.startsWith('art-')) return runArtShot(canvas, name);
  if (name === 'trailer') return runTrailer(canvas);
  if (name === 'montage') return runMontage(canvas);
  const [kind, arg = ''] = name.split('-');
  if (!['heroes', 'turn', 'poses', 'silhouette', 'arena', 'point'].includes(kind!)) return false;
  const hero = PLAYABLE_HEROES.find((h) => h.id === arg) ?? PLAYABLE_HEROES[0]!;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 600);
  const slots: Slot[] = [];
  const place = (h: HeroDef, team: number, x: number, yaw: number, state: Partial<AnimState> = {}, act?: Slot['act'], z = 0, y = 0): void => {
    const view = new CharacterView(h, team);
    view.group.position.set(x, y, z);
    view.group.rotation.y = yaw;
    scene.add(view.group);
    slots.push({ view, state: { ...idleAnim(), ...state }, act });
  };
  let objective: ObjectiveView | null = null;
  let match: MatchView | null = null;

  if (kind === 'arena' || kind === 'point') {
    const map = mapForMode('control');
    scene.fog = new THREE.Fog(0x9fd6ee, 70, 260);
    scene.add(buildArena(map));
    objective = new ObjectiveView(map);
    scene.add(objective.group);
    match = { mode: 'control', phase: 'playing', short: false, phaseTicks: 0, playTicks: 600, score: [40, 22], owner: 0, capTeam: -1, capProgress: 0, contested: false, overtime: false, winner: -1, packs: 0xff, ...(POINT_STATES[arg] ?? {}) };
    camera.fov = 60;
    const c = map.point.center;
    if (kind === 'point') {
      camera.position.set(c.x + 9, c.y + 5.5, c.z + 11);
      camera.lookAt(c.x, c.y + 1, c.z);
      PLAYABLE_HEROES.slice(0, 3).forEach((h, i) => place(h, i === 1 ? 1 : 0, c.x - 2.5 + i * 2.5, Math.PI + 0.3 - i * 0.3, i === 1 ? { forward: 4 } : {}, undefined, c.z + (i - 1) * 1.2, c.y));
    } else {
      const [eye, target] = ARENA_VIEWS[Math.max(0, Math.min(ARENA_VIEWS.length - 1, Number(arg) || 0))]!;
      camera.position.set(...eye);
      camera.lookAt(...target);
    }
    camera.updateProjectionMatrix();
  } else {
    const silhouette = kind === 'silhouette';
    scene.background = new THREE.Color(silhouette ? 0xffffff : 0xf3e9d2);
    if (!silhouette) {
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), toonMaterial({ color: 0xe9dcc0 }));
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
    }
    let width: number;
    if (kind === 'heroes' || silhouette) {
      // The silhouette sheet shows every hero in black, the named one first, to compare shapes.
      const list = silhouette ? [hero, ...PLAYABLE_HEROES.filter((h) => h !== hero)] : PLAYABLE_HEROES;
      list.forEach((h, i) => place(h, i % 2, (i - (list.length - 1) / 2) * 1.7, Math.PI + (silhouette ? 0.5 : i % 2 ? 0.35 : -0.35)));
      width = list.length * 1.7;
      if (silhouette) scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0x000000 });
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
        [{}, (v, f) => f === 50 && v.cast(1)],
        [{}, (v, f) => f === 50 && v.cast(2)],
        [{ stunned: true }],
        [{ alive: false }, (v, f) => f === 36 && v.revive()],
      ];
      poses.forEach(([s, act], i) => place(hero, i % 2, (i - (poses.length - 1) / 2) * 1.6, Math.PI * 0.8, s, act));
      width = poses.length * 1.6;
    }
    const dist = Math.max(4.2, (width / 2 + 0.6) / Math.tan((camera.fov / 2) * (Math.PI / 180)) / camera.aspect);
    camera.position.set(0, 1.25, dist);
    camera.lookAt(0, 1.0, 0);
  }
  TOON.sunDir.value.set(0.5, 0.8, 0.6).normalize();

  let frame = 0;
  const step = (): void => {
    frame++;
    TOON.time.value = frame / 60;
    for (const s of slots) {
      s.act?.(s.view, frame);
      s.view.update(s.state, 1 / 60);
    }
    objective?.update(match, frame * (1000 / 60));
  };
  // Settle the poses, then keep animating so the scene can also be watched live.
  for (let i = 0; i < 58; i++) step();
  const still = new URLSearchParams(location.search).has('still');
  const loop = (): void => {
    step();
    renderer.render(scene, camera);
    (window as unknown as { __shot?: object }).__shot = { ready: true, frame: artPending() > 0 ? 0 : frame, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (frame < 60 || !still || artPending() > 0) requestAnimationFrame(loop);
  };
  loop();
  return true;
};
