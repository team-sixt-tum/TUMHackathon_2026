/**
 * Procedural, firing-order-aware engine synthesiser for the Web Audio API (no samples).
 *
 * Ported from the engine core of the engine-synth demo at
 * https://jetski-evo-ad838a.gitlab.io/engine-synth/ (published only as a minified bundle, so this
 * is a typed re-statement of its signal graph and constants). Left out: the demo's UI, its
 * reference-matching/auto-fit tools, its own rpm model, and the watercraft layers (slip, wash,
 * boom, underwater), none of which a car needs here.
 *
 * How it sounds like an engine: one oscillator plays a custom waveform holding a whole engine
 * cycle, with one pulse per cylinder placed at its firing angle and scaled by its firing strength.
 * Uneven strengths or angles (cross-plane V8, boxer) therefore put energy on the half orders that
 * give those engines their burble. That pulse train is saturated and pushed through fixed exhaust
 * resonances, with intake noise, crankcase thump, valvetrain tick and tuned order sines around it.
 */

export interface EngineLayout {
  cylinders: number;
  strokes: 2 | 4;
  /** Crank angle of each cylinder's firing within the cycle (degrees); evenly spaced if omitted */
  firingAngles?: number[];
  /** Relative strength of each firing; 1 if omitted */
  firingStrengths?: number[];
}

export interface EngineSampleBasis {
  /** Public URL of a seamlessly looped steady engine recording */
  url: string;
  /** Engine speed (rpm) at which the recording was stabilized */
  baseRpm: number;
  /** Optional secondary load/roar loop blended in under throttle */
  loadUrl?: string;
  /** Engine speed (rpm) at which the load loop was stabilized */
  loadBaseRpm?: number;
  /** Level of the sample voices inside the synth sum */
  gain: number;
  /** Saturation drive applied to the sample bus as throttle/load increases */
  drive?: number;
  /** Procedural firing-pulse / harmonic blend at [idle, redline] while the sample is active */
  synthBlend?: [number, number];
  /** Fixed exhaust formant frequencies (Hz): [lowShelfHz, chestPeakHz] */
  formants?: [number, number];
}

export interface EnginePreset {
  name: string;
  layout: EngineLayout;
  physical: { idleRpm: number; maxRpm: number };
  character: {
    /** Rpm wander at tickover, as a share of the rev range */
    idleWobble: number;
    /** Misfires per second at a lumpy idle */
    misfireRate: number;
    /** 0..1 strength of the pops when lifting off at high revs */
    backfire: number;
    /** Seconds from cold to warm */
    warmupTime: number;
  };
  /** Fixed exhaust resonances in Hz, their sharpness, and how far they shift up with revs */
  exhaustBands: number[];
  exhaustQ: number;
  exhaustShift: number;
  /** Saturation of the firing pulses */
  drive: number;
  pulse?: { harmonicsPerFire?: number; rolloff?: number };
  /** Output lowpass range: closed at tickover, open at full revs and load */
  body?: { minHz?: number; maxHz?: number };
  /** Sine partials at multiples of the firing frequency */
  harmonics: Array<{ mult: number; level: number }>;
  mix: { exhaust: number; intake: number; crankcase: number; mechanical: number; harmonics: number };
  gain: number;
  /** Optional real engine idle loop used as the acoustic basis inside the synth */
  sample?: EngineSampleBasis;
}

export interface EngineState {
  rpm: number;
  /** 0..1 pedal */
  throttle: number;
  /** 0..1 how hard the engine is working */
  load: number;
  /** 1 while the rev limiter cuts */
  limiter: number;
  /** 1 during a misfire */
  misfire: number;
  /** 0..1 lift-off pops */
  backfire: number;
  /** 0 cold .. 1 warm */
  warmth: number;
}

const SMOOTH = 0.06;
const FAST = 0.004;
const JITTER_CENTS = 30;
const JITTER_GAIN = 0.1;
const INTAKE_PULSE_DEPTH = 0.6;
const BODY_MIN_HZ = 750;
const BODY_MAX_HZ = 6200;
const DEFAULT_HARMONICS_PER_FIRE = 48;
const DEFAULT_ROLLOFF = 11;

const cycleDegrees = (l: EngineLayout): number => 180 * l.strokes;
/** Engine cycles per second */
const cycleHz = (rpm: number, l: EngineLayout): number => rpm / 60 / (l.strokes / 2);
const firingHz = (rpm: number, l: EngineLayout): number => cycleHz(rpm, l) * l.cylinders;

