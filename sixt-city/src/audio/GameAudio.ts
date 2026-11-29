import { enginePowerNorm, preloadEngineSamples, type EngineSoundProfile } from './engineSoundProfiles';
import { EngineCharacter, EngineSynth, getCachedEngineSample, loadEngineSample } from './engineSynth';
import { TrafficEngineVoices, type TrafficAudioSource, type TrafficListener } from './trafficEngineVoices';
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
import { volumeSettings, VolumeSettings } from './volumeSettings';

/** Optional user-supplied Wasted SFX drop-in; falls back to the procedural GTA-V-style synth if absent */
const CUSTOM_WASTED_SFX_URL = '/audio/sfx/wasted.mp3';
/** "Wasted." voice line (macOS TTS "Daniel", en-GB, 44.1 kHz), lightly pitched down in playWastedVoice */
const WASTED_VOICE_URL = '/audio/sfx/wasted-voice.wav';

/**
 * Procedural vehicle audio (Web Audio API, no sample files):
 * combustion engine (detuned oscillators -> waveshaper -> lowpass with idle "lope"),
 * electric motor whine, tyre squeal, wind/road noise and collision thuds.
 * The driven car's engine is a per-car synth (engineSynth.ts, engineSoundProfiles.ts) with its own
 * gearbox, turbo, start-up and overrun behaviour; nearby traffic gets engines too.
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
  /** The driven car's engine voice (see engineSoundProfiles.ts); a generic synth engine without it */
  sound?: EngineSoundProfile;
  /** Scales loudness and bite; defaults to a mid-range car */
  horsepower?: number;
  /** Defaults to 6800 */
  redlineRpm?: number;
  /** Top speed in m/s. With it the engine sound runs its own slower gearbox (see soundRpm) */
  topSpeed?: number;
  /** 1 healthy .. 0.62 badly damaged engine: a hurt engine misfires and hunts */
  engineHealth?: number;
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

/** Tickover speed of the engine sound (matches VehicleController's idle) */
const SOUND_IDLE_RPM = 850;
/**
 * The engine sound's gears, relative to top gear (top gear reaches the redline at top speed).
 * Paced after an onboard recording of a sports car accelerating through the gears: each upshift
 * drops the revs by about a quarter (ratios 1.45 apart, a little wider than the recording's 1.36
 * because the smoothed revs lag the gearing), after a smooth climb of a couple of seconds.
 */
