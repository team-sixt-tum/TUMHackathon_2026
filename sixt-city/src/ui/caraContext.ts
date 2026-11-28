import { DamageZone, DrivingTelemetryEvent } from '../types/damage';
import { getSelectedMapId, MAP_LABELS } from '../world/GameMap';
import { HudSnapshot, VehicleConfig } from '../types/game';

const cityName = () => (getSelectedMapId() === 'munich' ? 'Blau Vice City' : MAP_LABELS[getSelectedMapId()].city);

/**
 * What Cara knows about the car and the driver: one flat reading of the HUD snapshot (condition,
 * damage zones, driving style, recent incidents), the report the voice model gets, and the
 * question ranking that follows from it.
 */

const ZONE_LABELS: Record<DamageZone, string> = {
  frontLeft: 'front left',
  frontRight: 'front right',
  rearLeft: 'rear left',
  rearRight: 'rear right',
  leftSide: 'left side',
  rightSide: 'right side',
  roof: 'roof',
  engine: 'engine',
};

const TIER_NAMES = ['none', 'Basic protection', 'Smart protection', 'All inclusive'];
const TIER_OF = { basic: 1, smart: 2, all_inclusive: 3 } as const;

export interface CaraContext {
  vehicle: VehicleConfig;
  /** 0..100 */
  health: number;
  stage: string;
  damaged: boolean;
  /** heavy damage: smoking, burning or below 60 % */
  critical: boolean;
  wrecked: boolean;
  smoking: boolean;
  /** worst hit zone ("front left") and its damage in percent, null on a clean car */
  worstZone: { label: string; percent: number } | null;
  engineDamage: number;
  repairCostEur: number;
  speedKmh: number;
  street: string;
  drifting: boolean;
  /** 0..100, 100 = flawless */
  score: number;
  styleLabel: string;
  riskLevel: string;
  topSpeedKmh: number;
  crashes: number;
  majorCrashes: number;
  drifts: number;
  hardBrakes: number;
  burnouts: number;
  speedingSeconds: number;
  offRoadSeconds: number;
  flips: number;
  waterRescues: number;
  explosions: number;
  drivingSeconds: number;
  distanceKm: number;
  recent: DrivingTelemetryEvent[];
  /** protection tier the driving and the damage call for (2 or 3) */
  needTier: number;
  /** damage-cover token on the road, in words (null: none) */
  cover: string | null;
}

export function readContext(hud: HudSnapshot): CaraContext | null {
  const vehicle = hud.mode === 'vehicle' ? hud.activeVehicle : null;
  if (!vehicle) return null;
  const cond = hud.activeVehicleCondition;
  const style = hud.drivingStyle;
  const m = style?.metrics;
  const health = Math.round(cond?.conditionPercent ?? 100);
  const zones = cond ? (Object.entries(cond.zones) as Array<[DamageZone, number]>) : [];
  const worst = zones.reduce<[DamageZone, number] | null>((best, z) => (z[1] > (best?.[1] ?? 4) ? z : best), null);
  const smoking = Boolean(cond?.isSmoking || cond?.isBurning);
  const wrecked = Boolean(cond?.isWrecked);
  const damaged = health < 97;
  const critical = wrecked || smoking || health < 60;
  const recommended = style ? TIER_OF[style.recommendedProtectionTier] : 2;
  const cover = hud.upsell?.cover;
  return {
    vehicle,
    health,
    stage: cond?.stage ?? 'pristine',
    damaged,
    critical,
    wrecked,
    smoking,
    worstZone: worst ? { label: ZONE_LABELS[worst[0]], percent: Math.round(worst[1]) } : null,
    engineDamage: Math.round(cond?.zones.engine ?? 0),
    repairCostEur: Math.round(cond?.estimatedRepairCostEur ?? 0),
    speedKmh: Math.round(hud.speedKmh),
    street: hud.currentStreet,
    drifting: hud.isDrifting,
    score: style?.score ?? 100,
    styleLabel: style?.styleLabel ?? 'Smooth Cruiser',
    riskLevel: style?.riskLevel ?? 'low',
    topSpeedKmh: m?.topSpeedKmh ?? 0,
    crashes: m?.crashCount ?? 0,
    majorCrashes: m?.majorCrashCount ?? 0,
    drifts: m?.driftCount ?? 0,
    hardBrakes: m?.hardBrakeCount ?? 0,
    burnouts: m?.harshAccelCount ?? 0,
    speedingSeconds: Math.round(m?.speedingSeconds ?? 0),
    offRoadSeconds: Math.round(m?.offRoadSeconds ?? 0),
    flips: m?.flipCount ?? 0,
    waterRescues: m?.waterRescueCount ?? 0,
    explosions: m?.explosionsCount ?? 0,
    drivingSeconds: Math.round(m?.drivingSeconds ?? 0),
    distanceKm: m?.distanceKm ?? 0,
    recent: (style?.recentEvents ?? []).filter((e) => e.vehicleId === vehicle.id || e.vehicleId === null),
    needTier: critical || recommended === 3 ? 3 : 2,
    cover: !cover
      ? null
      : cover.state === 'wreck'
        ? 'Total loss: the car cannot drive. The player presses Enter to respawn.'
        : cover.state === 'offer'
          ? `A blue "${cover.title}" bubble floats on the road ${Math.round(cover.dist)} m ${cover.ahead ? 'ahead' : 'behind'}: driving through it ${
              cover.claim ? 'repairs the car for free (already covered)' : 'opens the insurance options comparison screen'
            }.`
          : null,
  };
}

