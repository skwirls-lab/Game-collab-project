import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cues } from './cues';
import { AudioEngine } from './engine';
import { SOUND_NAMES } from './sounds';

// --- A minimal stand-in for Web Audio: just enough surface to observe the graph the engine builds. ---

class FakeParam {
  value = 0;
  setTargetAtTime(v: number): void {
    this.value = v;
  }
}

class FakeNode {
  readonly outputs: FakeNode[] = [];
  constructor(readonly kind: string) {}
  connect(to: FakeNode): void {
    this.outputs.push(to);
  }
  disconnect(): void {
    this.outputs.length = 0;
  }
}

class FakeSource extends FakeNode {
  buffer: unknown = null;
  playbackRate = new FakeParam();
  onended: (() => void) | null = null;
  started = false;
  constructor() {
    super('source');
    this.playbackRate.value = 1;
  }
  start(): void {
    this.started = true;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
  constructor() {
    super('gain');
  }
}

class FakePanner extends FakeNode {
  panningModel = '';
  distanceModel = '';
  refDistance = 1;
  maxDistance = 0;
  rolloffFactor = 0;
  positionX = new FakeParam();
  positionY = new FakeParam();
  positionZ = new FakeParam();
  constructor() {
    super('panner');
  }
}

class FakeLimiter extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  constructor() {
    super('limiter');
  }
}

class FakeContext {
  static last: FakeContext | null = null;
  static created = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 22050;
  destination = new FakeNode('destination');
  listener = {
    positionX: new FakeParam(), positionY: new FakeParam(), positionZ: new FakeParam(),
    forwardX: new FakeParam(), forwardY: new FakeParam(), forwardZ: new FakeParam(),
    upX: new FakeParam(), upY: new FakeParam(), upZ: new FakeParam(),
  };
  sources: FakeSource[] = [];
  gains: FakeGain[] = [];
  panners: FakePanner[] = [];
  limiters: FakeLimiter[] = [];
  buffersCreated = 0;
  constructor() {
    FakeContext.last = this;
    FakeContext.created++;
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  createGain(): FakeGain {
    const n = new FakeGain();
    this.gains.push(n);
    return n;
  }
  createDynamicsCompressor(): FakeLimiter {
    const n = new FakeLimiter();
    this.limiters.push(n);
    return n;
  }
  createPanner(): FakePanner {
    const n = new FakePanner();
    this.panners.push(n);
    return n;
  }
  createBufferSource(): FakeSource {
    const n = new FakeSource();
    this.sources.push(n);
    return n;
  }
  createBuffer(_channels: number, length: number): { getChannelData(): Float32Array } {
    this.buffersCreated++;
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
}

function withFakeAudio(): { cues: Cues; engine: AudioEngine; ctx: FakeContext } {
  FakeContext.created = 0;
  vi.stubGlobal('AudioContext', FakeContext);
  const cues = new Cues();
  const engine = new AudioEngine(cues);
  engine.unlock();
  return { cues, engine, ctx: FakeContext.last! };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AudioEngine without Web Audio', () => {
  it('constructs, unlocks and plays every cue without throwing', () => {
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    const cues = new Cues();
    const engine = new AudioEngine(cues);
    expect(cues.sink).not.toBeNull();
    expect(() => {
      engine.unlock();
      engine.unlock();
      engine.setListener({ x: 1, y: 2, z: 3 }, 0.5);
      engine.prewarm();
      engine.prewarm(['hit', 'no.such.cue']);
      for (const name of SOUND_NAMES) cues.play(name, { x: 0, y: 0, z: -5 }, false);
      cues.play('hit', null, true);
      cues.play('ability.newhero.1');
      engine.dispose();
    }).not.toThrow();
    expect(cues.played.get('hit')).toBe(2); // cues are still counted
    expect(cues.sink).toBeNull();
  });

  it('keeps a clamped volume setting', () => {
    const engine = new AudioEngine(new Cues());
    engine.setVolume(0.3);
    expect(engine.volume).toBe(0.3);
    engine.setVolume(7);
    expect(engine.volume).toBe(1);
    engine.setVolume(-1);
    expect(engine.volume).toBe(0);
    engine.setVolume(Number.NaN);
    expect(engine.volume).toBe(0);
  });

  it('survives a context constructor that throws', () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('blocked'); } });
    const cues = new Cues();
    const engine = new AudioEngine(cues);
    expect(() => {
      engine.unlock();
      engine.unlock();
      cues.play('hit');
    }).not.toThrow();
  });
});

