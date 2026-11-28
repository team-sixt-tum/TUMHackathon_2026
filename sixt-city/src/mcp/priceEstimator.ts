import { VehicleConfig } from '../types/game';
import { McpEstimatedPrice, McpRawOffer, McpVehicleOffer } from '../types/mcp';

/**
 * Market-calibrated price estimator for fleet vehicles that have no exact live SIXT MCP offer
 * at the selected station and rental dates (used when `ONLY_MCP_AVAILABLE_MODELS` is disabled).
 *
 * Strategy:
 * 1. Compute a live station/date Market Index (`marketMultiplier`) in the station's live currency
 *    from two signals:
 *      a) Median ratio of (live price / calibrated EUR baseline) across all fleet vehicles that
 *         DID match exact live offers at this station & dates.
 *      b) Station overall median daily price relative to the Munich Airport baseline median.
 *    This automatically adapts for currency (EUR, USD, ...), location surcharges (airport vs city),
 *    seasonality / demand spikes, rental length discounts, and one-way fees.
 * 2. Compute a same-category / peer-model comparable rate from live `allOffers` at the station
 *    (matching body class `group_type`, peer model keywords, and target tier quantile).
 * 3. Blend the market-indexed baseline with the bounded comparable-offer rate so estimates stay
 *    anchored to live station pricing without being distorted by sparse classes or single outliers.
 */

interface VehiclePricingProfile {
  /** Calibrated daily baseline in EUR at standard Munich Airport 3-day market level */
  referenceDailyEur: number;
  /** Primary MCP group_types in preference order */
  groupTypes: string[];
  /** Target quantile (0..1) within its MCP category when no direct peer model is present */
  categoryQuantile: number;
  /** Keywords identifying close sibling / peer offers in the same segment */
  peerKeywords: string[];
  /** Multiplier applied if the matched peer is a non-performance base version of this model */
  performanceUplift?: number;
}

/** Median daily price across the 116-offer Munich Airport reference matrix (EUR/day) */
const BASELINE_STATION_MEDIAN_EUR = 48.0;