/** The one thing worth telling the driver right now (Cara says it in her own words) */
export function advice(c: CaraContext): string {
  if (c.wrecked) return 'The car is a total loss. Tell them to press F for a replacement car.';
  if (c.smoking) return 'The car is smoking and close to dying: tell them to ease off and get it covered or repaired now.';
  if (c.engineDamage >= 35) return 'The engine took a hit: tell them to go easy on the throttle; roadside help fits.';
  if (c.health < 60) return 'Heavy damage: one more hit could kill the car. Full cover (protection_all) fits.';
  if (c.damaged) return `Dents on the ${c.worstZone?.label ?? 'body'}: cover it before the repair bill (about ${c.repairCostEur} EUR) lands on them.`;
  if (c.speedKmh > 110) return 'They are flying through the city right now: tell them to slow down before it gets expensive.';
  if (c.majorCrashes > 0 || c.score < 46) return 'Reckless driving so far: tease them about it; full cover fits.';
  if (c.drifts >= 3) return 'Lots of drifting: tease them about the tires; cover fits.';
  if (c.speedingSeconds >= 12) return `Heavy foot (top speed ${c.topSpeedKmh} km/h): tell them to watch the speed; cover fits.`;
  if (c.offRoadSeconds >= 8) return 'They keep leaving the road: tease them; GPS or interior cover fits.';
  if (c.hardBrakes >= 3) return 'Lots of emergency braking: tell them to look further ahead.';
  return 'Clean, smooth driving and a healthy car: give them credit.';
}

function eventLine(e: DrivingTelemetryEvent, now: number): string {
  const ago = Math.max(0, Math.round((now - e.timestamp) / 1000));
  const when = ago < 90 ? `${ago}s ago` : `${Math.round(ago / 60)} min ago`;
  return `${when}: ${e.detail ?? e.type}${e.street ? ` on ${e.street}` : ''}`;
}

/** The car status the voice model gets (opener, every tool result, get_car_status) */
export function carReport(c: CaraContext, heldTier: number): Record<string, unknown> {
  const now = Date.now();
  return {
    car: `${c.vehicle.displayName} (${c.vehicle.category}, ${c.vehicle.specs.horsepower} hp, ${c.vehicle.specs.seats} seats)`,
    health_percent: c.health,
    damage: c.wrecked ? 'total loss' : c.smoking ? 'smoking, about to die' : c.stage,
    ...(c.worstZone ? { worst_damage: `${c.worstZone.label} ${c.worstZone.percent}%` } : {}),
    ...(c.repairCostEur > 0 ? { repair_estimate_eur: c.repairCostEur } : {}),
    now: `${c.speedKmh} km/h${c.drifting ? ', drifting' : ''}, ${c.street}`,
    driving: {
      score_of_100: c.score,
      style: c.styleLabel,
      risk: c.riskLevel,
      top_speed_kmh: c.topSpeedKmh,
      crashes: c.crashes,
      major_crashes: c.majorCrashes,
      drifts: c.drifts,
      hard_brakes: c.hardBrakes,
      burnout_launches: c.burnouts,
      seconds_speeding: c.speedingSeconds,
      seconds_off_road: c.offRoadSeconds,
      rollovers: c.flips,
      water_rescues: c.waterRescues,
      km_driven: Math.round(c.distanceKm * 10) / 10,
    },
    recent_events: c.recent.slice(0, 3).map((e) => eventLine(e, now)),
    protection_on_booking: TIER_NAMES[heldTier] ?? 'none',
    protection_that_fits: TIER_NAMES[c.needTier],
    ...(c.cover ? { on_the_road: c.cover } : {}),
    advice: advice(c),
  };
}

