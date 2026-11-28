/**
 * Police NPCs (Munich map). One number controls how many there are, one seed controls where
 * they start and how they patrol, so a given seed always gives the same picture.
 *
 * Both can be overridden in the URL for testing: ?police=12&policeSeed=7
 */

import { detectMobileDevice } from '../mobile/isMobileDevice';

/** Total police officers on the map (patrol cars carry two each, foot patrols walk in pairs) */
export const POLICE_NPC_COUNT = 18;
/** Compact mobile patrol count (2 patrol cars + 1 walking pair) keeping all police features active */
export const MOBILE_POLICE_NPC_COUNT = 6;
/** Random seed for spawn spots, routes and how often cars pull over */
export const POLICE_SEED = 1337;

/** Share of officer pairs that drive a patrol car (the rest walk as animated foot patrols) */
export const PATROL_CAR_SHARE = 0.45;
/** Hard cap on patrol cars (performance: each car is a full 630k-triangle model) */
export const MAX_PATROL_CARS = 6;

export const POLICE_CAR_MODEL = '/models/police/police-car.glb';
export const POLICE_OFFICER_STANDING_MODEL = '/models/police/officer-standing.glb';

/* ------------------------------------------------------------------ driving profile */
/** km/h on main roads / side streets */
export const PATROL_SPEED_MAIN_KMH = 45;
export const PATROL_SPEED_SIDE_KMH = 30;
/** m/s² */
export const PATROL_ACCEL = 1.7;
export const PATROL_COMFORT_DECEL = 2.4;
export const PATROL_HARD_DECEL = 6.5;
/** lateral acceleration limit in curves (m/s²): lower = slower, smoother turns */
export const PATROL_LATERAL_ACCEL = 1.9;
/** gap kept to obstacles ahead (m, bumper to bumper) */
export const PATROL_SAFETY_GAP = 5.5;
/** keep routes this far inside the playable area (m) */
export const PATROL_EDGE_MARGIN = 70;

/* ------------------------------------------------------------------ pulling over */
/** seconds between pull-overs (random in this range, per car) */
export const PULL_OVER_INTERVAL: [number, number] = [70, 160];
/** seconds a car stays at the kerb (player can take it then) */
export const PARKED_DURATION: [number, number] = [45, 90];
/** share of patrol cars that already stand at the kerb when the game starts */
export const START_PARKED_SHARE = 0.34;

/** Reads the URL overrides */
export function policeSettings(): { count: number; seed: number } {
  const q = new URLSearchParams(window.location.search);
  const count = Number(q.get('police'));
  const seed = Number(q.get('policeSeed'));
  const defaultCount = detectMobileDevice() ? MOBILE_POLICE_NPC_COUNT : POLICE_NPC_COUNT;
  return {
    count: Number.isFinite(count) && q.has('police') ? Math.max(0, Math.round(count)) : defaultCount,
    seed: Number.isFinite(seed) && q.has('policeSeed') ? Math.round(seed) : POLICE_SEED,
  };
}

/** Patrol cars placed for `count` officers (pairs drive a car up to MAX_PATROL_CARS) */
export function patrolCarCount(count: number): number {
  const pairs = Math.floor(count / 2);
  return Math.min(MAX_PATROL_CARS, pairs === 0 ? 0 : Math.max(1, Math.round(pairs * PATROL_CAR_SHARE)));
}

/** Small deterministic PRNG (mulberry32) */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