function firingAngles(l: EngineLayout): number[] {
  if (l.firingAngles) return l.firingAngles;
  const step = cycleDegrees(l) / l.cylinders;
  return Array.from({ length: l.cylinders }, (_, i) => i * step);
}

/** Fourier series of one engine cycle: a pulse per cylinder at its firing angle */
function pulseWave(ctx: BaseAudioContext, preset: EnginePreset): PeriodicWave {
  const l = preset.layout;
  const perFire = preset.pulse?.harmonicsPerFire ?? DEFAULT_HARMONICS_PER_FIRE;
  const rolloff = preset.pulse?.rolloff ?? DEFAULT_ROLLOFF;
  const angles = firingAngles(l);
  const strengths = l.firingStrengths ?? [];
  const cycle = cycleDegrees(l);
  const fires = Math.max(1, angles.length);
  const count = Math.round(perFire * fires);
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  for (let h = 1; h <= count; h++) {
    const env = Math.exp(-(h / fires) / rolloff);
    let re = 0;
    let im = 0;
    for (let c = 0; c < angles.length; c++) {
      const phase = (2 * Math.PI * angles[c] * h) / cycle;
      const strength = strengths[c] ?? 1;
      re += strength * Math.cos(phase);
      im += strength * Math.sin(phase);
    }
    real[h] = re * env;
    imag[h] = im * env;
  }
  return ctx.createPeriodicWave(real, imag);
}

function tanhCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) curve[i] = Math.tanh(drive * ((i / (n - 1)) * 2 - 1)) / Math.tanh(drive);
  return curve;
}

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
function whiteNoise(ctx: BaseAudioContext): AudioBufferSourceNode {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buffer);
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  return src;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

// Per-AudioContext cache of decoded real engine sample loops
const sampleBufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const samplePendingCache = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();

export function getCachedEngineSample(ctx: BaseAudioContext, url: string): AudioBuffer | null {
  return sampleBufferCache.get(ctx)?.get(url) ?? null;
}

export function loadEngineSample(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
  const cached = getCachedEngineSample(ctx, url);
  if (cached) return Promise.resolve(cached);

  let pending = samplePendingCache.get(ctx);
  if (!pending) {
    pending = new Map();
    samplePendingCache.set(ctx, pending);
  }
  const existing = pending.get(url);
  if (existing) return existing;

  const task = (async (): Promise<AudioBuffer | null> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/html')) return null;
      const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
      let cache = sampleBufferCache.get(ctx);
      if (!cache) {
        cache = new Map();
        sampleBufferCache.set(ctx, cache);
      }
      cache.set(url, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      pending?.delete(url);
    }
  })();

  pending.set(url, task);
  return task;
}

interface SampleRig {
  /**
   * Octave-locked loop players on the primary sample:
   * 1x (main), 0.5x (mid/high-rev body), 0.25x (redline chest for idle-based loops), 2x (low-rpm air)
   */
  vMain: { src: AudioBufferSourceNode; gain: GainNode };
  vSub: { src: AudioBufferSourceNode; gain: GainNode };
  vDeep: { src: AudioBufferSourceNode; gain: GainNode };
  vAir: { src: AudioBufferSourceNode; gain: GainNode };
  /** Optional secondary load/snarl loop voice */
  vLoad: { src: AudioBufferSourceNode; gain: GainNode } | null;
  detuneNode: GainNode;
  preGain: GainNode;
  lowShelf: BiquadFilterNode;
  chestPeak: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  outGain: GainNode;
  fadeGain: GainNode;
}

