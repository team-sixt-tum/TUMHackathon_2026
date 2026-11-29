import { loadEngineSample, type EnginePreset } from './engineSynth';

/**
 * Engine voice of every fleet car for the procedural engine synth (engineSynth.ts).
 *
 * Each car gets a preset built from its real engine's layout: cylinder count, firing order
 * character, exhaust resonances and how hard the exhaust is driven. The layout decides the
 * engine type you hear (V8 burble, straight-six smoothness, boxer beat); the per-car trims set
 * how sporty or insulated that engine sounds in this particular car.
 */

export interface EngineSoundProfile {
  label: string;
  preset: EnginePreset;
  /** Turbocharger: 0..1 whistle under boost, 0..1 blow-off hiss on lift-off, seconds to spool up */
  turbo: { whistle: number; blowOff: number; spool: number };
  /** 0..1 electric motor whine at low load (hybrids) */
  hybrid: number;
  /** Lowpass in the cockpit view, Hz: how much of the engine the cabin lets through */
  cabinHz: number;
  /** How this car's gearbox is heard (see Gearbox) */
  gearbox: Gearbox;
  /** Wind rush and tyre roar relative to an average saloon (1) */
  wind: number;
  road: number;
}

export interface Gearbox {
  /** Seconds the drive is interrupted at a shift */
  shiftTime: number;
  /** How far the throttle closes during a shift: 0 = slurred torque converter, 1 = full lift */
  lift: number;
  /** 0..1 exhaust crack on a hard upshift */
  crack: number;
  /** 0..1 throttle blip on a downshift */
  blip: number;
  /** Upshift point as a share of the redline, at a light and at a full throttle */
  revs: [number, number];
}

/** Slurred, early-shifting torque converter of the comfort cars */
const COMFORT_AUTO: Gearbox = { shiftTime: 0.45, lift: 0.25, crack: 0, blip: 0, revs: [0.4, 0.84] };
/** Sport automatic: quick, firm shifts */
const SPORT_AUTO: Gearbox = { shiftTime: 0.28, lift: 0.6, crack: 0.35, blip: 0.4, revs: [0.48, 0.9] };
/** M / RS / AMG calibration: hard shifts that crack, rev-matched downshifts */
const PERFORMANCE_AUTO: Gearbox = { shiftTime: 0.2, lift: 0.75, crack: 0.75, blip: 0.75, revs: [0.52, 0.93] };
/** Dual clutch: near-instant shifts with the typical exhaust "fart" */
const DUAL_CLUTCH: Gearbox = { shiftTime: 0.14, lift: 0.85, crack: 0.9, blip: 0.6, revs: [0.5, 0.92] };
/** Everyday dual clutch tuned for economy: quick but quiet, shifts early */
const ECO_DUAL_CLUTCH: Gearbox = { shiftTime: 0.2, lift: 0.5, crack: 0, blip: 0, revs: [0.38, 0.86] };
/** Manual: slow shifts with the throttle fully closed */
const MANUAL: Gearbox = { shiftTime: 0.5, lift: 1, crack: 0.5, blip: 0.3, revs: [0.55, 0.94] };

