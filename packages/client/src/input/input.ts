import { Btn } from '@game/shared';
import type { RawInput } from '../core/netClient';
import { Pad, PadPresses, nextDevice, padActive, padButtons, padHeld, stickLook, stickMove, type Device, type PadAction } from './gamepad';

/** Things a click is meant for; clicking them never grabs the mouse. */
const INTERACTIVE = 'button, input, select, textarea, a, label, [data-interactive]';

const KEY_BUTTONS: Record<string, number> = {
  Space: Btn.Jump,
  ShiftLeft: Btn.Ability1,
  KeyE: Btn.Ability2,
  KeyQ: Btn.Ultimate,
  KeyR: Btn.Reload,
};

const PITCH_LIMIT = Math.PI / 2 - 0.02;

/** The first connected pad the browser reports, or null. Browsers leave gaps (null entries) in the list. */
const firstPad = (): Gamepad | null => {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
  for (const p of navigator.getGamepads()) if (p && p.connected) return p;
  return null;
};

/**
 * Keyboard, mouse and controller state for the local player. Mouse look needs pointer lock; a
 * controller does not. Whichever device was touched last is the one in use.
 */
/** How long a tapped button stays down at least, so a quick press survives a hitch. */
const TAP_HOLD_MS = 120;

export class Input {
  yaw = 0;
  pitch = 0;
  /** Radians per pixel of mouse movement. */
  sensitivity = 0.0022;
  private readonly keys = new Set<string>();
  private mouseButtons = 0;
  /** Buttons pressed since the last sample, so a quick tap between ticks is not lost. */
  private tapped = 0;
  /** When the held taps were first read by a tick (0: not yet), and in how many frames since. */
  private tapSampledAt = 0;
  private tapFrames = 0;
  private tapReadThisFrame = false;
  /** True while a panel has the controls. Asked at the moment of each key press and each sample, not once a frame. */
  blocked: () => boolean = () => false;
  get enabled(): boolean {
    return !this.blocked();
  }
  /** A new tap starts its own hold, and keeps any earlier tap alive with it. */
  private tap(buttons: number): void {
    // A key pressed while a panel is open belongs to the panel: it must not fire when the panel closes.
    if (this.blocked()) return;
    this.tapped |= buttons;
    this.tapSampledAt = 0;
    this.tapFrames = 0;
  }
  /** True when the game itself let go of the mouse (a panel opened), as opposed to the player pressing Esc. */
  released = false;
  /** Set by the game: true while play wants the mouse (in a match, no panel open). A click then takes pointer lock. */
  wantsMouse = false;
  /** How many times pointer lock has been asked for (tests read this: a headless browser may refuse the lock itself). */
  lockRequests = 0;
  /** Fired for non-gameplay keys (menus, debug). */
  onKey: ((code: string) => void) | null = null;
  /** The device used last. */
  device: Device = 'kbm';
  onDevice: ((d: Device) => void) | null = null;
  /** Controller look: a multiplier on the base turn rate, and whether pushing up looks down. */
  padSensitivity = 1;
  padInvertY = false;
  /** Fired for controller presses that are not gameplay: menus, panels and focus. */
  onPad: ((action: PadAction) => void) | null = null;
  /** The controller in use, by its browser-reported name; empty when there is none. */
  padName = '';
  onPadConnection: ((name: string) => void) | null = null;
  /** Back / View is held (the scoreboard). */
  padBoard = false;
  private padMove = { moveX: 0, moveZ: 0 };
  private padHeldButtons = 0;
  /** Buttons that were down when play resumed (the A that pressed "Ready"): ignored until let go. */
  private padSuppress = 0;
  private readonly padPresses = new PadPresses();
  private kbmUsed = false;
  private lastPadAt = 0;
  /**
   * Arena view: the mouse is a visible cursor that points at the ground. No pointer lock is taken,
   * a click in the game view fires, and the sticks do not turn the view: the game works out yaw and
   * pitch from `mouse` or `padAim` and writes them to `yaw` and `pitch` itself.
   */
  freeAim = false;
  /** Where the cursor is in the window, in CSS pixels. `seen` is false until the mouse first moves. */
  readonly mouse = { x: 0, y: 0, seen: false };
  /** The right stick as read last, before any deadzone. */
  readonly padAim = { x: 0, y: 0 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.kbmUsed = true;
      this.keys.add(e.code);
      const b = KEY_BUTTONS[e.code];
      if (b) this.tap(b);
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
      this.kbmUsed = true;
      this.trackMouse(e);
      const control = e.target instanceof Element && e.target.closest(INTERACTIVE);
      if (this.freeAim) {
        // The cursor is free: a click on the game view is a shot, a click on a control is that control's.
        if (e.button === 0 && this.wantsMouse && this.enabled && !control) {
          this.mouseButtons |= Btn.Primary;
          this.tap(Btn.Primary);
        }
        return;
      }
      if (!this.locked) {
        if (this.wantsMouse && !control) this.requestLock();
        return;
      }
      if (e.button === 0) {
        this.mouseButtons |= Btn.Primary;
        this.tap(Btn.Primary);
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseButtons &= ~Btn.Primary;
    });
    window.addEventListener('mousemove', (e) => {
      // A nudge of the desk is not a change of device; a deliberate movement is.
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 3) this.kbmUsed = true;
      this.trackMouse(e);
      if (!this.locked || !this.enabled) return;
      this.yaw -= e.movementX * this.sensitivity;
      this.pitch -= e.movementY * this.sensitivity;
      this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private trackMouse(e: MouseEvent): void {
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    this.mouse.seen = true;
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

  /**
   * Read the controller. Call once a frame: looking is applied here, scaled by the time since the
   * last call, so it is as smooth as the frame rate and no faster on a fast machine.
   */
  pollGamepad(now: number): void {
    // Taps that the last frame's ticks have seen are over; ones that arrived since are still to come.
    // A tap is held for at least two frames' worth of ticks and at least TAP_HOLD_MS. After a slow frame
    // the first ticks of a batch reach the server too late to count, and on a bad one the whole batch can.
    if (this.tapReadThisFrame) {
      this.tapReadThisFrame = false;
      this.tapFrames++;
      if (this.tapFrames >= 2 && now - this.tapSampledAt >= TAP_HOLD_MS) this.tapped = 0;
    }
    const dt = Math.min(0.1, Math.max(0, (now - this.lastPadAt) / 1000));
    this.lastPadAt = now;
    const pad = firstPad();
    const name = pad ? pad.id || 'Controller' : '';
    if (name !== this.padName) {
      this.padName = name;
      this.onPadConnection?.(name);
    }
    const buttons = pad ? pad.buttons.map((b) => b.value) : [];
    const axes = pad ? [...pad.axes] : [];
    const used = { kbm: this.kbmUsed, gamepad: padActive(buttons, axes) };
    this.kbmUsed = false;
    const device = pad ? nextDevice(this.device, used) : 'kbm';
    if (device !== this.device) {
      this.device = device;
      this.onDevice?.(device);
    }
    this.padAim.x = pad ? (axes[2] ?? 0) : 0;
    this.padAim.y = pad ? (axes[3] ?? 0) : 0;
    if (!pad) {
      this.padMove = { moveX: 0, moveZ: 0 };
      this.padHeldButtons = 0;
      this.padBoard = false;
      return;
    }
    this.padBoard = (buttons[Pad.Back] ?? 0) >= 0.5;
    const held = padHeld(buttons, axes);
    for (const action of this.padPresses.step(held, now)) this.onPad?.(action);
    if (!this.enabled) {
      this.padMove = { moveX: 0, moveZ: 0 };
      this.padHeldButtons = 0;
      this.padSuppress = padButtons(buttons);
      return;
    }
    this.padMove = stickMove(axes[0] ?? 0, axes[1] ?? 0);
    this.padSuppress &= padButtons(buttons);
    const down = padButtons(buttons) & ~this.padSuppress;
    // A press between two simulation ticks still counts, as it does for keys.
    if (down & ~this.padHeldButtons) this.tap(down & ~this.padHeldButtons);
    this.padHeldButtons = down;
    if (this.freeAim) return;
    const turn = stickLook(axes[2] ?? 0, axes[3] ?? 0, dt, { sensitivity: this.padSensitivity, invertY: this.padInvertY });
    this.yaw += turn.yaw;
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + turn.pitch));
  }

  /** The input for one simulation tick. */
  sample(): RawInput {
    if (!this.enabled) {
      this.tapped = 0;
      return { moveX: 0, moveZ: 0, yaw: this.yaw, pitch: this.pitch, buttons: 0 };
    }
    const k = this.keys;
    let buttons = this.mouseButtons | this.tapped | this.padHeldButtons;
    for (const code in KEY_BUTTONS) if (k.has(code)) buttons |= KEY_BUTTONS[code]!;
    // A tap stays down for every tick sampled in this frame. After a slow frame the first ticks of the
    // batch reach the server too late to count, and a press that lived on only one of them would be lost.
    if (this.tapped && !this.tapReadThisFrame) {
      this.tapReadThisFrame = true;
      if (this.tapSampledAt === 0) this.tapSampledAt = performance.now();
    }
    // Keys and stick add up (and are capped), so either works without a mode switch.
    const moveX = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + this.padMove.moveX;
    const moveZ = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0) + this.padMove.moveZ;
    return {
      moveX: Math.max(-1, Math.min(1, moveX)),
      moveZ: Math.max(-1, Math.min(1, moveZ)),
      yaw: this.yaw,
      pitch: this.pitch,
      buttons,
    };
  }
}
