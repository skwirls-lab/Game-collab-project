import {
  DecodeError, INPUT_MARGIN_TARGET, INPUT_REDUNDANCY, INTERP_DELAY_TICKS, Msg, TICK_MS, clonePlayerState, decodeServerMsg,
  encodeCommand, encodeHello, encodeInput, encodePing, lerp, lerpAngle, quantizeInput, repeatInput, stepPlayer,
  type EntityView, type GameEvent, type MatchView, type RosterEntry, type InputCmd, type Intent, type PlayerState, type PlayerView, type ServerMsg, type SimEnv, type SnapshotMsg, type Vec3,
} from '@game/shared';

/** What the embedding (browser input, a bot, a test script) supplies each simulation tick. */
export interface RawInput {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

export interface NetClientOptions {
  env: SimEnv;
  send: (data: Uint8Array) => void;
  sampleInput: (tick: number) => RawInput;
  name: string;
  /** Room code, or empty to create a room. */
  room: string;
  token?: number;
  /** Requested hero id. */
  hero?: string;
  /** Mode for a room this client creates (`control`, `tdm`, `range`, `free`); empty for the server's default. */
  mode?: string;
}

export interface NetMetrics {
  rttMs: number;
  snapshots: number;
  /** Distance between the predicted and authoritative position at the most recent snapshot. */
  lastError: number;
  /** Every prediction error measured, in metres (bounded ring). */
  errors: number[];
  /** Corrections large enough to snap instead of smoothing. */
  snaps: number;
  /** Latest input arrival margin reported by the server, in ticks. */
  inputMargin: number;
  bytesIn: number;
  bytesOut: number;
  /** Times interpolation ran out of snapshots and had to extrapolate. */
  starved: number;
}

export type NetState = 'idle' | 'connecting' | 'joined' | 'rejected';

const HISTORY = 256;
const PING_FAST_COUNT = 8;
const SNAP_DISTANCE = 2;
const MAX_CATCHUP_TICKS = 10;
const EXTRAPOLATE_TICKS = 6;

interface ClockSample {
  rtt: number;
  offset: number;
}

/**
 * The DOM-free heart of the client: clock sync, input sending, prediction, reconciliation and
 * interpolation. Time only ever enters through the `now` arguments, so tests can run it in virtual time.
 */
export class NetClient {
  state: NetState = 'idle';
  playerId = -1;
  roomCode = '';
  token = 0;
  mapId = '';
  rejectReason = '';

  /** The local player as predicted for the newest simulated tick. Null until the first snapshot. */
  predicted: PlayerState | null = null;
  /** Newest tick simulated locally. */
  simTick = 0;
  /** Latest snapshot received. */
  latest: SnapshotMsg | null = null;

  readonly metrics: NetMetrics = { rttMs: 0, snapshots: 0, lastError: 0, errors: [], snaps: 0, inputMargin: 0, bytesIn: 0, bytesOut: 0, starved: 0 };

  private env: SimEnv;
  private readonly sendRaw: (data: Uint8Array) => void;
  private readonly sampleInput: (tick: number) => RawInput;
  private readonly name: string;
  private readonly hero: string;
  private readonly mode: string;
  /** Everyone in the room, as last told by the server. */
  roster: RosterEntry[] = [];
  botLevel = 1;
  onRoster: ((entries: RosterEntry[]) => void) | null = null;
  /** Called when the server has seated us; `mapId` says which map the room plays on. */
  onWelcome: ((mapId: string) => void) | null = null;

  // Clock: serverTick(now) = now / TICK_MS + offset
  private offset = 0;
  private offsetTarget = 0;
  private haveClock = false;
  private clockSamples: ClockSample[] = [];
  private rttTicks = 0;
  private rttTicksTarget = 0;
  private pingsSent = 0;
  private nextPingAt = 0;
  // How far ahead of the server the local simulation runs.
  private lead = INPUT_MARGIN_TARGET + 1;
  private leadAdapt = 0;
  private marginWindow: number[] = [];
  private lastAdaptAt = 0;
  private adaptFrom = 0;
  private lastNow = 0;

