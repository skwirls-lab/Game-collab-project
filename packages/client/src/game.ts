import * as THREE from 'three';
import { TUNING, createEnv, runDeterminismScript, testArena, type MapDef, type SimEnv } from '@game/shared';
import type { Params } from './app/params';
import { wanderInput } from './core/autoInput';
import { resolveServerUrl } from './core/config';
import { Connection, type SocketHandlers, type SocketLike } from './core/connection';
import { NetClient, type RawInput } from './core/netClient';
import { Input } from './input/input';
import { buildArena } from './render/arena';
import { RemotePlayers } from './render/remotePlayers';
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
    this.scene.add(buildArena(map), this.remotes.group);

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

    const url = resolveServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined, location.host, location.protocol);
    this.conn = new Connection(openWebSocket(url), () => performance.now(), (Math.random() * 1e9) | 0);
    this.conn.lag.rttMs = params.lag;
    this.conn.lag.jitterMs = params.jitter;
    this.conn.lag.loss = params.loss / 100;

    const wander = params.autoplay ? wanderInput((Math.random() * 1e9) | 0) : null;
    this.auto = wander ? (tick) => wander(tick, this.net.predicted?.pos ?? null) : null;
    this.net = new NetClient({
      env: this.env,
      name: params.name || 'Player',
      room: params.room,
      send: (data) => this.conn.send(data),
      sampleInput: (tick) => (this.auto ? this.auto(tick) : this.input.sample()),
    });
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
    this.hintEl.hidden = this.input.locked || this.params.autoplay;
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

  /** Read-only state for browser tests and debugging. */
  private exposeDebugApi(): void {
    const game = this; // eslint-disable-line @typescript-eslint/no-this-alias
    (window as any).__game = {
      get frames() { return game.frames; },
      get status() { return game.statusEl.textContent; },
      get state() { return game.net.state; },
      get room() { return game.net.roomCode; },
      get playerId() { return game.net.playerId; },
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