type Feel = Pick<EngineSoundProfile, 'gearbox' | 'wind' | 'road'>;
const DEFAULT_FEEL: Feel = { gearbox: SPORT_AUTO, wind: 1, road: 1 };
/** Per car: gearbox, and how much wind and tyre noise its body lets in */
const FEEL: Record<string, Feel> = {
  'bmw-m5-g90-2025': { gearbox: PERFORMANCE_AUTO, wind: 0.8, road: 0.9 },
  'bmw-m8-convertible': { gearbox: PERFORMANCE_AUTO, wind: 1.7, road: 1.1 },
  'bmw-m850i-gran-coupe': { gearbox: SPORT_AUTO, wind: 0.75, road: 0.8 },
  'bmw-x7-m60i': { gearbox: COMFORT_AUTO, wind: 0.7, road: 0.6 },
  'audi-rs6-avant': { gearbox: PERFORMANCE_AUTO, wind: 0.85, road: 1.05 },
  'mercedes-amg-gls63': { gearbox: { ...SPORT_AUTO, crack: 0.6 }, wind: 0.8, road: 0.65 },
  'bmw-m4-competition': { gearbox: PERFORMANCE_AUTO, wind: 1, road: 1.25 },
  'bmw-m3-touring': { gearbox: PERFORMANCE_AUTO, wind: 0.95, road: 1.2 },
  'bmw-m2-g87-coupe': { gearbox: { ...PERFORMANCE_AUTO, shiftTime: 0.18 }, wind: 1.05, road: 1.35 },
  'bmw-m340i-g20': { gearbox: SPORT_AUTO, wind: 0.9, road: 0.9 },
  'bmw-x5-2024': { gearbox: COMFORT_AUTO, wind: 0.75, road: 0.65 },
  'porsche-911-carrera': { gearbox: DUAL_CLUTCH, wind: 1, road: 1.4 },
  'vw-golf-r-2025': { gearbox: DUAL_CLUTCH, wind: 1, road: 1.1 },
  'abarth-500': { gearbox: MANUAL, wind: 1.25, road: 1.3 },
  'vw-tiguan-2024': { gearbox: ECO_DUAL_CLUTCH, wind: 0.95, road: 0.85 },
  'vw-touran': { gearbox: ECO_DUAL_CLUTCH, wind: 1.05, road: 0.95 },
  'vw-t-cross': { gearbox: ECO_DUAL_CLUTCH, wind: 1.15, road: 1.1 },
};

type Extras = Pick<EngineSoundProfile, 'turbo' | 'hybrid' | 'cabinHz'>;
const extras = (whistle: number, blowOff: number, spool: number, hybrid: number, cabinHz: number): Extras => ({
  turbo: { whistle, blowOff, spool },
  hybrid,
  cabinHz,
});

type Tweak = Partial<Omit<EnginePreset, 'name' | 'mix' | 'character' | 'layout' | 'physical' | 'exhaustBands' | 'drive'>> & {
  /** Exhaust resonances relative to the engine type's: above 1 = shorter, higher-pitched exhaust */
  bandScale?: number;
  /** Exhaust saturation relative to the engine type's: above 1 = harder, raspier */
  driveScale?: number;
  exhaustBands?: number[];
  physical?: Partial<EnginePreset['physical']>;
  mix?: Partial<EnginePreset['mix']>;
  character?: Partial<EnginePreset['character']>;
  layout?: Partial<EnginePreset['layout']>;
};

function derive(base: EnginePreset, name: string, tweak: Tweak = {}): EnginePreset {
  const { bandScale = 1, driveScale = 1, exhaustBands, physical, ...t } = tweak;
  return {
    ...base,
    ...t,
    name,
    physical: { ...base.physical, ...physical },
    exhaustBands: exhaustBands ?? base.exhaustBands.map((hz) => Math.round(hz * bandScale)),
    drive: base.drive * driveScale,
    body: { ...base.body, ...t.body },
    layout: { ...base.layout, ...t.layout },
    mix: { ...base.mix, ...t.mix },
    character: { ...base.character, ...t.character },
  };
}

/** Rev range is filled in per car from its redline (see GameAudio) */
const PHYSICAL = { idleRpm: 850, maxRpm: 6800 };

/**
 * Cross-plane V8: alternating strong and weak firings per bank give the off-beat burble.
 * Exhaust resonances, saturation, layer mix and bandwidth are fitted to a BMW XM (S68 V8) idle
 * recording with engineSynthFit.ts (spectral distance 13.1 dB before, 8.9 dB after).
 */
