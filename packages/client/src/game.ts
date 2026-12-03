import * as THREE from 'three';
import {
  Cmd, HEROES, SLOT_PRIMARY, TUNING, abilityOf, createBot, createEnv, inSpawnRoom, mapById, mapForMode, runDeterminismScript, testArena,
  type GameEvent, type Intent, type MapDef, type ModeId, type PlayerState, type SimEnv, type SnapshotMsg, type Vec3,
} from '@game/shared';
import { Cues } from './audio/cues';
import type { Params } from './app/params';
import { botInput, hunterInput, kitInput, wanderInput } from './core/autoInput';
import { resolveServerUrl } from './core/config';
import { Connection, type SocketHandlers, type SocketLike } from './core/connection';
import { NetClient, type RawInput } from './core/netClient';
import { Input } from './input/input';
import { buildArena } from './render/arena';
import { EntityViews } from './render/entities';
import { ObjectiveView } from './render/objective';
import { RemotePlayers } from './render/remotePlayers';
import { Tracers } from './render/tracers';
import { Hud } from './ui/hud';
import { MatchUi } from './ui/matchUi';
import { Effects } from './vfx/effects';
import { present, presented, type PresentCtx, type PrimitiveUse } from './vfx/hooks';
import { NetOverlay } from './ui/netOverlay';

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
  private readonly remotes = new RemotePlayers();
  private readonly tracers = new Tracers();
  private readonly effects = new Effects();
  readonly cues = new Cues();
  private readonly entityViews: EntityViews;
  readonly hud: Hud;
  /** Last shot counter seen for each remote player, to show their shots. */
  private readonly remoteShots = new Map<number, number>();
  private readonly statusEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private auto: ((tick: number) => RawInput) | null;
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

    // Start with the map the requested mode is played on; the Welcome message has the final say.
    const map = mapForMode((params.mode || 'control') as ModeId);
    this.env = createEnv(map);
    this.arena = buildArena(map);
    this.objective = new ObjectiveView(map);
    this.entityViews = new EntityViews(this.env.heroes);
    this.scene.add(this.arena, this.objective.group, this.remotes.group, this.tracers.object, this.effects.group, this.entityViews.group);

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
      name: params.name || 'Player',
      room: params.room,
      hero: params.hero,
      mode: params.mode,
      send: (data) => this.conn.send(data),
      sampleInput: (tick) => (this.auto ? this.auto(tick) : this.input.sample()),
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
    });
    this.net.onRoster = (entries) => this.matchUi.setRoster(entries, this.net.botLevel);
    this.hud.nameOf = (id) => this.matchUi.nameOf(id);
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
      if (code === 'KeyH') this.matchUi.swapOpen = !this.matchUi.swapOpen && this.canSwap();
    };

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.exposeDebugApi();
    requestAnimationFrame((t) => this.frame(t));
  }

  private makeBot(seed: number): (tick: number) => RawInput {
    const play = botInput(createBot(1, seed), this.env);
    return () => play(this.net.predicted, this.net.remotePlayers(performance.now()), this.net.match);
  }

  /** Rebuild everything that depends on the map. */
  private setMap(map: MapDef, seed: number): void {
    this.scene.remove(this.arena, this.objective.group);
    this.env = createEnv(map);
    this.arena = buildArena(map);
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
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    this.conn.pump();
    this.net.update(now);

    const match = this.net.match;
    const benched = !!match && (match.phase === 'lobby' || match.phase === 'heroSelect');
    this.autoCommands(now);
    const pos = benched ? null : this.net.localRenderPos(now);
    if (pos) {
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
    this.remotes.update(this.net.remotePlayers(now));
    this.tracers.update(now);
    this.effects.update(now);
    this.entityViews.update(this.net.entities(now));
    const self = benched ? null : this.net.predicted;
    this.hud.update(self, self ? this.env.heroes[self.hero]! : null, now);
    this.objective.update(match, now);
    this.matchUi.boardHeld = this.input.isDown('Tab');
    this.matchUi.update(match, self, this.net.roomCode, now);
    // Panels need the mouse; the game takes it back when they close.
    const panel = this.matchUi.wantsPointer;
    if (panel) this.input.releaseLock();
    this.input.enabled = !panel;
    this.hintEl.hidden = this.input.locked || this.params.autoplay !== '' || panel || this.net.state !== 'joined';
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

  private presentCtx(now: number): PresentCtx {
    return { env: this.env, effects: this.effects, tracers: this.tracers, cues: this.cues, now };
  }

  /** Show what a player's step did: a shot, an ability, or a landing. */
  private presentIntent(it: Pick<Intent, 'kind' | 'slot' | 'seq'>, p: { id: number; hero: number; team: number; pos: Vec3; yaw: number; pitch: number }, own: boolean): void {
    const hero = this.env.heroes[p.hero];
    if (!hero) return;
    const ctx = this.presentCtx(performance.now());
    const base: Omit<PrimitiveUse, 'prim'> = { hero, slot: it.slot, playerId: p.id, team: p.team, pos: p.pos, yaw: p.yaw, pitch: p.pitch, shotSeq: it.seq, own };
    if (it.kind === 'primary') {
      present(ctx, { ...base, prim: hero.primary.primitive });
    } else if (it.kind === 'ability') {
      for (const prim of abilityOf(hero, it.slot).primitives) present(ctx, { ...base, prim });
      this.cues.play(`ability.${hero.id}.${it.slot}`, p.pos, own);
    } else {
      this.effects.ring(p.pos, 0xffffff, 2.5, ctx.now);
      this.cues.play('land', p.pos, own);
    }
  }

  private onGameEvent(e: GameEvent): void {
    const now = performance.now();
    const viewOf = (id: number) => this.net.latest?.players.find((v) => v.id === id);
    this.matchUi.onEvent(e, now);
    this.hud.onEvent(e, this.net.playerId, now, (hero, slot) => abilityOf(this.env.heroes[hero]!, slot).name, (id) => viewOf(id)?.hero ?? 0);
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
        this.cues.play('explode', e.pos);
        break;
      case 'hit':
        if (e.attacker === this.net.playerId) this.cues.play(e.killed ? 'hit.kill' : e.crit ? 'hit.crit' : 'hit');
        if (e.victim === this.net.playerId) this.cues.play('hurt');
        break;
      case 'barrierHit':
        this.effects.burst(e.pos, 0xffffff, e.broke ? 1.5 : 0.3, now, e.broke ? 400 : 120);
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
  private exposeDebugApi(): void {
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
      get drawCalls() { return game.renderer.info.render.calls; },
      get triangles() { return game.renderer.info.render.triangles; },
      lag: game.conn.lag,
      determinism: (seed: number, ticks: number) => runDeterminismScript(testArena, seed, ticks),
    };
  }
}
