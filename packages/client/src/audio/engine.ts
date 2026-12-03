/**
 * Plays named cues through Web Audio.
 *
 * Graph per voice: buffer source -> gain -> (panner, for positioned sounds from other players) -> master gain
 * -> limiter -> speakers. Buffers are synthesised once per sound (see sounds.ts) and cached.
 *
 * Everything here is safe without Web Audio (headless tests, a browser that blocks audio): calls become no-ops
 * and nothing throws. Browsers only allow sound after a user gesture, so `unlock()` must be called from one.
 */
import type { Cues } from './cues';
import { SOUND_NAMES, soundFor } from './sounds';
import type { SoundDef } from './sounds';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Most voices sounding at once. Past this, new world sounds are dropped; the local player's own get a little headroom. */
const MAX_VOICES = 24;
const MAX_VOICES_OWN = 32;
/** The same cue is not started twice within this many seconds. */
const MIN_REPEAT = 0.03;
/** Positioned sounds further than this from the listener are not played at all (metres). */
const CULL_DISTANCE = 70;
const DEFAULT_REF_DISTANCE = 4;
const DEFAULT_PITCH_VARY = 0.04;
/** Buffers rendered per timer slice while prewarming. */
const PREWARM_SLICE = 2;

type AudioContextCtor = new () => AudioContext;

