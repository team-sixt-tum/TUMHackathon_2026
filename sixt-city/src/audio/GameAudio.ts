import {
  MUSIC_DUCK_CALL,
  MUSIC_DUCK_RINGING,
  MUSIC_DUCK_SPEAKING,
  RADIO_CUTOFF_CALL,
  RADIO_CUTOFF_CHASE,
  RADIO_CUTOFF_ON_FOOT,
  RADIO_CUTOFF_RINGING,
  RADIO_CUTOFF_SPEAKING,
  RADIO_ON_BY_DEFAULT,
  RADIO_TRACKS,
  RADIO_VOLUME_CALL_CAP,
  RADIO_VOLUME_IN_CAR,
  RADIO_VOLUME_ON_FOOT,
  RadioTrack,
  SFX_DUCK_CALL,
  SFX_DUCK_RINGING,
  SFX_DUCK_SPEAKING,
} from '../config/radioConfig';
import { voiceDucking, VoiceDuckLevel } from './voiceDucking';

/**
 * Procedural vehicle audio (Web Audio API, no sample files):
 * combustion engine (detuned oscillators -> waveshaper -> lowpass with idle "lope"),
 * electric motor whine, tyre squeal, wind/road noise and collision thuds.
 * Plus a radio: a fixed-order playlist of music files (see config/radioConfig.ts) on its own
 * music ducking bus alongside the SFX bus, feeding a limited master bus.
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
  /** 0..1 ambient crackling fire intensity from nearby/active burning car */
  fireIntensity?: number;
  /** Optional multiplier for engine loudness during cutscenes (defaults to 1) */
  engineScale?: number;
  /** Optional multiplier for radio loudness during cutscenes (defaults to 1) */
  radioScale?: number;
}

