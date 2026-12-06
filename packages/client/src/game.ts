import * as THREE from 'three';
import {
  Cmd, HEROES, SLOT_PRIMARY, TUNING, abilityOf, createBot, createEnv, inSpawnRoom, mapById, mapForMode, runDeterminismScript, testArena,
  type GameEvent, type Intent, type MapDef, type ModeId, type PlayerState, type SimEnv, type SnapshotMsg, type Vec3,
} from '@game/shared';
import { Cues } from './audio/cues';
import { ArenaView } from './arenaView';
import { CharacterView } from './characters/character';
import { AudioEngine } from './audio/engine';
import { ultCue } from './audio/sounds';
import type { Params } from './app/params';
import { botInput, hunterInput, kitInput, wanderInput } from './core/autoInput';
import { resolveServerUrl } from './core/config';
import { Connection, type SocketHandlers, type SocketLike } from './core/connection';
import { NetClient, type RawInput } from './core/netClient';
import { Input } from './input/input';
import { buildArena, disposeArena } from './render/arena';
import { Post, type Quality } from './render/post';
import { TOON } from './render/toon';
import { ViewModel } from './render/viewModel';
import { EntityViews } from './render/entities';
import { ObjectiveView } from './render/objective';
import { RemotePlayers } from './render/remotePlayers';
import { Tracers } from './render/tracers';
import { wireUiSounds } from './ui/dom';
import { Hud } from './ui/hud';
import { Landing, NetErrorPanel, explainClose, explainReject, type LandingChoice } from './ui/landing';
import { MatchUi } from './ui/matchUi';
import { PadNav } from './ui/padNav';
import { DEFAULT_SETTINGS, NAME_KEY, SettingsPanel, browserStore, loadSettings, type Settings } from './ui/settings';
import { Effects } from './vfx/effects';
import { present, presented, type PresentCtx, type PrimitiveUse } from './vfx/hooks';
import { NetOverlay } from './ui/netOverlay';

/** Radians per pixel of mouse movement at a sensitivity setting of 1. */
const BASE_SENSITIVITY = 0.0022;
const BOT_LEVELS: Record<string, number> = { easy: 0, medium: 1, hard: 2, '0': 0, '1': 1, '2': 2 };

const openWebSocket = (url: string) => (h: SocketHandlers): SocketLike => {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => h.onOpen();
  ws.onmessage = (e) => h.onMessage(new Uint8Array(e.data as ArrayBuffer));
  ws.onclose = () => h.onClose();
  return { send: (data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data as Uint8Array<ArrayBuffer>);
    },
    close: () => ws.close() };
};