const CROSSPLANE_V8: EnginePreset = {
  name: 'crossplane-v8',
  layout: { cylinders: 8, strokes: 4, firingStrengths: [1, 0.62, 0.62, 1, 0.62, 1, 1, 0.62] },
  physical: PHYSICAL,
  character: { idleWobble: 0.02, misfireRate: 0.3, backfire: 0.8, warmupTime: 18 },
  exhaustBands: [122, 284, 836],
  exhaustQ: 3.9,
  exhaustShift: 0.25,
  drive: 2.46,
  pulse: { harmonicsPerFire: 55 },
  body: { minHz: 975, maxHz: 8060 },
  harmonics: [
    { mult: 0.5, level: 0.7 },
    { mult: 1, level: 1 },
    { mult: 1.5, level: 0.3 },
    { mult: 2, level: 0.35 },
    { mult: 3, level: 0.15 },
  ],
  mix: { exhaust: 0.96, intake: 0.3, crankcase: 0.19, mechanical: 0.16, harmonics: 0.3 },
  gain: 0.17,
};

/**
 * Straight six: six even firings, naturally balanced, smooth and singing.
 * Exhaust resonances, saturation, layer mix and bandwidth are fitted to a BMW M4 idle recording
 * (spectral distance 12.6 dB before, 9.2 dB after).
 */
const INLINE_SIX: EnginePreset = {
  name: 'inline-six',
  layout: { cylinders: 6, strokes: 4 },
  physical: PHYSICAL,
  character: { idleWobble: 0.012, misfireRate: 0.15, backfire: 0.6, warmupTime: 15 },
  exhaustBands: [70, 218, 415],
  exhaustQ: 4.7,
  exhaustShift: 0.3,
  drive: 2.23,
  pulse: { harmonicsPerFire: 137 },
  body: { maxHz: 7200 },
  harmonics: [
    { mult: 0.5, level: 0.2 },
    { mult: 1, level: 1 },
    { mult: 2, level: 0.45 },
    { mult: 3, level: 0.25 },
  ],
  mix: { exhaust: 1.05, intake: 0.4, crankcase: 0.12, mechanical: 0.18, harmonics: 0.3 },
  gain: 0.16,
};

/**
 * Flat six: opposed banks with unequal exhaust paths, so every other firing is weaker.
 * Exhaust resonances, saturation, layer mix and bandwidth are fitted to a Porsche 911 idle
 * recording (spectral distance 13.9 dB before, 6.5 dB after).
 */
const FLAT_SIX: EnginePreset = {
  name: 'flat-six',
  layout: { cylinders: 6, strokes: 4, firingStrengths: [1, 0.78, 1, 0.78, 1, 0.78] },
  physical: PHYSICAL,
  character: { idleWobble: 0.015, misfireRate: 0.2, backfire: 0.6, warmupTime: 15 },
  exhaustBands: [51, 212, 864],
  exhaustQ: 3.4,
  exhaustShift: 0.28,
  drive: 1.79,
  pulse: { harmonicsPerFire: 191 },
  body: { maxHz: 10616 },
  harmonics: [
    { mult: 0.5, level: 0.45 },
    { mult: 1, level: 1 },
    { mult: 1.5, level: 0.25 },
    { mult: 2, level: 0.4 },
    { mult: 3, level: 0.18 },
  ],
  mix: { exhaust: 0.88, intake: 0.5, crankcase: 0.2, mechanical: 0.23, harmonics: 0.47 },
  gain: 0.16,
};

/** Inline four: four even firings, the familiar buzzy everyday engine */
const INLINE_FOUR: EnginePreset = {
  name: 'inline-four',
  layout: { cylinders: 4, strokes: 4 },
  physical: PHYSICAL,
  character: { idleWobble: 0.012, misfireRate: 0.15, backfire: 0.3, warmupTime: 15 },
  exhaustBands: [170, 440, 920],
  exhaustQ: 4.5,
  exhaustShift: 0.32,
  drive: 1.8,
  harmonics: [
    { mult: 1, level: 1 },
    { mult: 2, level: 0.5 },
    { mult: 3, level: 0.3 },
    { mult: 4, level: 0.2 },
    { mult: 6, level: 0.1 },
  ],
  mix: { exhaust: 0.95, intake: 0.4, crankcase: 0.1, mechanical: 0.18, harmonics: 0.28 },
  gain: 0.15,
};

