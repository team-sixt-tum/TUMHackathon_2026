/**
 * Civilian ambient / oncoming traffic (Munich map).
 * Keeps total car count lean while maintaining continuous oncoming & cross-street traffic
 * around the player via a spatial lane grid and tight fog-ring recycling.
 * Reuses already-loaded optimized fleet GLB templates (zero extra downloads or textures).
 *
 * URL overrides for testing: ?traffic=14&trafficSeed=42
 */

/** Default number of ambient civilian traffic cars active in the player's traffic bubble */
export const TRAFFIC_CAR_COUNT = 14;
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

/** Reads URL overrides (?traffic=N&trafficSeed=S) */
export function trafficSettings(): { count: number; seed: number } {
  const q = new URLSearchParams(window.location.search);
  const count = Number(q.get('traffic'));
  const seed = Number(q.get('trafficSeed'));
  return {
    count:
      Number.isFinite(count) && q.has('traffic')
        ? Math.min(MAX_TRAFFIC_CARS, Math.max(0, Math.round(count)))
        : TRAFFIC_CAR_COUNT,
    seed: Number.isFinite(seed) && q.has('trafficSeed') ? Math.round(seed) : TRAFFIC_SEED,
  };
}
