import { CityConfig, cleanStationTitle, getCity, getDefaultCity } from '../config/cities';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { calculateRentalDays, getDefaultBookingDates } from '../booking/bookingService';
import { VehicleConfig } from '../types/game';
import {
  McpAddOn,
  McpBookingDraft,
  McpFleetState,
  McpMileagePlan,
  McpPriceBreakdownSection,
  McpProtectionPackage,
  McpRawOffer,
  McpStation,
  McpTransportSource,
  McpVehicleOffer,
} from '../types/mcp';

const MCP_PROXY_URL = '/api/sixt-mcp';
const MCP_DIRECT_URL = 'https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp';
const MCP_SNAPSHOT_URL = '/api/sixt-mcp-snapshot';
const DRAFT_CACHE_TTL_MS = 45 * 60 * 1000; // Drafts expire ~60 min after GetOffers
const PREFERRED_MUNICH_BRANCH_ID = 'BRANCH:11';

let rpcIdCounter = 1;
let activeTransport: McpTransportSource = 'live-proxy';
let lastLiveError: string | null = null;

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number;
  error?: { code?: number; message?: string };
  result?: {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
  };
}

async function sendRpcToUrl<T>(
  url: string,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const payload = {
    jsonrpc: '2.0',
    id: rpcIdCounter++,
    method: 'tools/call',
    params: {
      name: toolName,
      arguments: args,
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    let detail = rawText.slice(0, 140).replace(/\s+/g, ' ').trim();
    try {
      const parsedErr = JSON.parse(rawText) as JsonRpcResponse;
      if (parsedErr.error?.message) detail = parsedErr.error.message;
    } catch {
      // keep plain text snippet
    }
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }

  let data: JsonRpcResponse;
  try {
    const trimmed = rawText.trim();
    if (trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
      const dataLine = trimmed
        .split('\n')
        .find((line) => line.startsWith('data:'))
        ?.slice('data:'.length)
        .trim();
      data = JSON.parse(dataLine || '{}') as JsonRpcResponse;
    } else {
      data = JSON.parse(trimmed) as JsonRpcResponse;
    }
  } catch {
    throw new Error(`Invalid JSON from ${url} (${rawText.slice(0, 80)})`);
  }

  if (data.error) {
    throw new Error(data.error.message || `SIXT MCP JSON-RPC error (${data.error.code ?? 'unknown'})`);
  }

  const result = data.result;
  if (!result) {
    throw new Error(`SIXT MCP returned empty result for ${toolName}`);
  }

  if (result.isError) {
    const errText = result.content?.[0]?.text || `Tool ${toolName} returned an error`;
    throw new Error(errText);
  }

  if (result.structuredContent) {
    return result.structuredContent as T;
  }

  const text = result.content?.[0]?.text;
  if (text) {
    return JSON.parse(text) as T;
  }

  throw new Error(`SIXT MCP returned no parseable payload for ${toolName}`);
}

function endpointForTransport(transport: McpTransportSource): string {
  if (transport === 'live-direct') return MCP_DIRECT_URL;
  if (transport === 'snapshot') return MCP_SNAPSHOT_URL;
  return MCP_PROXY_URL;
}

/**
 * Probes which MCP transport works right now:
 * 1) Live Vite proxy (/api/sixt-mcp)
 * 2) Live direct browser fetch (if Vite runs in a sandbox without DNS)
 * 3) Real captured Munich MCP responses (/api/sixt-mcp-snapshot)
 */
async function resolveBestTransport(): Promise<McpTransportSource> {
  const probeArgs = { query: 'Munich', vehicle_type: 1, language: 'en' };
  lastLiveError = null;

  try {
    await sendRpcToUrl(MCP_PROXY_URL, 'SuggestLocations', probeArgs);
    activeTransport = 'live-proxy';
    return 'live-proxy';
  } catch (proxyErr) {
    lastLiveError = proxyErr instanceof Error ? proxyErr.message : String(proxyErr);
    console.warn('[SixtMcp] Live proxy failed, trying direct browser MCP:', lastLiveError);
  }

  try {
    await sendRpcToUrl(MCP_DIRECT_URL, 'SuggestLocations', probeArgs);
    activeTransport = 'live-direct';
    lastLiveError = null;
    return 'live-direct';
  } catch (directErr) {
    const directMsg = directErr instanceof Error ? directErr.message : String(directErr);
    console.warn('[SixtMcp] Direct browser MCP failed, falling back to real Munich MCP snapshot:', directMsg);
  }

  // Fallback to real captured 116 Munich Airport MCP offers served by Vite
  await sendRpcToUrl(MCP_SNAPSHOT_URL, 'SuggestLocations', probeArgs);
  activeTransport = 'snapshot';
  return 'snapshot';
}

export async function callMcpTool<T = Record<string, unknown>>(
  toolName: string,
  args: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<T> {
  return sendRpcToUrl<T>(endpointForTransport(activeTransport), toolName, args, signal);
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.\s-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface MatchRule {
  patterns: string[];
  exclude?: string[];
  preferredGroupTypes?: string[];
}

/**
 * Maps every GLB vehicle in VEHICLE_REGISTRY (plus optional extra GLBs in models/)
 * to its corresponding live Sixt Munich MCP offer title.
 */
const VEHICLE_MATCH_RULES: Record<string, MatchRule[]> = {
  'bmw-m8-convertible': [
    { patterns: ['bmw m8 convertible', 'bmw 8 series convertible'], preferredGroupTypes: ['CONVERTIBLE'] },
    { patterns: ['bmw 8 series'], preferredGroupTypes: ['CONVERTIBLE'] },
  ],
  'bmw-m4-competition': [
    { patterns: ['bmw m4 competition', 'bmw m4 coupe', 'bmw m4 '], exclude: ['m440'] },
    { patterns: ['bmw 4 series coupe'], exclude: ['gran'] },
    { patterns: ['bmw m440'], preferredGroupTypes: ['PREMIUM_COUPE'] },
    { patterns: ['bmw 4 series'], preferredGroupTypes: ['PREMIUM_COUPE'] },
  ],
  'bmw-x7-m60i': [
    { patterns: ['bmw x7 m60'], preferredGroupTypes: ['SUV'] },
    { patterns: ['bmw x7'], preferredGroupTypes: ['SUV'] },
  ],
  'bmw-m850i-gran-coupe': [
    { patterns: ['bmw m850', 'bmw 8 series gran coupe'], preferredGroupTypes: ['PREMIUM_COUPE'] },
    { patterns: ['bmw 8 series coupe'], preferredGroupTypes: ['PREMIUM_COUPE'] },
  ],
  'bmw-m2-g87-coupe': [
    { patterns: ['bmw m2'], preferredGroupTypes: ['PREMIUM_COUPE'] },
    { patterns: ['bmw 2 series coupe'], exclude: ['convertible', 'active tourer'] },
  ],
  'abarth-500': [
    { patterns: ['abarth 500', 'fiat 500'] },
    { patterns: ['fiat', 'mini cooper', 'mini ', 'seat ibiza', 'vw polo', 'opel corsa', 'peugeot 208'], exclude: ['countryman'] },
  ],
  'audi-rs6-avant': [
    { patterns: ['audi rs6', 'audi rs 6'] },
    { patterns: ['audi a6 avant'], exclude: ['e-tron'] },
    { patterns: ['audi a6 avant', 'audi a5 avant', 'audi a4 avant'] },
  ],
  'bmw-m3-touring': [
    { patterns: ['bmw m3 touring'] },
    { patterns: ['bmw 3 series touring'], preferredGroupTypes: ['STATION_WAGON'] },
    { patterns: ['bmw 520 touring', 'bmw 5 series touring', 'bmw i5 touring'], preferredGroupTypes: ['STATION_WAGON'] },
  ],
  'bmw-m5-g90-2025': [
    { patterns: ['bmw m5'], exclude: ['m50'] },
    { patterns: ['bmw 520', 'bmw 5 series', 'bmw 7 series'], exclude: ['touring'] },
  ],
  'vw-golf-r-2025': [
    { patterns: ['vw golf r'] },
    { patterns: ['vw golf'], exclude: ['estate', 'variant'] },
    { patterns: ['vw golf', 'audi a3 sportback', 'bmw 1 series'] },
  ],
  'bmw-x5-2024': [
    { patterns: ['bmw x5 xdrive'], preferredGroupTypes: ['SUV'] },
    { patterns: ['bmw x5', 'bmw x3', 'bmw ix'], preferredGroupTypes: ['SUV'] },
  ],
  'vw-tiguan-2024': [
    { patterns: ['vw tiguan'], preferredGroupTypes: ['SUV'] },
    { patterns: ['vw tayron', 'vw t-roc', 'skoda kodiaq'], preferredGroupTypes: ['SUV'] },
  ],
  'bmw-m340i-g20': [
    { patterns: ['bmw m340'] },
    { patterns: ['bmw 3 series'], exclude: ['touring'] },
    { patterns: ['bmw 4 series gran coupe', 'bmw 520', 'bmw 1 series'], exclude: ['touring'] },
  ],
  'vw-touran': [
    { patterns: ['vw touran'], preferredGroupTypes: ['VAN'] },
    { patterns: ['vw caddy', 'bmw 2 series active tourer', 'peugeot rifter'], preferredGroupTypes: ['VAN'] },
  ],
  'vw-t-cross': [
    { patterns: ['vw t-cross'] },
    { patterns: ['vw t-roc', 'vw taigo', 'audi q2'] },
  ],
  'mercedes-amg-g63': [
    { patterns: ['mercedes-amg g 63', 'mercedes-amg g63', 'mercedes g 63', 'mercedes g63'], preferredGroupTypes: ['SUV'] },
    { patterns: ['mercedes-benz g-class', 'mercedes g-class', 'mercedes-benz g '], preferredGroupTypes: ['SUV'] },
    // SIXT rents no G-Class (live check 2026-11-28, MUC/BER/HAM/FRA/CGN): closest is the AMG GLS 63
    { patterns: ['mercedes-amg gls 63'], preferredGroupTypes: ['SUV'] },
    { patterns: ['mercedes-benz gls', 'porsche cayenne'], preferredGroupTypes: ['SUV'] },
  ],
  'porsche-911-gt3': [
    { patterns: ['porsche 911 gt3', 'porsche gt3'] },
    // SIXT rents no GT3 (live check 2026-11-28): this picks the 911 Carrera coupé
    { patterns: ['porsche 911'], exclude: ['cabrio', 'targa'] },
    { patterns: ['porsche 911', 'porsche 718', 'porsche cayman'] },
  ],
  // Extra GLBs present in repo/models/ in case they are added to VEHICLE_REGISTRY
  'tesla-model-y': [{ patterns: ['tesla model y'] }],
  'mazda-mx5': [{ patterns: ['mazda mx-5', 'mazda mx5'] }],
  'mercedes-v-class': [{ patterns: ['mercedes-benz v-class', 'mercedes v-class'] }],
};

function extractSideviewImage(offer: McpRawOffer): string | null {
  const groups = offer.vehicle_images_v2;
  if (!Array.isArray(groups) || groups.length === 0) return null;
  const sideview = groups.find((g) => g.key === 'sideview') ?? groups[0];
  const img = sideview?.images?.[0];
  return img?.medium_url || img?.small_url || img?.large_url || null;
}

function toMcpVehicleOffer(
  raw: McpRawOffer,
  meta: {
    offerMatrixId: string;
    pickupLocation: string;
    returnLocation: string;
    pickupDateTime: string;
    returnDateTime: string;
    rentalDays: number;
  },
  matchedExactModel: boolean,
  alternativeOffersCount: number
): McpVehicleOffer {
  const pricePerDay = raw.price_per_day?.display_amount?.value ?? 0;
  const priceTotal = raw.price_total?.display_amount?.value ?? pricePerDay * meta.rentalDays;
  const currency =
    raw.price_per_day?.display_amount?.currency_code ||
    raw.price_total?.display_amount?.currency_code ||
    'EUR';
  const acrissCode = raw.offer_id.split('-')[0] || raw.offer_id;

  return {
    offerId: raw.offer_id,
    offerMatrixId: raw.offer_matrix_id || meta.offerMatrixId,
    acrissCode,
    title: raw.title,
    subtitle: raw.subtitle || raw.body_style || raw.group_type,
    bodyStyle: raw.body_style || raw.group_type,
    groupType: raw.group_type,
    transmission:
      raw.transmission_display ||
      (raw.transmission_type === 'manual' ? 'Manual' : 'Automatic'),
    passengers: raw.passengers_count ?? 5,
    bags: raw.bags_count ?? 3,
    pricePerDay,
    priceTotal,
    currency,
    isElectric: Boolean(raw.is_electric),
    isHybrid: Boolean(raw.is_hybrid),
    imageUrl: extractSideviewImage(raw),
    pickupLocation: meta.pickupLocation,
    returnLocation: meta.returnLocation,
    pickupDateTime: meta.pickupDateTime,
    returnDateTime: meta.returnDateTime,
    rentalDays: meta.rentalDays,
    matchedExactModel,
    alternativeOffersCount,
  };
}

function chooseBestCandidate(candidates: McpRawOffer[], preferAutomatic: boolean): McpRawOffer {
  return [...candidates].sort((a, b) => {
    if (preferAutomatic) {
      const aAuto = a.transmission_type === 'automatic' ? 0 : 1;
      const bAuto = b.transmission_type === 'automatic' ? 0 : 1;
      if (aAuto !== bAuto) return aAuto - bAuto;
    }
    const aPrice = a.price_per_day?.display_amount?.value ?? Number.MAX_SAFE_INTEGER;
    const bPrice = b.price_per_day?.display_amount?.value ?? Number.MAX_SAFE_INTEGER;
    return aPrice - bPrice;
  })[0];
}

export function matchOfferForVehicle(
  vehicle: VehicleConfig,
  allOffers: McpRawOffer[],
  meta: {
    offerMatrixId: string;
    pickupLocation: string;
    returnLocation: string;
    pickupDateTime: string;
    returnDateTime: string;
    rentalDays: number;
  }
): McpVehicleOffer | null {
  if (allOffers.length === 0) return null;

  const preferAutomatic = !vehicle.specs.transmission.toLowerCase().includes('manual');
  const rules = VEHICLE_MATCH_RULES[vehicle.id] ?? [];

  for (const rule of rules) {
    const matched = allOffers.filter((offer) => {
      const normTitle = normalizeText(offer.title);
      const normSub = normalizeText(`${offer.title} ${offer.subtitle ?? ''}`);
      const hitsPattern = rule.patterns.some((p) => {
        const np = normalizeText(p);
        return normTitle.includes(np) || normSub.includes(np);
      });
      if (!hitsPattern) return false;
      if (rule.exclude?.some((ex) => normSub.includes(normalizeText(ex)))) {
        return false;
      }
      if (rule.preferredGroupTypes && rule.preferredGroupTypes.length > 0) {
        // Keep group type preference as filter only if at least one matches
        return true;
      }
      return true;
    });

    if (matched.length > 0) {
      const groupFiltered =
        rule.preferredGroupTypes && rule.preferredGroupTypes.length > 0
          ? matched.filter((o) => rule.preferredGroupTypes!.includes(o.group_type))
          : matched;
      const pool = groupFiltered.length > 0 ? groupFiltered : matched;
      const best = chooseBestCandidate(pool, preferAutomatic);
      return toMcpVehicleOffer(best, meta, true, pool.length);
    }
  }

  // Generic token-overlap fallback for any vehicle without an explicit rule
  const tokens = normalizeText(`${vehicle.brand} ${vehicle.displayName}`)
    .split(' ')
    .filter((t) => t.length >= 2 && !/^\d{4}$/.test(t));

  let bestGeneric: McpRawOffer | null = null;
  let bestScore = 0;
  // A stand-in must cost roughly what the car is worth: a brand-only hit (e.g. any "Mercedes" for
  // the G 63) or the cheapest car of the class would show a 33 €/day Kona price for a 290 € car.
  const listPrice = vehicle.dailyPrice;
  const perDay = (o: McpRawOffer) => o.price_per_day?.display_amount?.value ?? 0;
  const plausiblePrice = (o: McpRawOffer) => perDay(o) >= listPrice * 0.5 && perDay(o) <= listPrice * 2;

  for (const offer of allOffers) {
    if (!plausiblePrice(offer)) continue;
    const offerText = normalizeText(`${offer.title} ${offer.subtitle ?? ''}`);
    let score = 0;
    for (const token of tokens) {
      if (offerText.includes(token)) score += token.length;
    }
    if (score > bestScore) {
      bestScore = score;
      bestGeneric = offer;
    }
  }

  if (bestGeneric && bestScore >= 4) {
    return toMcpVehicleOffer(bestGeneric, meta, false, 1);
  }

  // Final same-category fallback so no fleet car is left without a live Munich offer
  // even when a specific model is temporarily sold out on a live date
  const categoryToGroups: Record<string, string[]> = {
    Sports: ['CONVERTIBLE', 'PREMIUM_COUPE'],
    Coupe: ['PREMIUM_COUPE', 'CONVERTIBLE'],
    'Luxury SUV': ['SUV'],
    SUV: ['SUV'],
    Wagon: ['STATION_WAGON'],
    Sedan: ['SEDAN'],
    Van: ['VAN'],
    Compact: ['SEDAN', 'HATCHBACK', 'SUV'],
  };
  const desiredGroups = categoryToGroups[vehicle.category] ?? [];
  const sameCategoryPool = allOffers.filter((o) => desiredGroups.includes(o.group_type));
  const fallbackPool = sameCategoryPool.length > 0 ? sameCategoryPool : allOffers;
  // closest to the car's list price (automatic first), not simply the cheapest of the class
  const fallbackBest = [...fallbackPool].sort((a, b) => {
    if (preferAutomatic) {
      const aAuto = a.transmission_type === 'automatic' ? 0 : 1;
      const bAuto = b.transmission_type === 'automatic' ? 0 : 1;
      if (aAuto !== bAuto) return aAuto - bAuto;
    }
    return Math.abs(perDay(a) - listPrice) - Math.abs(perDay(b) - listPrice);
  })[0];
  return toMcpVehicleOffer(fallbackBest, meta, false, fallbackPool.length);
}

export function formatMcpPrice(amount: number, currency = 'EUR'): string {
  const symbol = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : `${currency} `;
  return `${symbol}${amount.toFixed(2)}`;
}

// =============================================================================
// Stateful Live Munich MCP Fleet Store (shared by HUD & BookingModal)
// =============================================================================

interface SuggestLocationsResponse {
  suggestions?: Array<{
    location?: {
      location_id: string;
      title: string;
      type?: string;
      is_sixt_branch?: boolean;
      opening_hours?: {
        summaries?: Array<{
          start_day?: number;
          end_day?: number;
          opening_hours_segments?: Array<{ start?: string; end?: string }>;
        }>;
      };
    };
  }>;
}

interface SelectLocationResponse {
  location_selection_id: string;
  title?: string;
  formatted_address?: string;
  is_serviceable?: boolean;
}

interface GetOffersResponse {
  offer_matrix_id: string;
  pickup_location?: string;
  return_location?: string;
  pickup_date_time?: string;
  return_date_time?: string;
  total_offers?: number;
  page?: number;
  total_pages?: number;
  has_more?: boolean;
  offers?: McpRawOffer[];
}

interface CreateBookingResponse {
  booking_id: string;
  total_price: string;
  currency: string;
  mileage_plans?: McpMileagePlan[];
  packages?: McpProtectionPackage[];
  addons?: McpAddOn[];
  missing_driver_fields?: string[];
}

const stationFromSuggestion = (loc: NonNullable<NonNullable<SuggestLocationsResponse['suggestions']>[number]['location']>): McpStation => {
  const firstSeg = loc.opening_hours?.summaries?.[0]?.opening_hours_segments?.[0];
  return {
    locationId: loc.location_id,
    title: cleanStationTitle(loc.title),
    type: loc.type || 'branch',
    openingHoursSummary:
      firstSeg?.start && firstSeg?.end ? `${firstSeg.start.slice(0, 5)}–${firstSeg.end.slice(0, 5)}` : undefined,
  };
};

const cityStationCache = new Map<string, McpStation[]>();
const cityStationInFlight = new Map<string, Promise<McpStation[]>>();

/** Stations of a city already fetched from the MCP this session (null: not yet) */
export function getCachedCityStations(cityId: string): McpStation[] | null {
  return cityStationCache.get(cityId) ?? null;
}

/**
 * The SIXT stations of one of the selectable cities (config/cities.ts), straight from the MCP
 * SuggestLocations search, best match first. Cached per city. Never rejects: if the MCP cannot
 * be reached the city's built-in fallback station is returned (and the next call tries again).
 */
export function loadCityStations(city: CityConfig): Promise<McpStation[]> {
  const cached = cityStationCache.get(city.id);
  if (cached) return Promise.resolve(cached);
  const running = cityStationInFlight.get(city.id);
  if (running) return running;
  const job = (async () => {
    const results = await Promise.allSettled(
      city.mcpQueries.map((query) =>
        callMcpTool<SuggestLocationsResponse>('SuggestLocations', { query, vehicle_type: 1, language: 'en' })
      )
    );
    const byId = new Map<string, McpStation>();
    for (const res of results) {
      if (res.status !== 'fulfilled') continue;
      for (const s of res.value.suggestions ?? []) {
        const loc = s.location;
        if (!loc?.location_id || !loc.is_sixt_branch || byId.has(loc.location_id)) continue;
        if (/\btest\b/i.test(loc.title)) continue;
        byId.set(loc.location_id, stationFromSuggestion(loc));
      }
    }
    const stations = Array.from(byId.values());
    if (stations.length === 0) return city.fallbackStations;
    cityStationCache.set(city.id, stations);
    return stations;
  })().finally(() => cityStationInFlight.delete(city.id));
  cityStationInFlight.set(city.id, job);
  return job;
}

/**
 * Free-text station search ("Erding", "Freising", "Berlin airport") through the SIXT MCP.
 * Returns SIXT branches only, best match first; a multi-word query that finds nothing is
 * retried with its first word ("Dachau Altstadt" -> "Dachau").
 */
export async function searchMcpStations(query: string): Promise<McpStation[]> {
  const attempt = async (q: string): Promise<McpStation[]> => {
    const res = await callMcpTool<SuggestLocationsResponse>('SuggestLocations', {
      query: q,
      vehicle_type: 1,
      language: 'en',
    });
    const out: McpStation[] = [];
    for (const s of res.suggestions ?? []) {
      const loc = s.location;
      if (!loc?.location_id || !loc.is_sixt_branch) continue;
      if (/\btest\b/i.test(loc.title)) continue;
      out.push({ locationId: loc.location_id, title: cleanStationTitle(loc.title), type: loc.type || 'branch' });
    }
    return out;
  };
  const clean = query.trim();
  if (!clean) return [];
  const found = await attempt(clean);
  if (found.length > 0) return found;
  const firstWord = clean.split(/[\s,]+/)[0];
  return firstWord && firstWord !== clean ? attempt(firstWord) : [];
}

export type McpTripProblem = 'pickup_closed' | 'return_closed' | 'unavailable';

/**
 * Dry run of the offer search for one pickup/drop-off/date combination, so a trip that
 * SIXT would reject (branch closed at that time, no cars, one-way not possible) is caught
 * before the player commits to it. Resolves to null when offers exist or the check itself
 * could not run (network down): only a definite "no" from SIXT counts as a problem.
 */
export async function checkMcpTrip(opts: {
  pickupId: string;
  returnId: string;
  pickupDate: string;
  returnDate: string;
}): Promise<McpTripProblem | null> {
  try {
    const [pickupSel, returnSel] = await Promise.all([
      callMcpTool<SelectLocationResponse>('SelectLocation', {
        location_id: opts.pickupId,
        location_purpose: 1,
        vehicle_type: 1,
        language: 'en',
      }),
      callMcpTool<SelectLocationResponse>('SelectLocation', {
        location_id: opts.returnId,
        location_purpose: 2,
        vehicle_type: 1,
        language: 'en',
      }),
    ]);
    const page = await callMcpTool<GetOffersResponse>('GetOffers', {
      pickup_location_selection_id: pickupSel.location_selection_id,
      return_location_selection_id: returnSel.location_selection_id,
      pickup_date: opts.pickupDate,
      return_date: opts.returnDate,
      pickup_time: '10:00',
      return_time: '10:00',
      language: 'en',
    });
    return (page.offers?.length ?? 0) > 0 ? null : 'unavailable';
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/PICKUP\w*CLOSED/i.test(msg)) return 'pickup_closed';
    if (/RETURN\w*CLOSED/i.test(msg)) return 'return_closed';
    if (/ERROR_|InvalidArgument|not serviceable/i.test(msg)) return 'unavailable';
    return null;
  }
}

type StateListener = (state: McpFleetState) => void;

class SixtMcpFleetStore {
  private state: McpFleetState;
  private listeners = new Set<StateListener>();
  private draftCache = new Map<string, McpBookingDraft>();
  private draftInFlight = new Map<string, Promise<McpBookingDraft>>();
  private detailInFlight = new Map<string, Promise<McpBookingDraft>>();
  private activeLoadToken = 0;

  constructor() {
    const defaults = getDefaultBookingDates();
    this.state = {
      status: 'idle',
      source: null,
      liveError: null,
      cityId: getDefaultCity().id,
      cityQuery: getDefaultCity().name,
      station: null,
      returnStation: null,
      stations: [],
      pickupDate: defaults.pickupDate,
      returnDate: defaults.returnDate,
      rentalDays: calculateRentalDays(defaults.pickupDate, defaults.returnDate),
      offerMatrixId: null,
      totalOffers: 0,
      loadedPages: 0,
      totalPages: 0,
      offersByVehicleId: {},
      allOffers: [],
      error: null,
      lastUpdatedAt: null,
    };
  }

  public getState(): McpFleetState {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<McpFleetState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  public async ensureMunichLoaded(): Promise<void> {
    if (this.state.status === 'loading' || this.state.status === 'ready') return;
    await this.loadMunichOffers();
  }

  /**
   * Loads the stations and offers of a city. The name is historic: without `city` it reloads
   * the city that is already selected (Munich at startup).
   */
  public async loadMunichOffers(options?: {
    /** switch to this city (config/cities.ts); omitted = stay in the current one */
    city?: CityConfig;
    pickupDate?: string;
    returnDate?: string;
    locationId?: string;
    /** pickup station found outside the default Munich list (e.g. via searchMcpStations) */
    station?: McpStation;
    /** drop-off station when it differs from the pickup; null/undefined = same place */
    returnStation?: McpStation | null;
  }): Promise<void> {
    const token = ++this.activeLoadToken;
    const defaults = getDefaultBookingDates();
    const pickupDate = options?.pickupDate ?? this.state.pickupDate ?? defaults.pickupDate;
    const returnDate = options?.returnDate ?? this.state.returnDate ?? defaults.returnDate;
    const rentalDays = calculateRentalDays(pickupDate, returnDate);

    this.emit({
      status: 'loading',
      pickupDate,
      returnDate,
      rentalDays,
      error: null,
      loadedPages: 0,
      totalPages: 0,
    });

    try {
      // 0. Select working transport (live proxy -> live direct -> real Munich MCP snapshot)
      const transport = await resolveBestTransport();
      if (token !== this.activeLoadToken) return;
      this.emit({ source: transport, liveError: lastLiveError });

      // 1. Discover the city's branches via SuggestLocations
      const city = options?.city ?? getCity(this.state.cityId) ?? getDefaultCity();
      const cityChanged = city.id !== this.state.cityId;
      const discovered = await loadCityStations(city);
      if (token !== this.activeLoadToken) return;
      this.emit({ cityId: city.id, cityQuery: city.name });

      const stationMap = new Map<string, McpStation>(discovered.map((st) => [st.locationId, st]));
      const stations = [...discovered];
      const preferredId = city.fallbackStations[0]?.locationId ?? PREFERRED_MUNICH_BRANCH_ID;
      // a station picked in another city does not carry over
      const requestedId = options?.locationId ?? (cityChanged ? undefined : this.state.station?.locationId) ?? preferredId;
      if (options?.station && !stationMap.has(options.station.locationId)) {
        stations.push(options.station);
      }
      const returnStation =
        options && 'returnStation' in options ? options.returnStation ?? null : cityChanged ? null : this.state.returnStation;
      const chosenStation =
        stations.find((s) => s.locationId === requestedId) ||
        stations.find((s) => s.locationId === preferredId) ||
        stations[0] ||
        city.fallbackStations[0] || {
          locationId: PREFERRED_MUNICH_BRANCH_ID,
          title: 'Munich Airport',
          type: 'airport',
        };

      if (!stations.some((s) => s.locationId === chosenStation.locationId)) {
        stations.unshift(chosenStation);
      }

      // 2. Select pickup & return location
      const [pickupSel, returnSel] = await Promise.all([
        callMcpTool<SelectLocationResponse>('SelectLocation', {
          location_id: chosenStation.locationId,
          location_purpose: 1,
          vehicle_type: 1,
          language: 'en',
        }),
        callMcpTool<SelectLocationResponse>('SelectLocation', {
          location_id: returnStation?.locationId ?? chosenStation.locationId,
          location_purpose: 2,
          vehicle_type: 1,
          language: 'en',
        }),
      ]);

      if (token !== this.activeLoadToken) return;

      const enrichedStation: McpStation = {
        ...chosenStation,
        title: cleanStationTitle(pickupSel.title || chosenStation.title),
        formattedAddress: pickupSel.formatted_address,
      };
      const updatedStations = stations.map((s) =>
        s.locationId === enrichedStation.locationId ? enrichedStation : s
      );

      this.emit({
        station: enrichedStation,
        stations: updatedStations,
        returnStation: returnStation
          ? {
              ...stationMap.get(returnStation.locationId),
              ...returnStation,
              title: cleanStationTitle(returnSel.title || returnStation.title),
              formattedAddress: returnSel.formatted_address || returnStation.formattedAddress,
            }
          : null,
      });

      // 3. Fetch Page 1 of GetOffers (omit page on initial call)
      const page1 = await callMcpTool<GetOffersResponse>('GetOffers', {
        pickup_location_selection_id: pickupSel.location_selection_id,
        return_location_selection_id: returnSel.location_selection_id,
        pickup_date: pickupDate,
        return_date: returnDate,
        pickup_time: '10:00',
        return_time: '10:00',
        language: 'en',
      });

      if (token !== this.activeLoadToken) return;

      const offerMatrixId = page1.offer_matrix_id;
      const totalPages = Math.max(1, page1.total_pages ?? 1);
      const totalOffers = page1.total_offers ?? page1.offers?.length ?? 0;
      const collected: McpRawOffer[] = [...(page1.offers ?? [])];

      const offerMeta = {
        offerMatrixId,
        pickupLocation: page1.pickup_location || enrichedStation.title,
        returnLocation: page1.return_location || returnStation?.title || enrichedStation.title,
        pickupDateTime: page1.pickup_date_time || `${pickupDate} 10:00`,
        returnDateTime: page1.return_date_time || `${returnDate} 10:00`,
        rentalDays,
      };

      const publishProgress = (loadedPages: number, done: boolean) => {
        const mapped: Record<string, McpVehicleOffer> = {};
        for (const vehicle of VEHICLE_REGISTRY) {
          const match = matchOfferForVehicle(vehicle, collected, offerMeta);
          if (match) {
            mapped[vehicle.id] = match;
          }
        }
        this.emit({
          status: done ? 'ready' : 'loading',
          offerMatrixId,
          totalOffers,
          loadedPages,
          totalPages,
          offersByVehicleId: mapped,
          allOffers: [...collected],
          lastUpdatedAt: Date.now(),
        });
      };

      publishProgress(1, totalPages === 1);

      // 4. Stream remaining pages in parallel batches (with 1 automatic retry for transient errors)
      if (totalPages > 1) {
        const batchSize = 3;
        let loadedPages = 1;
        const fetchOfferPage = async (page: number): Promise<GetOffersResponse> => {
          const pageArgs = {
            pickup_location_selection_id: pickupSel.location_selection_id,
            return_location_selection_id: returnSel.location_selection_id,
            pickup_date: pickupDate,
            return_date: returnDate,
            pickup_time: '10:00',
            return_time: '10:00',
            offer_matrix_id: offerMatrixId,
            page,
            language: 'en',
          };
          try {
            return await callMcpTool<GetOffersResponse>('GetOffers', pageArgs);
          } catch {
            await new Promise((r) => setTimeout(r, 250));
            return await callMcpTool<GetOffersResponse>('GetOffers', pageArgs);
          }
        };

        for (let start = 2; start <= totalPages; start += batchSize) {
          if (token !== this.activeLoadToken) return;
          const pageNums: number[] = [];
          for (let p = start; p < start + batchSize && p <= totalPages; p++) {
            pageNums.push(p);
          }

          const batchResults = await Promise.allSettled(pageNums.map((page) => fetchOfferPage(page)));

          if (token !== this.activeLoadToken) return;

          for (const res of batchResults) {
            if (res.status === 'fulfilled' && Array.isArray(res.value.offers)) {
              collected.push(...res.value.offers);
            }
          }
          loadedPages = Math.min(totalPages, loadedPages + pageNums.length);
          publishProgress(loadedPages, loadedPages >= totalPages);
        }
      }
    } catch (err) {
      if (token !== this.activeLoadToken) return;
      console.warn('[SixtMcpFleetStore] Failed to fetch live offers:', err);
      this.emit({
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to connect to SIXT MCP',
      });
    }
  }

  public getCachedDraft(offerMatrixId: string, offerId: string): McpBookingDraft | null {
    const key = `${offerMatrixId}:${offerId}`;
    const cached = this.draftCache.get(key);
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > DRAFT_CACHE_TTL_MS) {
      this.draftCache.delete(key);
      return null;
    }
    return cached;
  }

  /**
   * Calls CreateBooking (non-destructive draft) to fetch real mileage plans,
   * protection packages, and add-ons for a matched Munich offer. Cached for 45 min.
   */
  public async getOrCreateDraft(offer: McpVehicleOffer): Promise<McpBookingDraft> {
    const key = `${offer.offerMatrixId}:${offer.offerId}`;
    const cached = this.getCachedDraft(offer.offerMatrixId, offer.offerId);
    if (cached) return cached;

    const existingPromise = this.draftInFlight.get(key);
    if (existingPromise) return existingPromise;

    const promise = callMcpTool<CreateBookingResponse>('CreateBooking', {
      offer_matrix_id: offer.offerMatrixId,
      offer_id: offer.offerId,
      currency: offer.currency,
      language: 'en',
    })
      .then((res) => {
        const draft: McpBookingDraft = {
          bookingId: res.booking_id,
          offerId: offer.offerId,
          offerMatrixId: offer.offerMatrixId,
          totalPrice: res.total_price,
          currency: res.currency || offer.currency,
          mileagePlans: res.mileage_plans ?? [],
          packages: res.packages ?? [],
          addons: res.addons ?? [],
          missingDriverFields: res.missing_driver_fields ?? [],
          fetchedAt: Date.now(),
        };
        this.draftCache.set(key, draft);
        return draft;
      })
      .finally(() => {
        this.draftInFlight.delete(key);
      });

    this.draftInFlight.set(key, promise);
    return promise;
  }

  /** A confirmed booking is closed at SIXT: its draft must not be handed out again */
  public dropCachedDraft(draft: McpBookingDraft): void {
    this.draftCache.delete(`${draft.offerMatrixId}:${draft.offerId}`);
  }

  public updateCachedDraft(draft: McpBookingDraft): void {
    const key = `${draft.offerMatrixId}:${draft.offerId}`;
    const prev = this.draftCache.get(key);
    // Preserve enriched add-on descriptions & package features when ConfigureAddOns returns compact records
    const prevAddonByCode = new Map((prev?.addons ?? []).map((a) => [a.charge_code, a]));
    const mergedAddons = draft.addons.map((a) => {
      const old = prevAddonByCode.get(a.charge_code);
      if (!old) return a;
      return {
        ...a,
        title: a.title || old.title,
        name: a.name || old.name,
        description: a.description || old.description,
        max_quantity: a.max_quantity ?? old.max_quantity,
      };
    });
    const prevPkgById = new Map((prev?.packages ?? []).map((p) => [p.id, p]));
    const mergedPackages = draft.packages.map((p) => {
      const old = prevPkgById.get(p.id);
      if (!old) return p;
      return {
        ...p,
        features: p.features?.length ? p.features : old.features,
        deductible_text: p.deductible_text || old.deductible_text,
        stars: p.stars ?? old.stars,
      };
    });
    this.draftCache.set(key, {
      ...draft,
      addons: mergedAddons,
      packages: mergedPackages,
      detailsLoaded: draft.detailsLoaded ?? prev?.detailsLoaded,
      fetchedAt: Date.now(),
    });
  }

  /**
   * Fetches full official SIXT MCP descriptions, max quantities, and protection package details
   * (via GetAddOns & GetProtectionPackages) for this vehicle's booking draft. Cached per draft.
   */
  public async enrichDraftDetails(offer: McpVehicleOffer): Promise<McpBookingDraft> {
    const base = await this.getOrCreateDraft(offer);
    if (base.detailsLoaded) return base;

    const key = `${offer.offerMatrixId}:${offer.offerId}`;
    const existing = this.detailInFlight.get(key);
    if (existing) return existing;

    const needPackages = base.packages.some((p) => p.price > 0 && (!p.features?.length || !p.deductible_text));

    const promise = Promise.allSettled([
      getMcpAddOns(base.bookingId, base.currency),
      needPackages ? getMcpProtectionPackages(base.bookingId, base.currency) : Promise.resolve(null),
    ])
      .then(([addonsRes, pkgsRes]) => {
        const latest = this.getCachedDraft(offer.offerMatrixId, offer.offerId) ?? base;
        let addons = latest.addons;
        let packages = latest.packages;
        let totalPrice = latest.totalPrice;

        if (addonsRes.status === 'fulfilled' && addonsRes.value.addons.length > 0) {
          const byCode = new Map(addonsRes.value.addons.map((a) => [a.charge_code, a]));
          addons = latest.addons.map((a) => {
            const rich = byCode.get(a.charge_code);
            if (!rich) return a;
            return {
              ...a,
              title: rich.title || a.title || a.name,
              name: rich.name || rich.title || a.name,
              description: rich.description || a.description,
              price_label: rich.price_label || a.price_label,
              max_quantity: rich.max_quantity ?? a.max_quantity,
              is_protection: rich.is_protection ?? a.is_protection,
              icon_url: rich.icon_url || a.icon_url,
            };
          });
          // Include any extra add-ons returned by GetAddOns that were not in CreateBooking
          const existingCodes = new Set(addons.map((a) => a.charge_code));
          for (const rich of addonsRes.value.addons) {
            if (!existingCodes.has(rich.charge_code)) addons.push(rich);
          }
          if (addonsRes.value.totalPrice) totalPrice = addonsRes.value.totalPrice;
        }

        if (pkgsRes.status === 'fulfilled' && pkgsRes.value && pkgsRes.value.packages.length > 0) {
          const byId = new Map(pkgsRes.value.packages.map((p) => [p.id, p]));
          packages = latest.packages.map((p) => {
            const rich = byId.get(p.id);
            if (!rich) return p;
            return {
              ...p,
              name: rich.name || p.name,
              features: rich.features?.length ? rich.features : p.features,
              deductible_text: rich.deductible_text || p.deductible_text,
              price: rich.price ?? p.price,
              price_label: rich.price_label || p.price_label,
              stars: rich.stars ?? p.stars,
              icon_url: rich.icon_url || p.icon_url,
            };
          });
        }

        const enriched: McpBookingDraft = {
          ...latest,
          totalPrice,
          addons,
          packages,
          detailsLoaded: true,
          fetchedAt: Date.now(),
        };
        this.draftCache.set(key, enriched);
        return enriched;
      })
      .finally(() => {
        this.detailInFlight.delete(key);
      });

    this.detailInFlight.set(key, promise);
    return promise;
  }
}

export const sixtMcpStore = new SixtMcpFleetStore();

// Live draft configuration & booking endpoints for BookingModal

export async function getMcpAddOns(
  bookingId: string,
  currency: string
): Promise<{ totalPrice?: string; addons: McpAddOn[] }> {
  const res = await callMcpTool<{
    total_price?: string;
    addons?: McpAddOn[];
  }>('GetAddOns', {
    booking_id: bookingId,
    currency,
    language: 'en',
  });
  return {
    totalPrice: res.total_price,
    addons: res.addons ?? [],
  };
}

export async function getMcpProtectionPackages(
  bookingId: string,
  currency: string
): Promise<{ totalPrice?: string; packages: McpProtectionPackage[] }> {
  const res = await callMcpTool<{
    total_price?: string;
    packages?: McpProtectionPackage[];
  }>('GetProtectionPackages', {
    booking_id: bookingId,
    currency,
    language: 'en',
  });
  return {
    totalPrice: res.total_price,
    packages: res.packages ?? [],
  };
}

export async function configureMcpMileagePlan(
  bookingId: string,
  planNumber: string,
  currency: string
): Promise<{
  totalPrice: string;
  mileagePlans?: McpMileagePlan[];
  packages?: McpProtectionPackage[];
  addons?: McpAddOn[];
}> {
  const res = await callMcpTool<CreateBookingResponse>('ConfigureMileagePlan', {
    booking_id: bookingId,
    plan_number: planNumber,
    currency,
    language: 'en',
  });
  return {
    totalPrice: res.total_price,
    mileagePlans: res.mileage_plans,
    packages: res.packages,
    addons: res.addons,
  };
}

export async function configureMcpAddOns(
  bookingId: string,
  options: {
    packages?: string[];
    productOptions?: Array<{ charge_code: string; quantity: number }>;
    currency: string;
  }
): Promise<{
  totalPrice: string;
  mileagePlans?: McpMileagePlan[];
  packages?: McpProtectionPackage[];
  addons?: McpAddOn[];
}> {
  const args: Record<string, unknown> = {
    booking_id: bookingId,
    currency: options.currency,
    language: 'en',
  };
  if (options.packages) {
    args.packages = options.packages;
  }
  if (options.productOptions) {
    args.product_options = options.productOptions;
  }
  const res = await callMcpTool<CreateBookingResponse>('ConfigureAddOns', args);
  return {
    totalPrice: res.total_price,
    mileagePlans: res.mileage_plans,
    packages: res.packages,
    addons: res.addons,
  };
}

export async function configureMcpDriver(
  bookingId: string,
  driver: {
    firstName: string;
    lastName: string;
    email: string;
    phoneNumber: string;
    dateOfBirth: string;
  },
  currency: string
): Promise<{ totalPrice: string; missingDriverFields: string[] }> {
  const res = await callMcpTool<{
    total_price: string;
    missing_driver_fields?: string[];
  }>('ConfigureDriver', {
    booking_id: bookingId,
    first_name: driver.firstName,
    last_name: driver.lastName,
    email: driver.email,
    phone_number: driver.phoneNumber,
    date_of_birth: driver.dateOfBirth,
    currency,
    language: 'en',
  });
  return {
    totalPrice: res.total_price,
    missingDriverFields: res.missing_driver_fields ?? [],
  };
}

export interface McpBookingSummary {
  totalPrice: string;
  currency: string;
  paymentPlan: string;
  expiresAt?: string;
  pickupLocation?: string;
  returnLocation?: string;
  pickupAt?: string;
  returnAt?: string;
  mileagePlan?: { plan_number?: string; label?: string; price_label?: string };
  protection?: { id?: string; name?: string; price_label?: string };
  addOns: Array<{
    charge_code: string;
    name: string;
    price_label: string;
    quantity: number;
  }>;
  missingDriverFields: string[];
  terms: Array<{
    consent_id?: string;
    text: string;
    type?: string;
    confirmation?: string;
  }>;
  priceBreakdown: McpPriceBreakdownSection[];
}

export async function getMcpBookingSummary(
  bookingId: string,
  currency: string
): Promise<McpBookingSummary> {
  const res = await callMcpTool<{
    total_price: string;
    currency?: string;
    payment_plan?: string;
    expires_at?: string;
    pickup_location?: string;
    return_location?: string;
    pickup_at?: string;
    return_at?: string;
    mileage_plan?: { plan_number?: string; label?: string; price_label?: string };
    protection?: { id?: string; name?: string; price_label?: string };
    add_ons?: Array<{
      charge_code: string;
      name?: string;
      title?: string;
      price_label?: string;
      quantity?: number;
    }>;
    missing_driver_fields?: string[];
    terms?: Array<{
      consent_id?: string;
      text: string;
      type?: string;
      confirmation?: string;
    }>;
    price_breakdown?: Array<{
      type?: string;
      title?: string;
      label?: string;
      amount?: number | string;
      currency?: string;
      lines?: Array<{
        description?: string;
        amount?: number;
        currency?: string;
      }>;
    }>;
  }>('GetBookingSummary', {
    booking_id: bookingId,
    currency,
    language: 'en',
  });

  const resolvedCurrency = res.currency || currency || 'EUR';
  const normalizedBreakdown: McpPriceBreakdownSection[] = [];
  for (const sec of res.price_breakdown ?? []) {
    if (Array.isArray(sec.lines) && sec.lines.length > 0) {
      normalizedBreakdown.push({
        type: sec.type,
        title: sec.title || sec.label || sec.type || 'Charges',
        lines: sec.lines.map((l) => ({
          description: l.description || 'Item',
          amount: typeof l.amount === 'number' ? l.amount : Number(l.amount ?? 0),
          currency: l.currency || resolvedCurrency,
        })),
      });
    } else if (sec.amount !== undefined) {
      const numeric =
        typeof sec.amount === 'number'
          ? sec.amount
          : Number(String(sec.amount).replace(/[^\d.-]/g, '')) || 0;
      normalizedBreakdown.push({
        type: sec.type,
        title: sec.title || sec.label || 'Charge',
        lines: [
          {
            description: sec.label || sec.title || 'Item',
            amount: numeric,
            currency: sec.currency || resolvedCurrency,
          },
        ],
      });
    }
  }

  return {
    totalPrice: res.total_price,
    currency: resolvedCurrency,
    paymentPlan: res.payment_plan || 'Pay on pickup',
    expiresAt: res.expires_at,
    pickupLocation: res.pickup_location,
    returnLocation: res.return_location,
    pickupAt: res.pickup_at,
    returnAt: res.return_at,
    mileagePlan: res.mileage_plan,
    protection: res.protection,
    addOns: (res.add_ons ?? []).map((a) => ({
      charge_code: a.charge_code,
      name: a.name || a.title || a.charge_code,
      price_label: a.price_label || '',
      quantity: a.quantity ?? 1,
    })),
    missingDriverFields: res.missing_driver_fields ?? [],
    terms: res.terms ?? [],
    priceBreakdown: normalizedBreakdown,
  };
}

export async function confirmMcpBooking(
  bookingId: string,
  agreedTotalPrice: string,
  consentIds: string[],
  currency: string
): Promise<{
  reservationId: string;
  totalPrice: string;
}> {
  const res = await callMcpTool<{
    reservation_id: string;
    total_price?: string;
  }>('ConfirmBooking', {
    booking_id: bookingId,
    confirmed: true,
    agreed_total_price: agreedTotalPrice,
    consent_ids: consentIds,
    currency,
    language: 'en',
  });

  return {
    reservationId: res.reservation_id,
    totalPrice: res.total_price || agreedTotalPrice,
  };
}
