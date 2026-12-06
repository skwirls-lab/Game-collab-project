import * as THREE from 'three';
import { HEROES, TUNING, WORLD, type GameEvent, type PlayerState, type PlayerView, type RosterEntry, type Vec3, abilityOf } from '@game/shared';
import { ArenaView } from '../arenaView';
import { Cues } from '../audio/cues';
import { ARENA_AIM } from '../input/aim';
import { Input } from '../input/input';
import { artPending, buildArena } from '../render/arena';
import { screenOf } from '../render/cutout';
import { EntityViews } from '../render/entities';
import { ObjectiveView } from '../render/objective';
import { Post, type Quality } from '../render/post';
import { RemotePlayers } from '../render/remotePlayers';
import { TOON } from '../render/toon';
import { Tracers } from '../render/tracers';
import { Hud } from '../ui/hud';
import { MatchUi } from '../ui/matchUi';
import { Effects } from '../vfx/effects';
import { planMontage, type PlanNote, type PlanShot } from './montagePlan';
import { ReplayFx } from './replay';
import { FILM_CSS } from './trailer';
import { TRAILER_TEAMS, findMoments, recordMatch } from './trailerMatch';

/**
 * The gameplay montage (`?shot=montage`): a recorded bot match seen the way a player sees it. Each shot follows
 * one hero through the game's own arena view: its camera, the hero's own body, the reticle, the see-through
 * cutout, the bars over heads, the action bar, the objective bar and the feed, all the real classes fed from the
 * tape instead of from the network. Real time throughout; nothing is sped up or slowed down.
 *
 * As in the trailer, `window.__montage.frame(i)` draws frame `i` of a 30 fps film and nothing follows the wall
 * clock: timers and CSS animations are stepped from the film's own clock (see `scripts/montage.ts`).
 */

const FPS = 30;
/** Ticks of tape played, unseen, before a shot's first frame: long enough for the feed and the cooldowns to be right. */
const PREROLL = 420;
const NOTE_TICKS = 170;
/** A bot aiming within this of a character is taken to be aiming at them (radians, flat). */
const AIM_CONE = 0.14;

const CSS = `
.mt-third { left: 26px; bottom: 24px; width: 400px; display: flex; flex-direction: column; align-items: flex-start; gap: 9px; font: italic 900 25px/1.05 var(--display); }
.mt-third > div { position: static; }
.mt-cap { padding: 5px 14px 7px; background: var(--dots), var(--yellow); color: var(--ink); border: 4px solid var(--ink); box-shadow: 5px 5px 0 var(--ink); letter-spacing: 0.02em; transform: rotate(-1.5deg) skewX(-5deg); }
.mt-cap.a { background: var(--dots-light), var(--a); color: #fff; }
.mt-cap.b { background: var(--dots-light), var(--b); color: #fff; }
.mt-cap.slow { background: var(--paper); }
.mt-cap.a, .mt-cap.b { white-space: nowrap; font-size: 23px; }
.mt-sub { padding: 3px 10px 5px; background: var(--ink); color: #fff; font: 700 14px/1.25 var(--body); font-style: normal; text-transform: none; letter-spacing: 0; }
.mt-note { padding: 4px 12px 6px; background: var(--paper); color: var(--ink); border: 4px solid var(--ink); box-shadow: 5px 5px 0 var(--ink); font-size: 24px; transform-origin: 0 100%; }
.mt-note.ult { background: var(--dots), var(--yellow); }
.mt-note b { display: inline-block; margin-right: 8px; padding: 1px 7px 2px; background: var(--ink); color: #fff; font: 700 15px/1.3 var(--body); font-style: normal; vertical-align: 4px; }
.mt-note small { display: block; font: 700 13px/1.25 var(--body); font-style: normal; text-transform: none; letter-spacing: 0; margin-top: 2px; }
.mt-tag { left: 14px; top: 12px; padding: 2px 9px 3px; background: var(--ink); color: #fff; font: 700 12px/1.3 var(--body); font-style: normal; letter-spacing: 0.06em; opacity: 0.85; }
`;

