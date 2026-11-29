import { DEFAULT_OUTFIT, findMerch, Outfit, WARDROBE_SLOTS, WardrobeSlot } from './wardrobeCatalog';

const STORAGE_KEY = 'sixtcity.outfit';

function load(): Outfit {
  const outfit: Outfit = { ...DEFAULT_OUTFIT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<Outfit>) : null;
    if (stored) {
      for (const { slot } of WARDROBE_SLOTS) {
        const id = stored[slot];
        // unknown ids (old catalog) fall back to the slot's first entry
        if (typeof id === 'string') outfit[slot] = findMerch(slot, id).id;
      }
    }
  } catch {
    /* storage blocked or corrupt: default outfit */
  }
  return outfit;
}

/** What the player character currently wears (remembered across sessions). */
class WardrobeStore {
  private outfit: Outfit = typeof window === 'undefined' ? { ...DEFAULT_OUTFIT } : load();
  private readonly listeners = new Set<() => void>();

  public getOutfit = (): Outfit => this.outfit;

  public subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  public equip(slot: WardrobeSlot, id: string): void {
    const next = findMerch(slot, id).id;
    if (this.outfit[slot] === next) return;
    this.outfit = { ...this.outfit, [slot]: next };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.outfit));
    } catch {
      /* storage blocked */
    }
    for (const fn of this.listeners) fn();
  }
}

export const wardrobeStore = new WardrobeStore();