  private readonly inputs: (InputCmd | undefined)[] = new Array(HISTORY);
  private readonly predictedPos: ({ tick: number; x: number; y: number; z: number } | undefined)[] = new Array(HISTORY);
  private lastInput: InputCmd | null = null;
  private ackTick = 0;
  private snapshots: SnapshotMsg[] = [];
  /** Local position one tick before `predicted`, for drawing between ticks on fast displays. */
  private readonly prevPos: Vec3 = { x: 0, y: 0, z: 0 };
  /** Visual offset that hides small corrections; decays to zero. */
  private readonly smooth: Vec3 = { x: 0, y: 0, z: 0 };
  private lastEventId = 0;
  /** Ticks whose intents have already been reported, so replays during reconciliation stay silent. */
  private intentTick = 0;
  /** Called once for each server event, in order. */
  onEvent: ((e: GameEvent) => void) | null = null;
  /** Called once when the local player's own step fires a weapon, casts or lands (predicted, for instant feedback). */
  onIntent: ((it: Intent, p: PlayerState) => void) | null = null;
  /** Called for every snapshot after it has been applied. */
  onSnapshot: ((s: SnapshotMsg) => void) | null = null;
  /** Called after each locally simulated tick with the input used. */
  onTick: ((cmd: InputCmd, predicted: PlayerState | null) => void) | null = null;

  constructor(opts: NetClientOptions) {
    this.env = opts.env;
    this.sendRaw = opts.send;
    this.sampleInput = opts.sampleInput;
    this.name = opts.name;
    this.hero = opts.hero ?? '';
    this.mode = opts.mode ?? '';
    this.roomCode = opts.room;
    this.token = opts.token ?? 0;
  }

  /** Switch to the environment of the map the room turned out to be on. */
  setEnv(env: SimEnv): void {
    this.env = env;
  }

  /** Send the hello. Call once the transport is open. */
  start(now: number): void {
    this.state = 'connecting';
    this.lastNow = now;
    this.send(encodeHello({ name: this.name, room: this.roomCode, token: this.token, hero: this.hero, mode: this.mode }));
  }

  /** Send a lobby or match request (see `Cmd`). */
  command(cmd: number, arg = 0): void {
    if (this.state === 'joined') this.send(encodeCommand(cmd, arg));
  }

  /** The match as of the latest snapshot. */
  get match(): MatchView | null {
    return this.latest?.match ?? null;
  }

  private send(data: Uint8Array): void {
    this.metrics.bytesOut += data.byteLength;
    this.sendRaw(data);
  }

  // ------------------------------------------------------------------------------------------
  // Clock
  // ------------------------------------------------------------------------------------------
  /** Estimated fractional server tick right now. */
  serverTick(now: number): number {
    return now / TICK_MS + this.offset;
  }
  /** The tick remote entities are drawn at. */
  renderTick(now: number): number {
    return this.serverTick(now) - this.rttTicks / 2 - INTERP_DELAY_TICKS;
  }
  private simClock(now: number): number {
    return this.serverTick(now) + this.rttTicks / 2 + this.lead + this.leadAdapt;
  }

  private onPong(clientTime: number, serverTick: number, now: number): void {
    const rtt = Math.max(0, now - clientTime);
    const sample: ClockSample = { rtt, offset: serverTick + rtt / 2 / TICK_MS - now / TICK_MS };
    this.clockSamples.push(sample);
    if (this.clockSamples.length > 10) this.clockSamples.shift();
    // Trust the sample with the least delay: it has the least room for asymmetry.
    let best = this.clockSamples[0]!;
    for (const s of this.clockSamples) if (s.rtt < best.rtt) best = s;
    // Clocks drift, so fold the newest sample in gently as well.
    this.offsetTarget = best.offset * 0.5 + sample.offset * 0.5;
    if (Math.abs(sample.rtt - best.rtt) > 30) this.offsetTarget = best.offset;
    this.rttTicksTarget = best.rtt / TICK_MS;
    this.metrics.rttMs = best.rtt;
    if (!this.haveClock || Math.abs(this.offsetTarget - this.offset) > 30) {
      this.offset = this.offsetTarget;
      this.rttTicks = this.rttTicksTarget;
      this.haveClock = true;
      // Margins measured against the old clock say nothing about the new one. Ignore reports until
      // inputs sent with this clock have reached the server and its answer has come back.
      this.leadAdapt = 0;
      this.marginWindow.length = 0;
      this.adaptFrom = now + rtt * 1.5 + 150;
    }
  }

