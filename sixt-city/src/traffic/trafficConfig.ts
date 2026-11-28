/**
 * Civilian ambient / oncoming traffic (Munich map).
 * Keeps total car count lean while maintaining continuous oncoming & cross-street traffic
 * around the player via a spatial lane grid and tight fog-ring recycling.
 * Reuses already-loaded optimized fleet GLB templates (zero extra downloads or textures).
 *
 * URL overrides for testing: ?traffic=14&trafficSeed=42
 */

import { detectMobileDevice } from '../mobile/isMobileDevice';

/** Default number of ambient civilian traffic cars active in the player's traffic bubble */
export const TRAFFIC_CAR_COUNT = 14;
/** Leaner traffic bubble on phones to stay well inside mobile GPU/CPU budgets while keeping streets lively */
export const MOBILE_TRAFFIC_CAR_COUNT = 6;
/** Hard cap even with URL override to protect frame rate */
export const MAX_TRAFFIC_CARS = 20;
/** Deterministic seed for initial placement and route choices */
export const TRAFFIC_SEED = 4242;

/**
 * Everyday Munich models chosen from VEHICLE_REGISTRY (lightest optimized GLBs in .model-cache/).
 * Both VehicleManager and TrafficSystem load these through loadVehicleVisualsShared() so each GLB
 * is downloaded, parsed, extracted, and uploaded to GPU memory exactly ONCE.
 */
export const TRAFFIC_MODEL_IDS: readonly string[] = [
  'bmw-m850i-gran-coupe', // 1.1 MB optimized
  'vw-touran',            // 2.4 MB optimized
  'vw-t-cross',           // 2.7 MB optimized
  'vw-tiguan-2024',       // 2.7 MB optimized
  'bmw-x7-m60i',          // 3.0 MB optimized
  'vw-golf-r-2025',       // 3.4 MB optimized
  'bmw-m340i-g20',        // 3.5 MB optimized
  'bmw-x5-2024',          // 3.8 MB optimized
];

export const TRAFFIC_MODEL_ID_SET: ReadonlySet<string> = new Set(TRAFFIC_MODEL_IDS);

/**
 * Speed multiplier relative to TrafficNetwork lane speeds (45 km/h main / 30 km/h side).
 * Produces relaxed slow city driving (~23–31 km/h main, ~16–20 km/h side).
 */
export const TRAFFIC_SPEED_SCALE_RANGE: readonly [number, number] = [0.52, 0.68];

/** Keep routes this far inside the playable Munich area (matches policeConfig) */
export const TRAFFIC_EDGE_MARGIN = 70;

/** Distance thresholds (metres from player) */
export const TRAFFIC_VISIBLE_DISTANCE = 205;
export const TRAFFIC_SHADOW_DISTANCE = 38;
/** Unseen cars beyond this distance recycle immediately back into the player's bubble */
export const TRAFFIC_RECYCLE_DISTANCE = 255;
/** Spawn ring (m) ahead in the fog rim (emerges smoothly from city haze without pop-in) */
export const TRAFFIC_RECYCLE_FRONT_MIN_DIST = 172;
export const TRAFFIC_RECYCLE_FRONT_MAX_DIST = 230;
/** Spawn ring (m) off-screen to the sides/rear */
export const TRAFFIC_RECYCLE_SIDE_MIN_DIST = 125;
export const TRAFFIC_RECYCLE_SIDE_MAX_DIST = 220;

/** Distance (m) within which seated Trachten NPC drivers inside traffic cars are rendered */
export const TRAFFIC_DRIVER_VISIBLE_DISTANCE = 52;
/** Distance (m) within which seated Trachten NPC drivers receive subtle live head/wheel motion */
export const TRAFFIC_DRIVER_ANIM_DISTANCE = 28;

function parseEnvBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
  return fallback;
}

/**
 * Resolves whether Trachten NPC drivers inside traffic cars + GTA carjacking are enabled.
 * Priority:
 * 1. URL override (?carNpcs=0 / ?carNpcs=1) for instant A/B FPS testing
 * 2. Runtime server env var (GET /api/runtime-config -> VITE_CAR_NPCS or CAR_NPCS)
 * 3. Build/dev Vite env var (import.meta.env.VITE_CAR_NPCS)
 * 4. Default: true
 */
let cachedCarNpcsEnabled: boolean | null = null;

export function isCarNpcsEnabledSync(): boolean {
  if (cachedCarNpcsEnabled !== null) return cachedCarNpcsEnabled;
  if (typeof window !== 'undefined') {
    const q = new URLSearchParams(window.location.search);
    if (q.has('carNpcs')) {
      return parseEnvBool(q.get('carNpcs') ?? undefined, true);
    }
  }
  return parseEnvBool(import.meta.env.VITE_CAR_NPCS, true);
}

export async function resolveCarNpcsEnabled(): Promise<boolean> {
  if (typeof window !== 'undefined') {
    const q = new URLSearchParams(window.location.search);
    if (q.has('carNpcs')) {
      cachedCarNpcsEnabled = parseEnvBool(q.get('carNpcs') ?? undefined, true);
      return cachedCarNpcsEnabled;
    }
  }
  const buildDefault = parseEnvBool(import.meta.env.VITE_CAR_NPCS, true);
  try {
    const res = await fetch('/api/runtime-config', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { carNpcs?: boolean | null };
      if (typeof data.carNpcs === 'boolean') {
        cachedCarNpcsEnabled = data.carNpcs;
        return cachedCarNpcsEnabled;
      }
    }
  } catch {
    // static-only or offline host: fall back to Vite build/dev env var
  }
  cachedCarNpcsEnabled = buildDefault;
  return cachedCarNpcsEnabled;
}

/** Reads URL overrides (?traffic=N&trafficSeed=S) */
export function trafficSettings(): { count: number; seed: number } {
  const q = new URLSearchParams(window.location.search);
  const count = Number(q.get('traffic'));
  const seed = Number(q.get('trafficSeed'));
  const defaultCount = detectMobileDevice() ? MOBILE_TRAFFIC_CAR_COUNT : TRAFFIC_CAR_COUNT;
  return {
    count:
      Number.isFinite(count) && q.has('traffic')
        ? Math.min(MAX_TRAFFIC_CARS, Math.max(0, Math.round(count)))
        : defaultCount,
    seed: Number.isFinite(seed) && q.has('trafficSeed') ? Math.round(seed) : TRAFFIC_SEED,
  };
}