const VEHICLE_PRICING_PROFILES: Record<string, VehiclePricingProfile> = {
  'abarth-500': {
    referenceDailyEur: 24,
    groupTypes: ['SEDAN', 'HATCHBACK'],
    categoryQuantile: 0.1,
    peerKeywords: ['fiat 500', 'vw polo', 'opel corsa', 'peugeot 208', 'seat ibiza', 'mini'],
  },
  'vw-touran': {
    referenceDailyEur: 30,
    groupTypes: ['VAN'],
    categoryQuantile: 0.25,
    peerKeywords: ['vw touran', 'vw caddy', 'peugeot rifter', 'bmw 2 series active tourer', 'ford tourneo'],
  },
  'vw-t-cross': {
    referenceDailyEur: 38,
    groupTypes: ['SUV', 'SEDAN'],
    categoryQuantile: 0.25,
    peerKeywords: ['vw t-cross', 'vw t-roc', 'audi q2', 'hyundai kona', 'opel mokka', 'seat arona'],
  },
  'vw-golf-r-2025': {
    referenceDailyEur: 40,
    groupTypes: ['SEDAN', 'HATCHBACK'],
    categoryQuantile: 0.4,
    peerKeywords: ['vw golf', 'audi a3', 'bmw 1 series', 'seat leon', 'opel astra'],
  },
  'vw-tiguan-2024': {
    referenceDailyEur: 50,
    groupTypes: ['SUV'],
    categoryQuantile: 0.45,
    peerKeywords: ['vw tiguan', 'vw tayron', 'vw t-roc', 'skoda kodiaq', 'audi q3', 'hyundai tucson'],
  },
  'audi-rs6-avant': {
    referenceDailyEur: 65,
    groupTypes: ['STATION_WAGON'],
    categoryQuantile: 0.85,
    peerKeywords: ['audi a6', 'audi a5 avant', 'bmw 5 series touring', 'bmw 520 touring', 'mercedes e'],
  },
  'bmw-m8-convertible': {
    referenceDailyEur: 95,
    groupTypes: ['CONVERTIBLE', 'PREMIUM_COUPE'],
    categoryQuantile: 0.9,
    peerKeywords: ['bmw 8 series', 'bmw 4 series convertible', 'bmw z4', 'mercedes cle', 'porsche'],
  },
  'bmw-m850i-gran-coupe': {
    referenceDailyEur: 85,
    groupTypes: ['PREMIUM_COUPE', 'SEDAN'],
    categoryQuantile: 0.7,
    peerKeywords: ['bmw 8 series', 'audi a7', 'mercedes eqs', 'bmw 4 series gran coupe', 'bmw 7 series'],
  },
  'bmw-x5-2024': {
    referenceDailyEur: 98,
    groupTypes: ['SUV'],
    categoryQuantile: 0.78,
    peerKeywords: ['bmw x5', 'bmw x3', 'audi q5', 'audi q7', 'mercedes gle', 'volvo xc60', 'volvo xc90'],
  },
  'bmw-m340i-g20': {
    referenceDailyEur: 125,
    groupTypes: ['SEDAN', 'PREMIUM_COUPE'],
    categoryQuantile: 0.85,
    peerKeywords: ['bmw m340', 'bmw m440', 'bmw 3 series', 'bmw 4 series gran coupe', 'bmw 5 series', 'audi s4', 'audi a5'],
    performanceUplift: 1.35,
  },
  'bmw-m2-g87-coupe': {
    referenceDailyEur: 135,
    groupTypes: ['PREMIUM_COUPE', 'CONVERTIBLE'],
    categoryQuantile: 0.82,
    peerKeywords: ['bmw m2', 'bmw m240', 'bmw 2 series coupe', 'bmw 4 series coupe', 'bmw m440'],
    performanceUplift: 1.35,
  },
  'bmw-m3-touring': {
    referenceDailyEur: 185,
    groupTypes: ['STATION_WAGON', 'PREMIUM_COUPE'],
    categoryQuantile: 0.95,
    peerKeywords: ['bmw m3', 'bmw m440', 'bmw m5', 'bmw 3 series touring', 'bmw 5 series touring', 'audi a6 avant'],
    performanceUplift: 1.5,
  },
  'bmw-m4-competition': {
    referenceDailyEur: 210,
    groupTypes: ['PREMIUM_COUPE', 'CONVERTIBLE'],
    categoryQuantile: 0.95,
    peerKeywords: ['bmw m4', 'bmw m440', 'bmw 4 series coupe', 'bmw 8 series coupe', 'porsche'],
    performanceUplift: 1.45,
  },
  'mercedes-amg-gls63': {
    referenceDailyEur: 292,
    groupTypes: ['SUV'],
    categoryQuantile: 0.96,
    peerKeywords: ['gls', 'bmw x7', 'range rover', 'bmw x3 m50', 'porsche cayenne', 'mercedes gle', 'audi q8', 'bmw xm'],
  },
  'porsche-911-carrera': {
    referenceDailyEur: 293,
    groupTypes: ['PREMIUM_COUPE', 'CONVERTIBLE'],
    categoryQuantile: 0.98,
    peerKeywords: ['porsche', 'bmw m440', 'bmw m5', 'bmw 8 series', 'mercedes amg', 'audi r8'],
  },
  'bmw-x7-m60i': {
    referenceDailyEur: 340,
    groupTypes: ['SUV'],
    categoryQuantile: 0.98,
    peerKeywords: ['bmw x7', 'range rover', 'gls', 'bmw xm', 'porsche cayenne', 'bmw x3 m50'],
  },
  'bmw-m5-g90-2025': {
    referenceDailyEur: 390,
    groupTypes: ['SEDAN', 'PREMIUM_COUPE'],
    categoryQuantile: 0.98,
    peerKeywords: ['bmw m5', 'bmw m440', 'bmw 7 series', 'bmw i7', 'mercedes s', 'porsche'],
  },
};

