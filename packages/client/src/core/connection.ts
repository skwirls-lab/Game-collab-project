import { Prng } from '@game/shared';
import { LagQueue, NO_LAG, type LagSettings } from './lagSim';

export interface SocketLike {
  send(data: Uint8Array): void;
  close(): void;
}
export interface SocketHandlers {
  onOpen: () => void;
  onMessage: (data: Uint8Array) => void;
  onClose: () => void;
}

/**
 * A socket with an optional simulated-lag layer in both directions.
 * With all lag settings at zero, messages pass straight through.
 */
export class Connection {
  readonly lag: LagSettings = { ...NO_LAG };
  private socket: SocketLike | null = null;
  private readonly up: LagQueue;
  private readonly down: LagQueue;
  open = false;
  onOpen: (() => void) | null = null;
  onMessage: ((data: Uint8Array) => void) | null = null;
  onClose: (() => void) | null = null;

  constructor(
    openSocket: (handlers: SocketHandlers) => SocketLike,
    private readonly now: () => number,
    seed = 1,
  ) {
    this.up = new LagQueue(this.lag, new Prng(seed), (data) => this.socket?.send(data));
    this.down = new LagQueue(this.lag, new Prng(seed + 1), (data) => this.onMessage?.(data));
    this.socket = openSocket({
      onOpen: () => {
        this.open = true;
        this.onOpen?.();
      },
      onMessage: (data) => {
        if (this.lagActive || this.down.pending > 0) this.down.send(data, this.now());
        else this.onMessage?.(data);
      },
      onClose: () => {
        this.open = false;
        this.onClose?.();
      },
    });
  }

  private get lagActive(): boolean {
    return this.lag.rttMs > 0 || this.lag.jitterMs > 0 || this.lag.loss > 0;
  }

  send(data: Uint8Array): void {
    if (!this.open) return;
    if (this.lagActive || this.up.pending > 0) this.up.send(data, this.now());
    else this.socket?.send(data);
  }

  /** Deliver delayed messages that are due. Call often (every few ms). */
  pump(): void {
    const t = this.now();
    this.up.pump(t);
    this.down.pump(t);
  }

  close(): void {
    this.socket?.close();
  }
}