export class EngineSynth {
  public readonly output: GainNode;
  public readonly preset: EnginePreset;
  private readonly ctx: BaseAudioContext;
  private readonly sumNode: GainNode;
  private readonly jitterPitch: GainNode;
  private readonly pulseOsc: OscillatorNode;
  private readonly crankOsc: OscillatorNode;
  private readonly harmonicOscs: OscillatorNode[] = [];
  private readonly harmonicBands: Array<{ filter: BiquadFilterNode; mult: number }> = [];
  private readonly exhaustBands: Array<{ filter: BiquadFilterNode; base: number }> = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly pulseGain: GainNode;
  private readonly exhaustGain: GainNode;
  private readonly intakeLP: BiquadFilterNode;
  private readonly intakeGain: GainNode;
  private readonly crankGain: GainNode;
  private readonly mechGain: GainNode;
  private readonly harmonicsGain: GainNode;
  private readonly popGain: GainNode;
  private readonly bangGain: GainNode;
  private readonly misfirePopGain: GainNode;
  private readonly bodyLP: BiquadFilterNode;
  private readonly bodyMinHz: number;
  private readonly bodyMaxHz: number;
  private sampleRig: SampleRig | null = null;
  private pendingLoadBuffer: AudioBuffer | null = null;
  private samplePrimed = false;
  private lastState: EngineState | null = null;
  private lastCabin = 0;
  private disposed = false;
  private prevBackfire = 0;
  private prevMisfire = 0;
  /** Until the first set(): pitches and filters must jump to their values, not glide from defaults */
  private primed = false;

  constructor(
    ctx: BaseAudioContext,
    preset: EnginePreset,
    sampleBuffer?: AudioBuffer | null,
    loadSampleBuffer?: AudioBuffer | null
  ) {
    this.ctx = ctx;
    this.preset = preset;
    this.bodyMinHz = preset.body?.minHz ?? BODY_MIN_HZ;
    this.bodyMaxHz = preset.body?.maxHz ?? BODY_MAX_HZ;

    // --- output chain: everything -> body lowpass -> soft clip -> compressor -> output
    const sum = ctx.createGain();
    this.sumNode = sum;
    this.bodyLP = ctx.createBiquadFilter();
    this.bodyLP.type = 'lowpass';
    this.bodyLP.frequency.value = this.bodyMinHz;
    this.bodyLP.Q.value = 0.5;
    const clip = ctx.createWaveShaper();
    clip.curve = tanhCurve(1.6);
    clip.oversample = '2x';
    const post = ctx.createGain();
    post.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 6;
    comp.ratio.value = 14;
    comp.attack.value = 0.002;
    comp.release.value = 0.12;
    this.output = ctx.createGain();
    this.output.gain.value = preset.gain;
    sum.connect(this.bodyLP).connect(clip).connect(post).connect(comp).connect(this.output);

    // --- firing pulses, with slow random drift in pitch and level so no two cycles are identical
    this.pulseOsc = ctx.createOscillator();
    this.pulseOsc.setPeriodicWave(pulseWave(ctx, preset));
    this.pulseGain = ctx.createGain();
    const pulseDrive = ctx.createWaveShaper();
    pulseDrive.curve = tanhCurve(preset.drive);
    pulseDrive.oversample = '2x';
    this.pulseOsc.connect(this.pulseGain).connect(pulseDrive);
    const jitterSrc = whiteNoise(ctx);
    const jitterLP = ctx.createBiquadFilter();
    jitterLP.type = 'lowpass';
    jitterLP.frequency.value = 40;
    const jitterPitch = ctx.createGain();
    jitterPitch.gain.value = JITTER_CENTS;
    this.jitterPitch = jitterPitch;
    const jitterLevel = ctx.createGain();
    jitterLevel.gain.value = JITTER_GAIN;
    jitterSrc.connect(jitterLP);
    jitterLP.connect(jitterPitch).connect(this.pulseOsc.detune);
    jitterLP.connect(jitterLevel).connect(this.pulseGain.gain);

    // --- exhaust: the pulses through fixed pipe resonances, then saturated again
    const exhaustSum = ctx.createGain();
    preset.exhaustBands.forEach((hz, i) => {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = hz;
      band.Q.value = preset.exhaustQ;
      const g = ctx.createGain();
      g.gain.value = 0.55 ** i;
      pulseDrive.connect(band).connect(g).connect(exhaustSum);
      this.exhaustBands.push({ filter: band, base: hz });
    });
    const exhaustDrive = ctx.createWaveShaper();
    exhaustDrive.curve = tanhCurve(preset.drive * 1.5);
    exhaustDrive.oversample = '2x';
    this.exhaustGain = ctx.createGain();
    this.exhaustGain.gain.value = 0;
    exhaustSum.connect(exhaustDrive).connect(this.exhaustGain).connect(sum);

    // --- pops and bangs: noise bursts into the exhaust
    const lowBand = preset.exhaustBands[0] ?? 200;
    const popNoise = whiteNoise(ctx);
    const popBand = ctx.createBiquadFilter();
    popBand.type = 'bandpass';
    popBand.frequency.value = lowBand * 1.5;
    popBand.Q.value = 1.2;
    this.popGain = ctx.createGain();
    this.popGain.gain.value = 0;
    this.misfirePopGain = ctx.createGain();
    this.misfirePopGain.gain.value = 0;
    popNoise.connect(popBand);
    popBand.connect(this.popGain).connect(exhaustSum);
    popBand.connect(this.misfirePopGain).connect(exhaustSum);
    const bangBand = ctx.createBiquadFilter();
    bangBand.type = 'bandpass';
    bangBand.frequency.value = lowBand;
    bangBand.Q.value = 0.6;
    this.bangGain = ctx.createGain();
    this.bangGain.gain.value = 0;
    popNoise.connect(bangBand).connect(this.bangGain).connect(exhaustSum);

    // --- intake: noise chopped by the firing pulses, opening with the throttle
    const white = whiteNoise(ctx);
    const chopped = ctx.createGain();
    chopped.gain.value = 1 - INTAKE_PULSE_DEPTH * 0.5;
    const chopDepth = ctx.createGain();
    chopDepth.gain.value = INTAKE_PULSE_DEPTH * 0.5;
    this.pulseOsc.connect(chopDepth).connect(chopped.gain);
    white.connect(chopped);
    this.intakeLP = ctx.createBiquadFilter();
    this.intakeLP.type = 'lowpass';
    this.intakeLP.frequency.value = 500;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    chopped.connect(this.intakeLP).connect(this.intakeGain).connect(sum);

    // --- crankcase thump at the firing frequency
    this.crankOsc = ctx.createOscillator();
    this.crankOsc.type = 'triangle';
    const crankLP = ctx.createBiquadFilter();
    crankLP.type = 'lowpass';
    crankLP.frequency.value = 140;
    this.crankGain = ctx.createGain();
    this.crankGain.gain.value = 0;
    this.crankOsc.connect(crankLP).connect(this.crankGain).connect(sum);

    // --- valvetrain tick, loudest at tickover with the throttle closed
    const mechBand = ctx.createBiquadFilter();
    mechBand.type = 'bandpass';
    mechBand.frequency.value = 4200;
    mechBand.Q.value = 1.4;
    this.mechGain = ctx.createGain();
    this.mechGain.gain.value = 0;
    chopped.connect(mechBand).connect(this.mechGain).connect(sum);

    // --- tuned sines on orders of the firing frequency
    this.harmonicsGain = ctx.createGain();
    this.harmonicsGain.gain.value = 0;
    for (const h of preset.harmonics) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 3;
      const g = ctx.createGain();
      g.gain.value = h.level;
      osc.connect(band).connect(g).connect(this.harmonicsGain);
      jitterPitch.connect(osc.detune);
      this.harmonicOscs.push(osc);
      this.harmonicBands.push({ filter: band, mult: h.mult });
    }
    this.harmonicsGain.connect(sum);