  private adaptLead(margin: number, now: number): void {
    if (margin === 127) return; // the server saw no input in that interval
    if (!this.haveClock || now < this.adaptFrom) return;
    this.metrics.inputMargin = margin;
    this.marginWindow.push(margin);
    if (this.marginWindow.length > 45) this.marginWindow.shift();
    if (margin < 1 && now - this.lastAdaptAt > 100) {
      // Inputs are arriving too late to be used: move ahead immediately.
      this.leadAdapt += 1 - margin + 0.5;
      this.lastAdaptAt = now;
      this.marginWindow.length = 0;
    } else if (this.marginWindow.length >= 45 && now - this.lastAdaptAt > 750) {
      let min = Infinity;
      for (const m of this.marginWindow) if (m < min) min = m;
      // Comfortably early for a while: creep back to reduce input delay.
      // (Quickly when far too early: every extra tick of lead is a tick of extra delay on everything else.)
      if (min > INPUT_MARGIN_TARGET + 1) this.leadAdapt -= Math.max(0.5, (min - INPUT_MARGIN_TARGET - 1) * 0.5);
      else if (min < INPUT_MARGIN_TARGET) this.leadAdapt += 0.5;
      this.lastAdaptAt = now;
    }
    this.leadAdapt = Math.max(-2, Math.min(15, this.leadAdapt));
  }

  // ------------------------------------------------------------------------------------------
  // Receiving
  // ------------------------------------------------------------------------------------------
  /** Feed one message from the server. Malformed data is ignored. */
  receive(data: Uint8Array, now: number): void {
    this.metrics.bytesIn += data.byteLength;
    let msg: ServerMsg;
    try {
      msg = decodeServerMsg(data);
    } catch (e) {
      if (e instanceof DecodeError) return;
      throw e;
    }
    switch (msg.type) {
      case Msg.Welcome:
        this.state = 'joined';
        this.playerId = msg.playerId;
        this.roomCode = msg.room;
        this.token = msg.token;
        this.mapId = msg.mapId;
        this.offset = this.offsetTarget = msg.tick - now / TICK_MS;
        this.simTick = Math.floor(this.simClock(now));
        this.nextPingAt = now;
        this.onWelcome?.(msg.mapId);
        break;
      case Msg.Reject:
        this.state = 'rejected';
        this.rejectReason = msg.reason;
        break;
      case Msg.Pong:
        this.onPong(msg.clientTime, msg.serverTick, now);
        break;
      case Msg.Snapshot:
        this.onSnapshotMsg(msg, now);
        break;
      case Msg.Roster:
        this.roster = msg.entries;
        this.botLevel = msg.botLevel;
        this.onRoster?.(msg.entries);
        break;
    }
  }

  private onSnapshotMsg(s: SnapshotMsg, now: number): void {
    this.metrics.snapshots++;
    // Keep the interpolation buffer sorted by tick; drop duplicates.
    const buf = this.snapshots;
    let i = buf.length;
    while (i > 0 && buf[i - 1]!.tick > s.tick) i--;
    if (i > 0 && buf[i - 1]!.tick === s.tick) return;
    buf.splice(i, 0, s);
    while (buf.length > 40) buf.shift();

    // Events are resent until acknowledged, so any snapshot (even a stale one) may carry new ones.
    for (let k = 0; k < s.events.length; k++) {
      const id = s.eventBase + k;
      if (id <= this.lastEventId) continue;
      this.lastEventId = id;
      this.onEvent?.(s.events[k]!);
    }

    if (s.tick <= this.ackTick) return; // older than what we have already reconciled against
    this.ackTick = s.tick;
    this.latest = s;
    this.adaptLead(s.inputMargin, now);
    if (s.self) this.reconcile(s.self, s.tick);
    this.onSnapshot?.(s);
  }

