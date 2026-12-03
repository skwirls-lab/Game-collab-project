import * as THREE from 'three';
import {
  Btn, HEROES, SLOT_PRIMARY, TEAMS, TUNING, WORLD, abilityOf,
  type EntityView, type GameEvent, type MatchView, type PlayerView, type Vec3,
} from '@game/shared';
import { Cues } from '../audio/cues';
import { ultCue } from '../audio/sounds';
import { artPending, buildArena } from '../render/arena';
import { EntityViews } from '../render/entities';
import { ObjectiveView } from '../render/objective';
import { Post, type Quality } from '../render/post';
import { RemotePlayers } from '../render/remotePlayers';
import { TOON } from '../render/toon';
import { Tracers } from '../render/tracers';
import { ViewModel } from '../render/viewModel';
import { Effects } from '../vfx/effects';
import { present, type PresentCtx, type PrimitiveUse } from '../vfx/hooks';
import { findMoments, recordMatch, recordStage, type StageSpec, type Tape } from './trailerMatch';

/**
 * The trailer (`?shot=trailer`): a recorded bot match and six staged hero introductions, played back through
 * the game's own renderer and cut like a film. Nothing here follows the wall clock. `window.__trailer.frame(i)`
 * draws frame `i` of a 30 fps film, so a capture script can take as long as it likes over each one
 * (see `scripts/trailer.ts`). The edit is chosen from the match's events, not from fixed tick numbers, so a
 * different seed or a balance change still gives a sensible cut.
 */

const FPS = 30;
/** Frames per bar of the 128 BPM music; every cut lands on a bar, a half or a beat. */
const BAR = 56.25;
const PREROLL = 90;
const TEAM_HEX = [0x5ce1ff, 0xff9a3c];

const clamp = (v: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const smooth = (k: number): number => {
  const t = clamp(k);
  return t * t * (3 - 2 * t);
};
const outCubic = (k: number): number => 1 - Math.pow(1 - clamp(k), 3);
const outBack = (k: number): number => {
  const t = clamp(k) - 1;
  return 1 + t * t * (2.7 * t + 1.7);
};
const angDiff = (a: number, b: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const vec = (p: Vec3, up = 0): THREE.Vector3 => new THREE.Vector3(p.x, p.y + up, p.z);
/** Forward and right of a yaw (yaw 0 faces -Z, positive turns left). */
const fwd = (yaw: number): THREE.Vector3 => V(-Math.sin(yaw), 0, -Math.cos(yaw));
const rightOf = (yaw: number): THREE.Vector3 => V(Math.cos(yaw), 0, -Math.sin(yaw));

// --- Cameras -------------------------------------------------------------------------------------

interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  roll?: number;
  /** Where the subject is: the camera is pulled toward it when a wall is in between. */
  anchor?: THREE.Vector3;
  /** Look through this player's eyes instead. */
  fp?: number;
}
interface View { players: PlayerView[]; entities: EntityView[]; match: MatchView }
interface Ctx {
  /** Frame within the shot, and the shot's progress 0..1. */
  f: number;
  u: number;
  tick: number;
  P(id: number): PlayerView;
  /** A value remembered between frames of one shot. */
  mem: Map<string, number>;
  /** Chosen once per shot so that walls stay out of the way: an extra turn around the subject, and extra height. */
  swing: number;
  lift: number;
}
type Cam = (c: Ctx) => Pose;

/** Which way a player is going, eased so a bot's snap turns do not swing the camera. */
const heading = (c: Ctx, id: number, rate = 3.5): number => {
  const p = c.P(id);
  const speed = Math.hypot(p.vel.x, p.vel.z);
  const want = speed > 2 ? Math.atan2(-p.vel.x, -p.vel.z) : p.yaw;
  const key = `h${id}`;
  const have = c.mem.get(key);
  const next = have === undefined ? want : have + angDiff(have, want) * (1 - Math.exp(-rate / FPS));
  c.mem.set(key, next);
  return next;
};

/** Behind and above a player, looking where they are going. */
const chaseCam = (id: number, o: { back?: number; up?: number; side?: number; ahead?: number; fov?: number; fov1?: number; lookUp?: number } = {}): Cam => (c) => {
  const p = c.P(id);
  const h = heading(c, id);
  const f = fwd(h);
  const anchor = vec(p.pos, 1.5);
  return {
    pos: vec(p.pos, (o.up ?? 2.3) + c.lift).addScaledVector(fwd(h + c.swing), -(o.back ?? 4.2)).addScaledVector(rightOf(h + c.swing), o.side ?? 0.9),
    look: vec(p.pos, o.lookUp ?? 1.3).addScaledVector(f, o.ahead ?? 6),
    fov: lerp(o.fov ?? 62, o.fov1 ?? o.fov ?? 62, smooth(c.u)),
    anchor,
  };
};

/** Circling a player at an angle measured from straight ahead of them (0 = in front, pi = behind). */
const heroCam = (id: number, o: { a0: number; a1: number; r0: number; r1: number; h0: number; h1: number; fov0?: number; fov1?: number; lookY?: number; lead?: number; ease?: (k: number) => number }): Cam => (c) => {
  const p = c.P(id);
  const k = (o.ease ?? outCubic)(c.u);
  const h = heading(c, id, 2.5);
  const a = h + lerp(o.a0, o.a1, k) + c.swing;
  const anchor = vec(p.pos, o.lookY ?? 1.25);
  return {
    pos: vec(p.pos, lerp(o.h0, o.h1, k) + c.lift).addScaledVector(fwd(a), lerp(o.r0, o.r1, k)),
    look: anchor.clone().addScaledVector(fwd(h), o.lead ?? 0.4),
    fov: lerp(o.fov0 ?? 55, o.fov1 ?? 42, k),
    anchor,
  };
};

/** Circling a fixed point or a moving one. Angle 0 is due south of it. */
const orbitCam = (at: (c: Ctx) => THREE.Vector3, o: { a0: number; a1: number; r0: number; r1?: number; h0: number; h1?: number; fov?: number; fov1?: number; ease?: (k: number) => number; open?: boolean }): Cam => (c) => {
  const k = (o.ease ?? smooth)(c.u);
  const t = at(c);
  const a = lerp(o.a0, o.a1, k) + c.swing, r = lerp(o.r0, o.r1 ?? o.r0, k);
  // `open`: the camera is known to be clear of everything (high over the yard), so nothing pulls it in.
  return { pos: V(t.x + Math.sin(a) * r, t.y + lerp(o.h0, o.h1 ?? o.h0, k) + c.lift, t.z + Math.cos(a) * r), look: t, fov: lerp(o.fov ?? 55, o.fov1 ?? o.fov ?? 55, k), anchor: o.open ? undefined : t };
};

/** Over one player's shoulder at another. */
const duelCam = (from: number, to: number, o: { back?: number; side?: number; up?: number; fov?: number; bias?: number } = {}): Cam => (c) => {
  const a = c.P(from), b = c.P(to);
  const key = 'duel';
  const want = Math.atan2(-(b.pos.x - a.pos.x), -(b.pos.z - a.pos.z));
  const have = c.mem.get(key);
  const yaw = have === undefined ? want : have + angDiff(have, want) * (1 - Math.exp(-3 / FPS));
  c.mem.set(key, yaw);
  const anchor = vec(a.pos, 1.5);
  return {
    pos: vec(a.pos, (o.up ?? 2.0) + c.lift).addScaledVector(fwd(yaw + c.swing), -(o.back ?? 3.4)).addScaledVector(rightOf(yaw + c.swing), o.side ?? 1.3),
    look: vec(a.pos, 1.3).lerp(vec(b.pos, 1.1), o.bias ?? 0.75),
    fov: o.fov ?? 52,
    anchor,
  };
};

/** Low and to one side of a player, with whoever is attacking them across the frame. */
const victimCam = (victim: number, killer: number, o: { r?: number; h?: number; fov?: number; side?: number } = {}): Cam => (c) => {
  const v = c.P(victim), k = c.P(killer);
  const key = 'vict';
  const want = Math.atan2(-(k.pos.x - v.pos.x), -(k.pos.z - v.pos.z));
  const have = c.mem.get(key) ?? want;
  c.mem.set(key, have);
  const a = have + (o.side ?? 1) * (1.9 - 0.5 * smooth(c.u)) + c.swing;
  const anchor = vec(v.pos, 1.2);
  return { pos: vec(v.pos, (o.h ?? 1.1) + c.lift).addScaledVector(fwd(a), o.r ?? 4.6), look: anchor, fov: o.fov ?? 50, anchor };
};

const fpCam = (id: number): Cam => () => ({ pos: V(), look: V(), fov: 82, fp: id });

/** A path through fixed points (Catmull-Rom), looking at another moving point. */
const flyCam = (pts: [number, number, number][], look: [number, number, number][], fov0: number, fov1: number, ease: (k: number) => number = smooth): Cam => {
  const path = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)));
  const aim = new THREE.CatmullRomCurve3(look.map((p) => V(...p)));
  return (c) => {
    const k = ease(c.u);
    return { pos: path.getPoint(k), look: aim.getPoint(k), fov: lerp(fov0, fov1, k) };
  };
};

