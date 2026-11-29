/**
 * Reference matching for the engine synth: tune a preset until the synth's average spectrum
 * matches a real engine recording held at a known rpm.
 *
 * Ported from the "reference match" tools of the engine-synth demo
 * (https://jetski-evo-ad838a.gitlab.io/engine-synth/), like engineSynth.ts. This is a development
 * tool: the game does not import it. Run it in the browser (it needs OfflineAudioContext), e.g.
 * from the dev console, with a steady recording decoded to mono samples:
 *
 *   const ref = averageSpectrum(samples, sampleRate);
 *   const rpm = detectRpm(ref, preset.layout, [600, 1100]);
 *   const start = suggestPreset(preset, ref, rpm);
 *   const { preset: fitted, distance } = await autoFit(start, ref, { state: steadyState(rpm, 0) });
 */
import { EngineSynth, type EngineLayout, type EnginePreset, type EngineState } from './engineSynth';

export interface Spectrum {
  /** Average power per FFT bin */
  power: Float32Array;
  binHz: number;
}

function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n !== im.length || n & (n - 1) || n < 2) throw new Error('fft size must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const ang = (-2 * Math.PI) / size;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = size >> 1;
    for (let start = 0; start < n; start += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** Hann-windowed, half-overlapped average power spectrum */
export function averageSpectrum(samples: Float32Array, sampleRate: number, size = 16384): Spectrum {
  const window = new Float32Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  const power = new Float32Array(size / 2 + 1);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const hop = size / 2;
  let frames = 0;
  for (let start = 0; start === 0 || start + size <= samples.length; start += hop) {
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = (samples[start + i] ?? 0) * window[i];
    fft(re, im);
    for (let i = 0; i <= size / 2; i++) power[i] += re[i] * re[i] + im[i] * im[i];
    frames++;
  }
  for (let i = 0; i < power.length; i++) power[i] /= frames;
  return { power, binHz: sampleRate / size };
}

const MIN_BIN = 3;

function peakNear(s: Spectrum, hz: number, maxOffsetHz?: number): { power: number; bin: number } {
  const center = hz / s.binHz;
  let reach = Math.max(1.5, center * 0.02);
  if (maxOffsetHz !== undefined) reach = Math.max(1, Math.min(reach, maxOffsetHz / s.binHz));
  const lo = Math.max(MIN_BIN, Math.floor(center - reach));
  const hi = Math.min(s.power.length - 1, Math.ceil(center + reach));
  let power = 0;
  let bin = -1;
  for (let i = lo; i <= hi; i++) {
    if (s.power[i] > power) {
      power = s.power[i];
      bin = i;
    }
  }
  return { power, bin };
}

/** Noise floor around a frequency: lower quartile of the neighbouring bins */
function floorNear(s: Spectrum, hz: number): number {
  const center = Math.round(hz / s.binHz);
  const around: number[] = [];
  for (let i = center - 25; i <= center + 25; i++) {
    if (i < MIN_BIN || i >= s.power.length || Math.abs(i - center) <= 3) continue;
    around.push(s.power[i]);
  }
  if (around.length === 0) return 0;
  around.sort((a, b) => a - b);
  return around[Math.floor(around.length * 0.25)];
}

/** Strongest harmonic series in the recording: its fundamental in Hz */
export function detectFundamental(s: Spectrum, opts: { min?: number; max?: number } = {}): number {
  const min = opts.min ?? 10;
  const max = opts.max ?? 1000;
  const score = (hz: number, harmonics: number): number => {
    let sum = 0;
    for (let h = 1; h <= harmonics; h++) {
      const f = h * hz;
      if (f >= s.power.length * s.binHz) break;
      sum += Math.log1p(peakNear(s, f).power) / Math.sqrt(h);
    }
    return sum;
  };
  let best = min;
  let bestScore = -1;
  for (let hz = min; hz <= max; hz += s.binHz / 4) {
    const sc = score(hz, 8);
    if (sc > bestScore) {
      bestScore = sc;
      best = hz;
    }
  }
  if (best / 2 >= min && score(best / 2, 16) > 0.92 * score(best, 16)) best /= 2;
  return best;
}

/**
 * Engine speed of a steady recording. The detected fundamental may be the firing frequency or a
 * sub- or over-tone of it, so the reading that lands inside the expected rpm range wins.
 */
export function detectRpm(s: Spectrum, layout: EngineLayout, expected: [number, number]): number | null {
  const f = detectFundamental(s, { min: 10, max: 400 });
  const perRev = layout.cylinders / (layout.strokes / 2);
  for (const mult of [1, 2, 0.5, 4, 0.25, 3, 1 / 3]) {
    const rpm = ((f * mult) / perRev) * 60;
    if (rpm >= expected[0] && rpm <= expected[1]) return rpm;
  }
  return null;
}

/** Order sines for the preset, read off the recording's peaks at multiples of the cycle frequency */
function suggestHarmonics(s: Spectrum, firingHz: number, layout: EngineLayout): EnginePreset['harmonics'] {
  const step = 1 / layout.cylinders;
  const stepHz = step * firingHz;
  const found: Array<{ mult: number; amp: number; bin: number }> = [];
  for (let n = 1; n * step <= 6; n++) {
    const mult = n * step;
    const hz = mult * firingHz;
    if (hz < s.binHz * 2) continue;
    const { power, bin } = peakNear(s, hz, stepHz / 2);
    const floor = floorNear(s, hz);
    if (bin < 0 || power < floor * 4 || Math.abs(bin * s.binHz - hz) > stepHz / 2) continue;
    found.push({ mult, amp: Math.sqrt(Math.max(0, power - floor)), bin });
  }
  if (found.length === 0) return [];
  const byBin = new Map<number, (typeof found)[number]>();
  for (const f of found) {
    const prev = byBin.get(f.bin);
    if (!prev || f.amp > prev.amp) byBin.set(f.bin, f);
  }
  const top = [...byBin.values()].sort((a, b) => b.amp - a.amp).slice(0, 6);
  const max = top[0].amp;
  return top
    .map((f) => ({ mult: f.mult, level: f.amp / max }))
    .filter((f) => f.level >= 0.08)
    .sort((a, b) => a.mult - b.mult)
    .map((f) => ({ mult: Number(f.mult.toFixed(4)), level: Number(f.level.toFixed(3)) }));
}

/** Broad resonances of the recording: the exhaust band centres */
function suggestBands(s: Spectrum, count = 3): number[] {
  const hzAt = (i: number): number => 30 * (10000 / 30) ** (i / 199);
  const level = new Float32Array(200);
  for (let i = 0; i < 200; i++) {
    const lo = Math.max(1, Math.floor((hzAt(Math.max(0, i - 1)) * 0.9) / s.binHz));
    const hi = Math.min(s.power.length - 1, Math.ceil((hzAt(Math.min(199, i + 1)) * 1.1) / s.binHz));
    let sum = 0;
    let n = 0;
    for (let b = lo; b <= hi; b++) {
      sum += s.power[b];
      n++;
    }
    level[i] = 10 * Math.log10(sum / Math.max(1, n) + 1e-12);
  }
  const smooth = new Float32Array(200);
  for (let i = 0; i < 200; i++) {
    let sum = 0;
    let n = 0;
    for (let j = i - 4; j <= i + 4; j++) {
      if (j < 0 || j >= 200) continue;
      sum += level[j];
      n++;
    }
    smooth[i] = sum / n;
  }
  const peaks: Array<{ hz: number; v: number }> = [];
  for (let i = 1; i < 199; i++) {
    const hz = hzAt(i);
    if (hz < 45 || hz > 1600) continue;
    if (smooth[i] > smooth[i - 1] && smooth[i] >= smooth[i + 1]) peaks.push({ hz, v: smooth[i] });
  }
  peaks.sort((a, b) => b.v - a.v);
  const picked: number[] = [];
  for (const p of peaks) {
    if (picked.length >= count) break;
    if (picked.every((hz) => Math.abs(Math.log2(p.hz / hz)) >= 1 / 3)) picked.push(Math.round(p.hz));
  }
  return picked.sort((a, b) => a - b);
}

/** Highest frequency still within `dropDb` of the recording's loudest band */
function bandwidth(s: Spectrum, dropDb = 55): number {
  const top = Math.min(16000, (s.power.length - 1) * s.binHz);
  const hzAt = (i: number): number => 30 * (top / 30) ** (i / 199);
  const level = new Float32Array(200);
  for (let i = 0; i < 200; i++) {
    const lo = Math.max(MIN_BIN, Math.floor((hzAt(Math.max(0, i - 1)) * 0.9) / s.binHz));
    const hi = Math.min(s.power.length - 1, Math.max(lo, Math.ceil((hzAt(Math.min(199, i + 1)) * 1.1) / s.binHz)));
    let sum = 0;
    for (let b = lo; b <= hi; b++) sum += s.power[b];
    level[i] = 10 * Math.log10(sum / (hi - lo + 1) + 1e-12);
  }
  let max = -Infinity;
  for (const v of level) max = Math.max(max, v);
  for (let i = 199; i >= 0; i--) if (level[i] >= max - dropDb) return hzAt(i);
  return top;
}

/** A starting preset read straight off the recording: its order sines, resonances and bandwidth */
export function suggestPreset(base: EnginePreset, ref: Spectrum, rpm: number): EnginePreset {
  const preset: EnginePreset = JSON.parse(JSON.stringify(base));
  const firingHz = (rpm / 60 / (preset.layout.strokes / 2)) * preset.layout.cylinders;
  const harmonics = suggestHarmonics(ref, firingHz, preset.layout);
  const bands = suggestBands(ref);
  if (harmonics.length > 0) preset.harmonics = harmonics;
  if (bands.length > 0) preset.exhaustBands = bands;
  const width = bandwidth(ref);
  preset.pulse = { ...preset.pulse, harmonicsPerFire: Math.min(512, Math.max(48, Math.round(width / firingHz))) };
  preset.body = { ...preset.body, maxHz: Math.min(16000, Math.max(preset.body?.maxHz ?? 6200, Math.round(width))) };
  return preset;
}

/** RMS difference in dB between two spectra over 48 log-spaced bands, each level-normalised */
export function spectralDistance(a: Spectrum, b: Spectrum, opts: { bands?: number; min?: number; max?: number } = {}): number {
  const bands = opts.bands ?? 48;
  const min = opts.min ?? 40;
  const max = opts.max ?? 8000;
  const profile = (s: Spectrum): Float32Array => {
    const out = new Float32Array(bands);
    for (let i = 0; i < bands; i++) {
      const lo = Math.max(1, Math.floor((min * (max / min) ** (i / bands)) / s.binHz));
      const hi = Math.min(s.power.length - 1, Math.ceil((min * (max / min) ** ((i + 1) / bands)) / s.binHz));
      let sum = 0;
      for (let k = lo; k <= hi; k++) sum += s.power[k];
      out[i] = 10 * Math.log10(sum / Math.max(1, hi - lo + 1) + 1e-12);
    }
    let mean = 0;
    for (const v of out) mean += v / bands;
    for (let i = 0; i < bands; i++) out[i] -= mean;
    return out;
  };
  const pa = profile(a);
  const pb = profile(b);
  let sum = 0;
  for (let i = 0; i < bands; i++) sum += (pa[i] - pb[i]) ** 2;
  return Math.sqrt(sum / bands);
}

export const steadyState = (rpm: number, throttle: number): EngineState => ({
  rpm,
  throttle,
  load: throttle,
  limiter: 0,
  misfire: 0,
  backfire: 0,
  warmth: 1,
});

/** Offline render of the synth holding one state; the settling time at the start is dropped */
export async function renderSteady(
  preset: EnginePreset,
  state: EngineState,
  opts: { sampleRate?: number; duration?: number; settle?: number } = {}
): Promise<{ samples: Float32Array; sampleRate: number }> {
  const sampleRate = opts.sampleRate ?? 48000;
  const duration = opts.duration ?? 2;
  const settle = Math.min(opts.settle ?? 0.5, duration * 0.5);
  const ctx = new OfflineAudioContext(1, Math.round(duration * sampleRate), sampleRate);
  const synth = new EngineSynth(ctx, preset);
  synth.output.connect(ctx.destination);
  synth.set(state);
  const rendered = await ctx.startRendering();
  return { samples: rendered.getChannelData(0).slice(Math.round(settle * sampleRate)), sampleRate };
}

interface Tunable {
  name: string;
  get: (p: EnginePreset) => number;
  set: (p: EnginePreset, v: number) => void;
  min: number;
  max: number;
}

function tunables(preset: EnginePreset): Tunable[] {
  const list: Tunable[] = [];
  preset.exhaustBands.forEach((_, i) =>
    list.push({ name: `exhaustBands[${i}]`, get: (p) => p.exhaustBands[i], set: (p, v) => (p.exhaustBands[i] = v), min: 40, max: 4000 })
  );
  list.push({ name: 'exhaustQ', get: (p) => p.exhaustQ, set: (p, v) => (p.exhaustQ = v), min: 0.5, max: 12 });
  list.push({ name: 'drive', get: (p) => p.drive, set: (p, v) => (p.drive = v), min: 1, max: 6 });
  for (const key of ['exhaust', 'intake', 'crankcase', 'mechanical', 'harmonics'] as const) {
    list.push({ name: `mix.${key}`, get: (p) => p.mix[key], set: (p, v) => (p.mix[key] = v), min: 0, max: 3 });
  }
  preset.harmonics.forEach((_, i) =>
    list.push({ name: `harmonics[${i}].level`, get: (p) => p.harmonics[i].level, set: (p, v) => (p.harmonics[i].level = v), min: 0.01, max: 1.5 })
  );
  list.push({ name: 'body.maxHz', get: (p) => p.body?.maxHz ?? 6200, set: (p, v) => (p.body = { ...p.body, maxHz: v }), min: 2000, max: 16000 });
  list.push({ name: 'body.minHz', get: (p) => p.body?.minHz ?? 750, set: (p, v) => (p.body = { ...p.body, minHz: v }), min: 150, max: 1500 });
  list.push({
    name: 'pulse.harmonicsPerFire',
    get: (p) => p.pulse?.harmonicsPerFire ?? 48,
    set: (p, v) => (p.pulse = { ...p.pulse, harmonicsPerFire: Math.round(v) }),
    min: 16,
    max: 512,
  });
  list.push({ name: 'pulse.rolloff', get: (p) => p.pulse?.rolloff ?? 11, set: (p, v) => (p.pulse = { ...p.pulse, rolloff: v }), min: 4, max: 40 });
  return list;
}

/**
 * Coordinate descent over the preset's timbre parameters: nudge each one up and down, keep a
 * change only if the rendered spectrum moves measurably closer to the recording.
 */
export async function autoFit(
  start: EnginePreset,
  ref: Spectrum,
  opts: { state: EngineState; sweeps?: number; sampleRate?: number; duration?: number; settle?: number }
): Promise<{ preset: EnginePreset; distance: number; startDistance: number; evaluations: number }> {
  const sweeps = opts.sweeps ?? 2;
  const sampleRate = opts.sampleRate ?? 48000;
  const size = Math.round(sampleRate / ref.binHz);
  if (size < 2 || size & (size - 1)) {
    throw new Error(`reference resolution (binHz ${ref.binHz}) does not match the render sample rate ${sampleRate}`);
  }
  let evaluations = 0;
  const measure = async (preset: EnginePreset): Promise<number> => {
    const { samples } = await renderSteady(preset, opts.state, opts);
    evaluations++;
    return spectralDistance(averageSpectrum(samples, sampleRate, size), ref);
  };
  const clone = (p: EnginePreset): EnginePreset => JSON.parse(JSON.stringify(p));

  let best = clone(start);
  const first = await measure(best);
  const second = await measure(best);
  let distance = Math.min(first, second);
  // the synth has random layers, so two renders differ; improvements must beat that noise
  const noise = Math.max(0.02, Math.abs(first - second));
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const factor = sweep === 0 ? 1.3 : 1.12;
    let improved = false;
    for (const param of tunables(best)) {
      for (const f of [factor, 1 / factor]) {
        const trial = clone(best);
        const current = param.get(trial);
        const next = current === 0 ? (f > 1 ? Math.min(param.max, 0.02) : 0) : Math.min(param.max, Math.max(param.min, current * f));
        if (next === current) continue;
        param.set(trial, next);
        const d = await measure(trial);
        if (d < distance - noise) {
          best = trial;
          distance = d;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return { preset: best, distance, startDistance: Math.max(first, second), evaluations };
}
