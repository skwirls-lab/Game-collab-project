import * as THREE from 'three';
import { TUNING, abilityOf, aimDir, createEnv, runDeterminismScript, shotRays, testArena, type MapDef, type PlayerState, type SimEnv, type SnapshotMsg } from '@game/shared';
import type { Params } from './app/params';
import { hunterInput, wanderInput } from './core/autoInput';
import { resolveServerUrl } from './core/config';
import { Connection, type SocketHandlers, type SocketLike } from './core/connection';
import { NetClient, type RawInput } from './core/netClient';
import { Input } from './input/input';
import { buildArena } from './render/arena';
import { RemotePlayers } from './render/remotePlayers';
import { Tracers } from './render/tracers';
import { Hud } from './ui/hud';
import { NetOverlay } from './ui/netOverlay';

const MAPS: Record<string, MapDef> = { [testArena.id]: testArena };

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
  readonly env: SimEnv;
  readonly overlay: NetOverlay;
  private readonly remotes = new RemotePlayers();
  private readonly tracers = new Tracers();
  readonly hud: Hud;
  /** Last shot counter seen for each remote player, to show their shots. */
  private readonly remoteShots = new Map<number, number>();
  private readonly statusEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly auto: ((tick: number) => RawInput) | null;
  frames = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsAt = 0;

  constructor(
    canvas: HTMLCanvasElement,
    ui: HTMLElement,
    readonly params: Params,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.background = new THREE.Color(0x1b2a4a);
    this.scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x30281c, 1.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(20, 40, 15);
    this.scene.add(sun);
    this.camera.rotation.order = 'YXZ';

    // The map is fixed for now; later the Welcome message chooses it.
    const map = MAPS[testArena.id]!;
    this.env = createEnv(map);
    this.scene.add(buildArena(map), this.remotes.group, this.tracers.object);

    this.input = new Input(canvas);
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'status-pill';
    this.statusEl.dataset.testid = 'net-status';
    this.statusEl.textContent = 'connecting';
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'click-hint';
    this.hintEl.textContent = 'CLICK TO PLAY';
    const crosshair = document.createElement('div');
    crosshair.className = 'crosshair';
    ui.append(this.statusEl, this.hintEl, crosshair);
    this.hud = new Hud(ui);

    const url = resolveServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined, location.host, location.protocol);
    this.conn = new Connection(openWebSocket(url), () => performance.now(), (Math.random() * 1e9) | 0);
    this.conn.lag.rttMs = params.lag;
    this.conn.lag.jitterMs = params.jitter;
    this.conn.lag.loss = params.loss / 100;

    const seed = (Math.random() * 1e9) | 0;
    if (params.autoplay === 'duel') {
      const hunt = hunterInput(seed);
      this.auto = (tick) => hunt(tick, this.net.predicted, this.net.remotePlayers(performance.now()));
    } else if (params.autoplay === 'wander') {
      const wander = wanderInput(seed);
      this.auto = (tick) => wander(tick, this.net.predicted?.pos ?? null);
    } else {
      this.auto = null;
    }
    this.net = new NetClient({
      env: this.env,
      name: params.name || 'Player',
      room: params.room,
      send: (data) => this.conn.send(data),
      sampleInput: (tick) => (this.auto ? this.auto(tick) : this.input.sample()),
    });
    this.net.onIntent = (it, p) => {
      if (it.kind === 'primary') this.showShot(p.id, p.hero, p.pos, p.yaw, p.pitch, it.seq, performance.now(), true);
    };
    this.net.onEvent = (e) => {
      const heroOf = (id: number): number => this.net.latest?.players.find((v) => v.id === id)?.hero ?? 0;
      this.hud.onEvent(e, this.net.playerId, performance.now(), (hero, slot) => abilityOf(this.env.heroes[hero]!, slot).name, heroOf);
    };
    this.net.onSnapshot = (snap) => this.showRemoteShots(snap);
    this.conn.onOpen = () => {
      this.statusEl.textContent = 'connected';
      this.net.start(performance.now());
    };
    this.conn.onMessage = (data) => this.net.receive(data, performance.now());
    this.conn.onClose = () => (this.statusEl.textContent = 'disconnected');
    // Delayed messages are delivered on a fast timer so simulated lag is accurate between frames.
    setInterval(() => this.conn.pump(), 4);

    this.overlay = new NetOverlay(ui, this.conn.lag);
    if (params.debug) this.overlay.toggle();
    this.input.onKey = (code) => {
      if (code === 'F3') this.overlay.toggle();
    };

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.exposeDebugApi();
    requestAnimationFrame((t) => this.frame(t));
  }

  private resize(): void {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    this.conn.pump();
    this.net.update(now);

    const pos = this.net.localRenderPos(now);
    if (pos) {
      this.camera.position.set(pos.x, pos.y + TUNING.eyeHeight, pos.z);
      // Look direction follows the mouse every frame, not only on simulation ticks.
      const yaw = this.auto ? (this.net.predicted?.yaw ?? 0) : this.input.yaw;
      const pitch = this.auto ? (this.net.predicted?.pitch ?? 0) : this.input.pitch;
      this.camera.rotation.set(pitch, yaw, 0);
    } else {
      this.camera.position.set(0, 25, 30);
      this.camera.lookAt(0, 0, 0);
    }
    this.remotes.update(this.net.remotePlayers(now));
    this.tracers.update(now);
    const self = this.net.predicted;
    this.hud.update(self, self ? this.env.heroes[self.hero]! : null, now);
    this.hintEl.hidden = this.input.locked || this.params.autoplay !== '';
    if (this.net.state === 'joined' && this.net.roomCode) this.statusEl.textContent = `room ${this.net.roomCode}`;
    if (this.net.state === 'rejected') this.statusEl.textContent = `rejected: ${this.net.rejectReason}`;

    this.renderer.render(this.scene, this.camera);
    this.frames++;
    this.fpsFrames++;
    if (now - this.fpsAt >= 500) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsAt);
      this.fpsFrames = 0;
      this.fpsAt = now;
    }
    this.overlay.update(this.net, now, this.fps);
  }

  /** Draw the tracers of one shot. `own` shots start low and to the right, where the weapon will be. */
  private showShot(id: number, heroIdx: number, feet: { x: number; y: number; z: number }, yaw: number, pitch: number, seq: number, now: number, own: boolean): void {
    const prim = this.env.heroes[heroIdx]?.primary.primitive;
    if (!prim || prim.kind !== 'hitscan') return;
    const eye = { x: feet.x, y: feet.y + TUNING.eyeHeight, z: feet.z };
    const f = aimDir(yaw, 0);
    const from = own ? { x: eye.x - f.z * 0.25 + f.x * 0.5, y: eye.y - 0.22, z: eye.z + f.x * 0.25 + f.z * 0.5 } : { x: eye.x + f.x * 0.5, y: eye.y - 0.15, z: eye.z + f.z * 0.5 };
    for (const r of shotRays(this.env.col, eye, yaw, pitch, prim, id, seq)) {
      this.tracers.add(from, { x: eye.x + r.dir.x * r.dist, y: eye.y + r.dir.y * r.dist, z: eye.z + r.dir.z * r.dist }, now);
    }
  }

  private showRemoteShots(snap: SnapshotMsg): void {
    const now = performance.now();
    for (const v of snap.players) {
      if (v.id === this.net.playerId) continue;
      const last = this.remoteShots.get(v.id);
      this.remoteShots.set(v.id, v.shotSeq);
      if (last === undefined || last === v.shotSeq || !v.alive) continue;
      this.showShot(v.id, v.hero, v.pos, v.yaw, v.pitch, v.shotSeq, now, false);
    }
  }

  /** Read-only state for browser tests and debugging. */
  private exposeDebugApi(): void {
    const game = this; // eslint-disable-line @typescript-eslint/no-this-alias
    (window as any).__game = {
      get frames() { return game.frames; },
      get status() { return game.statusEl.textContent; },
      get state() { return game.net.state; },
      get room() { return game.net.roomCode; },
      get playerId() { return game.net.playerId; },
      get self() { const p: PlayerState | null = game.net.predicted; return p ? { alive: p.alive, health: p.health, ammo: p.ammo, team: p.team, hero: p.hero, shotSeq: p.shotSeq } : null; },
      get feed() { return [...game.hud.feed]; },
      get counts() { return { ...game.hud.counts, tracers: game.tracers.count }; },
      get pos() { return game.net.predicted ? { ...game.net.predicted.pos } : null; },
      get remotes() { return game.net.remotePlayers(performance.now()).map((p) => ({ id: p.id, team: p.team, alive: p.alive, pos: { ...p.pos } })); },
      get metrics() { return { ...game.net.metrics, errors: undefined }; },
      get shownPing() { return game.overlay.shownPing; },
      get drawCalls() { return game.renderer.info.render.calls; },
      get triangles() { return game.renderer.info.render.triangles; },
      lag: game.conn.lag,
      determinism: (seed: number, ticks: number) => runDeterminismScript(testArena, seed, ticks),
    };
  }
}
