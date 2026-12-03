import type { LagSettings } from '../core/lagSim';
import type { NetClient } from '../core/netClient';

/** Debug panel (F3): network numbers and the lag simulator controls. */
export class NetOverlay {
  readonly el: HTMLDivElement;
  private readonly stats: HTMLPreElement;
  private lastBytesIn = 0;
  private lastBytesOut = 0;
  private lastSnapshots = 0;
  private lastAt = 0;
  private rates = { down: 0, up: 0, snaps: 0 };

  constructor(
    parent: HTMLElement,
    private readonly lag: LagSettings,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'net-overlay';
    this.el.dataset.testid = 'net-overlay';
    this.el.hidden = true;
    this.stats = document.createElement('pre');
    this.el.appendChild(this.stats);
    const row = document.createElement('div');
    row.className = 'net-overlay-controls';
    const field = (label: string, key: 'rttMs' | 'jitterMs', max: number): void => {
      const l = document.createElement('label');
      l.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(max);
      input.value = String(this.lag[key]);
      input.dataset.testid = `lag-${key}`;
      input.addEventListener('input', () => (this.lag[key] = Math.max(0, Math.min(max, Number(input.value) || 0))));
      input.addEventListener('keydown', (e) => e.stopPropagation());
      l.appendChild(input);
      row.appendChild(l);
    };
    field('lag ms', 'rttMs', 1000);
    field('jitter ms', 'jitterMs', 500);
    const l = document.createElement('label');
    l.textContent = 'loss %';
    const loss = document.createElement('input');
    loss.type = 'number';
    loss.min = '0';
    loss.max = '50';
    loss.value = String(this.lag.loss * 100);
    loss.addEventListener('input', () => (this.lag.loss = Math.max(0, Math.min(0.5, (Number(loss.value) || 0) / 100))));
    loss.addEventListener('keydown', (e) => e.stopPropagation());
    l.appendChild(loss);
    row.appendChild(l);
    this.el.appendChild(row);
    parent.appendChild(this.el);
  }

  toggle(): void {
    this.el.hidden = !this.el.hidden;
  }

  update(net: NetClient, now: number, fps: number): void {
    if (now - this.lastAt >= 500) {
      const dt = (now - this.lastAt) / 1000;
      const m = net.metrics;
      this.rates = { down: (m.bytesIn - this.lastBytesIn) / dt / 1000, up: (m.bytesOut - this.lastBytesOut) / dt / 1000, snaps: (m.snapshots - this.lastSnapshots) / dt };
      this.lastBytesIn = m.bytesIn;
      this.lastBytesOut = m.bytesOut;
      this.lastSnapshots = m.snapshots;
      this.lastAt = now;
    }
    if (this.el.hidden) return;
    const m = net.metrics;
    this.stats.textContent =
      `ping      ${m.rttMs.toFixed(0)} ms\n` +
      `snapshots ${this.rates.snaps.toFixed(0)} /s\n` +
      `pred err  ${(m.lastError * 100).toFixed(1)} cm  snaps ${m.snaps}\n` +
      `margin    ${m.inputMargin} ticks\n` +
      `down ${this.rates.down.toFixed(1)} kB/s  up ${this.rates.up.toFixed(1)} kB/s\n` +
      `fps       ${fps.toFixed(0)}`;
  }

  /** Round-trip time as displayed (for tests). */
  get shownPing(): number {
    return Number(/ping\s+(\d+)/.exec(this.stats.textContent ?? '')?.[1] ?? -1);
  }
}
