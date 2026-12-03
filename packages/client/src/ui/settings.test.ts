import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, sanitizeSettings, saveSettings } from './settings';

const memoryStore = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
};

describe('settings', () => {
  it('falls back to defaults for missing, broken or absent storage', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStore())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStore({ [SETTINGS_KEY]: '{not json' }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings({ getItem: () => { throw new Error('denied'); }, setItem: () => undefined })).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps numbers to their limits and rejects unknown values', () => {
    const s = sanitizeSettings({ sensitivity: 99, fov: 20, volume: -1, quality: 'ultra', words: 'yes' });
    expect(s).toEqual({ sensitivity: 3, fov: 60, volume: 0, quality: '', words: true, padSensitivity: 1, invertY: false });
    expect(sanitizeSettings({ padSensitivity: 0.01, invertY: true })).toMatchObject({ padSensitivity: 0.2, invertY: true });
    expect(sanitizeSettings({ fov: 91.6, sensitivity: Number.NaN, volume: '0.5' })).toMatchObject({ fov: 92, sensitivity: 1, volume: DEFAULT_SETTINGS.volume });
  });

  it('round-trips through storage', () => {
    const store = memoryStore();
    const mine = { sensitivity: 1.5, fov: 95, volume: 0.25, quality: 'high' as const, words: false, padSensitivity: 1.4, invertY: true };
    saveSettings(store, mine);
    expect(loadSettings(store)).toEqual(mine);
    // A failing store does not throw.
    expect(() => saveSettings({ getItem: () => null, setItem: () => { throw new Error('full'); } }, mine)).not.toThrow();
  });
});
