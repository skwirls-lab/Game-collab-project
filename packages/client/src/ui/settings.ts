import { h } from './dom';

export type QualitySetting = 'low' | 'medium' | 'high';

export interface Settings {
  /** Multiplier on the base mouse sensitivity. */
  sensitivity: number;
  /** Vertical field of view in degrees. */
  fov: number;
  /** Master volume, 0..1. */
  volume: number;
  /** Empty means "let the game decide". */
  quality: QualitySetting | '';
  /** Comic sound-words (POW!, KO!) in the world. */
  words: boolean;
  /** Multiplier on the controller's turn rate. */
  padSensitivity: number;
  /** Controller: pushing the stick up looks down. */
  invertY: boolean;
}

export const SETTINGS_KEY = 'shattered-coast.settings';
export const NAME_KEY = 'shattered-coast.name';
export const SETTING_LIMITS = { sensitivity: [0.2, 3], fov: [60, 100], volume: [0, 1], padSensitivity: [0.2, 3] } as const;
export const DEFAULT_SETTINGS: Settings = { sensitivity: 1, fov: 80, volume: 0.8, quality: '', words: true, padSensitivity: 1, invertY: false };

const clamp = (v: unknown, [lo, hi]: readonly [number, number], fallback: number): number => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Turn whatever was stored into valid settings. */
export const sanitizeSettings = (raw: unknown, defaults: Settings = DEFAULT_SETTINGS): Settings => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    sensitivity: clamp(r.sensitivity, SETTING_LIMITS.sensitivity, defaults.sensitivity),
    fov: Math.round(clamp(r.fov, SETTING_LIMITS.fov, defaults.fov)),
    volume: clamp(r.volume, SETTING_LIMITS.volume, defaults.volume),
    quality: r.quality === 'low' || r.quality === 'medium' || r.quality === 'high' ? r.quality : defaults.quality,
    words: typeof r.words === 'boolean' ? r.words : defaults.words,
    padSensitivity: clamp(r.padSensitivity, SETTING_LIMITS.padSensitivity, defaults.padSensitivity),
    invertY: typeof r.invertY === 'boolean' ? r.invertY : defaults.invertY,
  };
};

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Storage can be missing or refuse (private windows); the game then runs on defaults. */
export const browserStore = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export const loadSettings = (store: Store | null, defaults: Settings = DEFAULT_SETTINGS): Settings => {
  try {
    const text = store?.getItem(SETTINGS_KEY);
    return sanitizeSettings(text ? JSON.parse(text) : null, defaults);
  } catch {
    return { ...defaults };
  }
};

export const saveSettings = (store: Store | null, s: Settings): void => {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Nothing to do: the setting still applies for this visit.
  }
};

export interface SettingsDeps {
  store: Store | null;
  initial: Settings;
  /** The quality the game is actually running at. */
  activeQuality: QualitySetting;
  /** In the arena view the mouse is a cursor and the lens is fixed: the look settings are left out. */
  view?: 'arena' | 'fp';
  /** Apply a change straight away. */
  apply: (s: Settings) => void;
  /** Quality needs a fresh renderer: reload the page at this tier. */
  reloadWithQuality: (q: QualitySetting) => void;
}

/** The settings panel (Esc or the gear button). Changes apply live and are saved as they are made. */
export class SettingsPanel {
  readonly el: HTMLDivElement;
  readonly value: Settings;
  private readonly applyBtn: HTMLButtonElement;
  private readonly padStatus: HTMLDivElement;
  private pendingQuality: QualitySetting;
  onClose: (() => void) | null = null;