  /** Rewind to the server's state for `tick` and replay every input after it. */
  private reconcile(self: PlayerState, tick: number): void {
    const before = this.predicted ? { ...this.predicted.pos } : null;

    const was = this.predictedPos[tick % HISTORY];
    if (was && was.tick === tick) {
      const dx = was.x - self.pos.x, dy = was.y - self.pos.y, dz = was.z - self.pos.z;
      const err = Math.sqrt(dx * dx + dy * dy + dz * dz);
      this.metrics.lastError = err;
      this.metrics.errors.push(err);
      if (this.metrics.errors.length > 20000) this.metrics.errors.shift();
    }

    const p = clonePlayerState(self);
    let last: InputCmd | null = null;
    let run = 0;
    for (let t = tick + 1; t <= this.simTick; t++) {
      let cmd = this.inputs[t % HISTORY];
      if (!cmd || cmd.tick !== t) {
        // A tick we never simulated (the page stalled): the server repeated our last input, so do the same.
        last ??= this.inputs[tick % HISTORY]?.tick === tick ? this.inputs[tick % HISTORY]! : null;
        if (!last) continue;
        cmd = repeatInput(last, t, ++run);
      } else {
        last = cmd;
        run = 0;
      }
      if (t === this.simTick) {
        this.prevPos.x = p.pos.x;
        this.prevPos.y = p.pos.y;
        this.prevPos.z = p.pos.z;
      }
      stepPlayer(p, cmd, this.env);
      this.predictedPos[t % HISTORY] = { tick: t, x: p.pos.x, y: p.pos.y, z: p.pos.z };
    }
    if (tick >= this.simTick) {
      this.prevPos.x = p.pos.x;
      this.prevPos.y = p.pos.y;
      this.prevPos.z = p.pos.z;
    }
    this.predicted = p;

    if (before) {
      this.smooth.x += before.x - p.pos.x;
      this.smooth.y += before.y - p.pos.y;
      this.smooth.z += before.z - p.pos.z;
      const d2 = this.smooth.x ** 2 + this.smooth.y ** 2 + this.smooth.z ** 2;
      if (d2 > SNAP_DISTANCE * SNAP_DISTANCE) {
        this.smooth.x = this.smooth.y = this.smooth.z = 0;
        this.metrics.snaps++;
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // Per-frame update
  // ------------------------------------------------------------------------------------------
  /** Advance local time. Simulates and sends as many ticks as are due. */
  update(now: number): void {
    const dt = Math.max(0, now - this.lastNow);
    this.lastNow = now;
    if (this.state !== 'joined') return;

    // Ease clock estimates toward their targets so time never jumps.
    const slew = (dt / TICK_MS) * 0.05;
    this.offset += Math.max(-slew, Math.min(slew, this.offsetTarget - this.offset));
    this.rttTicks += Math.max(-slew, Math.min(slew, this.rttTicksTarget - this.rttTicks));

    if (now >= this.nextPingAt) {
      this.send(encodePing(now));
      this.pingsSent++;
      this.nextPingAt = now + (this.pingsSent < PING_FAST_COUNT ? 100 : 1000);
    }

    const k = Math.exp(-dt / 45);
    this.smooth.x *= k;
    this.smooth.y *= k;
    this.smooth.z *= k;

    const target = Math.floor(this.simClock(now));
    if (target - this.simTick > 30) this.simTick = target - 1; // long stall: do not try to catch up
    let steps = 0;
    while (this.simTick < target && steps < MAX_CATCHUP_TICKS) {
      this.simTick++;
      this.simulateTick(this.simTick, now);
      steps++;
    }
  }

  private simulateTick(tick: number, now: number): void {
    const raw = this.sampleInput(tick);
    const cmd = quantizeInput({ tick, ...raw, viewTick: this.renderTick(now) });
    this.inputs[tick % HISTORY] = cmd;
    this.lastInput = cmd;
    if (this.predicted) {
      this.prevPos.x = this.predicted.pos.x;
      this.prevPos.y = this.predicted.pos.y;
      this.prevPos.z = this.predicted.pos.z;
      const intents = stepPlayer(this.predicted, cmd, this.env);
      if (tick > this.intentTick) {
        this.intentTick = tick;
        if (this.onIntent) for (const it of intents) this.onIntent(it, this.predicted);
      }
      const p = this.predicted.pos;
      this.predictedPos[tick % HISTORY] = { tick, x: p.x, y: p.y, z: p.z };
    }
    const packet: InputCmd[] = [cmd];
    for (let i = 1; i <= INPUT_REDUNDANCY; i++) {
      const prev = this.inputs[(tick - i + HISTORY) % HISTORY];
      if (!prev || prev.tick !== tick - i) break;
      packet.push(prev);
    }
    this.send(encodeInput(packet, this.lastEventId));
    this.onTick?.(cmd, this.predicted);
  }

  // ------------------------------------------------------------------------------------------
  // What to draw
  // ------------------------------------------------------------------------------------------
  /** Predicted local position for drawing: blended between ticks, with correction smoothing applied. */
  localRenderPos(now: number): Vec3 | null {
    if (!this.predicted) return null;
    const p = this.predicted.pos;
    const a = this.prevPos;
    let t = this.simClock(now) - this.simTick;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    // A large gap between ticks is a teleport (respawn); do not slide across the map.
    if ((p.x - a.x) ** 2 + (p.y - a.y) ** 2 + (p.z - a.z) ** 2 > 9) t = 1;
    return {
      x: a.x + (p.x - a.x) * t + this.smooth.x,
      y: a.y + (p.y - a.y) * t + this.smooth.y,
      z: a.z + (p.z - a.z) * t + this.smooth.z,
    };
  }

  /** Other players, interpolated to the render tick. */
  remotePlayers(now: number): PlayerView[] {
    const buf = this.snapshots;
    if (buf.length === 0) return [];
    const rt = this.renderTick(now);
    let i = buf.length - 1;
    while (i > 0 && buf[i]!.tick > rt) i--;
    const a = buf[i]!;
    const b = buf[i + 1];
    const out: PlayerView[] = [];
    if (!b) {
      // Past the newest snapshot: extrapolate briefly, then hold.
      const over = rt - a.tick;
      if (over > 0) this.metrics.starved++;
      const ext = Math.max(0, Math.min(EXTRAPOLATE_TICKS, over)) / (1000 / TICK_MS);
      for (const v of a.players) {
        if (v.id === this.playerId) continue;
        out.push({ ...v, pos: { x: v.pos.x + v.vel.x * ext, y: v.pos.y + (v.grounded ? 0 : v.vel.y * ext), z: v.pos.z + v.vel.z * ext } });
      }
      return out;
    }
    const t = Math.max(0, Math.min(1, (rt - a.tick) / (b.tick - a.tick)));
    for (const va of a.players) {
      if (va.id === this.playerId) continue;
      const vb = b.players.find((p) => p.id === va.id);
      if (!vb) {
        out.push(va);
        continue;
      }
      const dx = vb.pos.x - va.pos.x, dy = vb.pos.y - va.pos.y, dz = vb.pos.z - va.pos.z;
      // A jump this large is a respawn or teleport: switch over, do not slide.
      if (dx * dx + dy * dy + dz * dz > 36 || va.alive !== vb.alive) {
        out.push(t < 0.5 ? va : vb);
        continue;
      }
      out.push({
        ...va,
        pos: { x: va.pos.x + dx * t, y: va.pos.y + dy * t, z: va.pos.z + dz * t },
        vel: { x: lerp(va.vel.x, vb.vel.x, t), y: lerp(va.vel.y, vb.vel.y, t), z: lerp(va.vel.z, vb.vel.z, t) },
        yaw: lerpAngle(va.yaw, vb.yaw, t),
        pitch: lerp(va.pitch, vb.pitch, t),
      });
    }
    return out;
  }

  /** Ability-made objects, interpolated to the render tick. */
  entities(now: number): EntityView[] {
    const buf = this.snapshots;
    if (buf.length === 0) return [];
    const rt = this.renderTick(now);
    let i = buf.length - 1;
    while (i > 0 && buf[i]!.tick > rt) i--;
    const a = buf[i]!;
    const b = buf[i + 1];
    const out: EntityView[] = [];
    const secPerTick = TICK_MS / 1000;
    for (const ea of a.entities) {
      const eb = b?.entities.find((e) => e.id === ea.id);
      if (eb) {
        const t = Math.max(0, Math.min(1, (rt - a.tick) / (b!.tick - a.tick)));
        out.push({ ...ea, pos: { x: lerp(ea.pos.x, eb.pos.x, t), y: lerp(ea.pos.y, eb.pos.y, t), z: lerp(ea.pos.z, eb.pos.z, t) } });
      } else {
        // No later sighting yet (or it is about to end): coast along its velocity for a moment.
        const ext = Math.max(0, Math.min(EXTRAPOLATE_TICKS, rt - a.tick)) * secPerTick;
        out.push({ ...ea, pos: { x: ea.pos.x + ea.vel.x * ext, y: ea.pos.y + ea.vel.y * ext, z: ea.pos.z + ea.vel.z * ext } });
      }
    }
    return out;
  }

  /** The most recent input sent. */
  get currentInput(): InputCmd | null {
    return this.lastInput;
  }
}
