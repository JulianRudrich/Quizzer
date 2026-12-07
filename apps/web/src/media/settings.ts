import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

/** How loud clips and sound effects are on this device; kept in localStorage. */
export interface SoundSettings {
  /** 0…1 */
  volume: number;
  effects: boolean;
}

const STORAGE_KEY = 'dinopardy:sound';
const DEFAULTS: SoundSettings = { volume: 0.8, effects: true };

function load(): SoundSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<SoundSettings>;
    const volume = Number(parsed.volume);
    return {
      volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : DEFAULTS.volume,
      effects: typeof parsed.effects === 'boolean' ? parsed.effects : DEFAULTS.effects,
    };
  } catch {
    // Storage blocked or garbage in it: the defaults will do.
    return DEFAULTS;
  }
}

export const soundSettings = createStore<SoundSettings>(() => load());

soundSettings.subscribe((settings) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Not stored; the setting holds until the page is closed.
  }
});

export function useSoundSettings<T>(selector: (settings: SoundSettings) => T): T {
  return useStore(soundSettings, selector);
}