  constructor(
    parent: HTMLElement,
    private readonly deps: SettingsDeps,
  ) {
    this.value = { ...deps.initial };
    this.pendingQuality = deps.activeQuality;
    this.el = h('div', parent, 'modal settings', 'settings');
    this.el.hidden = true;
    const panel = h('div', this.el, 'panel settings-panel');
    const head = h('div', panel, 'panel-row spread');
    h('div', head, 'panel-title', '', 'Settings');
    const close = h('button', head, 'btn btn-small', 'settings-close', 'Close');
    close.dataset.cue = 'ui.back';
    close.dataset.back = '';
    close.dataset.default = '';
    close.onclick = () => this.close();

    const arena = deps.view === 'arena';
    const LOOK_ONLY: readonly string[] = ['sensitivity', 'fov', 'padSensitivity', 'invertY'];
    const slider = (label: string, key: 'sensitivity' | 'fov' | 'volume' | 'padSensitivity', step: number, show: (v: number) => string): void => {
      const [min, max] = SETTING_LIMITS[key];
      const row = h('label', panel, 'setting-row');
      row.hidden = arena && LOOK_ONLY.includes(key);
      h('span', row, 'setting-label', '', label);
      const input = h('input', row, 'setting-slider', `setting-${key}`);
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(this.value[key]);
      const out = h('span', row, 'setting-value', `setting-${key}-value`, show(this.value[key]));
      input.addEventListener('input', () => {
        this.value[key] = sanitizeSettings({ ...this.value, [key]: Number(input.value) }, this.value)[key];
        out.textContent = show(this.value[key]);
        this.commit();
      });
      // Arrow keys on a slider must not also steer the game.
      input.addEventListener('keydown', (e) => e.code !== 'Escape' && e.stopPropagation());
    };
    slider('Mouse sensitivity', 'sensitivity', 0.05, (v) => `${v.toFixed(2)}×`);
    slider('Field of view', 'fov', 1, (v) => `${v}°`);
    slider('Master volume', 'volume', 0.01, (v) => `${Math.round(v * 100)}%`);

    const qRow = h('div', panel, 'setting-row');
    h('span', qRow, 'setting-label', '', 'Quality');
    const seg = h('div', qRow, 'segmented', 'setting-quality');
    const qButtons = (['low', 'medium', 'high'] as const).map((q) => {
      const b = h('button', seg, 'btn btn-small seg', `setting-quality-${q}`, q);
      b.onclick = () => {
        this.pendingQuality = q;
        paint();
      };
      return [q, b] as const;
    });
    this.applyBtn = h('button', qRow, 'btn btn-small btn-go', 'setting-quality-apply', 'Apply');
    this.applyBtn.onclick = () => {
      this.value.quality = this.pendingQuality;
      this.commit();
      deps.reloadWithQuality(this.pendingQuality);
    };
    const paint = (): void => {
      for (const [q, b] of qButtons) b.classList.toggle('on', q === this.pendingQuality);
      this.applyBtn.hidden = this.pendingQuality === deps.activeQuality;
      seg.dataset.value = this.pendingQuality;
    };
    paint();
    h('div', panel, 'panel-note', '', 'Changing quality reloads the page.');

    const check = (label: string, key: 'words' | 'invertY', on: string): void => {
      const row = h('label', panel, 'setting-row');
      row.hidden = arena && LOOK_ONLY.includes(key);
      h('span', row, 'setting-label', '', label);
      const box = h('input', row, 'setting-check', `setting-${key}`);
      box.type = 'checkbox';
      box.checked = this.value[key];
      const out = h('span', row, 'setting-value', '', this.value[key] ? on : 'off');
      box.addEventListener('change', () => {
        this.value[key] = box.checked;
        out.textContent = this.value[key] ? on : 'off';
        this.commit();
      });
    };
    check('Comic sound-words', 'words', 'POW! on');

    h('div', panel, 'divider', '', 'Controller');
    this.padStatus = h('div', panel, 'panel-note pad-status', 'pad-status', 'No controller found. Plug one in and press any button.');
    slider('Stick look speed', 'padSensitivity', 0.05, (v) => `${v.toFixed(2)}×`);
    check('Invert look up / down', 'invertY', 'inverted');
    // A click outside the panel closes it.
    this.el.addEventListener('mousedown', (e) => {
      if (e.target === this.el) this.close();
    });
  }

  private commit(): void {
    saveSettings(this.deps.store, this.value);
    this.deps.apply(this.value);
  }

  /** Say which controller is connected, or that none is. */
  setPad(name: string): void {
    this.padStatus.textContent = name ? `Connected: ${name}` : 'No controller found. Plug one in and press any button.';
  }

  get open(): boolean {
    return !this.el.hidden;
  }
  show(): void {
    this.el.hidden = false;
  }
  close(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.onClose?.();
  }
  toggle(): void {
    if (this.open) this.close();
    else this.show();
  }
}