function findAudioContext(): AudioContextCtor | null {
  const g = globalThis as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** True once creating a context has failed, so we do not retry on every gesture. */
  private unavailable = false;
  private readonly buffers = new Map<SoundDef, AudioBuffer>();
  private readonly lastStart = new Map<string, number>();
  private voices = 0;
  private vol = 0.8;
  private readonly listenerPos: Vec3 = { x: 0, y: 0, z: 0 };
  private listenerYaw = 0;
  private warmQueue: string[] = [];
  private warmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly cues: Cues) {
    cues.sink = (name, at, own) => this.play(name, at, own);
  }

  /** Master volume, 0..1. */
  get volume(): number {
    return this.vol;
  }

  /** Number of voices currently sounding. */
  get activeVoices(): number {
    return this.voices;
  }

  setVolume(v: number): void {
    this.vol = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : this.vol;
    if (this.master && this.ctx) {
      try {
        // A very short ramp avoids a click when a slider is dragged.
        this.master.gain.setTargetAtTime(this.vol, this.ctx.currentTime, 0.015);
      } catch {
        this.master.gain.value = this.vol;
      }
    }
  }

  /**
   * Creates the audio context on first call and resumes it if the browser suspended it.
   * Call from a user gesture (click, key press, pointer lock). Safe to call repeatedly and without Web Audio.
   */
  unlock(): void {
    if (this.unavailable) return;
    try {
      if (!this.ctx) {
        const Ctor = findAudioContext();
        if (!Ctor) {
          this.unavailable = true;
          return;
        }
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.gain.value = this.vol;
        // A fast, hard compressor acting as a limiter, so many overlapping sounds cannot clip the output.
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;
        master.connect(limiter);
        limiter.connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
        this.applyListener();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      this.pumpPrewarm();
    } catch {
      this.unavailable = true;
      this.ctx = null;
      this.master = null;
    }
  }

  /**
   * Where the player's ears are. Game convention: Y is up, yaw 0 faces -Z, positive yaw turns left.
   * Call once per frame; it allocates nothing.
   */
  setListener(pos: Vec3, yaw: number): void {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;
    this.listenerYaw = yaw;
    this.applyListener();
  }

  /**
   * Renders buffers ahead of time, a few per timer slice, so the first shot of a match does not hitch.
   * Defaults to every known sound. If audio is not unlocked yet the work starts when it is.
   */
  prewarm(names: readonly string[] = SOUND_NAMES): void {
    this.warmQueue.push(...names);
    this.pumpPrewarm();
  }

  /** Stops everything and detaches from the cue list. */
  dispose(): void {
    if (this.warmTimer !== null) clearTimeout(this.warmTimer);
    this.warmTimer = null;
    this.warmQueue = [];
    this.cues.sink = null;
    try {
      void this.ctx?.close().catch(() => undefined);
    } catch {
      // Already closed.
    }
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
    this.voices = 0;
  }

  /** Plays a cue. `at` positions it in the world; `own` marks the local player's own sounds, which are never panned. */
  play(name: string, at: Vec3 | null = null, own = false): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running' || this.vol <= 0) return;
    try {
      const now = ctx.currentTime;
      const last = this.lastStart.get(name);
      if (last !== undefined && now - last < MIN_REPEAT) return;
      if (this.voices >= (own ? MAX_VOICES_OWN : MAX_VOICES)) return;
      const spatial = at !== null && !own;
      if (spatial) {
        const dx = at.x - this.listenerPos.x;
        const dy = at.y - this.listenerPos.y;
        const dz = at.z - this.listenerPos.z;
        if (dx * dx + dy * dy + dz * dz > CULL_DISTANCE * CULL_DISTANCE) return;
      }

      const def = soundFor(name);
      const source = ctx.createBufferSource();
      source.buffer = this.bufferFor(ctx, def);
      const vary = def.pitchVary ?? DEFAULT_PITCH_VARY;
      if (vary > 0) source.playbackRate.value = 1 + (Math.random() * 2 - 1) * vary;
      const gain = ctx.createGain();
      gain.gain.value = def.gain;
      source.connect(gain);

      let panner: PannerNode | null = null;
      if (spatial) {
        panner = ctx.createPanner();
        panner.panningModel = 'equalpower'; // far cheaper than HRTF, and enough to tell left from right
        panner.distanceModel = 'inverse';
        panner.refDistance = def.refDistance ?? DEFAULT_REF_DISTANCE;
        panner.maxDistance = CULL_DISTANCE;
        panner.rolloffFactor = 1;
        if (panner.positionX) {
          panner.positionX.value = at.x;
          panner.positionY.value = at.y;
          panner.positionZ.value = at.z;
        } else {
          panner.setPosition(at.x, at.y, at.z);
        }
        gain.connect(panner);
        panner.connect(master);
      } else {
        gain.connect(master);
      }

      this.voices++;
      this.lastStart.set(name, now);
      source.onended = () => {
        this.voices = Math.max(0, this.voices - 1);
        source.disconnect();
        gain.disconnect();
        panner?.disconnect();
      };
      source.start();
    } catch {
      // A sound that fails to play is never worth interrupting the game for.
    }
  }

  /** The cached buffer for a sound, synthesised on first use at the context's own sample rate. */
  private bufferFor(ctx: AudioContext, def: SoundDef): AudioBuffer {
    let buffer = this.buffers.get(def);
    if (!buffer) {
      const data = def.render(ctx.sampleRate);
      buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.getChannelData(0).set(data);
      this.buffers.set(def, buffer);
    }
    return buffer;
  }

  private applyListener(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const l = ctx.listener;
      const p = this.listenerPos;
      // Forward for yaw 0 is -Z; positive yaw turns left (towards -X).
      const fx = -Math.sin(this.listenerYaw);
      const fz = -Math.cos(this.listenerYaw);
      if (l.positionX) {
        l.positionX.value = p.x;
        l.positionY.value = p.y;
        l.positionZ.value = p.z;
        l.forwardX.value = fx;
        l.forwardY.value = 0;
        l.forwardZ.value = fz;
        l.upX.value = 0;
        l.upY.value = 1;
        l.upZ.value = 0;
      } else {
        // Older Firefox only has the method forms.
        l.setPosition(p.x, p.y, p.z);
        l.setOrientation(fx, 0, fz, 0, 1, 0);
      }
    } catch {
      // Listener placement is best effort.
    }
  }

  private pumpPrewarm(): void {
    if (this.warmTimer !== null || this.warmQueue.length === 0 || !this.ctx) return;
    this.warmTimer = setTimeout(() => {
      this.warmTimer = null;
      const ctx = this.ctx;
      if (!ctx) return;
      try {
        for (let i = 0; i < PREWARM_SLICE && this.warmQueue.length > 0; i++) this.bufferFor(ctx, soundFor(this.warmQueue.shift()!));
      } catch {
        this.warmQueue = [];
      }
      this.pumpPrewarm();
    }, 0);
  }
}
