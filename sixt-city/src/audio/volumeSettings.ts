/**
 * Player volume settings (loading-screen settings popover): three channels, each 0..1,
 * saved in localStorage so they survive a reload.
 * - music: SIXT FM radio and the loading-screen theme
 * - voice: AI voices (Cara and the intro caller over the realtime voice connection)
 * - sfx: everything else (engines, tyres, wind, crashes, phone ring, wasted sting, ...)
 */
export type VolumeChannel = 'music' | 'voice' | 'sfx';
export type VolumeSettings = Record<VolumeChannel, number>;

const STORAGE_KEY = 'sixt-city.volume';
const DEFAULTS: VolumeSettings = { music: 0.54, voice: 0.96, sfx: 0.42 };

type Listener = (settings: VolumeSettings) => void;

function clamp01(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}

function load(): VolumeSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<VolumeSettings>;
    return {
      music: clamp01(parsed.music, DEFAULTS.music),
      voice: clamp01(parsed.voice, DEFAULTS.voice),
      sfx: clamp01(parsed.sfx, DEFAULTS.sfx),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

class VolumeSettingsStore {
  private settings: VolumeSettings = load();
  private readonly listeners = new Set<Listener>();

  public get(): VolumeSettings {
    return this.settings;
  }

  public set(channel: VolumeChannel, value: number): void {
    const next = clamp01(value, this.settings[channel]);
    if (next === this.settings[channel]) return;
    this.settings = { ...this.settings, [channel]: next };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // storage unavailable (private mode): keep the value for this session only
    }
    for (const listener of this.listeners) listener(this.settings);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const volumeSettings = new VolumeSettingsStore();