/* ------------------------------------------------------------ questions */

export interface PitchRule {
  /** item id (CaraCall ITEM_KEYS) */
  id: string;
  /** declined together */
  group?: string;
  /** how much this question fits right now; 0 or less: do not ask */
  score: (c: CaraContext) => number;
  /** the nudge, built from what Cara sees */
  ask: (c: CaraContext) => string;
}

const FAMILY = new Set(['SUV', 'Luxury SUV', 'Wagon', 'Van']);
const winter = (month: number) => month >= 10 || month <= 2;

function protectionAsk(c: CaraContext): string {
  if (c.smoking) return "Your whip's smoking, homie. Want me to cover the whole bill?";
  if (c.damaged && c.worstZone) {
    return c.repairCostEur >= 200
      ? `That ${c.worstZone.label} is busted, about ${Math.round(c.repairCostEur / 50) * 50} euros. Want it covered?`
      : `Saw that dent on the ${c.worstZone.label}. Want every scratch covered?`;
  }
  if (c.majorCrashes > 0 || c.explosions > 0) return 'Saw that crash, homie. Want every scratch covered, zero stress?';
  if (c.crashes > 0) return 'You already kissed something out there. Want the whip covered?';
  if (c.topSpeedKmh >= 120) return `${Math.round(c.topSpeedKmh / 10) * 10} in the city? Want full cover before it goes wrong?`;
  if (c.drifts >= 3) return 'All that sliding, homie. Want the whip covered?';
  if (c.score < 60) return 'Saw how you drive, homie. Want me to cover every scratch?';
  return "Smooth driving. City's full of crazy drivers though. Cover the whip?";
}

/** How urgent cover is: damage first, then how they drive */
function protectionScore(c: CaraContext): number {
  if (c.critical) return 260;
  if (c.damaged) return 220;
  if (c.majorCrashes > 0 || c.crashes > 0) return 170;
  if (c.score < 60 || c.topSpeedKmh >= 120 || c.drifts >= 3) return 130;
  return 70;
}