    this.sources.push(this.pulseOsc, this.crankOsc, ...this.harmonicOscs, white, jitterSrc, popNoise);
    for (const src of this.sources) src.start();

    if (loadSampleBuffer && preset.sample?.loadUrl) {
      this.pendingLoadBuffer = loadSampleBuffer;
    }
    if (sampleBuffer && preset.sample) {
      this.attachSample(sampleBuffer, false);
    }
  }

  /**
   * Attach a decoded steady engine loop as the acoustic basis of this synth.
   * Safe to call either synchronously in the constructor or asynchronously once fetched.
   */
  public attachSample(buffer: AudioBuffer, fadeIn = true): void {
    const cfg = this.preset.sample;
    if (this.disposed || this.sampleRig || !cfg) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const preGain = ctx.createGain();
    preGain.gain.value = 0.65;
    const drive = ctx.createWaveShaper();
    drive.curve = tanhCurve(cfg.drive ?? 1.65);
    drive.oversample = '2x';

    const [shelfHz, chestHz] = cfg.formants ?? [95, 175];
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = shelfHz;
    lowShelf.gain.value = 0;

    const chestPeak = ctx.createBiquadFilter();
    chestPeak.type = 'peaking';
    chestPeak.frequency.value = chestHz;
    chestPeak.Q.value = 1.0;
    chestPeak.gain.value = 0;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 4800;
    lowpass.Q.value = 0.55;

    const outGain = ctx.createGain();
    outGain.gain.value = 0;

    const fadeGain = ctx.createGain();
    if (fadeIn) {
      fadeGain.gain.setValueAtTime(0, t);
      fadeGain.gain.linearRampToValueAtTime(1, t + 0.14);
    } else {
      fadeGain.gain.value = 1;
    }

    preGain
      .connect(drive)
      .connect(lowShelf)
      .connect(chestPeak)
      .connect(lowpass)
      .connect(outGain)
      .connect(fadeGain)
      .connect(this.sumNode);

    // Subtle pitch drift from the synth's jitter LFO so loops stay organically alive
    const detuneNode = ctx.createGain();
    detuneNode.gain.value = 0.28;
    this.jitterPitch.connect(detuneNode);

    const dur = Math.max(0.05, buffer.duration);
    const makeVoice = (buf: AudioBuffer, offsetFrac: number, initialGain: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      detuneNode.connect(src.detune);
      const gain = ctx.createGain();
      gain.gain.value = initialGain;
      src.start(t, (offsetFrac * Math.max(0.05, buf.duration)) % Math.max(0.05, buf.duration));
      this.sources.push(src);
      return { src, gain };
    };

    const vMain = makeVoice(buffer, 0, 1);
    vMain.src.connect(vMain.gain).connect(preGain);

    const vSub = makeVoice(buffer, 0.37, 0);
    vSub.src.connect(vSub.gain).connect(preGain);

    const vDeep = makeVoice(buffer, 0.67, 0);
    vDeep.src.connect(vDeep.gain).connect(preGain);

    const vAir = makeVoice(buffer, 0.83, 0);
    const airHP = ctx.createBiquadFilter();
    airHP.type = 'highpass';
    airHP.frequency.value = 260;
    vAir.src.connect(airHP).connect(vAir.gain).connect(preGain);

    void dur;
    this.sampleRig = {
      vMain,
      vSub,
      vDeep,
      vAir,
      vLoad: null,
      detuneNode,
      preGain,
      lowShelf,
      chestPeak,
      lowpass,
      outGain,
      fadeGain,
    };

    if (this.pendingLoadBuffer) {
      const loadBuf = this.pendingLoadBuffer;
      this.pendingLoadBuffer = null;
      this.attachLoadSample(loadBuf);
    }

    this.samplePrimed = false;
    if (this.lastState) {
      this.updateSampleRig(this.lastState, this.lastCabin);
    }
  }

  /** Attach the optional secondary throttle-load roar loop once decoded */
  public attachLoadSample(buffer: AudioBuffer): void {
    const cfg = this.preset.sample;
    if (this.disposed || !cfg?.loadUrl) return;
    if (!this.sampleRig) {
      this.pendingLoadBuffer = buffer;
      return;
    }
    if (this.sampleRig.vLoad) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = Math.max(0.05, buffer.duration);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    this.sampleRig.detuneNode.connect(src.detune);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.sampleRig.preGain);
    src.start(t, (0.21 * dur) % dur);
    this.sources.push(src);
    this.sampleRig.vLoad = { src, gain };
    if (this.lastState) {
      const rate2 = Math.max(0.25, this.lastState.rpm / (cfg.loadBaseRpm ?? cfg.baseRpm));
      src.playbackRate.setValueAtTime(rate2, t);
      this.updateSampleRig(this.lastState, this.lastCabin);
    }
  }

  private updateSampleRig(state: EngineState, cabin: number): void {
    const rig = this.sampleRig;
    const cfg = this.preset.sample;
    if (!rig || !cfg) return;
    const p = this.preset;
    const t = this.ctx.currentTime;
    const rev = clamp01((state.rpm - p.physical.idleRpm) / (p.physical.maxRpm - p.physical.idleRpm));
    const load = clamp01(state.load);
    const cold = 1 - clamp01(state.warmth);
    const cut = Math.max(state.limiter > 0 ? 1 : 0, state.misfire > 0 ? 1 : 0);
    const rate = Math.max(0.22, state.rpm / cfg.baseRpm);

    const tune = (param: AudioParam, value: number, tau = SMOOTH): void => {
      if (this.samplePrimed) param.setTargetAtTime(value, t, tau);
      else param.setValueAtTime(value, t);
    };

    // Universal 4-band octave-locked crossfade handles both mid-RPM loops (rate 0.3..2.6)
    // and steady idle loops (rate 1.0..9.5) without chipmunk pitch-stretch at redline:
    // - vMain (1x) owns idle..mid-revs and yields smoothly above 2.1x..4.6x
    // - vSub (0.5x) joins smoothly above 1.08x to carry mid/upper-rev punch
    // - vDeep (0.25x) joins above 2.9x to anchor deep chest body on idle-based loops at high rpm
    // - vAir (2x, highpassed) gently restores exhaust breath only when pitched below native (rate < 0.85)
    const wMain = 1 - 0.9 * smoothstep(2.1, 4.6, rate);
    const wSub = smoothstep(1.08, 2.3, rate) * (1 - 0.42 * smoothstep(6.2, 10.2, rate)) * 0.82;
    const wDeep = smoothstep(2.9, 5.6, rate) * 0.82;
    const wAir = (1 - smoothstep(0.45, 0.85, rate)) * 0.2;

    tune(rig.vMain.src.playbackRate, rate, 0.04);
    tune(rig.vSub.src.playbackRate, rate * 0.5, 0.04);
    tune(rig.vDeep.src.playbackRate, rate * 0.25, 0.04);
    tune(rig.vAir.src.playbackRate, rate * 2.0, 0.04);
    tune(rig.vMain.gain.gain, wMain, 0.05);
    tune(rig.vSub.gain.gain, wSub, 0.05);
    tune(rig.vDeep.gain.gain, wDeep, 0.05);
    tune(rig.vAir.gain.gain, wAir, 0.05);

    if (rig.vLoad) {
      const rate2 = Math.max(0.25, state.rpm / (cfg.loadBaseRpm ?? cfg.baseRpm));
      tune(rig.vLoad.src.playbackRate, rate2, 0.04);
      const wLoad = (0.22 + 0.62 * load) * (1 - 0.3 * smoothstep(2.4, 3.8, rate2));
      tune(rig.vLoad.gain.gain, wLoad, 0.05);
    }

    // Drive harder into saturation under load; duck cleanly on misfires and rev limiter
    const preDrive = (0.56 + 0.56 * load + 0.16 * rev) * (1 - 0.88 * cut);
    tune(rig.preGain.gain, preDrive, cut ? FAST : 0.05);

    // Fixed-formant exhaust body keeps deep pipe weight across idle and redline
    tune(rig.lowShelf.gain, 3.2 + 2.0 * load + 1.4 * rev, SMOOTH);
    tune(rig.chestPeak.gain, 2.8 * load + 1.6 * rev, SMOOTH);

    // For idle-captured loops, keep natural idle bandwidth open near 1x and shape upper revs with
    // throttle/load; for mid-rpm loops (like the G-Wagon), open dynamically from warm idle to bark.
    const dynamicLp = (1350 + 2600 * load + 2000 * rev) * (1 - 0.2 * cold);
    const isIdleBasis = cfg.baseRpm <= p.physical.idleRpm * 1.25;
    const highRateMix = isIdleBasis ? smoothstep(1.3, 2.2, rate) : 1;
    const lpHz = 5400 * (1 - highRateMix) + dynamicLp * highRateMix;
    tune(rig.lowpass.frequency, lpHz, SMOOTH);

    // Output level inside the synth sum (softer from behind the bulkhead in cabin view)
    const level = cfg.gain * (0.68 + 0.36 * load + 0.16 * rev) * (1.06 - 0.24 * cabin);
    tune(rig.outGain.gain, level, SMOOTH);

    this.samplePrimed = true;
  }

  /**
   * @param cabin 0 = heard from behind the car (exhaust up front), 1 = heard from the driver's
   * seat (intake and valvetrain close by, exhaust behind the bulkhead)
   */
  public set(state: EngineState, cabin = 0): void {
    if (this.disposed) return;
    this.lastState = state;
    this.lastCabin = cabin;
    const p = this.preset;
    const t = this.ctx.currentTime;
    const cycle = cycleHz(state.rpm, p.layout);
    const firing = firingHz(state.rpm, p.layout);
    const rev = clamp01((state.rpm - p.physical.idleRpm) / (p.physical.maxRpm - p.physical.idleRpm));
    const load = clamp01(state.load);
    const throttle = clamp01(state.throttle);
    const limiter = state.limiter > 0 ? 1 : 0;
    const misfire = state.misfire > 0 ? 1 : 0;
    const backfire = clamp01(state.backfire);
    const cold = 1 - clamp01(state.warmth);
    const cut = Math.max(limiter, misfire);

    // When backed by a real idle sample, attenuate the procedural firing pulses/harmonics at
    // tickover so the recording owns the idle burble, then blend the firing-order synth in
    // smoothly with revs & load while keeping exhaust pops/bangs at full punch.
    let synthScale = 1;
    if (this.sampleRig && p.sample) {
      const [blendIdle, blendMax] = p.sample.synthBlend ?? [0.08, 0.48];
      synthScale = blendIdle + (blendMax - blendIdle) * Math.pow(rev, 0.85) * (0.55 + 0.45 * load);
      this.updateSampleRig(state, cabin);
    }

    // a limiter cut or a misfire silences the pulses and lets unburnt mixture pop in the exhaust
    this.pulseGain.gain.setTargetAtTime(synthScale * (1 - 0.92 * cut), t, cut ? FAST : SMOOTH);
    this.popGain.gain.setTargetAtTime(
      Math.max(0.55 * limiter * (0.4 + 0.6 * throttle), 0.3 * misfire, 0.4 * backfire),
      t,
      FAST
    );
    if (backfire > 0.05 && this.prevBackfire <= 0.05) {
      const g = this.bangGain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(3.2 * backfire, t + 0.003);
      g.setTargetAtTime(0, t + 0.003, 0.07);
    }
    this.prevBackfire = backfire;
    if (misfire > 0 && this.prevMisfire <= 0) {
      const g = this.misfirePopGain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(1.1 * (0.75 + 0.5 * Math.random()), t + 0.002);
      g.setTargetAtTime(0, t + 0.002, 0.03);
    }
    this.prevMisfire = misfire;

    // A fresh oscillator sits at the Web Audio default of 440 Hz; gliding from there to the
    // engine's pitch is heard as a squeal, so the very first values are set outright.
    const tune = (param: AudioParam, value: number): void => {
      if (this.primed) param.setTargetAtTime(value, t, SMOOTH);
      else param.setValueAtTime(value, t);
    };
    tune(this.pulseOsc.frequency, cycle);
    tune(this.crankOsc.frequency, firing);
    for (let i = 0; i < this.harmonicOscs.length; i++) {
      const hz = firing * this.harmonicBands[i].mult;
      tune(this.harmonicOscs[i].frequency, hz);
      tune(this.harmonicBands[i].filter.frequency, hz);
    }
    for (const band of this.exhaustBands) {
      tune(band.filter.frequency, band.base * (1 + p.exhaustShift * rev));
    }
    this.exhaustGain.gain.setTargetAtTime(p.mix.exhaust * (0.4 + 0.6 * load) * (1.1 - 0.3 * cabin), t, SMOOTH);
    const open = rev * (0.55 + 0.45 * load) * (1 - 0.25 * cold);
    tune(this.bodyLP.frequency, this.bodyMinHz + (this.bodyMaxHz - this.bodyMinHz) * open);
    tune(this.intakeLP.frequency, 400 + 2400 * throttle);
    this.intakeGain.gain.setTargetAtTime(
      p.mix.intake * throttle * throttle * (0.3 + 0.7 * load) * (0.7 + 0.65 * cabin),
      t,
      SMOOTH
    );
    this.crankGain.gain.setTargetAtTime(p.mix.crankcase * (0.7 + 0.3 * rev) * (0.15 + 0.85 * synthScale), t, SMOOTH);
    this.mechGain.gain.setTargetAtTime(
      p.mix.mechanical * (1 - 0.85 * throttle) * (0.35 + 0.65 * (1 - rev)) * (1 + 0.7 * cold) * (0.5 + 0.9 * cabin) * synthScale,
      t,
      SMOOTH
    );
    this.harmonicsGain.gain.setTargetAtTime(
      p.mix.harmonics * (0.25 + 0.75 * rev) * (0.4 + 0.6 * load) * (1 - 0.8 * cut) * synthScale,
      t,
      cut ? FAST : SMOOTH
    );
    this.primed = true;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // fade out before stopping so the old engine does not end with a click
    const t = this.ctx.currentTime;
    this.output.gain.setTargetAtTime(0, t, 0.03);
    for (const src of this.sources) {
      try {
        src.stop(t + 0.2);
      } catch {
        // already stopped
      }
    }
    const output = this.output;
    this.sources[0].onended = () => output.disconnect();
  }
}