/** Inline three: three firings 240 degrees apart, an off-beat thrum */
const INLINE_THREE: EnginePreset = {
  name: 'inline-three',
  layout: { cylinders: 3, strokes: 4 },
  physical: PHYSICAL,
  character: { idleWobble: 0.03, misfireRate: 0.25, backfire: 0.1, warmupTime: 15 },
  exhaustBands: [150, 380, 800],
  exhaustQ: 4,
  exhaustShift: 0.3,
  drive: 1.7,
  pulse: { harmonicsPerFire: 80 },
  body: { maxHz: 4800 },
  harmonics: [
    { mult: 0.5, level: 0.3 },
    { mult: 1, level: 1 },
    { mult: 2, level: 0.45 },
    { mult: 3, level: 0.2 },
  ],
  mix: { exhaust: 0.95, intake: 0.35, crankcase: 0.14, mechanical: 0.2, harmonics: 0.3 },
  gain: 0.14,
};

const car = (label: string, base: EnginePreset, id: string, x: Extras, t: Tweak = {}): EngineSoundProfile => ({
  label,
  preset: derive(base, id, t),
  ...x,
  ...(FEEL[id] ?? DEFAULT_FEEL),
});

const idleSample = (
  slug: string,
  baseRpm: number,
  formants: [number, number],
  opts: { gain?: number; drive?: number; synthBlend?: [number, number] } = {}
): NonNullable<EnginePreset['sample']> => ({
  url: `/audio/engines/${slug}.wav`,
  baseRpm,
  gain: opts.gain ?? 1.15,
  drive: opts.drive ?? 1.5,
  synthBlend: opts.synthBlend ?? [0.05, 0.36],
  formants,
});