/** The running game: owns the renderer, the network client and the frame loop. */
export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(80, 1, 0.05, 400);
  readonly input: Input;
  readonly conn: Connection;
  readonly net: NetClient;
  env: SimEnv;
  private arena: THREE.Group;
  private objective: ObjectiveView;
  readonly matchUi: MatchUi;
  private lastAutoCmd = 0;
  private sentSetup = false;
  readonly overlay: NetOverlay;
  private readonly remotes: RemotePlayers;
  private readonly viewModel = new ViewModel();
  /** The angled top-down view, when the page runs in it (`?view=arena`); null in first person. */
  readonly arenaView: ArenaView | null = null;
  readonly post: Post;
  readonly audio: AudioEngine;
  readonly quality: Quality;
  private lastFrameAt = 0;
  private stepDist = 0;
  private wasGrounded = true;
  private lastPos = new THREE.Vector3();
  private readonly tracers = new Tracers();
  readonly effects = new Effects();
  readonly cues = new Cues();
  private readonly entityViews: EntityViews;
  readonly hud: Hud;
  /** Last shot counter seen for each remote player, to show their shots. */
  private readonly remoteShots = new Map<number, number>();
  private readonly statusEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  readonly settings: SettingsPanel;
  private readonly landing: Landing | null = null;
  private readonly netError: NetErrorPanel;
  private leaving = false;
  private hadPanel = true;
  private escOpenedAt = -1e9;
  private panelOpen = true;
  private readonly padNav: PadNav;
  private readonly padNote: HTMLDivElement;
  private padNoteUntil = 0;
  private auto: ((tick: number) => RawInput) | null;
  frames = 0;
  private sparseDraw = false;
  drawCalls = 0;
  triangles = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsAt = 0;

  constructor(
    canvas: HTMLCanvasElement,
    ui: HTMLElement,
    readonly params: Params,
  ) {
    // Automated browsers get the cheapest tier unless the address asks for one, so tests stay fast.
    const store = browserStore();
    const saved = loadSettings(store, DEFAULT_SETTINGS);
    this.quality = new URLSearchParams(location.search).has('quality') ? params.quality : navigator.webdriver ? 'low' : saved.quality || 'medium';
    this.sparseDraw = navigator.webdriver && this.quality === 'low';
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality === 'low' && !navigator.webdriver, powerPreference: 'high-performance' });
    this.scene.background = new THREE.Color(0x73c7ea);
    this.scene.fog = new THREE.Fog(0x9fd6ee, 70, 260);
    this.camera.rotation.order = 'YXZ';
    this.post = new Post(this.renderer, this.scene, this.camera, this.quality);
    // Count draw calls over the whole frame, not just the last pass.
    this.renderer.info.autoReset = false;
    this.audio = new AudioEngine(this.cues);
    const unlock = (): void => {
      this.audio.unlock();
      this.audio.prewarm();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    // Start with the map the requested mode is played on; the Welcome message has the final say.
    const map = mapForMode((params.mode || 'control') as ModeId);
    this.env = createEnv(map);
    const arenaMode = params.view === 'arena';
    this.arena = buildArena(map, { arenaView: arenaMode });
    this.objective = new ObjectiveView(map);
    this.entityViews = new EntityViews(this.env.heroes);
    this.remotes = new RemotePlayers(this.env.heroes);
    // In the arena view the bars over characters are drawn by the interface, for everyone alike.
    this.remotes.showBars = !arenaMode;
    this.remotes.ghosts = arenaMode;
    this.scene.add(this.viewModel.group);
    this.scene.add(this.arena, this.objective.group, this.remotes.group, this.tracers.object, this.effects.group, this.entityViews.group);

    // Compile every shader now, before the connection opens: a stall mid-match costs a prediction snap.
    this.effects.prewarm(performance.now());
    const warm = this.env.heroes.slice(0, 1).map((h) => new CharacterView(h, 0));
    for (const w of warm) this.scene.add(w.group);
    this.renderer.compile(this.scene, this.camera);
    for (const w of warm) {
      this.scene.remove(w.group);
      w.dispose();
    }

    this.input = new Input(canvas);
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'status-pill';
    this.statusEl.dataset.testid = 'net-status';
    this.statusEl.textContent = 'connecting';
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'click-hint';
    this.hintEl.dataset.testid = 'click-hint';
    this.hintEl.textContent = 'CLICK TO PLAY';
    this.padNote = document.createElement('div');
    this.padNote.className = 'pad-note caption';
    this.padNote.dataset.testid = 'pad-note';
    this.padNote.hidden = true;
    ui.append(this.statusEl, this.hintEl, this.padNote);
    ui.dataset.device = 'kbm';
    ui.dataset.view = params.view;
    this.padNav = new PadNav(ui);
    this.hud = new Hud(ui);
    this.hud.screenRelative = arenaMode;
    if (arenaMode) {
      this.arenaView = new ArenaView({ scene: this.scene, camera: this.camera, renderer: this.renderer, canvas, ui, input: this.input, env: () => this.env, nameOf: (id) => this.matchUi.nameOf(id) });
    }
    wireUiSounds(ui, (cue) => this.cues.play(cue, null, true));

    const url = resolveServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined, location.host, location.protocol);
    // The landing screen has nowhere to connect to yet: it joins by loading the page with its choice in the address.
    const noSocket = (): SocketLike => ({ send: () => undefined, close: () => undefined });
    this.conn = new Connection(params.landing ? noSocket : openWebSocket(url), () => performance.now(), (Math.random() * 1e9) | 0);
    this.conn.lag.rttMs = params.lag;
    this.conn.lag.jitterMs = params.jitter;
    this.conn.lag.loss = params.loss / 100;

    const seed = (Math.random() * 1e9) | 0;
    if (params.autoplay === 'duel') {
      const hunt = hunterInput(seed);
      this.auto = (tick) => hunt(tick, this.net.predicted, this.net.remotePlayers(performance.now()));
    } else if (params.autoplay === 'kit') {
      const kit = kitInput();
      this.auto = (tick) => kit(tick, this.net.predicted);
    } else if (params.autoplay === 'wander') {
      const wander = wanderInput(seed);
      this.auto = (tick) => wander(tick, this.net.predicted?.pos ?? null);
    } else if (params.autoplay === 'bot') {
      this.auto = this.makeBot(seed);
    } else {
      this.auto = null;
    }
    this.net = new NetClient({
      env: this.env,
      name: params.name || this.savedName(store) || 'Player',
      room: params.room,
      hero: params.hero,
      mode: params.mode,
      send: (data) => this.conn.send(data),
      sampleInput: (tick) => (this.auto ? this.auto(tick) : this.arenaView ? this.arenaView.sample(this.input.sample(), this.net.predicted) : this.input.sample()),
    });
    this.net.onIntent = (it, p) => this.presentIntent(it, p, true);
    this.net.onEvent = (e) => this.onGameEvent(e);
    this.net.onSnapshot = (snap) => this.showRemoteShots(snap);
    this.net.onWelcome = (mapId) => {
      const welcomed = mapById(mapId);
      if (welcomed && welcomed.id !== this.env.map.id) this.setMap(welcomed, seed);
    };
    this.matchUi = new MatchUi(ui, {
      heroes: HEROES,
      command: (cmd, arg) => this.net.command(cmd, arg),
      selfId: () => this.net.playerId,
      canSwap: () => this.canSwap(),
      cue: (name) => this.cues.play(name, null, true),
      openSettings: () => this.settings.show(),
    });
    this.net.onRoster = (entries) => this.matchUi.setRoster(entries, this.net.botLevel);
    this.hud.nameOf = (id) => this.matchUi.nameOf(id);
    this.conn.onOpen = () => {
      this.statusEl.textContent = 'connected';
      this.net.start(performance.now());
    };
    this.conn.onMessage = (data) => this.net.receive(data, performance.now());
    this.conn.onClose = () => {
      this.statusEl.textContent = 'disconnected';
      // A page on its way out closes its socket too; that is not news.
      if (!this.leaving && this.net.state !== 'rejected') this.netError.show(explainClose(this.net.state === 'joined'));
    };
    window.addEventListener('pagehide', () => (this.leaving = true));
    window.addEventListener('beforeunload', () => (this.leaving = true));

    // Settings apply as they change; quality needs a new renderer, so it reloads the page.
    this.settings = new SettingsPanel(ui, {
      store,
      initial: saved,
      activeQuality: this.quality,
      view: params.view,
      apply: (s) => this.applySettings(s),
      reloadWithQuality: (q) => this.navigate({ quality: q }),
    });
    this.applySettings(saved);
    this.netError = new NetErrorPanel(ui, () => this.navigate({}), () => this.navigate(null));
    if (params.landing) {
      this.statusEl.hidden = true;
      this.landing = new Landing(ui, {
        initialName: params.name || this.savedName(store),
        view: params.view,
        choose: (c) => this.leaveLanding(c, store),
        openSettings: () => this.settings.show(),
      });
    }
    // Controller: hints follow the device used last, and its menu buttons steer whatever panel is open.
    this.input.onDevice = (device) => {
      ui.dataset.device = device;
      this.matchUi.setDevice(device);
      this.landing?.setDevice(device);
      if (device === 'kbm') this.padNav.clear();
    };
    this.input.onPadConnection = (name) => {
      this.settings.setPad(name);
      this.padNote.textContent = name ? 'Controller connected' : 'Controller disconnected';
      this.padNote.hidden = false;
      this.padNoteUntil = performance.now() + 4000;
    };
    this.input.onPad = (action) => {
      if (this.input.device !== 'gamepad') return;
      if (action === 'hero') {
        // D-pad up opens the hero panel where a swap is allowed, and closes it again.
        if (this.matchUi.swapOpen) this.matchUi.closeSwap();
        else if (!this.panelOpen) this.matchUi.swapOpen = this.canSwap();
      } else if (this.panelOpen) {
        // B closes the hero panel when it was opened mid-match; otherwise the open screen decides.
        if (!this.padNav.handle(action) && action === 'back' && this.matchUi.closeSwap()) this.cues.play('ui.back', null, true);
      } else if (action === 'back' || action === 'start') {
        this.settings.show();
      }
    };

    // The browser takes Esc itself to free the mouse, so freeing the mouse is also how settings open in play.
    document.addEventListener('pointerlockchange', () => {
      if (!this.input.locked && !this.input.released && this.net.state === 'joined' && !this.matchUi.wantsPointer && !this.settings.open) {
        this.settings.show();
        this.escOpenedAt = performance.now();
      }
    });
    // Delayed messages are delivered on a fast timer so simulated lag is accurate between frames.
    setInterval(() => this.conn.pump(), 4);

    this.overlay = new NetOverlay(ui, this.conn.lag);
    if (params.debug) this.overlay.toggle();
    this.input.onKey = (code) => {
      if (code === 'F3') this.overlay.toggle();
      // One press of Esc can arrive twice: as the browser freeing the mouse and as a key. It opens settings once.
      if (code === 'Escape' && !this.netError.open && performance.now() - this.escOpenedAt > 400) {
        if (this.settings.open) this.cues.play('ui.back', null, true);
        this.settings.toggle();
      }
      if (code === 'KeyH') this.matchUi.swapOpen = !this.matchUi.swapOpen && this.canSwap();
    };

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.exposeDebugApi(canvas);
    requestAnimationFrame((t) => this.frame(t));
  }

  private savedName(store: Pick<Storage, 'getItem'> | null): string {
    try {
      return (store?.getItem(NAME_KEY) ?? '').slice(0, 16);
    } catch {
      return '';
    }
  }

  private applySettings(s: Settings): void {
    this.input.sensitivity = BASE_SENSITIVITY * s.sensitivity;
    // The arena camera has its own fixed lens.
    if (!this.arenaView) {
      this.camera.fov = s.fov;
      this.camera.updateProjectionMatrix();
    }
    this.audio.setVolume(s.volume);
    this.input.padSensitivity = s.padSensitivity;
    this.input.padInvertY = s.invertY;
    this.effects.wordsEnabled = s.words;
  }

  /**
   * Load the page again with changes to its address. `null` goes back to the title screen;
   * otherwise the given keys are set (or removed when empty) on top of the current address.
   */
  private navigate(changes: Record<string, string> | null): void {
    const q = new URLSearchParams(location.search);
    if (changes === null) {
      for (const k of [...q.keys()]) if (k !== 'quality' && k !== 'debug') q.delete(k);
    } else {
      for (const [k, v] of Object.entries(changes)) {
        if (v) q.set(k, v);
        else q.delete(k);
      }
    }
    this.leaving = true;
    const search = q.toString();
    location.assign(`${location.pathname}${search ? `?${search}` : ''}`);
  }

  private leaveLanding(c: LandingChoice, store: Pick<Storage, 'setItem'> | null): void {
    try {
      if (c.name) store?.setItem(NAME_KEY, c.name);
    } catch {
      // The name still travels in the address.
    }
    this.navigate(c.kind === 'join' ? { name: c.name, room: c.room } : c.kind === 'range' ? { name: c.name, range: '1' } : { name: c.name, play: '1' });
  }

  private makeBot(seed: number): (tick: number) => RawInput {
    const play = botInput(createBot(1, seed), this.env);
    return () => play(this.net.predicted, this.net.remotePlayers(performance.now()), this.net.match);
  }

  /** Rebuild everything that depends on the map. */
  private setMap(map: MapDef, seed: number): void {
    this.scene.remove(this.arena, this.objective.group);
    disposeArena(this.arena);
    this.env = createEnv(map);
    this.remotes.setHeroes(this.env.heroes);
    this.entityViews.setHeroes(this.env.heroes);
    this.arena = buildArena(map, { arenaView: !!this.arenaView });
    this.objective = new ObjectiveView(map);
    this.scene.add(this.arena, this.objective.group);
    this.net.setEnv(this.env);
    if (this.params.autoplay === 'bot') this.auto = this.makeBot(seed);
  }

  /** The hero can be changed while dead or in the spawn room, once heroes are in play. */
  private canSwap(): boolean {
    const self = this.net.predicted;
    const m = this.net.match;
    if (!self || !m || m.phase === 'lobby' || m.phase === 'heroSelect' || m.phase === 'results') return false;
    return !self.alive || inSpawnRoom(this.env, self);
  }

  /** One-off requests from the page address, and the clicks an autoplay page makes for itself. */
  private autoCommands(now: number): void {
    const m = this.net.match;
    const me = this.net.roster.find((e) => e.id === this.net.playerId);
    if (!m || !me || this.net.state !== 'joined') return;
    if (!this.sentSetup && m.phase === 'lobby') {
      this.sentSetup = true;
      if (this.params.team !== null && this.params.team !== me.team) this.net.command(Cmd.Team, this.params.team);
      const level = BOT_LEVELS[this.params.bots];
      if (level !== undefined) this.net.command(Cmd.BotLevel, level);
      if (this.params.short) this.net.command(Cmd.Short, 1);
    }
    if (this.params.autoplay === '' || now - this.lastAutoCmd < 500) return;
    this.lastAutoCmd = now;
    if (m.phase === 'lobby' && this.sentSetup) this.net.command(Cmd.Start);
    else if (m.phase === 'heroSelect' && !me.ready) this.net.command(Cmd.Ready, 1);
  }

  private resize(): void {
    this.post.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.arenaView?.resize(window.innerWidth, window.innerHeight);
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    // Whether the game has the controls is settled before input is read, so that a key pressed in the
    // instant after a panel closes is not thrown away.
    this.input.enabled = !(this.matchUi.wantsPointer || this.settings.open || this.netError.open || !!this.landing);
    this.input.pollGamepad(now);
    if (!this.padNote.hidden && now > this.padNoteUntil) this.padNote.hidden = true;
    this.conn.pump();
    // The arena view turns the cursor into an aim before the simulation samples input for this frame.
    if (this.arenaView && !this.auto) this.arenaView.aim(this.net.predicted, this.net.remotePlayers(now));
    this.net.update(now);

    const match = this.net.match;
    const benched = !!match && (match.phase === 'lobby' || match.phase === 'heroSelect');
    this.autoCommands(now);
    const others = this.net.remotePlayers(now);
    // `?at=` (review screenshots, arena view) stands the hero somewhere it is not.
    const pos = benched ? null : this.arenaView && this.params.at && this.net.predicted ? { ...this.params.at } : this.net.localRenderPos(now);
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastFrameAt) / 1000));
    this.lastFrameAt = now;
    const self = benched ? null : this.net.predicted;
    if (this.arenaView) {
      const facing = this.auto ? { yaw: self?.yaw ?? 0, pitch: self?.pitch ?? 0 } : { yaw: this.input.yaw, pitch: this.input.pitch };
      this.arenaView.update(now, dt, self, pos, facing, others, !!this.auto, this.input.wantsMouse);
    }
    if (pos && this.arenaView) {
      // The camera was placed by the arena view.
    } else if (pos) {
      this.camera.position.set(pos.x, pos.y + TUNING.eyeHeight, pos.z);
      // Look direction follows the mouse every frame, not only on simulation ticks.
      const yaw = this.auto ? (this.net.predicted?.yaw ?? 0) : this.input.yaw;
      const pitch = this.auto ? (this.net.predicted?.pitch ?? 0) : this.input.pitch;
      this.camera.rotation.set(pitch, yaw, 0);
    } else {
      // Nobody to be yet: a slow look over the arena.
      const c = this.env.map.point.center;
      const a = now / 9000;
      this.camera.position.set(c.x + Math.sin(a) * 30, 22, c.z + Math.cos(a) * 30);
      this.camera.lookAt(c.x, c.y, c.z);
    }
    TOON.time.value = now / 1000;
    this.remotes.localTeam = self?.team ?? -1;
    this.remotes.update(others, dt);
    this.tracers.update(now, this.camera);
    this.effects.update(now, this.camera, dt);
    this.entityViews.update(this.net.entities(now), now);
    this.updateOwnBody(self, pos, dt);
    // In the arena view the ears are the hero's, not the camera's up in the air.
    if (this.arenaView && pos) this.audio.setListener(new THREE.Vector3(pos.x, pos.y + TUNING.eyeHeight, pos.z), 0);
    else this.audio.setListener(this.camera.position, this.camera.rotation.y);
    this.hud.panelOpen = this.matchUi.wantsPointer || this.settings.open;
    this.hud.update(self, self ? this.env.heroes[self.hero]! : null, now);
    this.objective.update(match, now);
    this.matchUi.boardHeld = this.input.isDown('Tab') || this.input.padBoard;
    this.matchUi.update(match, self, this.net.roomCode, now);
    // Panels need the mouse; the game takes it back when they close.
    const panel = this.matchUi.wantsPointer || this.settings.open || this.netError.open || !!this.landing;
    if (panel) this.input.releaseLock();
    this.input.enabled = !panel;
    this.input.wantsMouse = !panel && !this.auto && this.net.state === 'joined' && !benched;
    // A panel that closes hands the mouse back; if the browser wants a fresh click for that, the hint asks for one.
    if (!this.arenaView && this.hadPanel && this.input.wantsMouse && !this.input.locked && this.input.device === 'kbm') this.input.requestLock();
    this.hadPanel = panel;
    this.panelOpen = panel;
    this.hintEl.hidden = !!this.arenaView || this.input.locked || this.input.device === 'gamepad' || this.params.autoplay !== '' || panel || this.net.state !== 'joined';
    if (this.net.state === 'joined' && this.net.roomCode) {
      const status = `room ${this.net.roomCode}`;
      if (this.statusEl.textContent !== status) {
        this.statusEl.textContent = status;
        // A room opened from the title screen puts its code in the address, so a reload (or a shared link) comes back to it.
        const q = new URLSearchParams(location.search);
        if (q.get('play') && !q.get('room')) {
          q.delete('play');
          q.set('room', this.net.roomCode);
          history.replaceState(null, '', `${location.pathname}?${q.toString()}`);
        }
      }
    }
    if (this.net.state === 'rejected') {
      this.statusEl.textContent = `rejected: ${this.net.rejectReason}`;
      this.netError.show(explainReject(this.net.rejectReason, this.params.room));
    }

    // A browser driven by automation draws in software, which starves everything else of processor time:
    // there, at low quality, only every third frame is drawn. Simulation, HUD and counters run every frame.
    if (!this.sparseDraw || this.frames % 3 === 0) {
      this.renderer.info.reset();
      this.post.render(dt);
      this.drawCalls = this.renderer.info.render.calls;
      this.triangles = this.renderer.info.render.triangles;
    }
    this.frames++;
    this.fpsFrames++;
    if (now - this.fpsAt >= 500) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsAt);
      this.fpsFrames = 0;
      this.fpsAt = now;
    }
    this.overlay.update(this.net, now, this.fps);
  }

  /** The local player's arms and weapon, footsteps, and the speed lines of a dash. */
  private updateOwnBody(self: PlayerState | null, pos: Vec3 | null, dt: number): void {
    const hero = self && pos ? (this.env.heroes[self.hero] ?? null) : null;
    // The arena view draws the whole hero instead (`ArenaView.body`).
    this.viewModel.set(this.arenaView ? null : hero, self?.team ?? 0);
    if (!self || !pos) {
      this.post.speed = 0;
      return;
    }
    const speed = Math.hypot(self.vel.x, self.vel.z);
    if (!this.arenaView) this.viewModel.update(this.camera, { speed, grounded: self.grounded, alive: self.alive, reloading: self.reloadTicks > 0, dashing: self.dashTicks > 0, stunned: self.statuses.some((x) => x.type === 'stun'), ultActive: self.ultActiveTicks > 0, yaw: this.camera.rotation.y, pitch: this.camera.rotation.x }, dt);
    this.post.speed += ((self.dashTicks > 0 ? 1 : 0) - this.post.speed) * Math.min(1, dt * 12);
    if (self.alive && self.grounded) {
      this.stepDist += Math.min(1, Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z));
      if (this.stepDist > 2.1) {
        this.stepDist = 0;
        this.cues.play('footstep', null, true);
      }
      if (!this.wasGrounded) this.cues.play('land.soft', null, true, 'land');
    } else if (self.alive && this.wasGrounded && self.vel.y > 2) {
      this.cues.play('jump', null, true);
    }
    this.wasGrounded = self.grounded;
    this.lastPos.set(pos.x, pos.y, pos.z);
  }

  /** The character on screen for a player. For the local player: the first-person arms, or the whole hero in the arena view. */
  private bodyOf(id: number): { fire(s?: number): void; cast(slot: number): void; flinch(s?: number): void; muzzle(out: THREE.Vector3, ahead?: number): THREE.Vector3; dying: number } | null {
    if (id !== this.net.playerId) return this.remotes.get(id) ?? null;
    return this.arenaView ? this.arenaView.body.character : this.viewModel.character;
  }

  private presentCtx(now: number): PresentCtx {
    return { env: this.env, effects: this.effects, tracers: this.tracers, cues: this.cues, now };
  }

  /** Show what a player's step did: a shot, an ability, or a landing. */
  private presentIntent(it: Pick<Intent, 'kind' | 'slot' | 'seq'>, p: { id: number; hero: number; team: number; pos: Vec3; yaw: number; pitch: number }, own: boolean): void {
    const hero = this.env.heroes[p.hero];
    if (!hero) return;
    const ctx = this.presentCtx(performance.now());
    // Seen from the eye, the player's own effects are drawn small and start a little way out.
    const near = own && !this.arenaView;
    const base: Omit<PrimitiveUse, 'prim'> = { hero, slot: it.slot, playerId: p.id, team: p.team, pos: p.pos, yaw: p.yaw, pitch: p.pitch, shotSeq: it.seq, own, near };
    const body = this.bodyOf(p.id);
    if (body && body.dying === 0) {
      const m = body.muzzle(new THREE.Vector3(), near ? 0.2 : 0.6);
      base.muzzle = { x: m.x, y: m.y, z: m.z };
    }
    if (it.kind === 'primary') {
      present(ctx, { ...base, prim: hero.primary.primitive });
      body?.fire(hero.primary.mode === 'auto' ? 0.5 : 1);
    } else if (it.kind === 'ability') {
      const ability = abilityOf(hero, it.slot);
      for (const prim of ability.primitives) present(ctx, { ...base, prim });
      body?.cast(it.slot);
      if (it.slot === 2) {
        // An ultimate announces itself: a pillar of light, its name in letters, and a call everyone hears.
        const mine = this.net.predicted?.team ?? -1;
        const color = p.team === 0 ? 0x5ce1ff : 0xff9a3c;
        this.effects.pillar(p.pos, color, 1.6, 9, ctx.now, 900);
        this.effects.ring(p.pos, color, 5, ctx.now, 700);
        if (!own) this.effects.word({ x: p.pos.x, y: p.pos.y + 2.8, z: p.pos.z }, `${ability.name.toUpperCase()}!`, color, 1.1, ctx.now, 1300);
        this.cues.play(`ability.${hero.id}.${it.slot}`, p.pos, own, ultCue(hero.id, p.team !== mine && !own));
      } else {
        this.cues.play(`ability.${hero.id}.${it.slot}`, p.pos, own);
      }
    } else {
      this.effects.ring(p.pos, 0xffffff, 2.5, ctx.now);
      this.effects.sparks(p.pos, 0xf4ebd6, 10, 5, ctx.now);
      this.effects.word({ x: p.pos.x, y: p.pos.y + 1.6, z: p.pos.z }, 'THOOM!', 0xffc83d, 1.2, ctx.now);
      this.cues.play('land', p.pos, own);
    }
  }

  private onGameEvent(e: GameEvent): void {
    const now = performance.now();
    const viewOf = (id: number) => this.net.latest?.players.find((v) => v.id === id);
    this.matchUi.onEvent(e, now);
    this.hud.onEvent(e, this.net.playerId, now, {
      abilityName: (hero, slot) => abilityOf(this.env.heroes[hero]!, slot).name,
      heroOf: (id) => viewOf(id)?.hero ?? 0,
      posOf: (id) => viewOf(id)?.pos,
      teamOf: (id) => this.matchUi.teamOf(id),
    });
    this.arenaView?.onEvent(e, this.net.playerId, now, (id) => (id === this.net.playerId ? this.net.predicted?.pos : viewOf(id)?.pos));
    switch (e.kind) {
      case 'cast':
      case 'land': {
        // Our own casts were already shown from prediction.
        if (e.player === this.net.playerId) break;
        const v = viewOf(e.player);
        if (v) this.presentIntent({ kind: e.kind === 'cast' ? 'ability' : 'land', slot: e.slot, seq: v.shotSeq }, v, false);
        break;
      }
      case 'explode':
        this.effects.burst(e.pos, e.team === 0 ? 0x5ce1ff : 0xff9a3c, 1.6, now, 320);
        this.effects.star(e.pos, 0xffc83d, 1.5, now, 240);
        this.effects.sparks(e.pos, e.team === 0 ? 0x5ce1ff : 0xff9a3c, 10, 6, now);
        this.effects.word({ x: e.pos.x, y: e.pos.y + 0.9, z: e.pos.z }, 'BOOM!', 0xffc83d, 1.25, now);
        this.cues.play('explode', e.pos);
        break;
      case 'hit': {
        const mine = e.attacker === this.net.playerId;
        if (mine) this.cues.play(e.killed ? 'hit.kill' : e.crit ? 'hit.crit' : 'hit');
        if (e.victim === this.net.playerId) {
          this.cues.play('hurt');
          this.post.tint(0xff2a2a, Math.min(0.55, 0.15 + e.amount / 120));
          this.arenaView?.body.character?.flinch(Math.min(1, e.amount / 40));
        } else {
          this.remotes.get(e.victim)?.flinch(Math.min(1, e.amount / 40));
        }
        // The event's position is where the damage came from; the stars belong on whoever was hit.
        const hit = viewOf(e.victim)?.pos;
        const at = hit ? { x: hit.x, y: hit.y + 1.1, z: hit.z } : { x: e.pos.x, y: e.pos.y + 0.2, z: e.pos.z };
        if (e.killed) {
          this.effects.star(at, 0xffffff, 1.1, now, 260);
          this.effects.sparks(at, 0xffc83d, 12, 6, now, 500);
          this.effects.word({ x: at.x, y: at.y + 0.8, z: at.z }, 'KO!', 0xff3d6e, 1.3, now, 900);
        } else if (e.crit) {
          this.effects.star(at, 0xffe14d, 0.5, now, 160);
          if (mine) this.effects.word({ x: at.x, y: at.y + 0.5, z: at.z }, 'CRACK!', 0xffe14d, 0.6, now, 480);
        } else if (mine || e.amount >= 20) {
          this.effects.star(at, 0xfff2b0, 0.28, now, 110);
        }
        break;
      }
      case 'heal':
        if (e.target === this.net.playerId && e.amount >= 1) this.post.tint(0x4dffb0, 0.16);
        break;
      case 'respawn': {
        const v = viewOf(e.player);
        const at = e.player === this.net.playerId ? this.net.predicted?.pos : v?.pos;
        if (at) this.effects.pillar(at, (e.player === this.net.playerId ? this.net.predicted?.team : v?.team) === 0 ? 0x5ce1ff : 0xff9a3c, 0.9, 5, now, 700);
        this.cues.play('respawn', at ?? null, e.player === this.net.playerId);
        break;
      }
      case 'pickup': {
        const at = this.env.map.healthPacks[e.pack];
        if (at) {
          this.effects.ring(at, 0x7fe3c0, 1.6, now);
          this.effects.sparks({ x: at.x, y: at.y + 0.9, z: at.z }, 0x7fe3c0, 8, 3, now);
        }
        this.cues.play('pickup', at ?? null, e.player === this.net.playerId);
        break;
      }
      case 'barrierHit':
        this.effects.star(e.pos, 0xffffff, e.broke ? 1.6 : 0.3, now, e.broke ? 320 : 110);
        if (e.broke) {
          this.effects.sparks(e.pos, 0xffffff, 14, 6, now, 500);
          this.effects.word({ x: e.pos.x, y: e.pos.y + 1, z: e.pos.z }, 'CRASH!', 0x5ce1ff, 1.2, now);
          this.cues.play('shield.block', e.pos);
        }
        break;
      default:
        break;
    }
  }

  private showRemoteShots(snap: SnapshotMsg): void {
    for (const v of snap.players) {
      if (v.id === this.net.playerId) continue;
      const last = this.remoteShots.get(v.id);
      this.remoteShots.set(v.id, v.shotSeq);
      if (last === undefined || last === v.shotSeq || !v.alive) continue;
      this.presentIntent({ kind: 'primary', slot: SLOT_PRIMARY, seq: v.shotSeq }, v, false);
    }
  }

  /** Read-only state for browser tests and debugging. */
  private exposeDebugApi(canvas: HTMLCanvasElement): void {
    const game = this; // eslint-disable-line @typescript-eslint/no-this-alias
    (window as any).__game = {
      get frames() { return game.frames; },
      get status() { return game.statusEl.textContent; },
      get state() { return game.net.state; },
      get room() { return game.net.roomCode; },
      get playerId() { return game.net.playerId; },
      get self() { const p: PlayerState | null = game.net.predicted; return p ? { alive: p.alive, health: p.health, ammo: p.ammo, team: p.team, hero: p.hero, heroId: game.env.heroes[p.hero]?.id, shotSeq: p.shotSeq, cd: [...p.cd], ult: p.ult, inSpawn: inSpawnRoom(game.env, p) } : null; },
      get match() { return game.net.match ? { ...game.net.match } : null; },
      get roster() { return game.net.roster.map((e) => ({ ...e })); },
      get mapId() { return game.env.map.id; },
      get announced() { return [...game.matchUi.announced]; },
      get packsShown() { return game.objective.packsShown; },
      command: (cmd: number, arg = 0) => game.net.command(cmd, arg),
      Cmd,
      get feed() { return [...game.hud.feed]; },
      get counts() { return { ...game.hud.counts, tracers: game.tracers.count, effects: game.effects.count, entities: game.entityViews.count }; },
      get presented() { return { ...presented }; },
      get cues() { return Object.fromEntries(game.cues.played); },
      get entityKinds() { return game.net.entities(performance.now()).map((e) => e.kind); },
      get pos() { return game.net.predicted ? { ...game.net.predicted.pos } : null; },
      get remotes() { return game.net.remotePlayers(performance.now()).map((p) => ({ id: p.id, team: p.team, alive: p.alive, pos: { ...p.pos } })); },
      get metrics() { return { ...game.net.metrics, errors: undefined }; },
      get shownPing() { return game.overlay.shownPing; },
      get drawCalls() { return game.drawCalls; },
      get triangles() { return game.triangles; },
      get quality() { return game.quality; },
      get settings() { return { ...game.settings.value }; },
      get applied() { return { fov: game.camera.fov, volume: game.audio.volume, sensitivity: game.input.sensitivity / BASE_SENSITIVITY, words: game.effects.wordsEnabled, padSensitivity: game.input.padSensitivity, invertY: game.input.padInvertY }; },
      get device() { return game.input.device; },
      get lockRequests() { return game.input.lockRequests; },
      get locked() { return game.input.locked; },
      get look() { return { yaw: game.input.yaw, pitch: game.input.pitch }; },
      get arcs() { return game.hud.arcsShown; },
      get arcsSeen() { return game.hud.arcsSeen; },
      get view() { return game.params.view; },
      get camera() { const c = game.camera; return { x: c.position.x, y: c.position.y, z: c.position.z, pitch: c.rotation.x, yaw: c.rotation.y, fov: c.fov }; },
      /** Arena view: the player's own hero as drawn, where it is aiming, and whether the arena is in the camera's way. */
      get ownBody() { const b = game.arenaView?.body; return b ? { shown: b.shown, x: b.group.position.x, y: b.group.position.y, z: b.group.position.z, yaw: b.character?.group.rotation.y ?? 0 } : null; },
      get aimPoint() { return game.arenaView ? { ...game.arenaView.aimPoint } : null; },
      get aimTarget() { return game.arenaView?.aimTarget ?? -1; },
      get occluding() { return game.arenaView?.occluding ?? false; },
      get bars() { return game.arenaView?.bars.shown ?? []; },
      get damageNumbers() { return game.arenaView?.bars.numbersShown ?? 0; },
      get cursor() { return canvas.style.cursor; },
      screenOf: (p: Vec3) => game.arenaView?.screenOf(p) ?? null,
      /** Drop the connection, as a network failure would. */
      disconnect: () => game.conn.close(),
      /** Where the game server is, for tests that talk to it directly. */
      serverUrl: resolveServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined, location.host, location.protocol),
      lag: game.conn.lag,
      determinism: (seed: number, ticks: number) => runDeterminismScript(testArena, seed, ticks),
    };
  }
}