const clamp = (v: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, v));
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

interface Shot extends PlanShot { from: number; to: number }

export const runMontage = (canvas: HTMLCanvasElement): boolean => {
  const q = new URLSearchParams(location.search);
  const seed = Number(q.get('seed')) || 19;
  const quality = (q.get('quality') ?? 'medium') as Quality;
  const W = window.innerWidth, H = window.innerHeight;
  const realTimeout = window.setTimeout.bind(window);

  // --- The footage -----------------------------------------------------------------------------------
  const tape = recordMatch(seed, 60 * 240, TRAILER_TEAMS, true);
  const states = tape.states!;
  const env = tape.env;
  const moments = findMoments(tape);
  const plan = planMontage(tape, moments);
  let frames = 0;
  const shots: Shot[] = plan.shots.map((s) => {
    const n = Math.floor(s.ticks / 2);
    const shot = { ...s, from: frames, to: frames + n };
    frames += n;
    return shot;
  });
  const total = frames;

  // --- The game's own picture, put together as `Game` does for the arena view ---------------------------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x73c7ea);
  scene.fog = new THREE.Fog(0x9fd6ee, 70, 260);
  const camera = new THREE.PerspectiveCamera(60, W / H, 0.05, 600);
  camera.rotation.order = 'YXZ';
  const post = new Post(renderer, scene, camera, quality);
  post.setSize(W, H);
  const arena = buildArena(env.map, { arenaView: true });
  const objective = new ObjectiveView(env.map);
  const remotes = new RemotePlayers(env.heroes);
  remotes.showBars = false;
  remotes.ghosts = true;
  const entityViews = new EntityViews(env.heroes);
  const tracers = new Tracers(256);
  const effects = new Effects();
  const cues = new Cues();
  scene.add(arena, objective.group, remotes.group, tracers.object, effects.group, entityViews.group);

  const ui = document.getElementById('ui') ?? document.body;
  ui.dataset.device = 'kbm';
  ui.dataset.view = 'arena';
  let follow = shots[0]!.follow;
  // The feed's lines take themselves down with a timer: run those from the film's clock, not the wall's.
  const timers: { at: number; fn: () => void }[] = [];
  let now = 1000;
  window.setTimeout = ((fn: TimerHandler, ms = 0): number => {
    if (typeof fn === 'function') timers.push({ at: now + ms, fn: fn as () => void });
    return 0;
  }) as typeof window.setTimeout;
  const input = new Input(canvas);
  const hud = new Hud(ui);
  hud.screenRelative = true;
  const matchUi = new MatchUi(ui, { heroes: HEROES, command: () => undefined, selfId: () => follow, canSwap: () => false, cue: (name) => cues.play(name, null, true), openSettings: () => undefined });
  hud.nameOf = (id) => matchUi.nameOf(id);
  const arenaView = new ArenaView({ scene, camera, renderer, canvas, ui, input, env: () => env, nameOf: (id) => matchUi.nameOf(id) });
  arenaView.resize(W, H);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  // The roster as the server names a room of bots.
  const roster: RosterEntry[] = tape.players[0]!.map((p) => ({ id: p.id, team: p.team, bot: true, ready: true, connected: true, hero: p.hero, name: `${env.heroes[p.hero]!.display.name.split(' ')[0]} (bot)`, kills: 0, deaths: 0, damage: 0, healing: 0 }));
  matchUi.setRoster(roster, 2);

  const fx = new ReplayFx({ env, effects, tracers, cues, post, remotes, self: () => follow, selfBody: () => arenaView.body.character, eye: () => camera.position, asPlayer: true });

  // --- Sound: every cue, as the followed hero hears it ---------------------------------------------------
  interface Cue { t: number; name: string; dist: number; pan: number; own: boolean; rate: number; shot: string }
  let cueLog: Cue[] | null = null;
  let muted = true;
  let cueTime = 0, cueShot = '';
  const ears = { x: 0, y: 0, z: 0 };
  cues.sink = (name, at, own) => {
    if (muted || !cueLog) return;
    let dist = 0, pan = 0;
    if (at && !own) {
      // The game puts the ears on the hero, facing up the screen: right is +X.
      const dx = at.x - ears.x, dy = at.y - ears.y, dz = at.z - ears.z;
      dist = Math.hypot(dx, dy, dz);
      pan = dist > 0.01 ? dx / dist : 0;
    }
    cueLog.push({ t: cueTime, name, dist, pan, own, rate: 1, shot: cueShot });
  };

  // --- The clock for everything that would otherwise follow the wall clock -----------------------------
  const started = new WeakMap<Animation, number>();
  const stepPage = (): void => {
    for (let i = timers.length - 1; i >= 0; i--) {
      if (timers[i]!.at > now) continue;
      const [t] = timers.splice(i, 1);
      t!.fn();
    }
    for (const a of document.getAnimations()) {
      let s = started.get(a);
      if (s === undefined) started.set(a, (s = now));
      a.pause();
      a.currentTime = now - s;
    }
  };

  // --- The cursor: where a player would have to point to aim as the bot did -------------------------------
  const cursor = { x: W / 2, y: H / 2, set: false };
  const point = new THREE.Vector3();
  const aimTarget = (self: PlayerState, others: readonly PlayerView[]): Vec3 => {
    const support = env.heroes[self.hero]?.role === 'support';
    let best = AIM_CONE, hit: Vec3 | null = null;
    for (const o of others) {
      if (!o.alive || (o.team === self.team && !support)) continue;
      const dx = o.pos.x - self.pos.x, dz = o.pos.z - self.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5 || d > 40) continue;
      const off = Math.abs(angDiff(self.yaw, Math.atan2(-dx, -dz)));
      if (off < best) {
        best = off;
        hit = { x: o.pos.x, y: o.pos.y + ARENA_AIM.chestHeight * (env.heroes[o.hero]?.stats.hitboxScale ?? 1), z: o.pos.z };
      }
    }
    if (hit) return hit;
    // Nobody in the sights: the spot on the ground a shot at this pitch passes chest-high over.
    const drop = TUNING.eyeHeight - ARENA_AIM.chestHeight;
    const flat = self.pitch < -0.02 ? clamp(drop / Math.tan(-self.pitch), 3, 9) : ARENA_AIM.stickDistance;
    return { x: self.pos.x - Math.sin(self.yaw) * flat, y: self.pos.y, z: self.pos.z - Math.cos(self.yaw) * flat };
  };
  const moveCursor = (self: PlayerState, others: readonly PlayerView[], dt: number): void => {
    const t = aimTarget(self, others);
    const s = screenOf(camera, t, W, H);
    // A point off the screen cannot be pointed at: the cursor stops at the edge, toward it.
    const hx = screenOf(camera, { x: self.pos.x, y: self.pos.y + 1, z: self.pos.z }, W, H, { x: 0, y: 0, z: 0 });
    point.set(s.x - hx.x, s.y - hx.y, 0);
    let k = 1;
    const m = 14;
    if (point.x !== 0) k = Math.min(k, point.x > 0 ? (W - m - hx.x) / point.x : (m - hx.x) / point.x);
    if (point.y !== 0) k = Math.min(k, point.y > 0 ? (H - m - hx.y) / point.y : (m - hx.y) / point.y);
    k = clamp(k);
    const wx = hx.x + point.x * k, wy = hx.y + point.y * k;
    // A hand, not a snap: the cursor closes on where it is wanted.
    const ease = cursor.set ? 1 - Math.exp(-22 * dt) : 1;
    cursor.x += (wx - cursor.x) * ease;
    cursor.y += (wy - cursor.y) * ease;
    cursor.set = true;
    input.mouse.x = cursor.x;
    input.mouse.y = cursor.y;
    input.mouse.seen = true;
  };

  // --- Playback --------------------------------------------------------------------------------------
  let fxOrigin = 0;
  const clockOf = (tick: number): number => fxOrigin + (tick * 1000) / 60;
  let cur: Shot | null = null;
  let curF = -1;
  let lastTick = 0;
  let stepDist = 0, wasGrounded = true;
  const lastPos = new THREE.Vector3();
  const posOf = (tick: number) => (id: number): Vec3 | undefined => tape.players[tick]?.[id]?.pos;

  const onEvent = (e: GameEvent, tick: number): void => {
    matchUi.onEvent(e, now);
    hud.onEvent(e, follow, now, {
      abilityName: (hero, slot) => abilityOf(env.heroes[hero]!, slot).name,
      heroOf: (id) => tape.players[tick]![id]?.hero ?? 0,
      posOf: posOf(tick),
      teamOf: (id) => matchUi.teamOf(id),
    });
    arenaView.onEvent(e, follow, now, posOf(tick));
  };

  /** Play the tape on to `tick` and bring everything drawn up to date, as one frame of `Game.frame` does. */
  const advance = (shot: Shot, tick: number, f: number): void => {
    const dt = Math.max(1e-4, (tick - lastTick) / 60);
    for (let k = lastTick + 1; k <= tick; k++) {
      cueTime = (shot.from + f - 1 + (k - lastTick) / Math.max(1, tick - lastTick)) / FPS;
      now = clockOf(k);
      fx.now = now;
      const me = states[k]?.[follow];
      if (me) {
        ears.x = me.pos.x;
        ears.y = me.pos.y + TUNING.eyeHeight;
        ears.z = me.pos.z;
      }
      fx.playTick(tape, k, (e) => onEvent(e, k));
    }
    lastTick = tick;
    now = clockOf(tick);
    fx.now = now;
    const self = states[tick]![follow]!;
    const others = tape.players[tick]!.filter((p) => p.id !== follow);
    const match = tape.match[tick]!;
    const hero = env.heroes[self.hero]!;

    moveCursor(self, others, dt);
    arenaView.aim(self, others);
    arenaView.update(now, dt, self, self.pos, { yaw: self.yaw, pitch: self.pitch }, others, false, true);
    TOON.time.value = now / 1000;
    remotes.localTeam = self.team;
    remotes.update(others, dt);
    tracers.update(now, camera);
    effects.update(now, camera, dt);
    entityViews.update(tape.entities[tick]!, now);

    // The player's own footsteps and the speed lines of a dash (`Game.updateOwnBody`).
    post.fade(dt);
    post.speed += ((self.dashTicks > 0 ? 1 : 0) - post.speed) * Math.min(1, dt * 12);
    if (self.alive && self.grounded) {
      stepDist += Math.min(1, Math.hypot(self.pos.x - lastPos.x, self.pos.z - lastPos.z));
      if (stepDist > 2.1) {
        stepDist = 0;
        cues.play('footstep', null, true);
      }
      if (!wasGrounded) cues.play('land.soft', null, true, 'land');
    } else if (self.alive && wasGrounded && self.vel.y > 2) {
      cues.play('jump', null, true);
    }
    wasGrounded = self.grounded;
    lastPos.set(self.pos.x, self.pos.y, self.pos.z);

    hud.update(self, hero, now);
    objective.update(match, now);
    matchUi.update(match, self, '', now);
    stepPage();
  };

  /** Start a shot: become its hero, and run the tape up to its first frame so nothing pops in. */
  const begin = (shot: Shot): void => {
    cur = shot;
    curF = -1;
    follow = shot.follow;
    const was = muted;
    muted = true;
    const start = Math.max(0, shot.tick0 - PREROLL);
    // Jump the clock well past anything still showing from the last shot: effects, feed lines, announcements.
    fxOrigin = now + 30000 - (start * 1000) / 60;
    now = clockOf(start);
    fx.now = now;
    stepPage();
    arenaView.bars.clear();
    arenaView.cam.reset();
    cursor.set = false;
    post.speed = 0;
    stepDist = 0;
    wasGrounded = true;
    lastTick = start;
    fx.prime(tape.players[start]!);
    for (let t = start + 2; t < shot.tick0; t += 2) advance(shot, t, 0);
    muted = was;
  };

  const seek = (F: number): Shot => {
    const shot = shots.find((s) => F >= s.from && F < s.to) ?? shots[shots.length - 1]!;
    const f = F - shot.from;
    if (shot !== cur || f <= curF) begin(shot);
    for (let j = curF + 1; j <= f; j++) {
      cueShot = shot.name;
      curF = j;
      advance(shot, shot.tick0 + j * 2, j);
    }
    return shot;
  };

  // --- Labels ------------------------------------------------------------------------------------------
  const style = document.createElement('style');
  style.textContent = FILM_CSS + CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'tr';
  root.style.transform = `scale(${W / 1280})`;
  ui.append(root);
  const el = (cls: string, html = '', parent: HTMLElement = root): HTMLDivElement => {
    const d = document.createElement('div');
    d.className = cls;
    d.innerHTML = html;
    parent.append(d);
    return d;
  };
  const show = (d: HTMLElement, on: boolean): void => {
    d.style.display = on ? '' : 'none';
  };
  const dimEl = el('tr-dim');
  const third = el('mt-third');
  const noteEls = [0, 1, 2].map(() => el('mt-note', '', third));
  const capEl = el('mt-cap', '', third);
  const subEl = el('mt-sub', '', third);
  const tagEl = el('mt-tag', `Bot match · real time`);
  const [w1, w2] = WORLD.title.split(' ');
  const titleEls = [
    el('tr-big', `<span class="w">Arena</span> view`),
    el('tr-cap', 'Gameplay, as a player sees it'),
    el('tr-cap small', `${WORLD.title} · a 3 v 3 bot match, played back in real time`),
  ];
  titleEls[0]!.style.cssText += ';left:50%;top:190px';
  titleEls[1]!.style.cssText += ';left:50%;top:400px';
  titleEls[2]!.style.cssText += ';left:50%;top:510px';
  const endEls = [
    el('tr-big', `<span class="w">${w1}</span><br>${w2 ?? ''}`),
    el('tr-cap', 'That is the arena view'),
    el('tr-cap small', `The game's own camera and interface · nothing sped up`),
  ];
  endEls[0]!.style.cssText += ';left:50%;top:110px;font-size:120px';
  endEls[1]!.style.cssText += ';left:50%;top:430px';
  endEls[2]!.style.cssText += ';left:50%;top:535px';
  const blackEl = el('tr-black');
  const slam = (d: HTMLElement, t: number, rest: string): void => {
    show(d, t >= 0);
    if (t < 0) return;
    d.style.transform = `translateX(-50%) scale(${(1 + 1.6 * (1 - outBack((t + 1) / 6))).toFixed(3)}) ${rest}`;
    d.style.opacity = String(clamp((t + 1) / 2));
  };
  /** Only the newest label carries its description, so a burst of abilities does not fill the corner. */
  const noteHtml = (n: PlanNote, full: boolean): string => `${n.key ? `<b>${n.key}</b>` : ''}${n.text}${n.sub && full ? `<small>${n.sub}</small>` : ''}`;

  const drawLabels = (shot: Shot, F: number): void => {
    const f = F - shot.from, left = shot.to - 1 - F;
    const tick = shot.tick0 + f * 2;
    const card = shot.kind === 'title' || shot.kind === 'end';
    show(dimEl, card);
    dimEl.style.opacity = shot.kind === 'end' ? String(0.8 * clamp((f + 1) / 8)) : '0.8';
    titleEls.forEach((d, i) => (shot.kind === 'title' ? slam(d, f - i * 10, ['rotate(-4deg) skewX(-6deg)', 'rotate(-3deg) skewX(-8deg)', 'rotate(-1deg) skewX(-6deg)'][i]!) : show(d, false)));
    endEls.forEach((d, i) => (shot.kind === 'end' ? slam(d, f - 6 - i * 10, ['rotate(-4deg) skewX(-6deg)', 'rotate(-2deg) skewX(-8deg)', 'rotate(-1deg) skewX(-6deg)'][i]!) : show(d, false)));
    show(third, !card);
    show(tagEl, !card);
    if (!card) {
      const team = tape.players[0]![shot.follow]!.team;
      capEl.className = `mt-cap ${shot.kind === 'slow' ? 'slow' : team === 0 ? 'a' : 'b'}`;
      capEl.textContent = shot.caption;
      show(subEl, !!shot.sub);
      subEl.textContent = shot.sub;
      // The lower third slides in from the left on a cut, and out before the next.
      const slide = -520 * (1 - outBack((f + 1) / 8)) - (left < 4 ? 600 * ((4 - left) / 4) ** 2 : 0);
      third.style.transform = `translateX(${slide.toFixed(1)}px)`;
      const live = shot.notes.filter((n) => tick >= n.tick && tick < n.tick + NOTE_TICKS).slice(-3);
      noteEls.forEach((d, i) => {
        const n = live[i];
        show(d, !!n);
        if (!n) return;
        const html = noteHtml(n, i === live.length - 1);
        if (d.dataset.html !== html) {
          d.dataset.html = html;
          d.innerHTML = html;
        }
        d.className = `mt-note${n.key === 'Q' ? ' ult' : ''}`;
        const t = (tick - n.tick) / 2;
        d.style.transform = `scale(${(1 + 0.9 * (1 - outBack((t + 1) / 6))).toFixed(3)}) rotate(-1.5deg) skewX(-5deg)`;
        d.style.opacity = String(clamp((n.tick + NOTE_TICKS - tick) / 16));
      });
    }
    const black = F >= total - 24 ? clamp((F - (total - 24)) / 18) : F < 6 ? 1 - (F + 1) / 7 : 0;
    show(blackEl, black > 0);
    blackEl.style.opacity = black.toFixed(3);
  };

  effects.prewarm(now);
  renderer.compile(scene, camera);

  const api = {
    ready: false,
    total,
    fps: FPS,
    seed,
    shots: shots.map((s) => ({ name: s.name, kind: s.kind, from: s.from, to: s.to, hero: env.heroes[tape.players[0]![s.follow]!.hero]!.id, caption: s.caption, sub: s.sub, notes: s.notes.map((n) => ({ at: (n.tick - s.tick0) / 60, text: n.text })) })),
    shown: plan.shown,
    missing: plan.missing,
    /** Draw frame `i` of the film. */
    frame(i: number): string {
      const F = Math.max(0, Math.min(total - 1, Math.floor(i)));
      const shot = seek(F);
      drawLabels(shot, F);
      // The tint has already been faded as the tape played.
      post.render(0);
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
    /** What the page looks like to a test: is the followed hero on screen? */
    probe(): { hero: { x: number; y: number }; shown: boolean; bars: number[] } {
      const p = arenaView.body.group.position;
      const s = screenOf(camera, { x: p.x, y: p.y + 1, z: p.z }, W, H, { x: 0, y: 0, z: 0 });
      return { hero: { x: s.x, y: s.y }, shown: arenaView.body.shown, bars: arenaView.bars.shown };
    },
  };
  (window as unknown as { __montage: typeof api }).__montage = api;
  const waitArt = (): void => {
    const imgs = [...ui.querySelectorAll('img')];
    if (artPending() > 0 || imgs.some((im) => !im.hidden && !im.complete)) {
      realTimeout(waitArt, 50);
      return;
    }
    void document.fonts.ready.then(() => {
      api.frame(0);
      api.ready = true;
    });
  };
  waitArt();
  return true;
};