/** month: pickup month (0 = January) */
export function pitchRules(month: number): PitchRule[] {
  return [
    { id: 'protection_all', group: 'protection', score: (c) => (c.needTier === 3 ? protectionScore(c) : 0), ask: protectionAsk },
    { id: 'protection_smart', group: 'protection', score: (c) => (c.needTier === 2 ? protectionScore(c) : 0), ask: protectionAsk },
    {
      id: 'roadside_help',
      score: (c) => (c.smoking || c.engineDamage >= 35 ? 200 : c.flips + c.waterRescues > 0 ? 160 : c.health < 80 ? 120 : 35),
      ask: (c) =>
        c.smoking || c.engineDamage >= 35
          ? "That engine sounds rough. Want backup on speed dial if it dies?"
          : c.flips > 0
            ? 'You put it on the roof, homie. Want backup on speed dial?'
            : c.waterRescues > 0
              ? 'After that swim, want backup on speed dial?'
              : 'Want backup on speed dial if the whip breaks down?',
    },
    {
      id: 'interior_cover',
      score: (c) => (c.offRoadSeconds >= 8 ? 110 : 0),
      ask: () => "You've been off-roading, homie. Want the interior covered against the mess?",
    },
    {
      id: 'refuel_service',
      score: (c) => (c.speedingSeconds >= 20 || c.burnouts >= 3 || c.topSpeedKmh >= 130 ? 105 : c.vehicle.specs.horsepower >= 350 ? 75 : 40),
      ask: (c) =>
        c.speedingSeconds >= 20 || c.burnouts >= 3 || c.topSpeedKmh >= 130
          ? "You're burning fuel like crazy. Want us to refill it at drop-off?"
          : 'Hate hunting for a gas station before drop-off?',
    },
    {
      id: 'gps',
      score: (c) => (c.offRoadSeconds >= 10 ? 100 : 65),
      ask: (c) => (c.offRoadSeconds >= 10 ? 'You keep leaving the road, homie. Want GPS to find it again?' : `First time in ${cityName()}? Want me to keep you from getting lost?`),
    },
    {
      id: 'pet',
      score: (c) => (FAMILY.has(c.vehicle.category) ? 95 : 85),
      ask: (c) => (FAMILY.has(c.vehicle.category) ? 'Plenty of room back there. Bringing your dog along?' : 'You bringing your dog along for the ride?'),
    },
    {
      id: 'extra_driver',
      score: (c) => (c.score < 46 ? 98 : c.drivingSeconds >= 240 ? 90 : 80),
      ask: (c) => (c.score < 46 ? 'The way you drive, want somebody else allowed to take the wheel?' : 'Your better half wanna grab the wheel too?'),
    },
    {
      id: 'child_seat',
      // no kid goes into a two-seater or into a car that is falling apart
      score: (c) => (c.vehicle.specs.seats <= 2 || c.critical ? 0 : FAMILY.has(c.vehicle.category) ? 92 : 60),
      ask: () => 'Got a little one riding in the back?',
    },
    { id: 'cross_border', score: (c) => (c.critical ? 0 : 55), ask: () => 'Thinking about a run down to Austria or Italy?' },
    {
      id: 'snow_chains',
      score: (c) => (winter(month) ? (FAMILY.has(c.vehicle.category) ? 78 : 58) : 30),
      ask: () => 'Heading up into the mountains, into the snow?',
    },
    {
      id: 'ski_rack',
      score: (c) => (c.vehicle.specs.seats <= 2 ? 0 : winter(month) ? (FAMILY.has(c.vehicle.category) ? 76 : 50) : 25),
      ask: () => 'Taking skis or a board with you?',
    },
  ];
}

/* ------------------------------------------------------------ incidents */

export interface Incident {
  /** what just happened, for the voice model */
  what: string;
  /** Cara's reaction when the call is text only */
  line: string;
}

const eventNumber = (id: string) => Number(id.slice(id.lastIndexOf('-') + 1)) || 0;

/** Highest event number in the snapshot (events are numbered in order) */
export function lastEventNumber(hud: HudSnapshot): number {
  const top = hud.drivingStyle?.recentEvents[0];
  return top ? eventNumber(top.id) : 0;
}

/**
 * The worst thing that happened to the car since event number `since`: a major crash, a rollover,
 * a swim, an explosion. Small stuff (drifts, braking, light bumps) is not worth a call.
 */
export function incidentSince(c: CaraContext, since: number): Incident | null {
  const fresh = c.recent.filter((e) => eventNumber(e.id) > since);
  const find = (type: DrivingTelemetryEvent['type'], minSeverity = 0) => fresh.find((e) => e.type === type && e.severity >= minSeverity);
  const state = `Car health now ${c.health}%${c.smoking ? ', smoking' : ''}.`;
  if (find('explosion') || (c.wrecked && fresh.length > 0)) return { what: `The car just blew up / is a total loss. ${state}`, line: "Damn, homie. That whip's done." };
  if (find('flip')) return { what: `The player just rolled the car onto its roof. ${state}`, line: 'Yo, you just flipped it?!' };
  if (find('water_rescue')) return { what: `The player just drove the car into the water and got rescued. ${state}`, line: 'You took it swimming, homie?' };
  const crash = find('crash', 0.42) ?? fresh.find((e) => e.type === 'crash' && e.detail?.startsWith('Major'));
  if (crash) return { what: `The player just crashed: ${crash.detail ?? 'major collision'} at ${crash.speedKmh} km/h. ${state}`, line: 'Damn, I heard that one.' };
  return null;
}