export const ENGINE_SOUND_PROFILES: Record<string, EngineSoundProfile> = {
  // ---- twin-turbo cross-plane V8s. How uneven the firings sound depends on the exhaust layout:
  // BMW's cross-bank manifolds even the pulses out, AMG's per-bank pipes leave the full burble.
  'bmw-m5-g90-2025': car(
    'BMW S68 4.4 V8 plug-in hybrid (717 hp): electric hum in town, full-bodied V8 on power',
    CROSSPLANE_V8, 'bmw-m5-g90-2025', extras(0.35, 0.3, 0.35, 0.6, 2600),
    {
      physical: { idleRpm: 818 },
      layout: { firingStrengths: [1, 0.72, 0.72, 1, 0.72, 1, 1, 0.72] },
      driveScale: 1.07, body: { minHz: 2600, maxHz: 6800 }, gain: 0.18,
      sample: idleSample('bmw-m5', 818, [109, 164], { gain: 1.15, drive: 1.55, synthBlend: [0.05, 0.38] }),
    }
  ),
  'bmw-m8-convertible': car(
    'BMW S63 4.4 V8 (cross-bank manifolds): smoother pulses, bright, roof open',
    CROSSPLANE_V8, 'bmw-m8-convertible', extras(0.35, 0.35, 0.35, 0, 9000),
    {
      physical: { idleRpm: 697 },
      layout: { firingStrengths: [1, 0.85, 0.85, 1, 0.85, 1, 1, 0.85] },
      bandScale: 1.11, driveScale: 1.10, body: { minHz: 2800, maxHz: 7000 }, mix: { intake: 0.42 },
      sample: idleSample('bmw-m8', 697, [93, 233], { gain: 1.15, drive: 1.6, synthBlend: [0.05, 0.4] }),
    }
  ),
  'bmw-m850i-gran-coupe': car(
    'BMW N63 4.4 V8: smooth, deep grand tourer',
    CROSSPLANE_V8, 'bmw-m850i-gran-coupe', extras(0.25, 0.15, 0.4, 0, 2400),
    {
      physical: { idleRpm: 716 },
      layout: { firingStrengths: [1, 0.8, 0.8, 1, 0.8, 1, 1, 0.8] },
      bandScale: 0.95, driveScale: 0.80, body: { minHz: 2500, maxHz: 6200 },
      mix: { mechanical: 0.1 }, character: { backfire: 0.4 },
      sample: idleSample('bmw-m850i', 716, [96, 240], { gain: 1.1, drive: 1.45, synthBlend: [0.05, 0.34] }),
    }
  ),
  'bmw-x7-m60i': car(
    'BMW S68 4.4 V8 mild hybrid: distant rumble behind heavy insulation',
    CROSSPLANE_V8, 'bmw-x7-m60i', extras(0.15, 0.05, 0.45, 0.2, 1700),
    {
      physical: { idleRpm: 647 },
      layout: { firingStrengths: [1, 0.72, 0.72, 1, 0.72, 1, 1, 0.72] },
      bandScale: 0.89, driveScale: 0.63, body: { minHz: 2200, maxHz: 4600 }, gain: 0.16,
      mix: { exhaust: 1.0 }, character: { backfire: 0.1, misfireRate: 0.1 },
      sample: idleSample('bmw-x7', 647, [86, 174], { gain: 1.05, drive: 1.35, synthBlend: [0.04, 0.3] }),
    }
  ),
  'audi-rs6-avant': car(
    'Audi 4.0 TFSI V8: bass-heavy growl with a boomy wagon body',
    CROSSPLANE_V8, 'audi-rs6-avant', extras(0.4, 0.35, 0.4, 0.1, 2400),
    {
      physical: { idleRpm: 757 },
      layout: { firingStrengths: [1, 0.65, 0.65, 1, 0.65, 1, 1, 0.65] },
      bandScale: 0.92, driveScale: 1.03, body: { minHz: 2600, maxHz: 6600 },
      mix: { crankcase: 0.32 }, character: { backfire: 0.7 },
      sample: idleSample('audi-rs6', 757, [102, 152], { gain: 1.15, drive: 1.55, synthBlend: [0.05, 0.38] }),
    }
  ),
  'mercedes-amg-gls63': car(
    'Mercedes-AMG M177 4.0 V8 (G-Wagon): pitch-stabilized real AMG G-Wagon loops modulated by cross-plane V8 synth',
    CROSSPLANE_V8, 'mercedes-amg-gls63', extras(0.15, 0.25, 0.45, 0.15, 1650),
    {
      // Built from the recorded AMG G-Wagon rev clip: two phase-locked, pitch-stabilized loops
      // (main roar at 2407 rpm + throttle-load bark at 1903 rpm) modulated across 760..6200 rpm
      // by octave-locked voices, load saturation, fixed-formant exhaust EQ, intake air and
      // AMG exhaust pops/cracks/bangs.
      physical: { idleRpm: 760 },
      layout: { firingStrengths: [1, 0.35, 0.35, 1, 0.35, 1, 1, 0.35] },
      exhaustBands: [58, 165, 580],
      exhaustQ: 2.3,
      exhaustShift: 0.18,
      driveScale: 0.96,
      pulse: { harmonicsPerFire: 96, rolloff: 13 },
      body: { minHz: 2600, maxHz: 6200 },
      gain: 0.2,
      harmonics: [
        { mult: 0.375, level: 0.32 },
        { mult: 0.5, level: 0.52 },
        { mult: 0.625, level: 0.32 },
        { mult: 1, level: 0.88 },
        { mult: 1.375, level: 0.25 },
        { mult: 1.625, level: 0.22 },
        { mult: 2, level: 0.26 },
      ],
      mix: { exhaust: 0.9, crankcase: 0.36, intake: 0.3, mechanical: 0.1, harmonics: 0.18 },
      character: { backfire: 0.9, misfireRate: 0.35, idleWobble: 0.025 },
      sample: {
        url: '/audio/engines/gwagon-main.wav',
        baseRpm: 2407,
        loadUrl: '/audio/engines/gwagon-load.wav',
        loadBaseRpm: 1903,
        gain: 1.05,
        drive: 1.55,
        synthBlend: [0.05, 0.34],
        formants: [95, 175],
      },
    }
  ),

  // ---- turbo straight sixes
  'bmw-m4-competition': car(
    'BMW S58 3.0 straight six (523 hp): sharp, raspy, loud blow-off',
    INLINE_SIX, 'bmw-m4-competition', extras(0.5, 0.5, 0.3, 0, 3600),
    {
      physical: { idleRpm: 944 },
      bandScale: 1.07, driveScale: 1.21, body: { minHz: 2800, maxHz: 7200 }, character: { backfire: 0.85 },
      sample: idleSample('bmw-m4', 944, [142, 190], { gain: 1.15, drive: 1.65, synthBlend: [0.05, 0.4] }),
    }
  ),
  'bmw-m3-touring': car(
    'BMW S58 3.0 straight six in a wagon body: same rasp, more boom',
    INLINE_SIX, 'bmw-m3-touring', extras(0.45, 0.45, 0.3, 0, 3200),
    {
      physical: { idleRpm: 896 },
      bandScale: 0.96, driveScale: 1.17, body: { minHz: 2700, maxHz: 6800 },
      mix: { crankcase: 0.22 }, character: { backfire: 0.7 },
      sample: idleSample('bmw-m3-touring', 896, [135, 226], { gain: 1.15, drive: 1.6, synthBlend: [0.05, 0.38] }),
    }
  ),
  'bmw-m2-g87-coupe': car(
    'BMW S58 3.0 straight six, short exhaust: the rawest of the three',
    INLINE_SIX, 'bmw-m2-g87-coupe', extras(0.5, 0.55, 0.3, 0, 4000),
    {
      physical: { idleRpm: 863 },
      bandScale: 1.14, driveScale: 1.25, body: { minHz: 2900, maxHz: 7600 }, character: { backfire: 0.9 },
      sample: idleSample('bmw-m2', 863, [130, 174], { gain: 1.18, drive: 1.7, synthBlend: [0.05, 0.42] }),
    }
  ),
  'bmw-m340i-g20': car(
    'BMW B58 3.0 straight six mild hybrid: silky and refined',
    INLINE_SIX, 'bmw-m340i-g20', extras(0.3, 0.2, 0.35, 0.1, 2600),
    {
      physical: { idleRpm: 815 },
      bandScale: 0.93, driveScale: 0.83, body: { minHz: 2500, maxHz: 6400 },
      character: { backfire: 0.3, misfireRate: 0.05 },
      sample: idleSample('bmw-m340i', 815, [123, 164], { gain: 1.1, drive: 1.45, synthBlend: [0.04, 0.34] }),
    }
  ),
  'bmw-x5-2024': car(
    'BMW B58 3.0 straight six mild hybrid: muted SUV hum',
    INLINE_SIX, 'bmw-x5-2024', extras(0.2, 0.1, 0.4, 0.2, 1900),
    {
      physical: { idleRpm: 676 },
      bandScale: 0.86, driveScale: 0.71, body: { minHz: 2200, maxHz: 4600 }, gain: 0.15,
      character: { backfire: 0.05, misfireRate: 0.05 },
      sample: idleSample('bmw-x5', 676, [102, 305], { gain: 1.05, drive: 1.35, synthBlend: [0.04, 0.3] }),
    }
  ),

  // ---- flat six
  'porsche-911-carrera': car(
    'Porsche 3.0 twin-turbo flat six: boxer beat, lots of intake',
    FLAT_SIX, 'porsche-911-carrera', extras(0.3, 0.3, 0.3, 0, 4200),
    {
      physical: { idleRpm: 995 },
      body: { minHz: 2900, maxHz: 8200 },
      sample: idleSample('porsche-911', 995, [149, 200], { gain: 1.18, drive: 1.6, synthBlend: [0.05, 0.42] }),
    }
  ),

  // ---- inline fours
  'vw-golf-r-2025': car(
    'VW EA888 2.0 turbo four: tight drone, clear whistle and blow-off',
    INLINE_FOUR, 'vw-golf-r-2025', extras(0.6, 0.6, 0.3, 0, 3000),
    {
      physical: { idleRpm: 871 },
      bandScale: 0.94, driveScale: 1.39, body: { minHz: 2600, maxHz: 6400 },
      mix: { crankcase: 0.14 }, character: { backfire: 0.75 },
      sample: idleSample('vw-golf-r', 871, [59, 177], { gain: 1.12, drive: 1.6, synthBlend: [0.05, 0.38] }),
    }
  ),
  'abarth-500': car(
    'Abarth 1.4 T-Jet with sports exhaust: loud, raspy, pops and hisses on every lift',
    INLINE_FOUR, 'abarth-500', extras(0.7, 0.8, 0.35, 0, 4200),
    {
      physical: { idleRpm: 1041 },
      layout: { firingStrengths: [1, 0.85, 0.95, 0.8] },
      bandScale: 1.12, driveScale: 1.72, body: { minHz: 2800, maxHz: 6800 }, gain: 0.17, mix: { exhaust: 1.2 },
      character: { backfire: 1, misfireRate: 0.6, idleWobble: 0.025 },
      sample: idleSample('abarth-500', 1041, [70, 210], { gain: 1.15, drive: 1.75, synthBlend: [0.05, 0.42] }),
    }
  ),
  'vw-tiguan-2024': car(
    'VW 1.5 TSI hybrid: electric hum in town, soft four under load',
    INLINE_FOUR, 'vw-tiguan-2024', extras(0.2, 0.1, 0.45, 0.5, 2200),
    {
      physical: { idleRpm: 772 },
      driveScale: 0.83, body: { minHz: 2200, maxHz: 4400 }, gain: 0.14, character: { backfire: 0 },
      sample: idleSample('vw-tiguan', 772, [130, 156], { gain: 1.0, drive: 1.3, synthBlend: [0.04, 0.28] }),
    }
  ),
  'vw-touran': car(
    'VW 1.5 TSI: plain, quiet family four',
    INLINE_FOUR, 'vw-touran', extras(0.25, 0.1, 0.5, 0, 2400),
    {
      physical: { idleRpm: 816 },
      bandScale: 1.06, driveScale: 0.83, body: { minHz: 2200, maxHz: 4600 }, gain: 0.14, character: { backfire: 0 },
      sample: idleSample('vw-touran', 816, [110, 329], { gain: 1.0, drive: 1.3, synthBlend: [0.04, 0.28] }),
    }
  ),

  // ---- inline three
  'vw-t-cross': car(
    'VW 1.0 TSI three cylinder: off-beat thrum with a small turbo',
    INLINE_THREE, 'vw-t-cross', extras(0.4, 0.2, 0.5, 0, 2600),
    {
      physical: { idleRpm: 890 },
      body: { minHz: 2400, maxHz: 5000 },
      sample: idleSample('vw-t-cross', 890, [113, 315], { gain: 1.05, drive: 1.35, synthBlend: [0.04, 0.32] }),
    }
  ),
};

