import {
  RADIO_CUTOFF_CHASE,
  RADIO_CUTOFF_ON_FOOT,
  RADIO_ON_BY_DEFAULT,
  RADIO_TRACKS,
  RADIO_VOLUME_IN_CAR,
  RADIO_VOLUME_ON_FOOT,
  RadioTrack,
} from '../config/radioConfig';

/**
 * Procedural vehicle audio (Web Audio API, no sample files):
 * combustion engine (detuned oscillators -> waveshaper -> lowpass with idle "lope"),
 * electric motor whine, tyre squeal, wind/road noise and collision thuds.
 * Plus a radio: a fixed-order playlist of music files (see config/radioConfig.ts) on the same
 * master bus. It always plays (quiet on foot, louder in the car); R toggles it, N skips.
 * The AudioContext is created lazily on the first user gesture (browser autoplay policy).
 */
export interface VehicleAudioState {
  /** True while the player drives a car */
  active: boolean;
  /** Cockpit camera: muffle the engine a little */
  inside: boolean;
  electric: boolean;
  cylinders: number;
  rpm: number;
  /** 0..1 */
  throttle: number;
  /** m/s */
  speed: number;
  /** 0..1 tyre slip intensity */
  slip: number;
}

const MASTER_VOLUME = 0.5;

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private engOsc: Array<{ osc: OscillatorNode; mult: number }> = [];
  private lfo!: OscillatorNode;
  private lfoGain!: GainNode;
  private evOsc!: OscillatorNode;
  private evOsc2!: OscillatorNode;
  private evGain!: GainNode;
  private tyreGain!: GainNode;
  private tyreFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private noiseBuffer!: AudioBuffer;
  private muted = false;
  private suspended = false;
  // --- in-car radio (media file through the same master bus, so M mutes it too)
  private radioEl: HTMLAudioElement | null = null;
  private radioGain!: GainNode;
  private radioFilter!: BiquadFilterNode;
  private radioOn = RADIO_ON_BY_DEFAULT;
  private radioAvailable = RADIO_TRACKS.length > 0;
  private radioTrackIndex = 0;
  /** Consecutive tracks that failed to load; all failing = no radio */
  private radioFailures = 0;

  /** Must be called from a user gesture (click / key press). Safe to call repeatedly. */
  public start(): void {
    if (this.ctx) {
      if (!this.suspended) void this.ctx.resume();
      this.syncRadioPlayback();
      return;
    }
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER_VOLUME;
    this.master.connect(ctx.destination);

    // --- combustion engine
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engFilter.Q.value = 1.2;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 512 - 1) * 3.2);
    shaper.curve = curve;
    const pre = ctx.createGain();
    pre.gain.value = 0.6;
    const voices: Array<[OscillatorType, number, number]> = [
      ['sawtooth', 1, 0.6],
      ['square', 0.5, 0.45],
      ['sawtooth', 2.01, 0.2],
      ['triangle', 1.5, 0.25],
    ];
    for (const [type, mult, gain] of voices) {
      const osc = ctx.createOscillator();
      osc.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      osc.connect(g);
      g.connect(pre);
      osc.start();
      this.engOsc.push({ osc, mult });
    }
    // uneven firing "lope" at idle
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfoGain = ctx.createGain();
    this.lfoGain.gain.value = 0.25;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(pre.gain);
    this.lfo.start();
    pre.connect(shaper);
    shaper.connect(this.engFilter);
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.master);

    // --- electric motor whine
    this.evGain = ctx.createGain();
    this.evGain.gain.value = 0;
    this.evOsc = ctx.createOscillator();
    this.evOsc.type = 'sine';
    this.evOsc2 = ctx.createOscillator();
    this.evOsc2.type = 'triangle';
    const evOsc2Gain = ctx.createGain();
    evOsc2Gain.gain.value = 0.35;
    this.evOsc.connect(this.evGain);
    this.evOsc2.connect(evOsc2Gain);
    evOsc2Gain.connect(this.evGain);
    this.evGain.connect(this.master);
    this.evOsc.start();
    this.evOsc2.start();

    // --- shared noise source
    const len = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = (): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      src.start();
      return src;
    };

    // tyre squeal
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0;
    this.tyreFilter = ctx.createBiquadFilter();
    this.tyreFilter.type = 'bandpass';
    this.tyreFilter.frequency.value = 1500;
    this.tyreFilter.Q.value = 5;
    noise().connect(this.tyreFilter);
    this.tyreFilter.connect(this.tyreGain);
    this.tyreGain.connect(this.master);

    // wind + road roar
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 600;
    noise().connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);

    this.setupRadio(ctx);
  }

  private setupRadio(ctx: AudioContext): void {
    this.radioGain = ctx.createGain();
    this.radioGain.gain.value = 0;
    this.radioFilter = ctx.createBiquadFilter();
    this.radioFilter.type = 'lowpass';
    this.radioFilter.frequency.value = RADIO_CUTOFF_ON_FOOT;
    this.radioFilter.connect(this.radioGain);
    this.radioGain.connect(this.master);

    if (!this.currentTrack()) return;
    const el = new Audio();
    el.preload = 'auto';
    // Playlist: when a song ends, the next one in the fixed order starts (wraps around)
    el.addEventListener('ended', () => this.loadTrack(this.radioTrackIndex + 1));
    // Missing file: skip it; only when every track fails does the radio go silent
    el.addEventListener('error', () => {
      const failed = this.currentTrack();
      console.info(`[radio] ${failed?.url} not found, skipping`);
      this.radioFailures++;
      if (this.radioFailures >= RADIO_TRACKS.length) {
        this.radioAvailable = false;
        console.info('[radio] no music files found, playing without music');
        return;
      }
      this.loadTrack(this.radioTrackIndex + 1);
    });
    el.addEventListener('playing', () => {
      this.radioFailures = 0;
    });
    ctx.createMediaElementSource(el).connect(this.radioFilter);
    this.radioEl = el;
    this.loadTrack(0);
  }

  /** Switch the radio to a playlist entry (index wraps) and play it if the radio is on */
  private loadTrack(index: number): void {
    const el = this.radioEl;
    if (!el || RADIO_TRACKS.length === 0) return;
    this.radioTrackIndex = ((index % RADIO_TRACKS.length) + RADIO_TRACKS.length) % RADIO_TRACKS.length;
    el.src = RADIO_TRACKS[this.radioTrackIndex].url;
    el.load();
    this.syncRadioPlayback();
  }

  private syncRadioPlayback(): void {
    const el = this.radioEl;
    if (!el || !this.radioAvailable) return;
    if (this.radioOn && !this.suspended) {
      el.play().catch(() => {
        /* autoplay blocked or file missing: ignore, retried on next start() */
      });
    } else {
      el.pause();
    }
  }

  private currentTrack(): RadioTrack | null {
    return RADIO_TRACKS[this.radioTrackIndex] ?? null;
  }

  public isRadioOn(): boolean {
    return this.radioOn && this.radioAvailable;
  }

  /** Switch the radio off (the "Radio off" slot of the radio wheel) */
  public turnRadioOff(): void {
    this.radioOn = false;
    this.syncRadioPlayback();
  }

  /** Toggle the radio; returns the now-playing track, or null when off / unavailable */
  public toggleRadio(): RadioTrack | null {
    this.radioOn = !this.radioOn;
    this.syncRadioPlayback();
    return this.isRadioOn() ? this.currentTrack() : null;
  }

  /**
   * Skip to the next song in the fixed playlist order (wraps around).
   * Also switches the radio on if it was off. Returns the now-playing track.
   */
  public nextTrack(): RadioTrack | null {
    if (!this.radioAvailable) return null;
    this.radioOn = true;
    if (this.radioEl) {
      this.loadTrack(this.radioTrackIndex + 1);
    } else {
      // audio not started yet (no user gesture so far): just advance the index
      this.radioTrackIndex = (this.radioTrackIndex + 1) % RADIO_TRACKS.length;
    }
    return this.currentTrack();
  }

  /**
   * Tune straight to a playlist entry (radio wheel). Switches the radio on;
   * re-selecting the song that is already playing keeps it running.
   */
  public selectTrack(index: number): RadioTrack | null {
    if (!this.radioAvailable || RADIO_TRACKS.length === 0) return null;
    const wrapped = ((index % RADIO_TRACKS.length) + RADIO_TRACKS.length) % RADIO_TRACKS.length;
    this.radioOn = true;
    if (!this.radioEl) {
      this.radioTrackIndex = wrapped;
    } else if (wrapped !== this.radioTrackIndex) {
      this.loadTrack(wrapped);
    } else {
      this.syncRadioPlayback();
    }
    return this.currentTrack();
  }

  public getTrackIndex(): number {
    return this.radioTrackIndex;
  }

  public hasRadio(): boolean {
    return this.radioAvailable;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : MASTER_VOLUME;
  }

  /** Pause all sound while menus (booking) are open */
  public setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (!this.ctx) return;
    if (suspended) void this.ctx.suspend();
    else void this.ctx.resume();
    this.syncRadioPlayback();
  }

  public update(s: VehicleAudioState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const k = 0.06;
    const on = s.active ? 1 : 0;

    if (s.electric) {
      this.engGain.gain.setTargetAtTime(0, t, k);
      // motor whine rises with speed, slightly louder under load
      const f = 140 + s.speed * 38;
      this.evOsc.frequency.setTargetAtTime(f, t, 0.05);
      this.evOsc2.frequency.setTargetAtTime(f * 1.5, t, 0.05);
      const vol = on * (0.015 + Math.min(1, s.speed / 40) * 0.05 + s.throttle * 0.03);
      this.evGain.gain.setTargetAtTime(vol * (s.inside ? 0.6 : 1), t, k);
    } else {
      this.evGain.gain.setTargetAtTime(0, t, k);
      // half of the four-stroke firing frequency
      const f = Math.max(18, (s.rpm / 60) * (s.cylinders / 4));
      for (const { osc, mult } of this.engOsc) osc.frequency.setTargetAtTime(f * mult, t, 0.03);
      this.lfo.frequency.setTargetAtTime(f / 4, t, 0.05);
      this.lfoGain.gain.setTargetAtTime(s.rpm < 1500 ? 0.3 : 0.1, t, 0.2);
      this.engFilter.frequency.setTargetAtTime(
        (220 + s.rpm * 0.22 + s.throttle * 1500) * (s.inside ? 0.7 : 1),
        t,
        k
      );
      this.engGain.gain.setTargetAtTime(
        on * (0.1 + s.throttle * 0.2 + (s.rpm / 6800) * 0.08),
        t,
        k
      );
    }

    this.tyreGain.gain.setTargetAtTime(on * Math.min(0.2, s.slip * 0.22), t, 0.05);
    this.tyreFilter.frequency.setTargetAtTime(1200 + Math.min(900, s.speed * 18), t, 0.1);
    this.windGain.gain.setTargetAtTime(on * Math.min(0.3, Math.pow(s.speed / 60, 1.6) * 0.3), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(350 + s.speed * 22, t, 0.1);

    // radio: full in the cockpit, slightly dulled in chase view, quiet and muffled on foot
    const radioVol = s.active ? RADIO_VOLUME_IN_CAR : RADIO_VOLUME_ON_FOOT;
    const cutoff = !s.active ? RADIO_CUTOFF_ON_FOOT : s.inside ? 20000 : RADIO_CUTOFF_CHASE;
    this.radioGain.gain.setTargetAtTime(this.isRadioOn() ? radioVol : 0, t, 0.25);
    this.radioFilter.frequency.setTargetAtTime(cutoff, t, 0.25);
  }

  /** Short low-passed noise burst for collisions and car doors */
  public thud(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260 + strength * 60;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(Math.min(0.9, 0.12 + strength * 0.07), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }

  /**
   * Upgrade pickup jingle: a quick bright arpeggio (vouchers get a coin-like double ping,
   * protection a calmer major chord); refused pickups a short low buzz.
   */
  public pickup(kind: 'extra' | 'protection' | 'voucher' | 'reject'): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t0 = ctx.currentTime;
    const notes: Record<typeof kind, number[]> = {
      extra: [659.25, 987.77, 1318.5],
      protection: [523.25, 659.25, 783.99, 1046.5],
      voucher: [1567.98, 2093.0],
      reject: [196, 155.56],
    };
    const step = kind === 'voucher' ? 0.085 : kind === 'reject' ? 0.09 : 0.055;
    notes[kind].forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = kind === 'reject' ? 'square' : i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      const t = t0 + i * step;
      const peak = kind === 'reject' ? 0.06 : 0.14;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'reject' ? 0.16 : 0.42));
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  public dispose(): void {
    if (this.radioEl) {
      this.radioEl.pause();
      this.radioEl.removeAttribute('src');
      this.radioEl = null;
    }
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }
}