// --- The film --------------------------------------------------------------------------------------

interface Shot {
  name: string;
  /** First frame of the film this shot fills, and the frame after its last. */
  from: number;
  to: number;
  tape: Tape;
  /** The tape tick shown on the shot's first frame. */
  tick0: number;
  /** Playback rate at a frame of the shot (1 = real time). */
  speed?: (f: number) => number;
  cam: Cam;
  /** How quickly the camera settles on where it wants to be; 0 follows exactly. */
  stiff?: number;
  /** Show the score banner. */
  hud?: boolean;
  /** Players whose health bars are hidden. */
  noBars?: number[];
  /** Screen-edge speed lines, 0..1. */
  lines?: (f: number) => number;
  /** What the match banner and the point should show, for scenes staged outside a match. */
  match?: Partial<MatchView>;
  /** Darken the picture behind a title, 0..1. */
  dim?: (f: number) => number;
}

/** A caption, name card or title on top of the picture. All of its motion is computed from the frame number. */
interface Card {
  from: number;
  to: number;
  html: string;
  cls: string;
  /** CSS for where it sits. */
  css: string;
  anim: 'slam' | 'left' | 'right' | 'fade' | 'none';
  /** Extra rotation and skew kept once it has settled. */
  rest?: string;
}

const CSS = `
.tr { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; overflow: hidden; font: italic 900 40px/1 var(--display); color: #fff; text-transform: uppercase; }
.tr > div { position: absolute; }
.tr-cap { padding: 6px 26px 10px; background: var(--dots), var(--yellow); color: var(--ink); border: 5px solid var(--ink); box-shadow: 9px 9px 0 var(--ink); font-size: 58px; letter-spacing: 0.02em; white-space: nowrap; }
.tr-cap.a { background: var(--dots-light), var(--a); color: #fff; }
.tr-cap.b { background: var(--dots-light), var(--b); color: #fff; }
.tr-cap.small { font-size: 34px; padding: 5px 18px 8px; box-shadow: 6px 6px 0 var(--ink); border-width: 4px; }
.tr-cap small { display: block; font: 700 21px/1.2 var(--body); font-style: normal; text-transform: none; letter-spacing: 0; margin-top: 2px; }
.tr-big { color: var(--yellow); font-size: 150px; line-height: 0.86; letter-spacing: 0.01em; -webkit-text-stroke: 14px var(--ink); paint-order: stroke fill; text-shadow: 10px 10px 0 var(--ink); white-space: nowrap; text-align: center; }
.tr-big .w { color: #fff; }
.tr-big .a { color: var(--a2); }
.tr-big .b { color: var(--b2); }
.tr-name { width: 620px; }
.tr-name.r { text-align: right; }
.tr-role { display: inline-block; padding: 3px 16px 5px; background: var(--team); color: #fff; border: 4px solid var(--ink); box-shadow: 5px 5px 0 var(--ink); font-size: 30px; letter-spacing: 0.08em; transform: skewX(-8deg); }
.tr-hero { margin: 8px 0 10px; font-size: 92px; line-height: 0.88; color: #fff; -webkit-text-stroke: 11px var(--ink); paint-order: stroke fill; text-shadow: 7px 7px 0 var(--ink); }
.tr-hero b { color: var(--team-2); font-weight: 900; }
.tr-tag { display: inline-block; max-width: 520px; padding: 6px 14px 8px; background: var(--paper); color: var(--ink); border: 4px solid var(--ink); box-shadow: 5px 5px 0 var(--ink); font: 700 22px/1.2 var(--body); font-style: normal; text-transform: none; text-align: left; }
.tr-burst { left: 50%; top: 50%; width: 1700px; height: 1700px; margin: -850px 0 0 -850px; border-radius: 50%; background: repeating-conic-gradient(rgba(255, 200, 61, 0.95) 0 5deg, rgba(255, 154, 60, 0.0) 5deg 10deg); -webkit-mask-image: radial-gradient(circle, transparent 0 16%, #000 30% 44%, transparent 62%); mask-image: radial-gradient(circle, transparent 0 16%, #000 30% 44%, transparent 62%); }
.tr-dim { inset: 0; background: radial-gradient(circle, rgba(255, 255, 255, 0.1) 1.6px, transparent 2px) 0 0 / 9px 9px, linear-gradient(180deg, rgba(12, 18, 32, 0.9), rgba(20, 30, 70, 0.78)); }
.tr-flash { inset: 0; background: #fff; }
.tr-black { inset: 0; background: #0c1220; }
.tr-bar { left: 0; right: 0; height: 34px; background: var(--ink); }
.tr-hud { left: 50%; top: 14px; display: flex; transform: translateX(-50%) skewX(-8deg); border: 4px solid var(--ink); box-shadow: 6px 6px 0 var(--ink); font-size: 30px; white-space: nowrap; }
.tr-hud span { padding: 5px 16px 7px; }
.tr-hud .a { background: var(--dots-light), var(--a); min-width: 250px; text-align: right; }
.tr-hud .b { background: var(--dots-light), var(--b); min-width: 250px; }
.tr-hud .m { background: var(--paper); color: var(--ink); font-size: 22px; padding-top: 10px; min-width: 150px; text-align: center; }
.tr-hud b { color: var(--yellow); font-size: 36px; }
.tr-say { left: 50%; top: 96px; padding: 4px 28px 8px; border: 4px solid var(--ink); box-shadow: 8px 8px 0 var(--ink); font-size: 46px; white-space: nowrap; background: var(--dots), var(--yellow); color: var(--ink); }
.tr-say.t0 { background: var(--dots-light), var(--a); color: #fff; }
.tr-say.t1 { background: var(--dots-light), var(--b); color: #fff; }
.tr-say.over { background: var(--dots), var(--b); color: #fff; font-size: 60px; }
.tr-cross { left: 50%; top: 50%; width: 8px; height: 8px; margin: -7px 0 0 -7px; border: 3px solid var(--ink); border-radius: 50%; background: #fff; }
.tr-me { left: 28px; bottom: 26px; padding: 4px 16px 6px; background: var(--ink); font-size: 28px; transform: skewX(-8deg); border: 3px solid #fff; }
.tr-emblem { width: 190px; height: 190px; }
.tr-emblem img { width: 100%; height: 100%; filter: drop-shadow(7px 7px 0 #111); }
.tr-url { padding: 6px 22px 9px; background: var(--paper); color: var(--ink); border: 5px solid var(--ink); box-shadow: 8px 8px 0 var(--ink); font-size: 44px; white-space: nowrap; }
`;