const CATEGORY_TO_GROUPS: Record<VehicleConfig['category'], string[]> = {
  Sports: ['CONVERTIBLE', 'PREMIUM_COUPE'],
  Coupe: ['PREMIUM_COUPE', 'CONVERTIBLE'],
  'Luxury SUV': ['SUV'],
  SUV: ['SUV'],
  Wagon: ['STATION_WAGON'],
  Sedan: ['SEDAN'],
  Van: ['VAN'],
  Compact: ['SEDAN', 'HATCHBACK', 'SUV'],
};

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.\s-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function quantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = clamp(q, 0, 1) * (sortedAsc.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return quantile(sorted, 0.5);
}

function dailyValueOf(offer: McpRawOffer): number {
  return offer.price_per_day?.display_amount?.value ?? 0;
}

function isPerformanceModel(title: string): boolean {
  return /\b(m2|m3|m4|m5|m8|m240|m340|m440|m60|m50|amg|rs\s?\d|porsche|911|gt|jcw|quadrifoglio|cupra)\b/i.test(title);
}

function dominantCurrency(offers: McpRawOffer[]): string {
  const counts = new Map<string, number>();
  for (const o of offers) {
    const code = o.price_per_day?.display_amount?.currency_code || o.price_total?.display_amount?.currency_code;
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  let best = 'EUR';
  let bestCount = 0;
  for (const [code, count] of counts) {
    if (count > bestCount) {
      best = code;
      bestCount = count;
    }
  }
  return best;
}

export interface EstimateFleetPricesMeta {
  pickupLocation: string;
  returnLocation: string;
  rentalDays: number;
}

/**
 * Estimates live-grounded daily & total prices for all registry vehicles that did NOT get an
 * exact live offer in `matchedOffers`.
 */
export function estimateMissingVehiclePrices(
  vehicles: readonly VehicleConfig[],
  matchedOffers: Readonly<Record<string, McpVehicleOffer>>,
  allOffers: readonly McpRawOffer[],
  meta: EstimateFleetPricesMeta
): Record<string, McpEstimatedPrice> {
  const validOffers = allOffers.filter((o) => dailyValueOf(o) > 0);
  const rentalDays = Math.max(1, meta.rentalDays);
  const out: Record<string, McpEstimatedPrice> = {};

  // Offline / empty offer matrix: fall back cleanly to calibrated reference prices
  if (validOffers.length === 0) {
    for (const vehicle of vehicles) {
      if (matchedOffers[vehicle.id]) continue;
      const profile = VEHICLE_PRICING_PROFILES[vehicle.id];
      const pricePerDay = round2(profile?.referenceDailyEur ?? vehicle.dailyPrice);
      out[vehicle.id] = {
        pricePerDay,
        priceTotal: round2(pricePerDay * rentalDays),
        currency: 'EUR',
        rentalDays,
        pickupLocation: meta.pickupLocation,
        returnLocation: meta.returnLocation,
        basis: 'Reference rate (no live station offers)',
        comparableCount: 0,
        marketMultiplier: 1,
      };
    }
    return out;
  }

  const currency = dominantCurrency(validOffers);
  const allDailyPrices = validOffers.map(dailyValueOf);
  const stationMedian = median(allDailyPrices);
  const stationMedianRatio = stationMedian / BASELINE_STATION_MEDIAN_EUR;

  // Cross-calibration ratio from fleet models that DID match live offers at this station/date
  const matchedRatios: number[] = [];
  for (const vehicle of vehicles) {
    const matched = matchedOffers[vehicle.id];
    if (!matched || matched.pricePerDay <= 0) continue;
    const refEur = VEHICLE_PRICING_PROFILES[vehicle.id]?.referenceDailyEur ?? vehicle.dailyPrice;
    if (refEur > 0) {
      matchedRatios.push(matched.pricePerDay / refEur);
    }
  }

  let rawMultiplier = stationMedianRatio;
  if (matchedRatios.length >= 3) {
    rawMultiplier = 0.65 * median(matchedRatios) + 0.35 * stationMedianRatio;
  } else if (matchedRatios.length >= 1) {
    rawMultiplier = 0.4 * median(matchedRatios) + 0.6 * stationMedianRatio;
  }
  const marketMultiplier = clamp(rawMultiplier, 0.35, 5.0);

  for (const vehicle of vehicles) {
    if (matchedOffers[vehicle.id]) continue;

    const profile: VehiclePricingProfile = VEHICLE_PRICING_PROFILES[vehicle.id] ?? {
      referenceDailyEur: vehicle.dailyPrice,
      groupTypes: CATEGORY_TO_GROUPS[vehicle.category] ?? ['SEDAN'],
      categoryQuantile: 0.5,
      peerKeywords: [normalizeText(vehicle.brand)],
    };

    const marketIndexedPrice = profile.referenceDailyEur * marketMultiplier;

    // 1) Collect live offers in the vehicle's primary/secondary MCP group_types
    let categoryOffers = validOffers.filter((o) => profile.groupTypes.includes(o.group_type));
    if (categoryOffers.length === 0) {
      const fallbackGroups = CATEGORY_TO_GROUPS[vehicle.category] ?? [];
      categoryOffers = validOffers.filter((o) => fallbackGroups.includes(o.group_type));
    }

    // 2) Find direct comparable peer offers by keyword match
    const vehicleIsPerf = isPerformanceModel(vehicle.displayName);
    const peerPrices: number[] = [];
    for (const offer of validOffers) {
      const normTitle = normalizeText(`${offer.title} ${offer.subtitle ?? ''}`);
      const hitsKeyword = profile.peerKeywords.some((kw) => normTitle.includes(kw));
      if (!hitsKeyword) continue;

      let adjusted = dailyValueOf(offer);
      // If we're pricing a performance model (e.g. M3/M4/M340) from a non-M sibling (e.g. 3 Series),
      // apply the gentle performance uplift so a base 320i doesn't price an M3 Touring.
      if (vehicleIsPerf && profile.performanceUplift && !isPerformanceModel(offer.title)) {
        adjusted *= profile.performanceUplift;
      }
      // Keep only peers in a plausible band around the market-indexed estimate
      if (adjusted >= marketIndexedPrice * 0.4 && adjusted <= marketIndexedPrice * 2.2) {
        peerPrices.push(adjusted);
      }
    }

    let estimatedDaily = marketIndexedPrice;
    let comparableCount = validOffers.length;
    let basis = `City index (×${marketMultiplier.toFixed(2)}) from ${validOffers.length} live offers`;

    if (peerPrices.length > 0) {
      const peerMedian = median(peerPrices);
      const boundedPeer = clamp(peerMedian, marketIndexedPrice * 0.65, marketIndexedPrice * 1.55);
      estimatedDaily = 0.5 * boundedPeer + 0.5 * marketIndexedPrice;
      comparableCount = peerPrices.length;
      basis = `${peerPrices.length} comparable city offer${peerPrices.length === 1 ? '' : 's'} · index ×${marketMultiplier.toFixed(2)}`;
    } else if (categoryOffers.length >= 3) {
      const sortedCat = categoryOffers.map(dailyValueOf).sort((a, b) => a - b);
      const catQPrice = quantile(sortedCat, profile.categoryQuantile);
      const boundedCat = clamp(catQPrice, marketIndexedPrice * 0.65, marketIndexedPrice * 1.55);
      estimatedDaily = 0.35 * boundedCat + 0.65 * marketIndexedPrice;
      comparableCount = categoryOffers.length;
      basis = `${categoryOffers.length} live ${vehicle.category} city offers · index ×${marketMultiplier.toFixed(2)}`;
    }

    const pricePerDay = Math.max(15, round2(estimatedDaily));
    out[vehicle.id] = {
      pricePerDay,
      priceTotal: round2(pricePerDay * rentalDays),
      currency,
      rentalDays,
      pickupLocation: meta.pickupLocation,
      returnLocation: meta.returnLocation,
      basis,
      comparableCount,
      marketMultiplier: round2(marketMultiplier),
    };
  }

  return out;
}