/** Profile for a fleet car; unknown cars get a generic engine sized by horsepower */
export function getEngineSoundProfile(vehicleId: string, horsepower: number): EngineSoundProfile {
  const known = ENGINE_SOUND_PROFILES[vehicleId];
  if (known) return known;
  const base = horsepower >= 500 ? CROSSPLANE_V8 : horsepower >= 330 ? INLINE_SIX : INLINE_FOUR;
  return { label: 'Generic engine', preset: base, ...extras(0.3, 0.2, 0.4, 0, 2800), ...DEFAULT_FEEL };
}

/** Sequentially preload real engine loops in the background so audio startup never hitches */
export function preloadEngineSamples(ctx: BaseAudioContext): void {
  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (url?: string): void => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    urls.push(url);
  };
  for (const profile of Object.values(ENGINE_SOUND_PROFILES)) {
    add(profile.preset.sample?.url);
    add(profile.preset.sample?.loadUrl);
  }
  void (async () => {
    for (const url of urls) {
      await loadEngineSample(ctx, url);
    }
  })();
}

/** 0..1 across the fleet's power range (115 hp city car to 717 hp super sedan) */
export function enginePowerNorm(horsepower: number): number {
  return Math.min(1, Math.max(0, (horsepower - 100) / 620));
}
