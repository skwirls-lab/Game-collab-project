import { Prng } from '@game/shared';

export interface LagSettings {
  /** Added round-trip latency in ms (half is applied in each direction). */
  rttMs: number;
  /** Total round-trip jitter in ms: each direction varies by +-jitterMs/2. */
  jitterMs: number;
  /** Probability in [0,1] that a message is lost, per direction. */
  loss: number;
  /**
   * true: behave like TCP/WebSocket - messages stay in order and a "lost" message is
   * delivered late (a retransmission) and holds up everything behind it.
   * false: behave like UDP - messages can arrive out of order and lost ones never arrive.
   */
  ordered: boolean;
}

export const NO_LAG: LagSettings = { rttMs: 0, jitterMs: 0, loss: 0, ordered: true };

interface Queued {
  at: number;
  data: Uint8Array;
  seq: number;
}

/** One direction of a simulated network link. Call `send`, then `pump(now)` to deliver what is due. */
export class LagQueue {
  private queue: Queued[] = [];
  private lastAt = 0;
  private seq = 0;
  /** While set, every message sent before this time is dropped (simulates an outage). */
  outageUntil = 0;

  constructor(
    public settings: LagSettings,
    private readonly rng: Prng,
    private readonly deliver: (data: Uint8Array) => void,
  ) {}

  send(data: Uint8Array, now: number): void {
    const s = this.settings;
    const inOutage = now < this.outageUntil;
    let delay = s.rttMs / 2 + (s.jitterMs > 0 ? this.rng.range(-s.jitterMs / 2, s.jitterMs / 2) : 0);
    if (delay < 0) delay = 0;
    const lost = inOutage || (s.loss > 0 && this.rng.next() < s.loss);
    if (lost) {
      if (!s.ordered) return;
      // Retransmission: roughly one extra round trip plus a timeout, or the end of the outage.
      delay += inOutage ? this.outageUntil - now + s.rttMs : Math.max(200, s.rttMs * 1.5);
    }
    let at = now + delay;
    if (s.ordered && at < this.lastAt) at = this.lastAt;
    this.lastAt = Math.max(this.lastAt, at);
    this.queue.push({ at, data: data.slice(), seq: this.seq++ });
  }

  pump(now: number): void {
    if (this.queue.length === 0) return;
    const due: Queued[] = [];
    const rest: Queued[] = [];
    for (const q of this.queue) (q.at <= now ? due : rest).push(q);
    if (due.length === 0) return;
    this.queue = rest;
    due.sort((a, b) => a.at - b.at || a.seq - b.seq);
    for (const q of due) this.deliver(q.data);
  }

  get pending(): number {
    return this.queue.length;
  }
}
