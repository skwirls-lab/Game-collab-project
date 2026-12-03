import type { PadAction } from '../input/gamepad';

const FOCUSABLE = 'button, input, [data-interactive]';
/** Open screens, top-most first: a controller steers whichever of these is showing. */
const SCOPES = ['.net-error', '.settings', '.hero-select', '.lobby', '.landing'];

const visible = (e: HTMLElement): boolean => e.getClientRects().length > 0;
const centre = (e: HTMLElement): { x: number; y: number } => {
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/**
 * The best item to move focus to from `from` in a direction: the nearest one that lies that way,
 * with sideways distance counting double so focus tends to travel along rows and columns.
 * Positions are centres; `dir` is a unit step (x right, y down). Returns an index, or -1.
 */
export const pickInDirection = (from: { x: number; y: number }, items: readonly { x: number; y: number }[], dir: { x: number; y: number }): number => {
  let best = -1;
  let bestScore = Infinity;
  items.forEach((p, i) => {
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const along = dx * dir.x + dy * dir.y;
    const across = Math.abs(dx * dir.y) + Math.abs(dy * dir.x);
    // It has to be clearly that way, not merely a pixel further along.
    if (along < 4 || across > along * 3) return;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
};

const DIRS: Partial<Record<PadAction, { x: number; y: number }>> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** Controller navigation for the menus: move focus, confirm, go back. */
export class PadNav {
  private focused: HTMLElement | null = null;

  constructor(private readonly root: HTMLElement) {}

  private scope(): HTMLElement | null {
    for (const sel of SCOPES) {
      const e = this.root.querySelector<HTMLElement>(sel);
      if (e && visible(e)) return e;
    }
    return null;
  }

  private items(scope: HTMLElement): HTMLElement[] {
    return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => visible(e) && !(e as HTMLButtonElement).disabled);
  }

  private focus(e: HTMLElement | null): void {
    this.focused?.classList.remove('pad-focus');
    this.focused = e;
    if (!e) return;
    e.classList.add('pad-focus');
    e.focus({ preventScroll: true });
  }

  /** Drop the focus ring (the mouse or keyboard took over). */
  clear(): void {
    this.focused?.classList.remove('pad-focus');
    this.focused = null;
  }

  /** Handle one press. Returns false when no menu is open or the press meant nothing here. */
  handle(action: PadAction): boolean {
    const scope = this.scope();
    if (!scope) return false;
    const items = this.items(scope);
    const current = this.focused && items.includes(this.focused) ? this.focused : null;
    if (!current) this.clear();
    const fallback = items.find((e) => e.dataset.default !== undefined) ?? items[0] ?? null;

    const dir = DIRS[action];
    if (dir) {
      if (!current) {
        this.focus(fallback);
        return true;
      }
      // Left and right on a slider change its value instead of leaving it.
      if (current instanceof HTMLInputElement && current.type === 'range' && dir.x !== 0) {
        const span = Number(current.max) - Number(current.min);
        const step = Math.max(Number(current.step) || 1, span / 20);
        current.value = String(Math.min(Number(current.max), Math.max(Number(current.min), Number(current.value) + dir.x * step)));
        current.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      }
      const others = items.filter((e) => e !== current);
      const i = pickInDirection(centre(current), others.map(centre), dir);
      if (i >= 0) this.focus(others[i]!);
      return true;
    }
    if (action === 'confirm') {
      const target = current ?? fallback;
      if (!target) return false;
      if (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'range') this.focus(target);
      else target.click();
      return true;
    }
    if (action === 'start') {
      const go = items.find((e) => e.dataset.default !== undefined);
      go?.click();
      return !!go;
    }
    if (action === 'back') {
      const back = items.find((e) => e.dataset.back !== undefined);
      back?.click();
      return !!back;
    }
    return false;
  }
}