export const runTrailer = (canvas: HTMLCanvasElement): boolean => {
  const q = new URLSearchParams(location.search);
  const seed = Number(q.get('seed')) || 6;
  const quality = (q.get('quality') ?? 'high') as Quality;
  const W = window.innerWidth, H = window.innerHeight;

  // --- The footage: one whole match, and a staged scene for each hero's introduction ----------------
  const tape = recordMatch(seed, 60 * 240);
  const env = tape.env;
  const map = env.map;
  const moments = findMoments(tape);
  const heroIdx = (id: string): number => HEROES.findIndex((h) => h.id === id);
  const playerOf = (heroId: string): number => tape.players[0]!.findIndex((p) => p.hero === heroIdx(heroId));

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x73c7ea);
  scene.fog = new THREE.Fog(0x9fd6ee, 70, 260);
  const camera = new THREE.PerspectiveCamera(60, W / H, 0.05, 600);
  camera.rotation.order = 'YXZ';
  const post = new Post(renderer, scene, camera, quality);
  post.setSize(W, H);
  const arena = buildArena(map);
  const objective = new ObjectiveView(map);
  const remotes = new RemotePlayers(env.heroes);
  const entityViews = new EntityViews(env.heroes);
  const tracers = new Tracers(256);
  const effects = new Effects();
  const viewModel = new ViewModel();
  const cues = new Cues();
  scene.add(arena, objective.group, remotes.group, tracers.object, effects.group, entityViews.group, viewModel.group);
  TOON.sunDir.value.set(0.45, 0.8, 0.4).normalize();

  const sample = (t: Tape, tick: number): View => {
    const a = Math.max(0, Math.min(t.ticks - 1, Math.floor(tick))), b = Math.min(t.ticks - 1, a + 1), k = clamp(tick - a);
    const A = t.players[a]!, B = t.players[b]!;
    if (k < 1e-4) return { players: A, entities: t.entities[a]!, match: t.match[a]! };
    const players = A.map((p, i) => {
      const n = B[i];
      if (!n || p.alive !== n.alive || Math.hypot(n.pos.x - p.pos.x, n.pos.z - p.pos.z) > 3) return p;
      return { ...p, pos: { x: lerp(p.pos.x, n.pos.x, k), y: lerp(p.pos.y, n.pos.y, k), z: lerp(p.pos.z, n.pos.z, k) }, yaw: p.yaw + angDiff(p.yaw, n.yaw) * k, pitch: lerp(p.pitch, n.pitch, k) };
    });
    const next = new Map(t.entities[b]!.map((e) => [e.id, e]));
    const entities = t.entities[a]!.map((e) => {
      const n = next.get(e.id);
      return n ? { ...e, pos: { x: lerp(e.pos.x, n.pos.x, k), y: lerp(e.pos.y, n.pos.y, k), z: lerp(e.pos.z, n.pos.z, k) } } : e;
    });
    return { players, entities, match: t.match[a]! };
  };

  const tickAt = (shot: Pick<Shot, 'tick0' | 'speed'>, f: number): number => {
    let t = shot.tick0;
    if (!shot.speed) return t + f * 2;
    for (let j = 0; j < f; j++) t += 2 * shot.speed(j);
    return t;
  };

  /**
   * The turn around the subject, and the extra height, from which a shot's camera sees its subject for most of
   * the shot, and what share of the shot that is. Shots whose camera needs no line of sight report 1.
   */
  const findSwing = (shot: Pick<Shot, 'tape' | 'tick0' | 'speed' | 'cam'> & { frames: number } | Shot): { swing: number; lift: number; clear: number } => {
    const n = 'frames' in shot ? shot.frames : shot.to - shot.from;
    const at = (f: number, sw: number, li: number): Pose => {
      const tick = tickAt(shot, f);
      const players = sample(shot.tape, tick).players;
      return shot.cam({ f, u: clamp(f / Math.max(1, n - 1)), tick, P: (id) => players[id] ?? players[0]!, mem: new Map(), swing: sw, lift: li });
    };
    const out = { swing: 0, lift: 0, clear: 1 };
    if (!at(0, 0, 0).anchor) return out;
    let top = -1;
    for (const li of [0, 1.2, 2.4]) {
      for (const sw of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.5, -1.5, 2.1, -2.1, 2.7, -2.7]) {
        let clear = 0, count = 0;
        for (let f = 0; f < n; f += 2) {
          const pose = at(f, sw, li);
          const d = pose.pos.clone().sub(pose.anchor!);
          d.normalize();
          // The edges of the view matter too: test a little wide of the line on both sides.
          const side = V(-d.z, 0, d.x).multiplyScalar(0.5);
          const wide = side.clone().multiplyScalar(2.2);
          const seen = [V(), side, side.clone().negate(), wide, wide.clone().negate()].every((o) => {
            const from = pose.anchor!.clone();
            const to = pose.pos.clone().add(o).sub(from);
            const l = to.length();
            to.divideScalar(l);
            return !env.col.raycast({ x: from.x, y: from.y, z: from.z }, { x: to.x, y: to.y, z: to.z }, l + 0.3);
          });
          count++;
          if (seen) clear++;
        }
        const score = clear / count - Math.abs(sw) * 0.05 - li * 0.06;
        if (score > top) {
          top = score;
          out.swing = sw;
          out.lift = li;
          out.clear = clear / count;
        }
      }
    }
    return out;
  };

  // --- Choosing the moments ---------------------------------------------------------------------------
  const used: [number, number][] = [];
  const free = (a: number, b: number): boolean => a >= 0 && b < tape.ticks && used.every(([x, y]) => b < x || a > y);
  const claim = (a: number, b: number): void => void used.push([a, b]);
  const aliveThrough = (id: number, a: number, b: number): boolean => {
    for (let t = Math.max(0, a); t <= Math.min(tape.ticks - 1, b); t += 4) if (!tape.players[t]![id]!.alive) return false;
    return true;
  };
  const damageBy = (id: number, a: number, b: number): number => moments.hits.reduce((s, h) => s + (h.attacker === id && h.tick >= a && h.tick <= b ? h.amount + (h.killed ? 150 : 0) : 0), 0);
  /** Damage done at a range where the target fills some of the screen. */
  const closeDamageBy = (id: number, a: number, b: number): number => moments.hits.reduce((s, h) => {
    if (h.attacker !== id || h.tick < a || h.tick > b) return s;
    const me = tape.players[h.tick]![id]!.pos;
    return s + (h.amount + (h.killed ? 150 : 0)) * clamp(1.7 - Math.hypot(me.x - h.pos.x, me.z - h.pos.z) / 11, 0.1, 1.3);
  }, 0);
  const heroOfPlayer = (id: number): string => env.heroes[tape.players[0]![id]!.hero]!.id;
  const C = map.point.center;
  const pointAt = (): THREE.Vector3 => V(C.x, C.y + 1.2, C.z);

  const frameOf = (bar: number): number => Math.round(bar * BAR);
  const shots: Shot[] = [];
  const cards: Card[] = [];
  const flashes: number[] = [];
  let cursor = 0;
  /** Append a shot `bars` long. */
  const cut = (name: string, bars: number, s: Omit<Shot, 'name' | 'from' | 'to'>, flash = false): Shot => {
    const shot: Shot = { name, from: frameOf(cursor), to: frameOf(cursor + bars), ...s };
    cursor += bars;
    shots.push(shot);
    if (flash) flashes.push(shot.from);
    return shot;
  };
  const card = (shot: { from: number; to: number }, html: string, cls: string, css: string, anim: Card['anim'], o: { delay?: number; early?: number; rest?: string } = {}): void => {
    cards.push({ from: shot.from + (o.delay ?? 0), to: shot.to - (o.early ?? 0), html, cls, css, anim, rest: o.rest });
  };
  const ticksOf = (bars: number): number => Math.round(bars * BAR) * 2;
  /** Let the last shot run on to the next whole bar, so the music's sections start on one. */
  const snap = (): number => {
    cursor = Math.ceil(cursor - 1e-6);
    const last = shots[shots.length - 1];
    if (last) last.to = frameOf(cursor);
    return cursor;
  };
  const marks = { title: 2, roll: 4, match: 10, ult: 0, drop: 0, end: 0, bars: 0 };

  // 1. Cold open: down out of the sky into the yard as the doors open, then the title.
  const open = cut('open', 2, {
    tape, tick0: moments.start - 40,
    cam: flyCam([[-70, 46, 64], [-44, 26, 40], [-24, 11, 22], [-13, 6.2, 11]], [[0, 4, 0], [0, 3, 0], [0, 3, 0], [0, 3.6, 0]], 62, 50, (k) => 1 - Math.pow(1 - k, 2.2)),
  });
  card(open, `${WORLD.city} harbour<small>The night the moon cracked, ${WORLD.resource} fell on the docks.</small>`, 'tr-cap small', 'left:46px;bottom:52px', 'left', { delay: 12, early: 10, rest: 'rotate(-2deg) skewX(-6deg)' });
  const firstClash = moments.kills[0]?.tick ?? moments.start + 800;
  const title = cut('title', 2, {
    tape, tick0: firstClash - 200, hud: false,
    cam: orbitCam(pointAt, { a0: -0.75, a1: -0.25, r0: 15, r1: 17, h0: 5.5, h1: 7, open: true }),
    dim: (f) => 0.82 * clamp(f / 3),
  }, true);
  card(title, '', 'tr-burst', '', 'fade');
  const [w1, w2] = WORLD.title.split(' ');
  card(title, `<span class="w">${w1}</span><br>${w2 ?? ''}`, 'tr-big', 'left:0;right:0;top:170px', 'slam', { rest: 'rotate(-4deg) skewX(-6deg)' });
  card(title, '3 v 3 hero shooter', 'tr-cap', 'left:50%;top:520px;margin-left:-270px', 'slam', { delay: 22, rest: 'rotate(-3deg) skewX(-8deg)' });

  // 2. Roll call: each hero's staged entrance, in the real simulation.
  const STAGE_TICKS = PREROLL + ticksOf(1) + 30;
  const T = PREROLL;
  const stages: { spec: StageSpec; cam: Cam; side: 'l' | 'r'; slow?: [number, number] }[] = [
    {
      // Up the west ramp behind a Harbour Gate, into fire from the platform.
      spec: { hero: 'bulwark', team: 0, at: [-15.6, 0, 0], run: 0.5, runFrom: 60, primary: 'hold', actions: [[T + 12, Btn.Ability1, 4]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'skirmisher', at: [-3.9, 1.8, 1.2], fireFrom: T + 22 }, { hero: 'longshot', at: [-3.7, 1.8, -1.3] }] },
      cam: heroCam(0, { a0: 1.25, a1: 0.7, r0: 5.5, r1: 3.1, h0: 0.6, h1: 1.0, fov0: 62, fov1: 46, lookY: 1.35 }), side: 'l',
    },
    {
      // Down the apron in front of the net loft: a dash, a carbine burst, a parcel.
      spec: { hero: 'skirmisher', team: 0, at: [-13.4, 0, -6], run: 1, runFrom: 62, primary: 'hold', actions: [[T + 20, Btn.Ability1, 3], [T + 52, Btn.Ability2, 3]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'ravager', at: [-13, 0, 16.5] }, { hero: 'hexer', at: [-14.6, 0, 18.2] }] },
      cam: heroCam(0, { a0: 1.5, a1: 0.5, r0: 5.5, r1: 3.0, h0: 1.6, h1: 1.0, fov0: 64, fov1: 46 }), side: 'r',
    },
    {
      // On the point, lobbing lantern bolts down the east lane and flaring up.
      spec: { hero: 'mender', team: 0, at: [-4.2, 1.8, -0.4], run: 0.12, primary: 'hold', actions: [[T + 44, Btn.Ability1, 3]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'ravager', at: [12.5, 0, -3.3], run: 0.4 }, { hero: 'longshot', at: [14, 0, -4.6] }] },
      cam: heroCam(0, { a0: 0.45, a1: 2.3, r0: 3.1, r1: 4.6, h0: 1.3, h1: 2.3, fov0: 46, fov1: 58, ease: smooth }), side: 'l',
    },
    {
      // Cannonball: off the east lane and across the platform, landing in front of the lens.
      spec: { hero: 'ravager', team: 1, at: [15.5, 0, 0.4], run: 1, runFrom: 32, runUntil: T + 12, primary: 'hold', actions: [[T - 20, Btn.Ability1, 4]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'skirmisher', at: [-1.8, 1.8, 1.7] }, { hero: 'mender', at: [-2.3, 1.8, -1.3] }] },
      cam: (c) => {
        const p = c.P(0);
        const k = smooth(c.u);
        return { pos: V(lerp(-4.9, -4.3, k), lerp(3.3, 2.7, k), lerp(0.0, 0.6, k)), look: vec(p.pos, lerp(1.0, 1.3, k)), fov: lerp(60, 44, k) };
      }, side: 'r',
    },
    {
      // On the harbourmaster's gantry: an Updraft and a charged shot.
      spec: { hero: 'longshot', team: 1, at: [4, 3.2, -11.6], run: 0, primary: 'charge', actions: [[T + 34, Btn.Ability1, 3]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'skirmisher', at: [-10.5, 0, -2.5], run: 0.4 }, { hero: 'bulwark', at: [-12, 0, 1] }] },
      cam: heroCam(0, { a0: 0.95, a1: 0.2, r0: 5, r1: 3.3, h0: 0.25, h1: 0.7, fov0: 58, fov1: 44, lookY: 1.4 }), side: 'l',
    },
    {
      // Up the east apron: Discord thrown ahead, the beam on whoever stands in it.
      spec: { hero: 'hexer', team: 1, at: [13.4, 0, 6.5], run: 0.6, runFrom: 40, primary: 'hold', actions: [[T + 16, Btn.Ability2, 3]], ticks: STAGE_TICKS,
        dummies: [{ hero: 'bulwark', at: [13, 0, -8] }, { hero: 'skirmisher', at: [14.8, 0, -10.2] }] },
      cam: heroCam(0, { a0: 2.2, a1: 0.55, r0: 6, r1: 3.6, h0: 1.7, h1: 1.1, fov0: 62, fov1: 46 }), side: 'r',
    },
  ];
  for (const st of stages) {
    const hero = env.heroes[heroIdx(st.spec.hero)]!;
    const shot = cut(`hero-${hero.id}`, 1, {
      tape: recordStage(st.spec), tick0: PREROLL, cam: st.cam, noBars: [0],
      lines: (f) => 1 - clamp(f / 9),
      match: { mode: 'control', owner: -1, capTeam: -1, capProgress: 0, contested: false, score: [0, 0] },
    }, true);
    const [first, ...rest] = hero.display.name.split(' ');
    const role = hero.role === 'tank' ? 'Tank' : hero.role === 'support' ? 'Support' : 'Damage';
    const css = st.side === 'l' ? 'left:44px;bottom:40px' : 'right:44px;bottom:40px';
    card(shot, `<div class="tr-role">${role}</div><div class="tr-hero">${first}<br><b>${rest.join(' ')}</b></div><div class="tr-tag">${hero.display.tagline}</div>`,
      `tr-name ${st.side} team-${st.spec.team === 0 ? 'a' : 'b'}`, css, st.side === 'l' ? 'left' : 'right', { delay: 3, early: 0, rest: 'rotate(-2deg)' });
  }

  // 3. The match.
  const bulwark = playerOf('bulwark'), ravager = playerOf('ravager'), skirmisher = playerOf('skirmisher');
  /** The first tick on which a whole team is out of its boathouse and past the net loft. */
  const outAt = (team: number): number => {
    for (let t = moments.start; t < tape.ticks; t++) if (tape.players[t]!.every((p) => p.team !== team || Math.abs(p.pos.x) < 27.5)) return t;
    return moments.start + 200;
  };
  const rollA = cut('rollout-a', 1.5, { tape, tick0: outAt(0) + 10, cam: chaseCam(bulwark, { back: 4.0, up: 2.0, side: -1.5, fov: 66, fov1: 58 }), stiff: 7, noBars: [bulwark] }, true);
  card(rollA, `${TEAMS[0].name}<small>${TEAMS[0].motto}</small>`, 'tr-cap a', 'left:50px;bottom:54px', 'left', { delay: 4, early: 6, rest: 'rotate(-2deg) skewX(-6deg)' });
  const rollB = cut('rollout-b', 1.5, { tape, tick0: outAt(1) - 10, noBars: [ravager], cam: heroCam(ravager, { a0: 0.5, a1: 1.15, r0: 4.2, r1: 5, h0: 0.5, h1: 0.8, fov0: 56, fov1: 56, ease: smooth }), stiff: 9 });
  card(rollB, `${TEAMS[1].name}<small>${TEAMS[1].motto}</small>`, 'tr-cap b', 'right:50px;bottom:54px', 'right', { delay: 4, early: 6, rest: 'rotate(2deg) skewX(-6deg)' });
  claim(moments.start, Math.max(outAt(0), outAt(1)) + ticksOf(1.5));

  // The first real fight over the point: the busiest four seconds near it.
  const clashLen = ticksOf(2);
  let clashAt = firstClash - 150, best = -1;
  for (let s = 0; s + 4 <= moments.heat.length; s++) {
    const sum = moments.heat[s]! + moments.heat[s + 1]! + moments.heat[s + 2]! + moments.heat[s + 3]!;
    const t0 = s * 60;
    // Early fights are preferred: this is the film's first look at the point.
    const score = sum * (t0 < moments.start + 60 * 60 ? 1.5 : 1);
    if (score > best && free(t0, t0 + clashLen)) {
      best = score;
      clashAt = t0;
    }
  }
  claim(clashAt, clashAt + clashLen);
  const clash = cut('clash', 2, { tape, tick0: clashAt, hud: true, cam: orbitCam(pointAt, { a0: -0.9, a1: 0.35, r0: 14, r1: 12, h0: 6.5, h1: 5, fov: 54, open: true }) }, true);
  card(clash, `Capture the beacon`, 'tr-cap', 'left:50%;bottom:60px;margin-left:-300px', 'slam', { delay: 6, early: 30, rest: 'rotate(-2deg) skewX(-8deg)' });

  /** A stretch to watch through a player's eyes: the first of these players with a lively one, alive throughout. */
  const fpWindow = (order: number[], len: number): { tick0: number; id: number } | null => {
    for (const id of order) {
      let top = -1, at = -1;
      for (let t0 = moments.start + 300; t0 + len < moments.end; t0 += 15) {
        if (!free(t0, t0 + len) || !aliveThrough(id, t0, t0 + len)) continue;
        // The damage should come in the second half: the shot builds to it.
        const d = closeDamageBy(id, t0 + len * 0.3, t0 + len * 0.92);
        if (d > top) {
          top = d;
          at = t0;
        }
      }
      if (top >= 200) {
        claim(at, at + len);
        return { tick0: at, id };
      }
    }
    return null;
  };
  const everyone = tape.players[0]!.map((p) => p.id);
  const fp1 = fpWindow([skirmisher, bulwark, ...everyone], ticksOf(1.5));
  if (fp1) cut('first-person', 1.5, { tape, tick0: fp1.tick0, cam: fpCam(fp1.id) }, true);

  // Three quick ones: an explosion, a leap landing, a close kill.
  const boom = moments.explosions.filter((x) => free(x.tick - 30, x.tick + 30)).sort((a, b) => b.damage - a.damage)[0];
  if (boom) {
    claim(boom.tick - 30, boom.tick + 30);
    const at = V(boom.pos.x, boom.pos.y + 0.6, boom.pos.z);
    cut('boom', 0.5, { tape, tick0: boom.tick - 26, cam: orbitCam(() => at, { a0: Math.atan2(-boom.pos.x, 8 - boom.pos.z), a1: Math.atan2(-boom.pos.x, 8 - boom.pos.z) + 0.25, r0: 7.5, r1: 6, h0: 1.6, fov: 50 }) });
  }
  const land = moments.lands.filter((l) => free(l.tick - 50, l.tick + 30)).sort((a, b) => damageBy(b.player, b.tick, b.tick + 20) - damageBy(a.player, a.tick, a.tick + 20))[0];
  if (land) {
    claim(land.tick - 50, land.tick + 30);
    const spot = vec(tape.players[land.tick]![land.player]!.pos, 0.9);
    cut('leap', 0.5, { tape, tick0: land.tick - 40, cam: orbitCam(() => spot.clone().lerp(vec(tape.players[land.tick - 40]![land.player]!.pos, 1), 0.25), { a0: Math.atan2(-spot.x, 6 - spot.z) + 0.5, a1: Math.atan2(-spot.x, 6 - spot.z) + 0.2, r0: 7, r1: 6, h0: 0.9, fov: 58 }) });
  }
  const koSpeed = (lead: number) => (f: number): number => (f * 2 > lead - 6 && f * 2 < lead + 14 ? 0.45 : 1);
  /** Whether nothing hangs low over a place: under the gantry a camera has nowhere good to stand. */
  const openAbove = (p: { x: number; y: number; z: number }): boolean => !env.col.raycast({ x: p.x, y: p.y + 1.9, z: p.z }, { x: 0, y: 1, z: 0 }, 7);
  /** The camera for a knock-out, and the share of the cut it sees its subject for. */
  const killView = (k: { tick: number; killer: number; victim: number; dist: number }, i: number, bars: number, lead: number): { cam: Cam; clear: number } => {
    // Over the killer's shoulder when the two are close, beside the victim otherwise; whichever sees more.
    const cams = [duelCam(k.killer, k.victim, { side: i % 2 === 0 ? 1.3 : -1.3 }), victimCam(k.victim, k.killer, { side: i % 2 === 0 ? 1 : -1 })];
    if (k.dist > 9 || i % 2 === 1) cams.reverse();
    const seen = cams.map((cam) => findSwing({ tape, tick0: k.tick - lead, speed: koSpeed(lead), cam, frames: frameOf(bars) }).clear);
    const pick = seen[1]! > seen[0]! + 0.15 ? 1 : 0;
    return { cam: cams[pick]!, clear: seen[pick]! };
  };
  /** Kills not yet shown that a camera can watch cleanly; close ones first, so both players fit in the frame. */
  const quickKills = (n: number, lead: number, tail: number, first = 0): typeof moments.kills => {
    const out: typeof moments.kills = [];
    const pool = [...moments.kills].sort((a, b) => Math.abs(a.dist - 7) - Math.abs(b.dist - 7));
    for (const strict of [true, false]) {
      for (const k of pool) {
        if (out.length >= n) break;
        if (out.includes(k) || !free(k.tick - lead, k.tick + tail) || !aliveThrough(k.killer, k.tick - lead, k.tick) || Math.abs(k.pos.x) > 26) continue;
        // Different pairs in a row read as different moments.
        if (out.some((o) => o.killer === k.killer && o.victim === k.victim)) continue;
        if (strict) {
          const killer = tape.players[k.tick]![k.killer]!.pos;
          if (k.dist > 16 || !openAbove(k.pos) || !openAbove(killer)) continue;
          if (killView(k, first + out.length, 0.5, lead - 4).clear < 0.95) continue;
        }
        claim(k.tick - lead, k.tick + tail);
        out.push(k);
      }
    }
    return out;
  };
  const killCut = (k: { tick: number; killer: number; victim: number; dist: number }, i: number, bars: number, lead: number): Shot =>
    cut(`ko-${heroOfPlayer(k.killer)}-${heroOfPlayer(k.victim)}`, bars, { tape, tick0: k.tick - lead, stiff: 8, speed: koSpeed(lead), cam: killView(k, i, bars, lead).cam });
  const [ko0] = quickKills(1, 44, 30);
  if (ko0) killCut(ko0, 0, 0.5, 40);

  // Ultimates: the most telling one in slow motion, then two more heroes'.
  // The ones that show best come first: a dome or a shockwave over a buff, and a camera with a clear view.
  const SHOWY = ['bulwark', 'ravager', 'hexer', 'mender', 'longshot', 'skirmisher'];
  const ultCam = (player: number, i: number): Cam =>
    heroCam(player, i === 0 ? { a0: 0.2, a1: 1.5, r0: 4.6, r1: 7, h0: 1.6, h1: 3.4, fov0: 50, fov1: 58, ease: smooth } : { a0: i === 1 ? -0.9 : 0.9, a1: i === 1 ? 0.1 : -0.1, r0: 7, r1: 5, h0: 3.0, h1: 1.8, fov0: 58, fov1: 48, ease: smooth });
  const ultScore = (u: { tick: number; player: number; kills: number; damage: number }): number => {
    const seen = findSwing({ tape, tick0: u.tick - 46, cam: ultCam(u.player, 0), frames: frameOf(2) });
    // Two ultimates on top of each other wash the picture out: one at a time reads better.
    const at = tape.players[u.tick]![u.player]!.pos;
    const crowded = moments.ults.some((o) => o !== u && o.player !== u.player && o.tick > u.tick - 480 && o.tick < u.tick + 150 && Math.hypot(tape.players[o.tick]![o.player]!.pos.x - at.x, tape.players[o.tick]![o.player]!.pos.z - at.z) < 14);
    return (seen.clear >= 0.85 ? 5000 : seen.clear * 2000) - (crowded ? 4000 : 0) - seen.lift * 300 - SHOWY.indexOf(heroOfPlayer(u.player)) * 500 + u.kills * 300 + u.damage;
  };
  const ults = moments.ults.filter((u) => aliveThrough(u.player, u.tick - 40, u.tick + 100) && free(u.tick - 60, u.tick + 200)).map((u) => ({ ...u, score: ultScore(u) })).sort((a, b) => b.score - a.score);
  marks.ult = snap();
  marks.drop = marks.ult;
  const ultPicks: typeof ults = [];
  for (const u of ults) if (ultPicks.length < 3 && !ultPicks.some((o) => o.player === u.player)) ultPicks.push(u);
  ultPicks.forEach((u, i) => {
    const bars = i === 0 ? 2 : 1;
    const lead = i === 0 ? 46 : 30;
    claim(u.tick - lead, u.tick + ticksOf(bars));
    // Time slows as the ultimate goes off, then snaps back.
    const speed = (f: number): number => {
      const since = f - lead / 2;
      return since < -3 ? 1 : since < (i === 0 ? 34 : 12) ? 0.3 : since < (i === 0 ? 44 : 18) ? 0.6 : 1;
    };
    const shot = cut(`ult-${heroOfPlayer(u.player)}`, bars, {
      tape, tick0: u.tick - lead, speed, hud: false, stiff: 10, noBars: [u.player],
      cam: ultCam(u.player, i),
      lines: (f) => clamp(1 - Math.abs(f - lead / 2 - 4) / 10) * 0.9,
    }, true);
    if (i === 0) marks.drop = cursor;
    if (i === 0) card(shot, 'Unleash ultimates', 'tr-cap', 'left:50%;bottom:60px;margin-left:-285px', 'slam', { delay: 30, early: 16, rest: 'rotate(2deg) skewX(-8deg)' });
  });

  const fp2 = fpWindow([ravager, bulwark, playerOf('hexer'), ...everyone].filter((id) => id !== fp1?.id), ticksOf(1.5));
  if (fp2) cut('first-person-2', 1.5, { tape, tick0: fp2.tick0, cam: fpCam(fp2.id) }, true);

  // The point changing hands.
  const cap = moments.captures.filter((c) => c.tick > clashAt && free(c.tick - 40, c.tick + 30))[0];
  if (cap) {
    claim(cap.tick - 40, cap.tick + 40);
    cut('capture', 0.5, { tape, tick0: cap.tick - 16, hud: true, cam: orbitCam(pointAt, { a0: 0.8, a1: 1.05, r0: 11, r1: 13, h0: 4.5, h1: 6, fov: 56, open: true }) });
  }

  // Four fast knock-outs on the beat.
  quickKills(5, 36, 30, 1).forEach((k, i) => killCut(k, i + 1, 0.5, 32));

  // The finish: the last seconds of the match, slowing as it is decided.
  const finBars = Math.ceil(cursor + 1.5 - 1e-6) - cursor;
  const finLen = ticksOf(finBars);
  const finSlow = 22;
  const fin = cut('finish', finBars, {
    tape, tick0: Math.max(0, moments.end - (finLen - 2 * finSlow) - Math.round(finSlow * 2 * 0.35) + 20), hud: true,
    speed: (f) => (f > frameOf(finBars) - finSlow - 10 ? 0.35 : 1),
    cam: orbitCam(pointAt, { a0: 0.9, a1: -0.3, r0: 9.5, r1: 13, h0: 3.8, h1: 6.5, fov: 56, fov1: 50, open: true }),
  }, true);
  const winner = tape.match[tape.ticks - 1]!.winner;
  if (winner === 0 || winner === 1) card({ from: fin.to - 26, to: fin.to }, `${TEAMS[winner].name} win!`, `tr-cap ${winner === 0 ? 'a' : 'b'}`, 'left:50%;bottom:70px;margin-left:-250px', 'slam', { rest: 'rotate(-2deg) skewX(-8deg)' });

  // 4. End card.
  const end = cut('end', 2.5, {
    tape, tick0: moments.start + 30,
    cam: orbitCam(pointAt, { a0: 0.4, a1: 0.9, r0: 24, r1: 27, h0: 11, h1: 13, fov: 50, open: true }),
    dim: () => 0.86,
  }, true);
  card(end, '', 'tr-burst', '', 'fade');
  card(end, `<span class="w">${w1}</span><br>${w2 ?? ''}`, 'tr-big', 'left:0;right:0;top:120px', 'slam', { rest: 'rotate(-4deg) skewX(-6deg) scale(0.86)' });
  card(end, 'Play free in your browser', 'tr-url', 'left:50%;top:500px;margin-left:-330px', 'slam', { delay: 14, rest: 'rotate(-2deg) skewX(-8deg)' });
  card(end, '<img src="/art/emblem-a.png" alt="">', 'tr-emblem', 'left:70px;top:420px', 'left', { delay: 8, rest: 'rotate(-8deg)' });
  card(end, '<img src="/art/emblem-b.png" alt="">', 'tr-emblem', 'right:70px;top:420px', 'right', { delay: 8, rest: 'rotate(8deg)' });
  marks.end = cursor - 2.5;
  marks.bars = cursor;
  const total = end.to;
  const FADE = 30;

  // --- The overlay ------------------------------------------------------------------------------------
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const ui = document.getElementById('ui') ?? document.body;
  const root = document.createElement('div');
  root.className = 'tr';
  root.style.transform = `scale(${W / 1280})`;
  ui.append(root);
  const el = (cls: string, html = ''): HTMLDivElement => {
    const d = document.createElement('div');
    d.className = cls;
    d.innerHTML = html;
    d.style.display = 'none';
    root.append(d);
    return d;
  };
  const dimEl = el('tr-dim');
  const hudEl = el('tr-hud', '<span class="a"></span><span class="m"></span><span class="b"></span>');
  const sayEl = el('tr-say');
  const crossEl = el('tr-cross');
  const meEl = el('tr-me');
  const cardEls = cards.map((c) => {
    const d = el(c.cls, c.html);
    d.style.cssText += `;${c.css}`;
    return d;
  });
  const flashEl = el('tr-flash');
  const blackEl = el('tr-black');
  const show = (d: HTMLElement, on: boolean): void => {
    d.style.display = on ? '' : 'none';
  };

  const drawCards = (F: number): void => {
    cards.forEach((c, i) => {
      const d = cardEls[i]!;
      const on = F >= c.from && F < c.to;
      show(d, on);
      if (!on) return;
      const t = F - c.from, left = c.to - 1 - F;
      let tf = '', opacity = 1;
      if (c.anim === 'slam') {
        const k = outBack((t + 1) / 6);
        tf = `scale(${lerp(2.6, 1, k).toFixed(3)})`;
        opacity = clamp((t + 1) / 2);
      } else if (c.anim === 'left' || c.anim === 'right') {
        const dir = c.anim === 'left' ? -1 : 1;
        const inK = outBack((t + 1) / 8), outK = left < 4 ? (4 - left) / 4 : 0;
        tf = `translateX(${(dir * (700 * (1 - inK) + 900 * outK * outK)).toFixed(1)}px)`;
      } else if (c.anim === 'fade') {
        opacity = clamp((t + 1) / 4);
        tf = `rotate(${(F * 0.35).toFixed(2)}deg) scale(${(0.9 + clamp(t / 8) * 0.1).toFixed(3)})`;
      }
      // A caption breathes a little once it has landed, so a held card is never a still.
      const settle = c.anim === 'slam' ? ` scale(${(1 + Math.max(0, t - 6) * 0.0012).toFixed(4)})` : '';
      d.style.transform = `${tf} ${c.rest ?? ''}${settle}`;
      d.style.opacity = String(opacity);
    });
    let fl = 0;
    for (const f0 of flashes) if (F >= f0 && F < f0 + 3) fl = Math.max(fl, 0.6 * (1 - (F - f0) / 3));
    show(flashEl, fl > 0);
    flashEl.style.opacity = fl.toFixed(3);
    const black = F >= total - FADE ? smooth((F - (total - FADE)) / (FADE - 6)) : 0;
    show(blackEl, black > 0);
    blackEl.style.opacity = black.toFixed(3);
  };

  // --- Playback --------------------------------------------------------------------------------------
  interface Cue { t: number; name: string; dist: number; pan: number; own: boolean; rate: number; shot: string }
  let cueLog: Cue[] | null = null;
  let muted = true;
  let cueTime = 0, cueRate = 1, cueShot = '';
  cues.sink = (name, at, own) => {
    if (muted || !cueLog) return;
    let dist = 0, pan = 0;
    if (at && !own) {
      const d = V(at.x, at.y, at.z).sub(camera.position);
      dist = d.length();
      pan = dist > 0.01 ? d.normalize().dot(V(1, 0, 0).applyQuaternion(camera.quaternion)) : 0;
    }
    cueLog.push({ t: cueTime, name, dist, pan, own, rate: cueRate, shot: cueShot });
  };

  let fxNow = 1000;
  /** The effects clock runs with the tape, so slow motion slows the effects too. */
  let fxOrigin = 0;
  const fxOf = (tick: number): number => fxOrigin + (tick * 1000) / 60;
  let cur: Shot | null = null;
  let curF = -1;
  let simTick = 0;
  let lastWhole = 0;
  let fp = -1;
  let trauma = 0;
  let say: { text: string; cls: string; until: number } | null = null;
  const mem = new Map<string, number>();
  let swing = 0, lift = 0;
  const lastShot = new Map<number, number>();
  const camPos = V(), camLook = V();
  let view: View = { players: [], entities: [], match: tape.match[0]! };

  const presentCtx = (): PresentCtx => ({ env, effects, tracers, cues, now: fxNow });
  const bodyOf = (id: number) => (id === fp ? viewModel.character : (remotes.get(id) ?? null));

  /** As the game shows a shot, an ability or a landing (see Game.presentIntent). */
  const presentIntent = (kind: 'primary' | 'ability' | 'land', slot: number, p: PlayerView): void => {
    const hero = env.heroes[p.hero];
    if (!hero) return;
    const own = p.id === fp;
    const ctx = presentCtx();
    const base: Omit<PrimitiveUse, 'prim'> = { hero, slot, playerId: p.id, team: p.team, pos: p.pos, yaw: p.yaw, pitch: p.pitch, shotSeq: p.shotSeq, own };
    const body = bodyOf(p.id);
    if (body && body.dying === 0) {
      const m = body.muzzle(new THREE.Vector3(), own ? 0.2 : 0.6);
      base.muzzle = { x: m.x, y: m.y, z: m.z };
    }
    if (kind === 'primary') {
      present(ctx, { ...base, prim: hero.primary.primitive });
      body?.fire(hero.primary.mode === 'auto' ? 0.5 : 1);
    } else if (kind === 'ability') {
      const ability = abilityOf(hero, slot);
      for (const prim of ability.primitives) present(ctx, { ...base, prim });
      body?.cast(slot);
      if (slot === 2) {
        const color = TEAM_HEX[p.team] ?? 0xffffff;
        effects.pillar(p.pos, color, 1.6, 9, ctx.now, 900);
        effects.ring(p.pos, color, 5, ctx.now, 700);
        if (!own) effects.word({ x: p.pos.x, y: p.pos.y + 2.8, z: p.pos.z }, `${ability.name.toUpperCase()}!`, color, 1.1, ctx.now, 1300);
        cues.play(`ability.${hero.id}.${slot}`, p.pos, own, ultCue(hero.id, false));
        trauma = Math.max(trauma, 0.5);
      } else {
        cues.play(`ability.${hero.id}.${slot}`, p.pos, own);
      }
    } else {
      effects.ring(p.pos, 0xffffff, 2.5, ctx.now);
      effects.sparks(p.pos, 0xf4ebd6, 10, 5, ctx.now);
      effects.word({ x: p.pos.x, y: p.pos.y + 1.6, z: p.pos.z }, 'THOOM!', 0xffc83d, 1.2, ctx.now);
      cues.play('land', p.pos, own);
      trauma = Math.max(trauma, 0.6);
    }
  };

  const nearCamera = (p: Vec3, within: number): number => clamp(1 - camPos.distanceTo(V(p.x, p.y, p.z)) / within);

  /** As the game reacts to a server event (see Game.onGameEvent), seen by a spectator. */
  const onEvent = (e: GameEvent, players: PlayerView[], before: PlayerView[], shot: Shot): void => {
    const now = fxNow;
    switch (e.kind) {
      case 'cast':
      case 'land': {
        const v = players[e.player];
        if (v) presentIntent(e.kind === 'cast' ? 'ability' : 'land', e.slot, v);
        break;
      }
      case 'explode': {
        const color = TEAM_HEX[e.team] ?? 0xffffff;
        effects.burst(e.pos, color, 1.6, now, 320);
        effects.star(e.pos, 0xffc83d, 1.5, now, 240);
        effects.sparks(e.pos, color, 10, 6, now);
        effects.word({ x: e.pos.x, y: e.pos.y + 0.9, z: e.pos.z }, 'BOOM!', 0xffc83d, 1.25, now);
        cues.play('explode', e.pos);
        trauma = Math.max(trauma, 0.7 * nearCamera(e.pos, 16));
        break;
      }
      case 'hit': {
        const mine = e.attacker === fp;
        if (mine) cues.play(e.killed ? 'hit.kill' : e.crit ? 'hit.crit' : 'hit', null, true);
        const victim = before[e.victim] ?? players[e.victim];
        // The event carries where the damage came from; a spectator wants the mark on whoever was hit.
        const at = victim ? { x: victim.pos.x, y: victim.pos.y + 1.1, z: victim.pos.z } : e.pos;
        if (e.victim === fp) {
          cues.play('hurt', null, true);
          post.tint(0xff2a2a, Math.min(0.55, 0.15 + e.amount / 120));
        } else {
          remotes.get(e.victim)?.flinch(Math.min(1, e.amount / 40));
        }
        if (e.killed) {
          effects.star(at, 0xffffff, 1.1, now, 260);
          effects.sparks(at, 0xffc83d, 12, 6, now, 500);
          effects.word({ x: at.x, y: at.y + 0.8, z: at.z }, 'KO!', 0xff3d6e, 1.3, now, 900);
          if (!mine) cues.play('hit.kill', at);
          trauma = Math.max(trauma, 0.5 * nearCamera(at, 14));
        } else if (e.crit) {
          effects.star(at, 0xffe14d, 0.5, now, 160);
          if (mine) effects.word({ x: at.x, y: at.y + 0.5, z: at.z }, 'CRACK!', 0xffe14d, 0.6, now, 480);
        } else if (mine || e.amount >= 20) {
          effects.star(at, 0xfff2b0, 0.28, now, 110);
        }
        break;
      }
      case 'heal':
        if (e.target === fp && e.amount >= 1) post.tint(0x4dffb0, 0.16);
        break;
      case 'respawn': {
        const v = players[e.player];
        if (v) effects.pillar(v.pos, TEAM_HEX[v.team] ?? 0xffffff, 0.9, 5, now, 700);
        cues.play('respawn', v?.pos ?? null, e.player === fp);
        break;
      }
      case 'pickup': {
        const at = map.healthPacks[e.pack];
        if (at) {
          effects.ring(at, 0x7fe3c0, 1.6, now);
          effects.sparks({ x: at.x, y: at.y + 0.9, z: at.z }, 0x7fe3c0, 8, 3, now);
        }
        cues.play('pickup', at ?? null, e.player === fp);
        break;
      }
      case 'barrierHit':
        effects.star(e.pos, 0xffffff, e.broke ? 1.6 : 0.3, now, e.broke ? 320 : 110);
        if (e.broke) {
          effects.sparks(e.pos, 0xffffff, 14, 6, now, 500);
          effects.word({ x: e.pos.x, y: e.pos.y + 1, z: e.pos.z }, 'CRASH!', 0x5ce1ff, 1.2, now);
          cues.play('shield.block', e.pos);
        }
        break;
      case 'announce': {
        if (!shot.hud) break;
        const team = e.team === 0 || e.team === 1 ? TEAMS[e.team].name : '';
        if (e.code === 'pointCaptured') {
          cues.play('point.captured', null, true);
          say = { text: `${team} took the point!`, cls: `t${e.team}`, until: curF + 40 };
        } else if (e.code === 'overtime') {
          cues.play('overtime', null, true);
          say = { text: 'Overtime!', cls: 'over', until: curF + 36 };
        } else if (e.code === 'matchEnd') {
          cues.play('victory', null, true);
        }
        break;
      }
      default:
        break;
    }
  };

  /** Everything that happened on one tick of the tape. */
  const playTick = (shot: Shot, k: number): void => {
    const t = shot.tape;
    if (k < 0 || k >= t.ticks) return;
    const players = t.players[k]!;
    for (const v of players) {
      const last = lastShot.get(v.id);
      lastShot.set(v.id, v.shotSeq);
      if (last === undefined || last === v.shotSeq || !v.alive) continue;
      presentIntent('primary', SLOT_PRIMARY, v);
    }
    for (const e of t.events[k]!) onEvent(e, players, t.players[Math.max(0, k - 1)]!, shot);
  };

  const P = (id: number): PlayerView => view.players[id] ?? view.players[0]!;

  /** Move the film on to `tick` of the shot's tape and update everything drawn. `dtSim` in seconds. */
  const advance = (shot: Shot, tick: number, f: number): void => {
    const prev = simTick;
    const dtSim = Math.max(0, (tick - prev) / 60);
    for (let k = lastWhole + 1; k <= Math.floor(tick + 1e-6); k++) {
      cueTime = (shot.from + f - 1 + (tick > prev ? (k - prev) / (tick - prev) : 1)) / FPS;
      fxNow = fxOf(k);
      playTick(shot, k);
      lastWhole = k;
    }
    fxNow = fxOf(tick);
    simTick = tick;
    view = sample(shot.tape, tick);
    if (shot.match) view = { ...view, match: { ...view.match, ...shot.match } };
    TOON.time.value = fxNow / 1000;
    remotes.localTeam = -1;
    remotes.update(view.players, dtSim);
    for (const p of view.players) {
      const holder = remotes.get(p.id)?.group.parent;
      if (!holder) continue;
      holder.visible = p.id !== fp;
      const bar = holder.children[1];
      if (bar && shot.noBars?.includes(p.id)) bar.visible = false;
    }
    entityViews.update(view.entities, fxNow);
    objective.update(view.match, fxNow);

    // The camera.
    const pose = shot.cam({ f, u: clamp(f / Math.max(1, shot.to - shot.from - 1)), tick, P, mem, swing, lift });
    if (pose.fp !== undefined) {
      const p = P(pose.fp);
      const hero = env.heroes[p.hero]!;
      viewModel.set(hero, p.team);
      const yaw0 = mem.get('fpYaw'), pitch0 = mem.get('fpPitch');
      const k = 1 - Math.exp(-22 / FPS);
      const yaw = yaw0 === undefined ? p.yaw : yaw0 + angDiff(yaw0, p.yaw) * k;
      const pitch = pitch0 === undefined ? p.pitch : lerp(pitch0, p.pitch, k);
      mem.set('fpYaw', yaw);
      mem.set('fpPitch', pitch);
      camera.position.set(p.pos.x, p.pos.y + TUNING.eyeHeight, p.pos.z);
      camera.rotation.set(pitch, yaw, 0);
      camPos.copy(camera.position);
      const speed = Math.hypot(p.vel.x, p.vel.z);
      viewModel.update(camera, { speed, grounded: p.grounded, alive: p.alive, reloading: p.reloading, dashing: p.dashing, stunned: false, ultActive: p.ultActive, yaw, pitch }, Math.max(dtSim, 1e-4));
      post.speed += ((p.dashing ? 1 : 0) - post.speed) * 0.35;
    } else {
      viewModel.set(null, 0);
      const want = pose.pos.clone();
      // Keep walls out from between the camera and its subject, and the camera off the floor.
      if (pose.anchor) {
        const d = want.clone().sub(pose.anchor);
        const len = d.length();
        if (len > 0.5) {
          d.divideScalar(len);
          const hit = env.col.raycast({ x: pose.anchor.x, y: pose.anchor.y, z: pose.anchor.z }, { x: d.x, y: d.y, z: d.z }, len + 0.4);
          if (hit) want.copy(pose.anchor).addScaledVector(d, Math.max(1.3, hit.dist - 0.45));
        }
      }
      const floor = env.col.raycast({ x: want.x, y: want.y + 1.5, z: want.z }, { x: 0, y: -1, z: 0 }, 1.8);
      if (floor) want.y = Math.max(want.y, want.y + 1.5 - floor.dist + 0.3);
      const k = f === 0 || !shot.stiff ? 1 : 1 - Math.exp(-shot.stiff / FPS);
      camPos.lerp(want, k);
      camLook.lerp(pose.look, k);
      camera.position.copy(camPos);
      // A knock to the camera for the big hits.
      if (trauma > 0.01) {
        const s = trauma * trauma * 0.22, ph = (shot.from + f) * 2.1;
        camera.position.add(V(Math.sin(ph * 3.3) * s, Math.sin(ph * 4.1 + 1) * s, Math.sin(ph * 2.7 + 2) * s));
      }
      camera.lookAt(camLook);
      if (pose.roll) camera.rotateZ(pose.roll);
      post.speed = shot.lines?.(f) ?? 0;
    }
    trauma *= 0.82;
    if (Math.abs(camera.fov - pose.fov) > 0.01) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    tracers.update(fxNow, camera);
    effects.update(fxNow, camera, Math.max(dtSim, 1e-4));
  };

  /** Start a shot: forget the last one, and run the tape up to its first frame so nothing pops in. */
  const begin = (shot: Shot): void => {
    cur = shot;
    curF = -1;
    mem.clear();
    lastShot.clear();
    say = null;
    trauma = 0;
    post.speed = 0;
    fp = -1;
    const found = findSwing(shot);
    swing = found.swing;
    lift = found.lift;
    const at0 = sample(shot.tape, shot.tick0).players;
    const probe = shot.cam({ f: 0, u: 0, tick: shot.tick0, P: (id) => at0[id] ?? at0[0]!, mem: new Map(), swing, lift });
    fp = probe.fp ?? -1;
    const was = muted;
    muted = true;
    const start = Math.max(0, shot.tick0 - PREROLL);
    // Jump the effects clock well past anything still showing from the last shot.
    fxOrigin = fxNow + 30000 - (start * 1000) / 60;
    simTick = start;
    lastWhole = start - 1;
    for (const v of shot.tape.players[start]!) lastShot.set(v.id, v.shotSeq);
    // The camera sits at its opening position while the tape runs up.
    const hold: Shot = { ...shot, cam: () => probe };
    for (let t = start; t < shot.tick0; t += 2) advance(hold, t, 0);
    mem.clear();
    muted = was;
  };

  /** Bring the film to frame `F`, stepping through any frames skipped since the last call. */
  const seek = (F: number): Shot => {
    const shot = shots.find((s) => F >= s.from && F < s.to) ?? shots[shots.length - 1]!;
    const f = F - shot.from;
    if (shot !== cur || f <= curF) begin(shot);
    let tick = tickAt(shot, curF + 1);
    for (let j = curF + 1; j <= f; j++) {
      cueRate = shot.speed?.(j) ?? 1;
      cueShot = shot.name;
      curF = j;
      advance(shot, tick, j);
      tick += 2 * (shot.speed?.(j) ?? 1);
    }
    return shot;
  };

  const drawHud = (shot: Shot, F: number): void => {
    const m = view.match;
    show(hudEl, !!shot.hud);
    if (shot.hud) {
      const [a, mid, b] = hudEl.children as unknown as HTMLElement[];
      a!.innerHTML = `${TEAMS[0].name} <b>${Math.floor(m.score[0])}%</b>`;
      b!.innerHTML = `<b>${Math.floor(m.score[1])}%</b> ${TEAMS[1].name}`;
      mid!.textContent = m.contested ? 'Contested!' : m.owner === 0 || m.owner === 1 ? `${TEAMS[m.owner].name}` : m.capTeam >= 0 ? 'Capturing' : 'Beacon';
    }
    const saying = !!say && curF < say.until;
    show(sayEl, saying);
    if (say && saying) {
      const t = 40 - (say.until - curF);
      sayEl.className = `tr-say ${say.cls}`;
      sayEl.textContent = say.text;
      sayEl.style.transform = `translateX(-50%) skewX(-10deg) rotate(-2.5deg) scale(${lerp(2.2, 1, outBack((t + 1) / 6)).toFixed(3)})`;
    }
    show(crossEl, fp >= 0);
    show(meEl, fp >= 0);
    if (fp >= 0) meEl.textContent = env.heroes[P(fp).hero]!.display.name;
    const dim = shot.dim?.(F - shot.from) ?? 0;
    show(dimEl, dim > 0);
    dimEl.style.opacity = dim.toFixed(3);
  };

  // Compile every shader before the first frame is asked for.
  effects.prewarm(fxNow);
  renderer.compile(scene, camera);

  const api = {
    ready: false,
    total,
    fps: FPS,
    seed,
    marks,
    shots: shots.map((s) => ({ name: s.name, from: s.from, to: s.to })),
    /** Draw frame `i` of the film. */
    frame(i: number): string {
      const F = Math.max(0, Math.min(total - 1, Math.floor(i)));
      const shot = seek(F);
      drawHud(shot, F);
      drawCards(F);
      post.render(1 / FPS);
      return shot.name;
    },
    /** Every sound the film's presentation asked for, with its time in seconds: one silent run through all frames. */
    cues(): Cue[] {
      const log: Cue[] = [];
      cueLog = log;
      muted = false;
      cur = null;
      for (let F = 0; F < total; F++) seek(F);
      muted = true;
      cueLog = null;
      cur = null;
      return log;
    },
  };
  (window as unknown as { __trailer: typeof api }).__trailer = api;
  const waitArt = (): void => {
    const imgs = [...root.querySelectorAll('img')];
    if (artPending() > 0 || imgs.some((im) => !im.complete)) {
      setTimeout(waitArt, 50);
      return;
    }
    api.frame(0);
    api.ready = true;
  };
  waitArt();
  return true;
};
