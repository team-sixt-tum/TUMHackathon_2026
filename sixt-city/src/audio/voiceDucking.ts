/**
 * Centralized, token-based voice ducking coordinator.
 *
 * Any voice call, active speech turn, push-to-talk mic window, or incoming call ringtone
 * acquires a ducking level under its own token ID and releases it on cleanup.
 * Both GameAudio (SIXT FM radio + engine/SFX) and useLoadingMusic subscribe here,
 * guaranteeing that multiple voice sources never clobber each other and that radio track
 * changes, car enter/exit, or camera toggles can never undo active ducking.
 */
export type VoiceDuckLevel = 'none' | 'ringing' | 'call' | 'speaking';

const LEVEL_RANK: Record<VoiceDuckLevel, number> = {
  none: 0,
  ringing: 1,
  call: 2,
  speaking: 3,
};

type Listener = (level: VoiceDuckLevel) => void;

class VoiceDuckingStore {
  private readonly tokens = new Map<string, Exclude<VoiceDuckLevel, 'none'>>();
  private readonly listeners = new Set<Listener>();
  private current: VoiceDuckLevel = 'none';

  public acquire(id: string, level: Exclude<VoiceDuckLevel, 'none'>): void {
    if (this.tokens.get(id) === level) return;
    this.tokens.set(id, level);
    this.recompute();
  }

  public release(id: string): void {
    if (!this.tokens.delete(id)) return;
    this.recompute();
  }

  public getLevel(): VoiceDuckLevel {
    return this.current;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private recompute(): void {
    let next: VoiceDuckLevel = 'none';
    for (const level of this.tokens.values()) {
      if (LEVEL_RANK[level] > LEVEL_RANK[next]) {
        next = level;
      }
    }
    if (next === this.current) return;
    this.current = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }
}

export const voiceDucking = new VoiceDuckingStore();