const MASTER_VOLUME = 0.5;
const LEGACY_CALL_TOKEN = 'game-audio-call';
const CARA_CALL_TOKEN = 'game-audio-cara-call';

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicDuckGain!: GainNode;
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
  private fireGain!: GainNode;
  private fireFilter!: BiquadFilterNode;
  private noiseBuffer!: AudioBuffer;
  private muted = false;
  private ducked = false;
  private suspended = false;
  private callDucked = false;
  private duckLevel: VoiceDuckLevel = voiceDucking.getLevel();
  private unsubscribeDuck: (() => void) | null = null;
  // --- in-car radio (media file through the same master bus, so M mutes it too)
  private radioEl: HTMLAudioElement | null = null;
  private radioGain!: GainNode;
  private radioFilter!: BiquadFilterNode;
  private radioOn = RADIO_ON_BY_DEFAULT;
  /** Radio temporarily shut off while Cara is ringing / on a call */
  private radioCallShutoff = false;
  private radioAvailable = RADIO_TRACKS.length > 0;
  private radioTrackIndex = 0;
  /** Consecutive tracks that failed to load; all failing = no radio */
  private radioFailures = 0;

  constructor() {
    this.unsubscribeDuck = voiceDucking.subscribe((level) => {
      this.duckLevel = level;
      this.applyDucking();
    });
  }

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

    // Gentle safety limiter prevents digital clipping during close-range crashes/explosions
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER_VOLUME;
    this.master.connect(limiter);

    this.duckLevel = voiceDucking.getLevel();

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.getSfxDuckMultiplier();
    this.sfxBus.connect(this.master);

    this.musicDuckGain = ctx.createGain();
    this.musicDuckGain.gain.value = this.getMusicDuckMultiplier();
    this.musicDuckGain.connect(this.master);

    // --- combustion engine (warm saturation & controlled lowpass so it never overpowers radio/voice)
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 300;
    this.engFilter.Q.value = 0.72;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 512 - 1) * 1.55);
    shaper.curve = curve;
    const pre = ctx.createGain();
    pre.gain.value = 0.42;
    const voices: Array<[OscillatorType, number, number]> = [
      ['sawtooth', 1, 0.45],
      ['square', 0.5, 0.35],
      ['sawtooth', 2.01, 0.1],
      ['triangle', 1.5, 0.2],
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
    // subtle uneven firing "lope" at idle
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfoGain = ctx.createGain();
    this.lfoGain.gain.value = 0.15;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(pre.gain);
    this.lfo.start();
    pre.connect(shaper);
    shaper.connect(this.engFilter);
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.sfxBus);

    // --- electric motor whine
    this.evGain = ctx.createGain();
    this.evGain.gain.value = 0;
    this.evOsc = ctx.createOscillator();
    this.evOsc.type = 'sine';
    this.evOsc2 = ctx.createOscillator();
    this.evOsc2.type = 'triangle';
    const evOsc2Gain = ctx.createGain();
    evOsc2Gain.gain.value = 0.3;
    this.evOsc.connect(this.evGain);
    this.evOsc2.connect(evOsc2Gain);
    evOsc2Gain.connect(this.evGain);
    this.evGain.connect(this.sfxBus);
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
    this.tyreFilter.frequency.value = 1400;
    this.tyreFilter.Q.value = 3.5;
    noise().connect(this.tyreFilter);
    this.tyreFilter.connect(this.tyreGain);
    this.tyreGain.connect(this.sfxBus);

    // wind + road roar
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    noise().connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.sfxBus);

    // ambient vehicle fire crackle/roar
    this.fireGain = ctx.createGain();
    this.fireGain.gain.value = 0;
    this.fireFilter = ctx.createBiquadFilter();
    this.fireFilter.type = 'bandpass';
    this.fireFilter.frequency.value = 320;
    this.fireFilter.Q.value = 0.85;
    noise().connect(this.fireFilter);
    this.fireFilter.connect(this.fireGain);
    this.fireGain.connect(this.sfxBus);

    this.setupRadio(ctx);
    if (this.suspended) void ctx.suspend();
  }

  private setupRadio(ctx: AudioContext): void {
    this.radioGain = ctx.createGain();
    this.radioGain.gain.value = 0;
    this.radioFilter = ctx.createBiquadFilter();
    this.radioFilter.type = 'lowpass';
    this.radioFilter.frequency.value = Math.min(RADIO_CUTOFF_ON_FOOT, this.getRadioDuckCutoff());
    this.radioFilter.connect(this.radioGain);
    this.radioGain.connect(this.musicDuckGain);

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
    if (this.radioOn && !this.suspended && !this.radioCallShutoff) {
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
    return this.radioOn && this.radioAvailable && !this.radioCallShutoff;
  }

  /** Shut off radio playback while Cara is calling, and restore it once the call is over */
  public setRadioCallShutoff(shutoff: boolean): void {
    if (this.radioCallShutoff === shutoff) return;
    this.radioCallShutoff = shutoff;
    this.syncRadioPlayback();
    if (shutoff && this.ctx && this.radioGain) {
      this.radioGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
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
    this.applyMasterGain();
  }

  /** Phone call (Cara): everything steps back behind the caller's voice */
  public setDucked(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    if (ducked) {
      voiceDucking.acquire(CARA_CALL_TOKEN, 'call');
    } else {
      voiceDucking.release(CARA_CALL_TOKEN);
    }
  }

  /** One ring of the in-game phone: two short trills (routes to master so it stays clear over ducked music) */
  public phoneRing(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t0 = ctx.currentTime;
    for (let burst = 0; burst < 2; burst++) {
      for (let i = 0; i < 8; i++) {
        const t = t0 + burst * 0.52 + i * 0.045;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = i % 2 ? 1568 : 1244.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.2, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t);
        osc.stop(t + 0.06);
      }
    }
  }

  /** Softly duck game audio while on an active voice advisor phone call */
  public setCallDucking(ducked: boolean): void {
    if (this.callDucked === ducked) return;
    this.callDucked = ducked;
    if (ducked) {
      voiceDucking.acquire(LEGACY_CALL_TOKEN, 'call');
    } else {
      voiceDucking.release(LEGACY_CALL_TOKEN);
    }
  }

  private isVoiceActive(): boolean {
    return this.duckLevel === 'call' || this.duckLevel === 'speaking';
  }

  private getMusicDuckMultiplier(): number {
    switch (this.duckLevel) {
      case 'speaking':
        return MUSIC_DUCK_SPEAKING;
      case 'call':
        return MUSIC_DUCK_CALL;
      case 'ringing':
        return MUSIC_DUCK_RINGING;
      default:
        return 1;
    }
  }

  private getSfxDuckMultiplier(): number {
    switch (this.duckLevel) {
      case 'speaking':
        return SFX_DUCK_SPEAKING;
      case 'call':
        return SFX_DUCK_CALL;
      case 'ringing':
        return SFX_DUCK_RINGING;
      default:
        return 1;
    }
  }

  private getRadioDuckCutoff(): number {
    switch (this.duckLevel) {
      case 'speaking':
        return RADIO_CUTOFF_SPEAKING;
      case 'call':
        return RADIO_CUTOFF_CALL;
      case 'ringing':
        return RADIO_CUTOFF_RINGING;
      default:
        return 20000;
    }
  }

  private applyMasterGain(): void {
    if (!this.master) return;
    const target = this.muted ? 0 : MASTER_VOLUME;
    if (this.ctx) {
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
    } else {
      this.master.gain.value = target;
    }
  }

  private applyDucking(): void {
    if (!this.ctx || !this.musicDuckGain || !this.sfxBus) return;
    const t = this.ctx.currentTime;
    const targetMusic = this.getMusicDuckMultiplier();
    const targetSfx = this.getSfxDuckMultiplier();
    const duckingDown = targetMusic < this.musicDuckGain.gain.value;
    // Fast attack when voice starts so speech is clear immediately; smooth natural release when voice ends
    const musicTau = this.duckLevel === 'speaking' ? 0.06 : duckingDown ? 0.1 : 0.42;
    const sfxTau = duckingDown ? 0.1 : 0.35;
    this.musicDuckGain.gain.setTargetAtTime(targetMusic, t, musicTau);
    this.sfxBus.gain.setTargetAtTime(targetSfx, t, sfxTau);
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
    const voiceActive = this.isVoiceActive();
    const engScale = (s.engineScale ?? 1) * (voiceActive ? 0.65 : 1);

    if (s.electric) {
      this.engGain.gain.setTargetAtTime(0, t, k);
      // motor whine rises with speed, capped so it never turns piercing at top speed
      const f = 140 + Math.min(s.speed, 32) * 30;
      this.evOsc.frequency.setTargetAtTime(f, t, 0.05);
      this.evOsc2.frequency.setTargetAtTime(f * 1.5, t, 0.05);
      const vol = on * (0.012 + Math.min(1, s.speed / 40) * 0.04 + s.throttle * 0.024);
      this.evGain.gain.setTargetAtTime(vol * (s.inside ? 0.65 : 1) * engScale, t, k);
    } else {
      this.evGain.gain.setTargetAtTime(0, t, k);
      // half of the four-stroke firing frequency
      const f = Math.max(18, (s.rpm / 60) * (s.cylinders / 4));
      for (const { osc, mult } of this.engOsc) osc.frequency.setTargetAtTime(f * mult, t, 0.03);
      this.lfo.frequency.setTargetAtTime(f / 4, t, 0.05);
      this.lfoGain.gain.setTargetAtTime(s.rpm < 1500 ? 0.15 : 0.05, t, 0.2);
      const filterVoiceMult = voiceActive ? 0.65 : 1;
      this.engFilter.frequency.setTargetAtTime(
        (165 + s.rpm * 0.14 + s.throttle * 680) * (s.inside ? 0.72 : 1) * filterVoiceMult,
        t,
        k
      );
      const rpmNorm = Math.min(1, s.rpm / 6800);
      const baseEng = on * (0.042 + s.throttle * 0.072 + rpmNorm * 0.052);
      this.engGain.gain.setTargetAtTime(baseEng * (s.inside ? 0.68 : 1) * engScale, t, k);
    }

    this.tyreGain.gain.setTargetAtTime(on * Math.min(0.12, s.slip * 0.14), t, 0.05);
    this.tyreFilter.frequency.setTargetAtTime(1200 + Math.min(800, s.speed * 16), t, 0.1);
    this.windGain.gain.setTargetAtTime(on * Math.min(0.16, Math.pow(s.speed / 60, 1.6) * 0.16), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + s.speed * 16, t, 0.1);

    const fire = s.fireIntensity ?? 0;
    this.fireGain.gain.setTargetAtTime(fire * 0.2, t, 0.12);
    this.fireFilter.frequency.setTargetAtTime(240 + fire * 280 + Math.random() * 110, t, 0.08);

    // radio: full in cockpit, slightly dulled in chase view, quiet and muffled on foot.
    // While a voice is active, cap base gain & lowpass cutoff so entering a car never jumps music over speech.
    const rawRadioVol = (s.active ? RADIO_VOLUME_IN_CAR : RADIO_VOLUME_ON_FOOT) * (s.radioScale ?? 1);
    const radioVol = voiceActive ? Math.min(rawRadioVol, RADIO_VOLUME_CALL_CAP) : rawRadioVol;
    const baseCutoff = !s.active ? RADIO_CUTOFF_ON_FOOT : s.inside ? 20000 : RADIO_CUTOFF_CHASE;
    const cutoff = Math.min(baseCutoff, this.getRadioDuckCutoff());
    this.radioGain.gain.setTargetAtTime(this.isRadioOn() ? radioVol : 0, t, 0.2);
    this.radioFilter.frequency.setTargetAtTime(cutoff, t, voiceActive ? 0.1 : 0.25);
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
    g.connect(this.sfxBus);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }

  /**
   * Upgrade pickup jingle: a quick bright arpeggio (vouchers get a coin-like double ping,
   * protection a calmer major chord); refused pickups a short low buzz.
   */
  public pickup(kind: 'extra' | 'protection' | 'voucher' | 'reject' | 'alert'): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t0 = ctx.currentTime;
    const notes: Record<typeof kind, number[]> = {
      extra: [659.25, 987.77, 1318.5],
      protection: [523.25, 659.25, 783.99, 1046.5],
      voucher: [1567.98, 2093.0],
      reject: [196, 155.56],
      // damage notice: soft two-tone chime
      alert: [880, 698.46, 880],
    };
    const step = kind === 'voucher' ? 0.085 : kind === 'reject' ? 0.09 : kind === 'alert' ? 0.16 : 0.055;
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
      g.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  /** Layered metallic crash crunch + chassis clang + optional glass shatter */
  public crash(strength: number, glassShattered = false): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t = ctx.currentTime;
    const norm = Math.min(1, Math.max(0.15, strength / 18));

    // 1. Sub-bass impact punch
    const punchOsc = ctx.createOscillator();
    punchOsc.type = 'sine';
    punchOsc.frequency.setValueAtTime(115 + norm * 35, t);
    punchOsc.frequency.exponentialRampToValueAtTime(32, t + 0.22);
    const punchGain = ctx.createGain();
    punchGain.gain.setValueAtTime(0.35 + norm * 0.45, t);
    punchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    punchOsc.connect(punchGain);
    punchGain.connect(this.sfxBus);
    punchOsc.start(t);
    punchOsc.stop(t + 0.28);

    // 2. Crumpling sheet-metal bandpass crunch
    const crunch = ctx.createBufferSource();
    crunch.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520 + norm * 750, t);
    bp.frequency.exponentialRampToValueAtTime(190, t + 0.34);
    bp.Q.value = 1.4;
    const crunchGain = ctx.createGain();
    crunchGain.gain.setValueAtTime(0.22 + norm * 0.55, t);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    crunch.connect(bp);
    bp.connect(crunchGain);
    crunchGain.connect(this.sfxBus);
    crunch.start(t, Math.random());
    crunch.stop(t + 0.4);

    // 3. Metallic resonant scrape clang
    if (norm > 0.25) {
      const clang = ctx.createOscillator();
      clang.type = 'sawtooth';
      clang.frequency.setValueAtTime(280 + Math.random() * 140, t);
      clang.frequency.exponentialRampToValueAtTime(95, t + 0.2);
      const clangBp = ctx.createBiquadFilter();
      clangBp.type = 'bandpass';
      clangBp.frequency.value = 1100;
      clangBp.Q.value = 4.2;
      const clangGain = ctx.createGain();
      clangGain.gain.setValueAtTime(norm * 0.22, t);
      clangGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      clang.connect(clangBp);
      clangBp.connect(clangGain);
      clangGain.connect(this.sfxBus);
      clang.start(t);
      clang.stop(t + 0.26);
    }

    // 4. High-frequency glass shatter burst
    if (glassShattered || norm > 0.55) {
      const glass = ctx.createBufferSource();
      glass.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;
      const glassGain = ctx.createGain();
      glassGain.gain.setValueAtTime(0.001, t);
      glassGain.gain.linearRampToValueAtTime(0.18 + norm * 0.16, t + 0.025);
      glassGain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      glass.connect(hp);
      hp.connect(glassGain);
      glassGain.connect(this.sfxBus);
      glass.start(t + 0.02, Math.random());
      glass.stop(t + 0.46);
    }
  }

  /** Cinematic GTA 6 car explosion boom, blast shockwave, and fiery rumble tail */
  public explosion(distanceMeters = 0): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const atten = Math.max(0.08, Math.min(1, 1 / (1 + distanceMeters * 0.035)));
    const t = ctx.currentTime;

    // 1. Massive sub-bass concussion boom
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, t);
    sub.frequency.exponentialRampToValueAtTime(21, t + 0.95);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(1.15 * atten, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
    sub.connect(subGain);
    subGain.connect(this.sfxBus);
    sub.start(t);
    sub.stop(t + 1.2);

    // 2. Broadband blast shockwave roar
    const roar = ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 1.65);
    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(1.0 * atten, t);
    roarGain.gain.exponentialRampToValueAtTime(0.001, t + 1.85);
    roar.connect(lp);
    lp.connect(roarGain);
    roarGain.connect(this.sfxBus);
    roar.start(t, Math.random());
    roar.stop(t + 1.9);

    // 3. Mid-high fiery crackle & debris hiss
    const crackle = ctx.createBufferSource();
    crackle.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 0.9);
    bp.Q.value = 0.9;
    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.55 * atten, t);
    crackleGain.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    crackle.connect(bp);
    bp.connect(crackleGain);
    crackleGain.connect(this.sfxBus);
    crackle.start(t + 0.015, Math.random());
    crackle.stop(t + 1.05);
  }

  /** Warm GTA-inspired celebratory synth/brass chord when a reservation is locked in */
  public playMissionPassedStinger(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const now = ctx.currentTime + 0.04;
    // Warm rising major-9th cinematic triad (D3, A3, F#4, C#5, E5)
    const notes: Array<{ freq: number; delay: number; dur: number; vol: number }> = [
      { freq: 146.83, delay: 0.0, dur: 2.1, vol: 0.14 },
      { freq: 220.0, delay: 0.05, dur: 2.0, vol: 0.11 },
      { freq: 369.99, delay: 0.12, dur: 1.9, vol: 0.09 },
      { freq: 554.37, delay: 0.2, dur: 1.85, vol: 0.075 },
      { freq: 659.25, delay: 0.28, dur: 1.95, vol: 0.065 },
    ];

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    lp.frequency.exponentialRampToValueAtTime(3400, now + 0.45);
    lp.frequency.exponentialRampToValueAtTime(900, now + 2.2);
    lp.connect(this.sfxBus);

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc.type = 'triangle';
      osc2.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);
      osc2.frequency.setValueAtTime(n.freq * 1.004, now + n.delay);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + n.delay);
      g.gain.linearRampToValueAtTime(n.vol, now + n.delay + 0.07);
      g.gain.exponentialRampToValueAtTime(0.0008, now + n.delay + n.dur);

      const g2 = ctx.createGain();
      g2.gain.value = 0.22;

      osc.connect(g);
      osc2.connect(g2);
      g2.connect(g);
      g.connect(lp);

      osc.start(now + n.delay);
      osc2.start(now + n.delay);
      osc.stop(now + n.delay + n.dur + 0.05);
      osc2.stop(now + n.delay + n.dur + 0.05);
    }
  }

  /** Crisp vinyl slap + subtle pop SFX when the player sticks a sticker onto a wall or car */
  public playStickerSlap(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t = ctx.currentTime;

    // 1. Short papery/vinyl slap transient from filtered noise
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900, t);
    bp.frequency.exponentialRampToValueAtTime(650, t + 0.08);
    bp.Q.value = 1.4;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.32, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.sfxBus);
    noise.start(t, Math.random() * 0.4);
    noise.stop(t + 0.095);

    // 2. Pleasant tactile pop (quick rising pitch snap)
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.055);
    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.18, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(oGain);
    oGain.connect(this.sfxBus);
    osc.start(t);
    osc.stop(t + 0.085);
  }

  public dispose(): void {
    this.unsubscribeDuck?.();
    this.unsubscribeDuck = null;
    if (this.ducked) {
      this.ducked = false;
      voiceDucking.release(CARA_CALL_TOKEN);
    }
    if (this.callDucked) {
      this.callDucked = false;
      voiceDucking.release(LEGACY_CALL_TOKEN);
    }
    if (this.radioEl) {
      this.radioEl.pause();
      this.radioEl.removeAttribute('src');
      this.radioEl = null;
    }
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }
}