describe('AudioEngine with Web Audio', () => {
  it('creates one context, with master gain into a limiter into the destination', () => {
    const { engine, ctx } = withFakeAudio();
    engine.unlock();
    expect(FakeContext.created).toBe(1);
    expect(ctx.state).toBe('running');
    const master = ctx.gains[0]!;
    expect(master.gain.value).toBe(engine.volume);
    expect(master.outputs).toEqual([ctx.limiters[0]]);
    expect(ctx.limiters[0]!.outputs).toEqual([ctx.destination]);
    engine.setVolume(0.25);
    expect(master.gain.value).toBe(0.25);
  });

  it('plays nothing before unlock', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.created = 0;
    const cues = new Cues();
    new AudioEngine(cues);
    cues.play('hit');
    expect(FakeContext.created).toBe(0);
  });

  it('pans positioned sounds from others, and not own or unpositioned sounds', () => {
    const { cues, ctx } = withFakeAudio();
    cues.play('weapon.bulwark', { x: 3, y: 1, z: -4 }, false);
    expect(ctx.panners).toHaveLength(1);
    expect([ctx.panners[0]!.positionX.value, ctx.panners[0]!.positionY.value, ctx.panners[0]!.positionZ.value]).toEqual([3, 1, -4]);
    expect(ctx.sources[0]!.started).toBe(true);
    expect(ctx.gains[1]!.outputs).toEqual([ctx.panners[0]]);
    expect(ctx.panners[0]!.outputs).toEqual([ctx.gains[0]]);

    cues.play('weapon.skirmisher', { x: 3, y: 1, z: -4 }, true);
    cues.play('victory');
    expect(ctx.sources).toHaveLength(3);
    expect(ctx.panners).toHaveLength(1);
    expect(ctx.gains[2]!.outputs).toEqual([ctx.gains[0]]);
  });

  it('varies pitch slightly for effects and not for tuned cues', () => {
    const { cues, ctx } = withFakeAudio();
    vi.spyOn(Math, 'random').mockReturnValue(1);
    cues.play('weapon.bulwark');
    cues.play('victory');
    expect(ctx.sources[0]!.playbackRate.value).toBeCloseTo(1.04, 5);
    expect(ctx.sources[1]!.playbackRate.value).toBe(1);
    vi.restoreAllMocks();
  });

  it('renders each buffer once and shares fallback buffers', () => {
    const { cues, ctx } = withFakeAudio();
    for (let i = 0; i < 5; i++) {
      ctx.currentTime += 0.1;
      cues.play('hit');
      cues.play(`ability.newhero${i}.0`);
    }
    expect(ctx.sources).toHaveLength(10);
    expect(ctx.buffersCreated).toBe(2);
  });

  it('rate-limits identical cues', () => {
    const { cues, ctx } = withFakeAudio();
    cues.play('hit');
    cues.play('hit');
    ctx.currentTime += 0.02;
    cues.play('hit');
    cues.play('hit.crit'); // a different cue is not held back
    expect(ctx.sources).toHaveLength(2);
    ctx.currentTime += 0.02;
    cues.play('hit');
    expect(ctx.sources).toHaveLength(3);
  });

  it('caps simultaneous voices and frees them when sounds end', () => {
    const { cues, engine, ctx } = withFakeAudio();
    for (const name of SOUND_NAMES.slice(0, 40)) cues.play(name);
    expect(engine.activeVoices).toBe(24);
    expect(ctx.sources).toHaveLength(24);
    cues.play('ui.back', null, true); // the player's own sounds get a little headroom
    expect(engine.activeVoices).toBe(25);
    for (const s of ctx.sources) s.onended?.();
    expect(engine.activeVoices).toBe(0);
    expect(ctx.gains[1]!.outputs).toHaveLength(0);
    ctx.currentTime += 1;
    cues.play('hit');
    expect(engine.activeVoices).toBe(1);
  });

  it('does not play sounds that are too far away to hear', () => {
    const { cues, engine, ctx } = withFakeAudio();
    engine.setListener({ x: 100, y: 0, z: 0 }, 0);
    cues.play('explode', { x: -100, y: 0, z: 0 });
    expect(ctx.sources).toHaveLength(0);
    cues.play('explode', { x: 90, y: 0, z: 0 });
    expect(ctx.sources).toHaveLength(1);
  });

  it('places the listener using the game yaw convention', () => {
    const { engine, ctx } = withFakeAudio();
    engine.setListener({ x: 1, y: 2, z: 3 }, 0);
    const l = ctx.listener;
    expect([l.positionX.value, l.positionY.value, l.positionZ.value]).toEqual([1, 2, 3]);
    expect([l.forwardX.value, l.forwardY.value, l.forwardZ.value]).toEqual([-0, 0, -1]);
    expect([l.upX.value, l.upY.value, l.upZ.value]).toEqual([0, 1, 0]);
    engine.setListener({ x: 0, y: 0, z: 0 }, Math.PI / 2); // turned left: now facing -X
    expect(l.forwardX.value).toBeCloseTo(-1, 6);
    expect(l.forwardZ.value).toBeCloseTo(0, 6);
  });

  it('prewarms buffers a few at a time, so playing later renders nothing', () => {
    vi.useFakeTimers();
    const { cues, engine, ctx } = withFakeAudio();
    engine.prewarm(['hit', 'hurt', 'explode', 'land', 'jump', 'heal', 'pickup']);
    expect(ctx.buffersCreated).toBe(0);
    vi.advanceTimersToNextTimer();
    expect(ctx.buffersCreated).toBe(2);
    vi.runAllTimers();
    expect(ctx.buffersCreated).toBe(7);
    cues.play('explode');
    expect(ctx.buffersCreated).toBe(7);
  });

  it('starts a prewarm requested before unlock once audio is unlocked', () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', FakeContext);
    const engine = new AudioEngine(new Cues());
    engine.prewarm(['hit', 'hurt']);
    vi.runAllTimers();
    engine.unlock();
    vi.runAllTimers();
    expect(FakeContext.last!.buffersCreated).toBe(2);
  });
});