/**
 * The engine's small imperfections, layered over the revs the caller supplies: rpm wander at
 * tickover, the odd misfire at a lumpy idle, pops when the throttle snaps shut at high revs,
 * crackle while coasting down, the bounce off the rev limiter and the stumbling of a damaged engine.
 */
export class EngineCharacter {
  private readonly preset: EnginePreset;
  private warmth = 1;
  private wobble = 0;
  private prevThrottle = 0;
  private misfireLeft = 0;
  private backfireLeft = 0;
  private backfireDuration = 1;
  private backfireStrength = 0;
  private overrunTime = 0;
  private limiterPhase = 0;

  constructor(preset: EnginePreset) {
    this.preset = preset;
  }

  /** A single exhaust pop from outside, e.g. the crack of a hard upshift */
  public pop(strength: number): void {
    if (strength <= 0.05) return;
    this.backfireDuration = 0.09;
    this.backfireLeft = this.backfireDuration;
    this.backfireStrength = Math.min(1, strength);
  }

  /**
   * @param input.shifting the gearbox is closing the throttle itself (no lift-off pops from that)
   * @param input.rough 0 healthy .. 1 badly damaged engine
   */
  public update(
    input: { rpm: number; throttle: number; load: number; limiter: number; shifting?: boolean; rough?: number },
    dt: number
  ): EngineState {
    dt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    const c = this.preset.character;
    const ph = this.preset.physical;
    const range = ph.maxRpm - ph.idleRpm;
    const rev = clamp01((input.rpm - ph.idleRpm) / range);
    const throttle = input.throttle;
    this.warmth = Math.min(1, this.warmth + (dt / c.warmupTime) * (1 + 2 * input.load));
    const cold = 1 - this.warmth;
    // how much the engine is just ticking over (1 at closed-throttle idle)
    const idling = Math.max(0, 1 - throttle * 4) * Math.max(0, 1 - rev * 2.5);

    this.wobble += (Math.random() * 2 - 1) * 6 * dt - this.wobble * 2.5 * dt;
    this.wobble = Math.min(1, Math.max(-1, this.wobble));
    const rough = clamp01(input.rough ?? 0);
    const wander =
      Math.abs(this.wobble) * c.idleWobble * idling * (1 + 2 * cold) * range + this.wobble * rough * 0.025 * range;

    const lift = dt > 0 ? (this.prevThrottle - throttle) / dt : 0;
    this.prevThrottle = throttle;
    if (lift > 2.5 && rev > 0.45 && this.backfireLeft <= 0 && !input.shifting) {
      this.backfireDuration = 0.15 + 0.35 * rev;
      this.backfireLeft = this.backfireDuration;
      this.backfireStrength = c.backfire * (0.4 + 0.6 * rev);
    }
    // overrun: unburnt fuel keeps crackling in the exhaust for a moment while coasting down
    const overrun = throttle < 0.05 && rev > 0.3 && !input.shifting;
    this.overrunTime = overrun ? this.overrunTime + dt : 0;
    if (
      overrun &&
      this.backfireLeft <= 0 &&
      this.overrunTime < 2.4 &&
      Math.random() < c.backfire * c.backfire * 9 * rev * dt
    ) {
      this.backfireDuration = 0.05 + 0.06 * Math.random();
      this.backfireLeft = this.backfireDuration;
      this.backfireStrength = c.backfire * (0.25 + 0.45 * Math.random()) * (0.5 + 0.5 * rev);
    }
    if (this.backfireLeft > 0) this.backfireLeft -= dt;
    const backfire = this.backfireLeft > 0 ? this.backfireStrength * (this.backfireLeft / this.backfireDuration) : 0;

    if (this.misfireLeft > 0) {
      this.misfireLeft -= dt;
    } else {
      const rate =
        c.misfireRate * (cold + this.warmth * idling * 0.35) + (this.backfireLeft > 0 ? 4 : 0) + rough * rough * 7;
      if (Math.random() < rate * dt) this.misfireLeft = 0.045;
    }

    // the limiter cuts the ignition in bursts, so the engine stutters against it
    this.limiterPhase = input.limiter > 0 ? (this.limiterPhase + dt * 11) % 1 : 0;
    const limiter = input.limiter > 0 && this.limiterPhase < 0.45 ? 1 : 0;

    return {
      rpm: input.rpm + wander - limiter * 0.03 * range,
      throttle,
      load: input.load,
      limiter,
      misfire: this.misfireLeft > 0 ? 1 : 0,
      backfire,
      warmth: this.warmth,
    };
  }
}
