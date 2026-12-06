import type * as THREE from 'three';
import { screenOf } from '../render/cutout';
import { h, setData, setText } from './dom';

/** One character to label this frame. */
export interface BarTarget {
  id: number;
  name: string;
  /** Feet, in the world. */
  pos: { x: number; y: number; z: number };
  /** Height of the top of the head above the feet (m). */
  height: number;
  health: number;
  bonus: number;
  maxHealth: number;
  /** Who it is to the local player: bars are coloured by this, not by team number. */
  rel: 'self' | 'ally' | 'enemy';
}

interface Bar {
  el: HTMLDivElement;
  name: HTMLSpanElement;
  track: HTMLDivElement;
  fill: HTMLDivElement;
  bonus: HTMLDivElement;
  x: number;
  y: number;
}

interface FloatNum {
  el: HTMLDivElement;
  target: number;
  kind: 'dmg' | 'crit' | 'heal';
  amount: number;
  /** World anchor; follows the target while it is known. */
  at: { x: number; y: number; z: number };
  born: number;
  until: number;
  /** Sideways scatter in pixels, so numbers on one target do not stack exactly. */
  dx: number;
}

const NUM_MS = 900;
/** Hits on one target inside this window add up into one number (beams and shotguns hit many times). */
const MERGE_MS = 350;
const HP_PER_TICK = 50;
const S = { x: 0, y: 0, z: 0 };

/**
 * Arena view: a name and health bar over every living character, and numbers that float up from
 * whoever the local player damages or heals. Plain DOM over the canvas, placed from the camera each frame.
 */
export class WorldBars {
  private readonly root: HTMLDivElement;
  private readonly bars = new Map<number, Bar>();
  private readonly nums: FloatNum[] = [];
  private scatter = 0;
  /** Numbers shown so far, for tests. */
  numbersShown = 0;

  constructor(parent: HTMLElement) {
    this.root = h('div', null, 'world-bars', 'world-bars');
    // Under the rest of the interface: a bar never covers the action bar, the score or a panel.
    parent.insertBefore(this.root, parent.firstChild);
  }

  /** Ids of the characters that have a bar on screen right now. */
  get shown(): number[] {
    return [...this.bars].filter(([, b]) => !b.el.hidden).map(([id]) => id);
  }

  private make(id: number): Bar {
    const el = h('div', this.root, 'wbar', `wbar-${id}`);
    const name = h('span', el, 'wbar-name');
    const track = h('div', el, 'wbar-track');
    const fill = h('div', track, 'wbar-fill');
    const bonus = h('div', track, 'wbar-bonus');
    return { el, name, track, fill, bonus, x: 0, y: 0 };
  }

  update(camera: THREE.Camera, width: number, height: number, targets: readonly BarTarget[], now: number): void {
    const seen = new Set<number>();
    const placed: Bar[] = [];
    // Bars lower on the screen are placed first; one that would land on another is lifted above it.
    const rows = targets
      .map((t) => ({ t, s: { ...screenOf(camera, { x: t.pos.x, y: t.pos.y + t.height + 0.3, z: t.pos.z }, width, height, S) } }))
      .filter((r) => r.s.z < 1 && r.s.x > -80 && r.s.x < width + 80 && r.s.y > -40 && r.s.y < height + 80)
      .sort((a, b) => b.s.y - a.s.y);
    const rowH = Math.max(22, height * 0.04), rowW = Math.max(70, height * 0.13);
    for (const { t, s } of rows) {
      seen.add(t.id);
      let bar = this.bars.get(t.id);
      if (!bar) this.bars.set(t.id, (bar = this.make(t.id)));
      bar.x = s.x;
      bar.y = s.y;
      for (const other of placed) if (Math.abs(other.x - bar.x) < rowW && Math.abs(other.y - bar.y) < rowH) bar.y = other.y - rowH;
      placed.push(bar);
      bar.el.hidden = false;
      bar.el.style.transform = `translate(${bar.x.toFixed(1)}px, ${bar.y.toFixed(1)}px) translate(-50%, -100%)`;
      setData(bar.el, 'rel', t.rel);
      setText(bar.name, t.name);
      const total = Math.max(t.maxHealth, t.health + t.bonus, 1);
      bar.fill.style.width = `${(Math.max(0, t.health) / total) * 100}%`;
      bar.bonus.style.width = `${(Math.max(0, t.bonus) / total) * 100}%`;
      // Tougher heroes get a longer bar, and a notch every 50 health.
      bar.track.style.setProperty('--w', `${(3.6 + Math.min(500, t.maxHealth) / 180).toFixed(2)}rem`);
      bar.track.style.setProperty('--ticks', String(total / HP_PER_TICK));
      setData(bar.el, 'low', t.health < t.maxHealth * 0.3 ? '1' : '0');
    }
    for (const [id, bar] of this.bars) {
      if (seen.has(id)) continue;
      // Off screen or down: hidden. Gone from the room: removed.
      if (targets.some((t) => t.id === id)) bar.el.hidden = true;
      else {
        bar.el.remove();
        this.bars.delete(id);
      }
    }

    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i]!;
      if (now >= n.until) {
        n.el.remove();
        this.nums.splice(i, 1);
        continue;
      }
      const t = targets.find((x) => x.id === n.target);
      if (t) n.at = { x: t.pos.x, y: t.pos.y + t.height + 0.3, z: t.pos.z };
      screenOf(camera, n.at, width, height, S);
      const age = (now - n.born) / NUM_MS;
      // Numbers start just above the name and bar, and rise clear of them.
      const rise = height * 0.062 + (1 - (1 - age) * (1 - age)) * height * 0.06;
      const pop = age < 0.12 ? 1.5 - (age / 0.12) * 0.5 : 1;
      n.el.style.transform = `translate(${(S.x + n.dx).toFixed(1)}px, ${(S.y - rise).toFixed(1)}px) translate(-50%, -50%) scale(${pop.toFixed(2)})`;
      n.el.style.opacity = age > 0.7 ? ((1 - age) / 0.3).toFixed(2) : '1';
    }
  }

  /** Show `amount` floating up from a character. Repeated hits in quick succession add up. */
  number(target: number, amount: number, kind: 'dmg' | 'crit' | 'heal', at: { x: number; y: number; z: number }, now: number): void {
    let n = this.nums.find((x) => x.target === target && x.kind === kind && now - x.born < MERGE_MS);
    if (n) {
      n.amount += amount;
    } else {
      this.scatter = (this.scatter + 1) % 5;
      n = { el: h('div', this.root, `wnum ${kind}`, 'damage-number'), target, kind, amount, at: { ...at }, born: now, until: now + NUM_MS, dx: (this.scatter - 2) * 18 };
      n.el.style.opacity = '0';
      this.nums.push(n);
      this.numbersShown++;
    }
    const shown = Math.max(1, Math.round(n.amount));
    setText(n.el, kind === 'heal' ? `+${shown}` : String(shown));
  }

  clear(): void {
    for (const b of this.bars.values()) b.el.remove();
    this.bars.clear();
    for (const n of this.nums) n.el.remove();
    this.nums.length = 0;
  }
}
