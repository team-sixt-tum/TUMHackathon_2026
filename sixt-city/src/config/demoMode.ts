/**
 * Demo mode (loading-screen settings): a fixed, repeatable run for presentations.
 * - the intro call with Rico stays as it is
 * - right after it a car pulls up next to the player, already facing the Item Drive, ready to carjack
 * - Cara rings as soon as the player gets into a car for the second time and follows a fixed script (ski trip with a child: child seat, snow chains, ski rack)
 * - the pet pass is the last item on the Item Drive (the dog the player "forgot")
 * - the booking form comes pre-filled with the demo driver
 * Saved in localStorage so it survives the reload of a city switch.
 */
const STORAGE_KEY = 'sixt-city.demoMode';

export const DEMO_DRIVER = {
  firstName: 'Simon',
  lastName: 'Paul',
  email: 'mail@simon-paul.com',
} as const;

/** Cara's fixed lines in demo mode */
export const DEMO_CARA_LINES = {
  greeting: "Hey, I'm Cara! How can I help you? What trip are you planning?",
  reply:
    "Skiing with your kid, love it! I'm adding a child seat, snow chains and a ski rack to your booking. Have a great ride!",
  /** what the player is expected to answer (used when they tap instead of talking) */
  playerAnswer: "I'm planning to go skiing with my child.",
} as const;

/** Items Cara books in demo mode, by catalog key */
export const DEMO_CARA_ITEMS = ['addon:CS', 'addon:SC', 'addon:SR'] as const;
/** Item moved to the end of the Item Drive in demo mode: the pet pass for the "forgotten" dog */
export const DEMO_LAST_ITEM = 'addon:VB';

type Listener = (on: boolean) => void;

function load(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

class DemoModeStore {
  private on = load();
  private readonly listeners = new Set<Listener>();

  public get(): boolean {
    return this.on;
  }

  public set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    try {
      window.localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
    } catch {
      // storage unavailable: demo mode for this page only
    }
    for (const listener of this.listeners) listener(on);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const demoMode = new DemoModeStore();