const SOUND_GEAR_RATIOS = [3.05, 2.1, 1.45, 1.0];
/** Seconds a sound gear is held before the next shift may come */
const SOUND_SHIFT_HOLD = 1.1;
/** Seconds the revs stay raised after the engine fires up */
const START_FLARE_TIME = 1.3;
/** Level of the car engine synth in the mix, and how much of it is left at tickover */
const CAR_ENGINE_LEVEL = 1;
const CAR_ENGINE_IDLE_LEVEL = 0.28;
const MASTER_VOLUME = 0.5;
const LEGACY_CALL_TOKEN = 'game-audio-call';
const CARA_CALL_TOKEN = 'game-audio-cara-call';

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  /** Player's volume sliders (settings): after ducking, before master */
  private musicUserGain!: GainNode;
  private sfxUserGain!: GainNode;
  private unsubscribeVolume: (() => void) | null = null;
  private musicDuckGain!: GainNode;
  private wastedFilter!: BiquadFilterNode;
  private wastedGain!: GainNode;
  private wasted = false;
  private wastedReverbBuf: AudioBuffer | null = null;
  private wastedSfxOut: GainNode | null = null;
  private customWastedBuf: AudioBuffer | null = null;
  private customWastedChecked = false;
  private wastedVoiceBuf: AudioBuffer | null = null;
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private engOsc: Array<{ osc: OscillatorNode; mult: number }> = [];
  /** Generic fallback engine output; silenced while a car's own engine synth plays */
  private synthGain!: GainNode;
  // --- the driven car's engine: a firing-order-aware synth (engineSynth.ts) built per car
  private carEngine: {
    profile: EngineSoundProfile;
    redline: number;
    synth: EngineSynth;
    character: EngineCharacter;
  } | null = null;
  private carEngineFilter!: BiquadFilterNode;
  private carEngineGain!: GainNode;
  // --- turbocharger of the driven car: whistle under boost, hiss when the throttle snaps shut
  private turboOsc!: OscillatorNode;
  private turboGain!: GainNode;
  private turboHissFilter!: BiquadFilterNode;
  private turboHissGain!: GainNode;
  private blowOffGain!: GainNode;
  private boost = 0;
  private turboNoiseTargets: BiquadFilterNode[] = [];
  private prevEngineThrottle = 0;
  // --- the sound's own gearbox: fewer, longer gears than the physics so shifts are unhurried
  private soundGear = 0;
  private soundRpmValue = SOUND_IDLE_RPM;
  private soundShiftHold = 0;
  /** Seconds left of the current shift's interruption, and its direction (1 up, -1 down) */
  private soundShiftLeft = 0;
  private soundShiftDir = 0;
  /** An upshift happened this frame (for the exhaust crack) */
  private soundUpshifted = false;
  // --- start-up: starter motor, then the revs flare and settle
  private engineRunning = false;
  private crankUntil = 0;
  private startFlare = 0;
  private startFlareRpm = 0;
  private smoothedThrottle = 0;
  private roadGain!: GainNode;
  private roadFilter!: BiquadFilterNode;
  private trafficVoices: TrafficEngineVoices | null = null;
  private trafficUpdatedAt = -1;
  private lastUpdateTime = 0;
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
  /** Pre-decoded ultra-realistic human NPC bump voice clips */
  private readonly npcBumpVoiceBuffers = new Map<string, AudioBuffer>();
  private readonly npcBumpVoicePending = new Map<string, Promise<AudioBuffer | null>>();
  private activeNpcBumpVoice: AudioBufferSourceNode | null = null;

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

    const volume = volumeSettings.get();
    this.musicUserGain = ctx.createGain();
    this.musicUserGain.gain.value = volume.music;
    this.musicUserGain.connect(this.master);
    this.sfxUserGain = ctx.createGain();
    this.sfxUserGain.gain.value = volume.sfx;
    this.sfxUserGain.connect(this.master);
    this.unsubscribeVolume?.();
    this.unsubscribeVolume = volumeSettings.subscribe((v) => this.applyUserVolume(v));

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.getSfxDuckMultiplier();
    this.sfxBus.connect(this.sfxUserGain);

    this.musicDuckGain = ctx.createGain();
    this.musicDuckGain.gain.value = this.getMusicDuckMultiplier();
    // wasted screen: music goes muffled (lowpass) and quieter, like hearing it through a daze
    this.wastedFilter = ctx.createBiquadFilter();
    this.wastedFilter.type = 'lowpass';
    this.wastedFilter.frequency.value = 20000;
    this.wastedGain = ctx.createGain();
    this.wastedGain.gain.value = 1;
    this.musicDuckGain.connect(this.wastedFilter);
    this.wastedFilter.connect(this.wastedGain);
    this.wastedGain.connect(this.musicUserGain);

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
    this.synthGain = ctx.createGain();
    shaper.connect(this.synthGain);
    this.synthGain.connect(this.engFilter);
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.sfxBus);
    // the car engine synth plugs in here: cabin/voice muffling, then its level in the mix
    this.carEngineFilter = ctx.createBiquadFilter();
    this.carEngineFilter.type = 'lowpass';
    this.carEngineFilter.frequency.value = 20000;
    this.carEngineFilter.Q.value = 0.5;
    this.carEngineGain = ctx.createGain();
    this.carEngineGain.gain.value = 0;
    this.carEngineFilter.connect(this.carEngineGain);
    this.carEngineGain.connect(this.sfxBus);
    // turbo layers share the engine's cabin filter and level
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2500;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.carEngineFilter);
    this.turboOsc.start();
    this.turboHissFilter = ctx.createBiquadFilter();
    this.turboHissFilter.type = 'bandpass';
    this.turboHissFilter.frequency.value = 5000;
    this.turboHissFilter.Q.value = 1.5;
    this.turboHissGain = ctx.createGain();
    this.turboHissGain.gain.value = 0;
    this.turboHissFilter.connect(this.turboHissGain);
    this.turboHissGain.connect(this.carEngineFilter);
    const blowOffFilter = ctx.createBiquadFilter();
    blowOffFilter.type = 'bandpass';
    blowOffFilter.frequency.value = 2600;
    blowOffFilter.Q.value = 0.9;
    this.blowOffGain = ctx.createGain();
    this.blowOffGain.gain.value = 0;
    blowOffFilter.connect(this.blowOffGain);
    this.blowOffGain.connect(this.carEngineFilter);
    this.turboNoiseTargets = [this.turboHissFilter, blowOffFilter];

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

    for (const target of this.turboNoiseTargets) noise().connect(target);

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

    // tyre roll: the steady roar of rubber on tarmac, separate from squeal
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    this.roadFilter = ctx.createBiquadFilter();
    this.roadFilter.type = 'bandpass';
    this.roadFilter.frequency.value = 500;
    this.roadFilter.Q.value = 0.6;
    noise().connect(this.roadFilter);
    this.roadFilter.connect(this.roadGain);
    this.roadGain.connect(this.sfxBus);

    this.trafficVoices = new TrafficEngineVoices(ctx, this.sfxBus);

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
    this.getWastedReverbBuffer(ctx);
    void this.preloadCustomWastedSfx(ctx);
    void this.preloadWastedVoice(ctx);
    this.preloadNpcBumpVoices(ctx);
    preloadEngineSamples(ctx);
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

  /**
   * GTA V-inspired "Wasted" audio cue (two-stage cinematic slow-mo shock + heavy metallic
   * banner slam with dark stereo reverb, while the radio and city audio muffle into a daze).
   * Pure Web Audio synthesis, zero external samples.
   */
  public setWasted(on: boolean): void {
    if (this.wasted === on) return;
    this.wasted = on;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const ramp = (p: AudioParam, v: number, dur: number) => {
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.linearRampToValueAtTime(v, t + dur);
    };
    if (on) {
      ramp(this.wastedGain.gain, 0.22, 0.75);
      this.wastedFilter.frequency.cancelScheduledValues(t);
      this.wastedFilter.frequency.setValueAtTime(this.wastedFilter.frequency.value, t);
      this.wastedFilter.frequency.exponentialRampToValueAtTime(340, t + 0.65);
      this.applyDucking();
      this.playWastedSfx(ctx, t);
      // a custom wasted.mp3 is the whole sound; the voice only goes on top of the synth version
      if (!this.customWastedBuf) this.playWastedVoice(ctx, t + 0.62);
    } else {
      ramp(this.wastedGain.gain, 1, 0.55);
      this.wastedFilter.frequency.cancelScheduledValues(t);
      this.wastedFilter.frequency.setValueAtTime(Math.max(40, this.wastedFilter.frequency.value), t);
      this.wastedFilter.frequency.exponentialRampToValueAtTime(20000, t + 0.55);
      // Fade out lingering wasted reverb tail cleanly on respawn
      if (this.wastedSfxOut) {
        const prev = this.wastedSfxOut;
        this.wastedSfxOut = null;
        prev.gain.cancelScheduledValues(t);
        prev.gain.setValueAtTime(Math.max(0.0001, prev.gain.value), t);
        prev.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        window.setTimeout(() => prev.disconnect(), 320);
      }
      this.applyDucking();
    }
  }

  private async preloadWastedVoice(ctx: AudioContext): Promise<void> {
    try {
      const res = await fetch(WASTED_VOICE_URL);
      if (!res.ok) return;
      this.wastedVoiceBuf = await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
      this.wastedVoiceBuf = null;
    }
  }

  /**
   * Clear English "Wasted." (macOS TTS "Daniel", en-GB, 44.1 kHz) on top of the synth cue.
   * Only lightly pitched down so the consonants stay crisp; a short dip of the boom/chord bus
   * underneath keeps the word in front, and a little hall reverb gives it weight.
   */
  private playWastedVoice(ctx: AudioContext, when: number): void {
    const out = this.wastedSfxOut;
    if (!this.wastedVoiceBuf || !out) return;
    const start = Math.max(ctx.currentTime, when);
    const rate = 0.93; // a touch deeper, still clearly articulated
    const len = this.wastedVoiceBuf.duration / rate;

    // duck the synth under the voice, then let the chord tail come back
    out.gain.setValueAtTime(1.15, start - 0.04);
    out.gain.linearRampToValueAtTime(0.55, start + 0.03);
    out.gain.setValueAtTime(0.55, start + len - 0.05);
    out.gain.linearRampToValueAtTime(1.0, start + len + 0.35);

    const src = ctx.createBufferSource();
    src.buffer = this.wastedVoiceBuf;
    src.playbackRate.value = rate;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 110;
    const mud = ctx.createBiquadFilter();
    mud.type = 'peaking';
    mud.frequency.value = 320;
    mud.Q.value = 1.0;
    mud.gain.value = -3;
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3200;
    presence.Q.value = 0.9;
    presence.gain.value = 4;
    const air = ctx.createBiquadFilter();
    air.type = 'highshelf';
    air.frequency.value = 7000;
    air.gain.value = 2;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 6;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.12;
    const dry = ctx.createGain();
    dry.gain.value = 1.9;
    const verb = ctx.createConvolver();
    verb.buffer = this.getWastedReverbBuffer(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.12;
    src.connect(hp).connect(mud).connect(presence).connect(air).connect(comp);
    comp.connect(dry).connect(out);
    comp.connect(verb).connect(wet).connect(out);
    src.start(start);
  }

  private async preloadCustomWastedSfx(ctx: AudioContext): Promise<void> {
    if (this.customWastedChecked) return;
    this.customWastedChecked = true;
    try {
      const res = await fetch(CUSTOM_WASTED_SFX_URL);
      if (!res.ok) return;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/html')) return;
      this.customWastedBuf = await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
      this.customWastedBuf = null;
    }
  }

  /** Lazily generates a lush 3.4 s dark stereo hall impulse response for the GTA Wasted reverb */
  private getWastedReverbBuffer(ctx: AudioContext): AudioBuffer {
    if (this.wastedReverbBuf && this.wastedReverbBuf.sampleRate === ctx.sampleRate) {
      return this.wastedReverbBuf;
    }
    const dur = 3.4;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.pow(1 - u, 2.75);
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency damping so the reverb tail turns dark and cavernous
        const alpha = 0.26 * (1 - u * 0.72) + 0.04;
        lp += alpha * (white - lp);
        data[i] = lp * env;
      }
    }
    this.wastedReverbBuf = buf;
    return buf;
  }

  /**
   * Iconic two-stage GTA V "Wasted" recreation:
   * - Stage 1 (t = 0.00 s): sharp flash impact + sub drop + slow-mo time-stretch wash + subtle tinnitus ring
   * - Stage 2 (t = 0.44 s, synced to the red WASTED banner slam): massive metallic bell/gong slam,
   *   saturated sub-boom (82 Hz -> 31 Hz), and dark cinematic minor chord fading through stereo reverb
   */
  private playWastedSfx(ctx: AudioContext, t: number): void {
    if (this.wastedSfxOut) {
      try {
        this.wastedSfxOut.disconnect();
      } catch {
        // already disconnected
      }
    }

    const out = ctx.createGain();
    out.gain.setValueAtTime(1.15, t);
    out.connect(this.sfxUserGain);
    this.wastedSfxOut = out;

    // If the user placed a custom public/audio/sfx/wasted.mp3, play it directly
    if (this.customWastedBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.customWastedBuf;
      src.connect(out);
      src.start(t);
      src.onended = () => {
        if (this.wastedSfxOut === out) this.wastedSfxOut = null;
        try {
          out.disconnect();
        } catch {
          // ignore
        }
      };
      return;
    }

    // Warm saturation bus for punchy sub & brass weight
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = i / 512 - 1;
      curve[i] = Math.tanh(x * 2.1);
    }
    drive.curve = curve;
    drive.connect(out);

    // Dark stereo hall reverb bus
    const reverb = ctx.createConvolver();
    reverb.buffer = this.getWastedReverbBuffer(ctx);
    const revLp = ctx.createBiquadFilter();
    revLp.type = 'lowpass';
    revLp.frequency.setValueAtTime(2400, t);
    revLp.frequency.exponentialRampToValueAtTime(460, t + 3.8);
    const revGain = ctx.createGain();
    revGain.gain.value = 0.72;
    reverb.connect(revLp).connect(revGain).connect(out);

    // ---- STAGE 1 (t = 0.00 s): Flash hit + slow-motion time-stretch drop ----
    // 1a. Initial chest thump
    const hit1 = ctx.createOscillator();
    hit1.type = 'sine';
    hit1.frequency.setValueAtTime(138, t);
    hit1.frequency.exponentialRampToValueAtTime(42, t + 0.48);
    const hit1G = ctx.createGain();
    hit1G.gain.setValueAtTime(0.0001, t);
    hit1G.gain.exponentialRampToValueAtTime(0.85, t + 0.014);
    hit1G.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
    hit1.connect(hit1G).connect(drive);
    hit1.start(t);
    hit1.stop(t + 0.8);

    // 1b. Crisp flash air-snap into stereo reverb
    const flash = ctx.createBufferSource();
    flash.buffer = this.noiseBuffer;
    const flashBp = ctx.createBiquadFilter();
    flashBp.type = 'bandpass';
    flashBp.frequency.setValueAtTime(2800, t);
    flashBp.frequency.exponentialRampToValueAtTime(360, t + 0.55);
    flashBp.Q.value = 1.6;
    const flashG = ctx.createGain();
    flashG.gain.setValueAtTime(0.0001, t);
    flashG.gain.exponentialRampToValueAtTime(0.45, t + 0.015);
    flashG.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
    flash.connect(flashBp).connect(flashG);
    flashG.connect(out);
    flashG.connect(reverb);
    flash.start(t, Math.random() * 0.4);
    flash.stop(t + 0.7);

    // 1c. Slow-mo tape-slowdown resonant sweep (the unmistakable dizzy "whooomm")
    const wash = ctx.createBufferSource();
    wash.buffer = this.noiseBuffer;
    wash.loop = true;
    const washLp = ctx.createBiquadFilter();
    washLp.type = 'lowpass';
    washLp.Q.value = 4.8;
    washLp.frequency.setValueAtTime(1900, t);
    washLp.frequency.exponentialRampToValueAtTime(140, t + 2.6);
    const washG = ctx.createGain();
    washG.gain.setValueAtTime(0.0001, t);
    washG.gain.exponentialRampToValueAtTime(0.32, t + 0.18);
    washG.gain.exponentialRampToValueAtTime(0.0001, t + 3.0);
    wash.connect(washLp).connect(washG);
    washG.connect(out);
    washG.connect(reverb);
    wash.start(t);
    wash.stop(t + 3.1);

    // 1d. Subtle cinematic shock ear-ringing (very gentle)
    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(2380, t);
    ring.frequency.linearRampToValueAtTime(2260, t + 2.2);
    const ringG = ctx.createGain();
    ringG.gain.setValueAtTime(0.0001, t);
    ringG.gain.exponentialRampToValueAtTime(0.016, t + 0.25);
    ringG.gain.exponentialRampToValueAtTime(0.0001, t + 2.3);
    ring.connect(ringG).connect(out);
    ring.start(t);
    ring.stop(t + 2.4);

    // ---- STAGE 2 (t = 0.44 s): Iconic WASTED red-banner metallic boom & dark chord ----
    const t2 = t + 0.44;

    // 2a. Massive sub-bass boom drop (84 Hz -> 31 Hz)
    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(84, t2);
    boom.frequency.exponentialRampToValueAtTime(31, t2 + 1.9);
    const boomTri = ctx.createOscillator();
    boomTri.type = 'triangle';
    boomTri.frequency.setValueAtTime(84.5, t2);
    boomTri.frequency.exponentialRampToValueAtTime(31.2, t2 + 1.9);
    const boomG = ctx.createGain();
    boomG.gain.setValueAtTime(0.0001, t2);
    boomG.gain.exponentialRampToValueAtTime(1.05, t2 + 0.025);
    boomG.gain.exponentialRampToValueAtTime(0.34, t2 + 1.1);
    boomG.gain.exponentialRampToValueAtTime(0.0001, t2 + 3.4);
    const boomTriG = ctx.createGain();
    boomTriG.gain.value = 0.35;
    boom.connect(boomG);
    boomTri.connect(boomTriG).connect(boomG);
    boomG.connect(drive);
    boomG.connect(reverb);
    boom.start(t2);
    boomTri.start(t2);
    boom.stop(t2 + 3.5);
    boomTri.stop(t2 + 3.5);

    // 2b. Signature metallic GTA V anvil/gong ring (inharmonic FM bell partials into dark reverb)
    const bellCarrierFreqs = [196, 293.66, 466.16, 718];
    bellCarrierFreqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * 1.03, t2);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.96, t2 + 2.2);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = freq * 2.41;
      const modG = ctx.createGain();
      modG.gain.setValueAtTime(freq * 0.65, t2);
      modG.gain.exponentialRampToValueAtTime(1, t2 + 0.55);
      mod.connect(modG).connect(osc.frequency);

      const g = ctx.createGain();
      const peak = idx === 0 ? 0.24 : idx === 1 ? 0.16 : 0.09;
      g.gain.setValueAtTime(0.0001, t2);
      g.gain.exponentialRampToValueAtTime(peak, t2 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t2 + (2.6 - idx * 0.35));

      osc.connect(g);
      g.connect(reverb);
      if (idx < 2) g.connect(out);
      mod.start(t2);
      osc.start(t2);
      mod.stop(t2 + 2.8);
      osc.stop(t2 + 2.8);
    });

    // 2c. Dark brooding minor/power synth swell (C2 + G2 + Eb3 slowly pitching down)
    const chordFilter = ctx.createBiquadFilter();
    chordFilter.type = 'lowpass';
    chordFilter.Q.value = 2.2;
    chordFilter.frequency.setValueAtTime(1150, t2);
    chordFilter.frequency.exponentialRampToValueAtTime(165, t2 + 3.1);
    const chordGain = ctx.createGain();
    chordGain.gain.setValueAtTime(0.0001, t2);
    chordGain.gain.exponentialRampToValueAtTime(0.28, t2 + 0.09);
    chordGain.gain.exponentialRampToValueAtTime(0.0001, t2 + 3.5);
    chordFilter.connect(chordGain);
    chordGain.connect(drive);
    chordGain.connect(reverb);

    for (const [f, detune] of [
      [65.41, -7],
      [65.41, 7],
      [98.0, -4],
      [155.56, 5],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t2);
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, t2 + 3.4);
      osc.detune.value = detune;
      osc.connect(chordFilter);
      osc.start(t2);
      osc.stop(t2 + 3.6);
    }

    // Clean up graph once the long dark reverb tail finishes
    window.setTimeout(() => {
      if (this.wastedSfxOut === out) this.wastedSfxOut = null;
      try {
        out.disconnect();
        reverb.disconnect();
        drive.disconnect();
      } catch {
        // ignore if already disconnected
      }
    }, 5200);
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
        g.connect(this.sfxUserGain);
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
    return this.getVoiceSfxDuck() * (this.wasted ? 0.25 : 1);
  }

  private getVoiceSfxDuck(): number {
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

  private applyUserVolume(v: VolumeSettings): void {
    if (!this.ctx || !this.musicUserGain || !this.sfxUserGain) return;
    const t = this.ctx.currentTime;
    this.musicUserGain.gain.setTargetAtTime(v.music, t, 0.03);
    this.sfxUserGain.gain.setTargetAtTime(v.sfx, t, 0.03);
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

  /**
   * Out of the car: the next engine must start from tickover, not from wherever the last drive
   * left the revs, gear and boost (that glide down was audible on getting into a car).
   */
  private resetCarEngineState(t: number): void {
    this.soundGear = 0;
    this.soundShiftHold = 0;
    this.soundShiftLeft = 0;
    this.soundRpmValue = SOUND_IDLE_RPM;
    this.engineRunning = false;
    this.crankUntil = 0;
    this.startFlare = 0;
    this.smoothedThrottle = 0;
    this.boost = 0;
    this.prevEngineThrottle = 0;
    this.lastUpdateTime = t;
    this.turboGain.gain.setTargetAtTime(0, t, 0.05);
    this.turboHissGain.gain.setTargetAtTime(0, t, 0.05);
  }

  private carIdleRpm(sound?: EngineSoundProfile): number {
    return sound?.preset.physical.idleRpm ?? SOUND_IDLE_RPM;
  }

  /** The synth for this car's engine, rebuilt when the driven car (or its rev range) changes */
  private useCarEngine(ctx: AudioContext, profile: EngineSoundProfile, redline: number): NonNullable<GameAudio['carEngine']> {
    const current = this.carEngine;
    if (current && current.profile === profile && current.redline === redline) return current;
    current?.synth.dispose();
    const idleRpm = this.carIdleRpm(profile);
    const preset = { ...profile.preset, physical: { idleRpm, maxRpm: redline } };
    const sampleUrl = preset.sample?.url;
    const loadUrl = preset.sample?.loadUrl;
    const cachedSample = sampleUrl ? getCachedEngineSample(ctx, sampleUrl) : null;
    const cachedLoad = loadUrl ? getCachedEngineSample(ctx, loadUrl) : null;
    const synth = new EngineSynth(ctx, preset, cachedSample, cachedLoad);
    if (sampleUrl && !cachedSample) {
      void loadEngineSample(ctx, sampleUrl).then((buf) => {
        if (buf) synth.attachSample(buf);
      });
    }
    if (loadUrl && !cachedLoad) {
      void loadEngineSample(ctx, loadUrl).then((buf) => {
        if (buf) synth.attachLoadSample(buf);
      });
    }
    synth.output.connect(this.carEngineFilter);
    if (!this.engineRunning) this.soundRpmValue = idleRpm;
    // a new engine fades in from silence while its filters and compressor settle
    this.carEngineGain.gain.cancelScheduledValues(ctx.currentTime);
    this.carEngineGain.gain.setValueAtTime(0, ctx.currentTime);
    this.carEngine = { profile, redline, synth, character: new EngineCharacter(preset) };
    return this.carEngine;
  }

  /**
   * Revs the engine sound follows. The physics gearbox has up to eight short gears and an arcade
   * car runs through them in a couple of seconds, which sounds frantic. The sound has its own four
   * long gears instead: revs climb smoothly through each one and drop by a quarter at a shift.
   */
  private soundRpm(s: VehicleAudioState, redline: number, dt: number): number {
    const gearbox = s.sound?.gearbox;
    const idleRpm = this.carIdleRpm(s.sound);
    this.soundUpshifted = false;
    if (this.soundShiftLeft > 0) this.soundShiftLeft -= dt;
    let target: number;
    if (!s.active) {
      this.soundGear = 0;
      this.soundShiftHold = 0;
      target = idleRpm;
    } else if (!s.topSpeed || !gearbox) {
      target = s.rpm;
    } else {
      const speedShare = Math.min(1.05, Math.abs(s.speed) / s.topSpeed);
      const rpmIn = (gear: number): number => redline * 0.95 * speedShare * SOUND_GEAR_RATIOS[gear];
      // each gearbox has its own shift points: comfort cars shift early, sporty ones hold the gear
      const upshiftAt = redline * (gearbox.revs[0] + (gearbox.revs[1] - gearbox.revs[0]) * s.throttle);
      this.soundShiftHold -= dt;
      if (this.soundShiftHold <= 0) {
        if (rpmIn(this.soundGear) > upshiftAt && this.soundGear < SOUND_GEAR_RATIOS.length - 1) {
          this.soundGear++;
          this.soundShiftHold = SOUND_SHIFT_HOLD;
          this.soundShiftLeft = gearbox.shiftTime;
          this.soundShiftDir = 1;
          this.soundUpshifted = true;
        } else if (this.soundGear > 0 && rpmIn(this.soundGear - 1) < upshiftAt * 0.55) {
          this.soundGear--;
          this.soundShiftHold = SOUND_SHIFT_HOLD;
          this.soundShiftLeft = gearbox.shiftTime;
          this.soundShiftDir = -1;
        }
      }
      target = rpmIn(this.soundGear);
      // pulling away: revs rise before the car moves
      if (this.soundGear === 0) target = Math.max(target, idleRpm + s.throttle * 900);
      // spinning or sliding driven wheels let the engine rev away from the road speed
      if (this.soundGear <= 1) target += Math.min(1, s.slip) * s.throttle * redline * 0.24;
      target = Math.min(redline * 1.02, Math.max(idleRpm, target));
    }
    // just started: the revs flare, then settle to tickover
    if (this.startFlare > 0) {
      this.startFlare -= dt;
      const left = Math.max(0, this.startFlare / START_FLARE_TIME);
      target = Math.max(target, idleRpm + this.startFlareRpm * left * left);
    }
    // revs follow the car closely on the way up; at a shift they fall as fast as that gearbox shifts
    const fall = gearbox ? Math.min(14, Math.max(5, 2.6 / gearbox.shiftTime)) : 9;
    const rate = target > this.soundRpmValue ? 7 : fall;
    this.soundRpmValue += (target - this.soundRpmValue) * Math.min(1, rate * dt);
    return this.soundRpmValue;
  }

  /** Starter motor: a whirr chopped by the compression strokes of this engine */
  private playStarter(ctx: AudioContext, t: number, duration: number, cylinders: number, level: number): void {
    const whirr = ctx.createOscillator();
    whirr.type = 'sawtooth';
    whirr.frequency.setValueAtTime(88, t);
    whirr.frequency.linearRampToValueAtTime(128, t + duration);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 850;
    band.Q.value = 1.6;
    const chop = ctx.createGain();
    chop.gain.value = 0.6;
    // cranking at roughly 220 rpm: one compression stroke per cylinder every two turns
    const strokes = ctx.createOscillator();
    strokes.type = 'sine';
    strokes.frequency.value = (220 / 120) * cylinders;
    const depth = ctx.createGain();
    depth.gain.value = 0.4;
    strokes.connect(depth).connect(chop.gain);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.11 * level, t + 0.04);
    env.gain.setValueAtTime(0.11 * level, t + duration - 0.05);
    env.gain.linearRampToValueAtTime(0, t + duration + 0.04);
    whirr.connect(band).connect(chop).connect(env).connect(this.sfxBus);
    for (const osc of [whirr, strokes]) {
      osc.start(t);
      osc.stop(t + duration + 0.08);
    }
  }

  /**
   * Engines of the traffic near the listener (see trafficEngineVoices.ts). Call every frame while
   * the world is live; the voices fade out on their own when the calls stop.
   */
  public updateTraffic(listener: TrafficListener, sources: readonly TrafficAudioSource[], dt: number): void {
    if (!this.ctx || !this.trafficVoices) return;
    this.trafficUpdatedAt = this.ctx.currentTime;
    this.trafficVoices.update(listener, sources, dt);
  }

  public update(s: VehicleAudioState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const k = 0.06;
    const on = s.active ? 1 : 0;
    const voiceActive = this.isVoiceActive();
    const engScale = (s.engineScale ?? 1) * (voiceActive ? 0.65 : 1);
    if (this.trafficUpdatedAt >= 0 && t - this.trafficUpdatedAt > 0.3) {
      this.trafficUpdatedAt = -1;
      this.trafficVoices?.silence();
    }

    if (s.electric) {
      this.carEngineGain.gain.setTargetAtTime(0, t, k);
      this.resetCarEngineState(t);
      this.engGain.gain.setTargetAtTime(0, t, k);
      // motor whine rises with speed, capped so it never turns piercing at top speed
      const f = 140 + Math.min(s.speed, 32) * 30;
      this.evOsc.frequency.setTargetAtTime(f, t, 0.05);
      this.evOsc2.frequency.setTargetAtTime(f * 1.5, t, 0.05);
      const vol = on * (0.012 + Math.min(1, s.speed / 40) * 0.04 + s.throttle * 0.024);
      this.evGain.gain.setTargetAtTime(vol * (s.inside ? 0.65 : 1) * engScale, t, k);
    } else if (s.sound) {
      this.engGain.gain.setTargetAtTime(0, t, k);
      const redline = s.redlineRpm ?? 6800;
      const dt = Math.min(0.1, Math.max(0, t - this.lastUpdateTime));
      this.lastUpdateTime = t;
      const engine = this.useCarEngine(ctx, s.sound, redline);
      const sporty = engine.synth.preset.character.backfire;
      // getting into a parked car: the starter turns it over, the engine catches and flares.
      // Full hybrids pull away on the motor, so their engine joins in without a starter.
      if (on && !this.engineRunning) {
        this.engineRunning = true;
        if (Math.abs(s.speed) < 2 && s.sound.hybrid < 0.5) {
          const cylinders = s.sound.preset.layout.cylinders;
          const crank = 0.4 + 0.04 * cylinders;
          this.playStarter(ctx, t, crank, cylinders, (s.inside ? 0.7 : 1) * engScale);
          this.crankUntil = t + crank;
          this.startFlareRpm = 450 + 1000 * sporty;
        }
      } else if (!on) {
        this.engineRunning = false;
      }
      const cranking = t < this.crankUntil;
      const idleRpm = this.carIdleRpm(s.sound);
      if (!cranking && this.crankUntil > 0) {
        this.crankUntil = 0;
        this.startFlare = START_FLARE_TIME;
        this.soundRpmValue = idleRpm + this.startFlareRpm;
        engine.character.pop(0.5 * sporty);
      }
      const rpm = this.soundRpm(s, redline, dt);
      const rpmNorm = Math.min(1, rpm / redline);
      // the gearbox takes the drive away for a moment at a shift: a slurred automatic barely
      // closes the throttle, a manual lifts off completely, sporty ones blip it on the way down
      const gearbox = s.sound.gearbox;
      const shifting = this.soundShiftLeft > 0;
      let pedal = s.throttle;
      if (shifting) {
        pedal *= 1 - gearbox.lift;
        if (this.soundShiftDir < 0 && s.throttle < 0.2) pedal = Math.max(pedal, 0.55 * gearbox.blip);
      }
      // the engine answers the pedal with a short lag, not instantly
      this.smoothedThrottle += (pedal - this.smoothedThrottle) * Math.min(1, dt / (shifting ? 0.03 : 0.07));
      const throttle = this.smoothedThrottle;
      // how hard the engine works: throttle opening times a torque curve that builds with revs,
      // and a turbo engine only gives its all once the boost is there
      const torque = 0.45 + 0.55 * Math.sin(rpmNorm * Math.PI * 0.5);
      const load = throttle * torque * (1 - 0.3 * s.sound.turbo.whistle * (1 - this.boost));
      if (this.soundUpshifted && s.throttle > 0.6) engine.character.pop(gearbox.crack * s.throttle * (0.5 + 0.5 * rpmNorm));
      const health = s.engineHealth ?? 1;
      engine.synth.set(
        engine.character.update(
          {
            rpm,
            throttle,
            load,
            limiter: rpm >= redline * 0.985 && s.throttle > 0.9 ? 1 : 0,
            shifting,
            rough: Math.min(1, Math.max(0, (1 - health) / 0.38)),
          },
          dt
        ),
        s.inside ? 1 : 0
      );
      // turbo: boost builds with load once the revs are up, lags by the spool time, and is
      // dumped with a hiss when the throttle snaps shut
      const turbo = s.sound.turbo;
      const revs = Math.min(1, Math.max(0, (rpmNorm - 0.22) / 0.33));
      const boostTarget = throttle * torque * revs * revs * (3 - 2 * revs);
      this.boost += (boostTarget - this.boost) * Math.min(1, dt / (boostTarget > this.boost ? turbo.spool : 0.12));
      if (dt > 0 && (this.prevEngineThrottle - throttle) / dt > 2.5 && this.boost > 0.35 && !shifting) {
        const g = this.blowOffGain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(0, t);
        g.linearRampToValueAtTime(0.5 * turbo.blowOff * this.boost, t + 0.012);
        g.setTargetAtTime(0, t + 0.012, 0.09);
        this.boost *= 0.3;
      }
      this.prevEngineThrottle = throttle;
      this.turboOsc.frequency.setTargetAtTime(2400 + this.boost * 4200 + rpmNorm * 1600, t, 0.08);
      this.turboGain.gain.setTargetAtTime(turbo.whistle * this.boost * this.boost * 0.05, t, 0.08);
      this.turboHissFilter.frequency.setTargetAtTime(3500 + this.boost * 3500, t, 0.08);
      this.turboHissGain.gain.setTargetAtTime(turbo.whistle * this.boost * 0.06, t, 0.08);
      // hybrids: electric motor whine at low load, drowned out once the engine works
      const evHz = 140 + Math.min(s.speed, 32) * 30;
      this.evOsc.frequency.setTargetAtTime(evHz, t, 0.05);
      this.evOsc2.frequency.setTargetAtTime(evHz * 1.5, t, 0.05);
      this.evGain.gain.setTargetAtTime(
        on * s.sound.hybrid * (0.006 + Math.min(1, s.speed / 25) * 0.022) * (1 - 0.8 * load) * (s.inside ? 0.65 : 1) * engScale,
        t,
        k
      );
      // the cockpit view hears the engine through this car's own insulation; voice calls muffle it
      this.carEngineFilter.frequency.setTargetAtTime(
        (s.inside ? s.sound.cabinHz : 20000) * (voiceActive ? 0.4 : 1),
        t,
        k
      );
      // Mixed like an onboard recording: once the car is moving the engine is always present
      // (the synth itself gets quieter off the throttle, which is partly made up here), tickover
      // stays quiet, and more powerful cars are louder.
      const moving = Math.min(1, Math.max(0, (rpm - (idleRpm + 100)) / 1050));
      const presence = CAR_ENGINE_IDLE_LEVEL + (1 - CAR_ENGINE_IDLE_LEVEL) * moving * moving * (3 - 2 * moving);
      const loudness = 0.8 + 0.4 * enginePowerNorm(s.horsepower ?? 350);
      const level = on * CAR_ENGINE_LEVEL * loudness * presence * (1.25 - 0.25 * load);
      this.carEngineGain.gain.setTargetAtTime(cranking ? 0 : level * (s.inside ? 0.68 : 1) * engScale, t, cranking ? 0.01 : k);
    } else {
      this.carEngineGain.gain.setTargetAtTime(0, t, k);
      this.resetCarEngineState(t);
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
    // each body lets in its own share of wind and tyre noise (open roof, sports tyres, SUV insulation)
    const windChar = s.sound?.wind ?? 1;
    const roadChar = s.sound?.road ?? 1;
    this.windGain.gain.setTargetAtTime(on * Math.min(0.2, Math.pow(s.speed / 60, 1.6) * 0.16 * windChar), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + s.speed * 16, t, 0.1);
    this.roadGain.gain.setTargetAtTime(
      on * Math.min(0.09, Math.pow(Math.abs(s.speed) / 45, 1.2) * 0.07 * roadChar) * (s.inside ? 1 : 0.7),
      t,
      0.1
    );
    this.roadFilter.frequency.setTargetAtTime(380 + Math.min(700, Math.abs(s.speed) * 14), t, 0.1);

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

  private async loadNpcBumpVoice(ctx: AudioContext, key: string): Promise<AudioBuffer | null> {
    const cached = this.npcBumpVoiceBuffers.get(key);
    if (cached) return cached;
    const inflight = this.npcBumpVoicePending.get(key);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        const res = await fetch(`/audio/sfx/npc-bump/${key}.mp3`);
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html')) return null;
        const buf = await ctx.decodeAudioData(await res.arrayBuffer());
        this.npcBumpVoiceBuffers.set(key, buf);
        return buf;
      } catch {
        return null;
      } finally {
        this.npcBumpVoicePending.delete(key);
      }
    })();
    this.npcBumpVoicePending.set(key, promise);
    return promise;
  }

  private preloadNpcBumpVoices(ctx: AudioContext): void {
    for (const prefix of ['ped', 'pol'] as const) {
      for (let i = 0; i < 5; i++) {
        void this.loadNpcBumpVoice(ctx, `${prefix}-${i}`);
      }
    }
  }

  /** Plays a pre-recorded ultra-realistic human voice reaction when bumping into an NPC or officer */
  public playNpcBumpVoice(speaker: 'POLIZEI' | 'PEDESTRIAN', lineIndex: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const idx = ((Math.floor(lineIndex) % 5) + 5) % 5;
    const key = `${speaker === 'POLIZEI' ? 'pol' : 'ped'}-${idx}`;

    const trigger = (buf: AudioBuffer | null) => {
      if (!buf || !this.ctx || this.muted || this.suspended) return;
      if (this.activeNpcBumpVoice) {
        try {
          this.activeNpcBumpVoice.stop();
        } catch {
          // already finished
        }
        this.activeNpcBumpVoice = null;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      // Tiny subtle rate variance (+/- 1.5%) keeps repeated lines sounding organic without altering voice quality
      src.playbackRate.value = 0.985 + Math.random() * 0.03;
      const g = this.ctx.createGain();
      g.gain.value = 1.05;
      src.connect(g).connect(this.sfxBus);
      src.onended = () => {
        if (this.activeNpcBumpVoice === src) this.activeNpcBumpVoice = null;
      };
      this.activeNpcBumpVoice = src;
      src.start(this.ctx.currentTime + 0.03);
    };

    const cached = this.npcBumpVoiceBuffers.get(key);
    if (cached) {
      trigger(cached);
    } else {
      void this.loadNpcBumpVoice(ctx, key).then(trigger);
    }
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

  /** Crisp metallic car door handle latch + unseal pop for GTA carjacking */
  public playCarDoorOpen(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t = ctx.currentTime;

    // 1. Metallic handle latch click
    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1180, t);
    click.frequency.exponentialRampToValueAtTime(420, t + 0.045);
    const clickG = ctx.createGain();
    clickG.gain.setValueAtTime(0.22, t);
    clickG.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    click.connect(clickG).connect(this.sfxBus);
    click.start(t);
    click.stop(t + 0.065);

    // 2. Heavy door swing unseal whoosh/thump
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, t + 0.03);
    bp.frequency.exponentialRampToValueAtTime(220, t + 0.22);
    bp.Q.value = 1.2;
    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.001, t + 0.025);
    nG.gain.linearRampToValueAtTime(0.24, t + 0.055);
    nG.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    noise.connect(bp).connect(nG).connect(this.sfxBus);
    noise.start(t + 0.025, Math.random() * 0.5);
    noise.stop(t + 0.26);
  }

  /** Solid luxury German car door slam thump */
  public playCarDoorSlam(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || this.suspended) return;
    const t = ctx.currentTime;

    // Low airtight cabin thump
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(128, t);
    sub.frequency.exponentialRampToValueAtTime(46, t + 0.14);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.42, t);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    sub.connect(subG).connect(this.sfxBus);
    sub.start(t);
    sub.stop(t + 0.2);

    // Crisp latch click right on top
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(880, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 0.12);
    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.38, t);
    nG.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    noise.connect(lp).connect(nG).connect(this.sfxBus);
    noise.start(t, Math.random() * 0.4);
    noise.stop(t + 0.17);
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
    this.unsubscribeVolume?.();
    this.unsubscribeVolume = null;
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
