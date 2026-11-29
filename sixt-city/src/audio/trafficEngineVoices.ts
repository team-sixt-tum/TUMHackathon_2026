import { getEngineSoundProfile } from './engineSoundProfiles';
import { EngineSynth, getCachedEngineSample, loadEngineSample } from './engineSynth';

/**
 * Engines of the traffic around the listener. The nearest moving cars each get the same synth and
 * the same per-model engine voice as the car you drive, placed in stereo, faded and dulled with
 * distance and Doppler-shifted as they pass.
 */

export interface TrafficAudioSource {
  /** Stable per car */
  key: number;
  vehicleId: string;
  horsepower: number;
  redlineRpm: number;
  /** m/s */
  topSpeed: number;
  x: number;
  z: number;
  /** m/s */
  speed: number;
}

export interface TrafficListener {
  x: number;
  z: number;
  /** Unit vector to the listener's right, on the ground plane */
  rightX: number;
  rightZ: number;
  /** Listener sits in a closed car: outside traffic is quieter and duller */
  insideCar: boolean;
}

/** Synths are heavy, so only the closest cars sound */
const MAX_VOICES = 2;
const HEAR_RADIUS = 46;
/** A sounding car keeps its voice until a silent one is this much closer */
const STEAL_MARGIN = 8;
const IDLE_RPM = 850;
const GEARS = [3.05, 2.1, 1.45, 1.0];
const SPEED_OF_SOUND = 343;
const LEVEL = 0.75;

interface Voice {
  key: number;
  idleRpm: number;
  synth: EngineSynth;
  filter: BiquadFilterNode;
  gain: GainNode;
  pan: StereoPannerNode;
  rpm: number;
  throttle: number;
  prevSpeed: number;
  prevDist: number;
  radial: number;
  seen: boolean;
}

export class TrafficEngineVoices {
  private readonly voices: Voice[] = [];
  private readonly ctx: AudioContext;
  private readonly output: AudioNode;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.output = output;
  }

  public update(listener: TrafficListener, sources: readonly TrafficAudioSource[], dt: number): void {
    const t = this.ctx.currentTime;
    const dist = (s: TrafficAudioSource): number => Math.hypot(s.x - listener.x, s.z - listener.z);

    // the closest cars in earshot; a car that already sounds is favoured so voices do not flicker
    const ranked = sources
      .map((s) => ({ s, d: dist(s) }))
      .filter((c) => c.d < HEAR_RADIUS)
      .map((c) => ({ ...c, rank: c.d - (this.voices.some((v) => v.key === c.s.key) ? STEAL_MARGIN : 0) }))
      .sort((a, b) => a.rank - b.rank)
      .slice(0, MAX_VOICES);

    for (const v of this.voices) v.seen = false;
    for (const { s, d } of ranked) {
      let voice = this.voices.find((v) => v.key === s.key);
      if (!voice) {
        voice = this.createVoice(s, d);
        this.voices.push(voice);
      }
      voice.seen = true;
      this.drive(voice, s, d, listener, dt, t);
    }
    for (let i = this.voices.length - 1; i >= 0; i--) {
      if (this.voices[i].seen) continue;
      this.release(this.voices[i], t);
      this.voices.splice(i, 1);
    }
  }

  /** Fade everything out (cutscenes, menus) */
  public silence(): void {
    const t = this.ctx.currentTime;
    for (const v of this.voices) this.release(v, t);
    this.voices.length = 0;
  }

  private createVoice(s: TrafficAudioSource, d: number): Voice {
    const ctx = this.ctx;
    const profile = getEngineSoundProfile(s.vehicleId, s.horsepower);
    const idleRpm = profile.preset.physical.idleRpm || IDLE_RPM;
    const preset = {
      ...profile.preset,
      physical: { idleRpm, maxRpm: s.redlineRpm },
    };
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
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2000;
    filter.Q.value = 0.5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    synth.output.connect(filter).connect(gain).connect(pan).connect(this.output);
    return {
      key: s.key,
      idleRpm,
      synth,
      filter,
      gain,
      pan,
      rpm: idleRpm,
      throttle: 0,
      prevSpeed: s.speed,
      prevDist: d,
      radial: 0,
      seen: true,
    };
  }

  private drive(v: Voice, s: TrafficAudioSource, d: number, l: TrafficListener, dt: number, t: number): void {
    // revs: the tallest gear that keeps the engine above a relaxed cruising speed
    const share = Math.min(1, Math.abs(s.speed) / Math.max(1, s.topSpeed));
    let target = v.idleRpm;
    for (const ratio of GEARS) {
      target = s.redlineRpm * 0.95 * share * ratio;
      if (target < s.redlineRpm * 0.42) break;
    }
    target = Math.max(v.idleRpm, target);
    // throttle from what the car is doing: pulling away, cruising or slowing down
    const accel = dt > 0 ? (s.speed - v.prevSpeed) / dt : 0;
    v.prevSpeed = s.speed;
    const pedal = s.speed < 0.3 ? 0 : Math.min(0.85, Math.max(0, 0.2 + accel * 0.3));
    v.throttle += (pedal - v.throttle) * Math.min(1, 5 * dt);
    if (v.throttle > 0.3 && s.speed < 4) target = Math.max(target, v.idleRpm + v.throttle * 1400);
    v.rpm += (target - v.rpm) * Math.min(1, 5 * dt);

    // Doppler from how fast the gap to the listener closes
    const closing = dt > 0 ? (d - v.prevDist) / dt : 0;
    v.prevDist = d;
    if (Math.abs(closing) < 80) v.radial += (closing - v.radial) * Math.min(1, 6 * dt);
    const doppler = Math.min(1.15, Math.max(0.87, SPEED_OF_SOUND / (SPEED_OF_SOUND + v.radial)));

    const rev = Math.min(1, v.rpm / s.redlineRpm);
    v.synth.set({
      rpm: v.rpm * doppler,
      throttle: v.throttle,
      load: v.throttle * (0.5 + 0.5 * rev),
      limiter: 0,
      misfire: 0,
      backfire: 0,
      warmth: 1,
    });

    const near = 1 / (1 + (d / 7) ** 2);
    const edge = Math.min(1, Math.max(0, (HEAR_RADIUS - d) / 10));
    const power = 0.8 + 0.4 * Math.min(1, Math.max(0, (s.horsepower - 100) / 620));
    const effort = 0.45 + 0.55 * Math.max(v.throttle, rev);
    v.gain.gain.setTargetAtTime(LEVEL * near * edge * power * effort * (l.insideCar ? 0.45 : 1), t, 0.08);
    // air and distance take the top end; so does the listener's own cabin
    v.filter.frequency.setTargetAtTime((900 + 7000 * near) * (l.insideCar ? 0.5 : 1), t, 0.1);
    const side = d > 0.5 ? ((s.x - l.x) * l.rightX + (s.z - l.z) * l.rightZ) / d : 0;
    v.pan.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, side)), t, 0.08);
  }

  private release(v: Voice, t: number): void {
    v.gain.gain.setTargetAtTime(0, t, 0.08);
    v.synth.dispose();
    const { pan } = v;
    setTimeout(() => pan.disconnect(), 600);
  }
}
