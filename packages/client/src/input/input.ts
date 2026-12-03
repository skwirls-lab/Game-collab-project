import { Btn } from '@game/shared';
import type { RawInput } from '../core/netClient';

/** Things a click is meant for; clicking them never grabs the mouse. */
const INTERACTIVE = 'button, input, select, textarea, a, label, [data-interactive]';

const KEY_BUTTONS: Record<string, number> = {
  Space: Btn.Jump,
  ShiftLeft: Btn.Ability1,
  KeyE: Btn.Ability2,
  KeyQ: Btn.Ultimate,
  KeyR: Btn.Reload,
};

/** Keyboard and mouse state for the local player. Mouse look needs pointer lock. */
export class Input {
  yaw = 0;
  pitch = 0;
  /** Radians per pixel of mouse movement. */
  sensitivity = 0.0022;
  private readonly keys = new Set<string>();
  private mouseButtons = 0;
  /** Buttons pressed since the last sample, so a quick tap between ticks is not lost. */
  private tapped = 0;
  enabled = true;
  /** True when the game itself let go of the mouse (a panel opened), as opposed to the player pressing Esc. */
  released = false;
  /** Set by the game: true while play wants the mouse (in a match, no panel open). A click then takes pointer lock. */
  wantsMouse = false;
  /** How many times pointer lock has been asked for (tests read this: a headless browser may refuse the lock itself). */
  lockRequests = 0;
  /** Fired for non-gameplay keys (menus, debug). */
  onKey: ((code: string) => void) | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      const b = KEY_BUTTONS[e.code];
      if (b) this.tapped |= b;
      if (e.code === 'Tab' || e.code === 'F3' || (this.locked && e.code === 'Space')) e.preventDefault();
      this.onKey?.(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseButtons = 0;
    });
    // Listen on the window, not the canvas: HUD layers sit over the canvas, and a click anywhere in the
    // game view must reach us whatever is drawn there. Clicks on real controls are left alone.
    window.addEventListener('mousedown', (e) => {
      if (!this.locked) {
        const control = e.target instanceof Element && e.target.closest(INTERACTIVE);
        if (this.wantsMouse && !control) this.requestLock();
        return;
      }
      if (e.button === 0) {
        this.mouseButtons |= Btn.Primary;
        this.tapped |= Btn.Primary;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseButtons &= ~Btn.Primary;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      this.yaw -= e.movementX * this.sensitivity;
      this.pitch -= e.movementY * this.sensitivity;
      const limit = Math.PI / 2 - 0.02;
      this.pitch = Math.max(-limit, Math.min(limit, this.pitch));
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }
  requestLock(): void {
    this.released = false;
    this.lockRequests++;
    // Pointer lock can be refused (no user gesture, headless browser); that is not an error.
    Promise.resolve(this.canvas.requestPointerLock?.()).catch(() => undefined);
  }
  releaseLock(): void {
    if (!this.locked) return;
    this.released = true;
    document.exitPointerLock();
  }
  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** The input for one simulation tick. */
  sample(): RawInput {
    if (!this.enabled) {
      this.tapped = 0;
      return { moveX: 0, moveZ: 0, yaw: this.yaw, pitch: this.pitch, buttons: 0 };
    }
    const k = this.keys;
    let buttons = this.mouseButtons | this.tapped;
    for (const code in KEY_BUTTONS) if (k.has(code)) buttons |= KEY_BUTTONS[code]!;
    this.tapped = 0;
    return {
      moveX: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0),
      moveZ: (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0),
      yaw: this.yaw,
      pitch: this.pitch,
      buttons,
    };
  }
}
