import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { RealtimeTool } from '../intro/realtimeVoice';
import { setInventoryVehicle } from '../inventory/roadPickupBridge';
import {
  checkMcpTrip,
  configureMcpAddOns,
  searchMcpStations,
  sixtMcpStore,
} from '../mcp/sixtMcpService';
import { DrivingStyleSnapshot } from '../types/damage';
import { HudSnapshot, VehicleConfig } from '../types/game';
import { McpAddOn, McpBookingDraft, McpProtectionPackage, McpRawOffer, McpStation, McpVehicleOffer } from '../types/mcp';

export interface AdvisorDecisionProgress {
  /** Monotonic counters so the iPhone UI can trigger fresh pop animations per decision */
  vehicleRev: number;
  addonsRev: number;
  insuranceRev: number;
  priceRev: number;

  vehicleTitle: string | null;
  vehiclePriceLabel: string | null;
  addonsDecided: boolean;
  selectedAddons: string[];
  insuranceDecided: boolean;
  insuranceName: string | null;
  drivingStyleLabel: string | null;
  drivingStyleScore: number | null;
  recommendedInsuranceName: string | null;
  totalPrice: string | null;
  stage: 'car' | 'addons' | 'insurance' | 'confirm' | 'done';
}

export interface AdvisorHandoffPayload {
  vehicle: VehicleConfig;
  offer: McpVehicleOffer | null;
  draft: McpBookingDraft | null;
}

function isoLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoLocal(d);
}

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSideviewImage(raw: McpRawOffer): string | null {
  const groups = raw.vehicle_images_v2;
  if (!Array.isArray(groups) || groups.length === 0) return null;
  const sideview = groups.find((g) => g.key === 'sideview') ?? groups[0];
  const img = sideview?.images?.[0];
  return img?.medium_url || img?.small_url || img?.large_url || null;
}

function closestRegistryVehicle(groupType?: string, title?: string): VehicleConfig {
  const fleet = VEHICLE_REGISTRY.filter((v) => !v.isPolice);
  const norm = normalize(title ?? '');
  if (norm) {
    const byName = fleet.find(
      (v) => norm.includes(normalize(v.displayName)) || normalize(v.displayName).includes(norm)
    );
    if (byName) return byName;
  }
  const g = (groupType ?? '').toUpperCase();
  const pickByCat = (cats: string[]) => fleet.find((v) => cats.includes(v.category));
  if (g.includes('CONVERTIBLE')) return pickByCat(['Sports', 'Coupe']) ?? fleet[0];
  if (g.includes('COUPE')) return pickByCat(['Coupe', 'Sports']) ?? fleet[0];
  if (g.includes('SUV')) return pickByCat(['SUV', 'Luxury SUV']) ?? fleet[0];
  if (g.includes('WAGON')) return pickByCat(['Wagon']) ?? fleet[0];
  if (g.includes('VAN')) return pickByCat(['Van']) ?? fleet[0];
  if (g.includes('HATCH') || g.includes('COMPACT')) return pickByCat(['Compact', 'Sedan']) ?? fleet[0];
  return pickByCat(['Sedan']) ?? fleet[0];
}

function findAddonByKind(addons: McpAddOn[], kind: 'child_seat' | 'additional_driver'): McpAddOn | null {
  const patterns =
    kind === 'child_seat'
      ? ['child', 'baby', 'infant', 'toddler', 'booster', 'kindersitz', 'babyschale', 'cs', 'cb']
      : ['additional driver', 'extra driver', 'zusatzfahrer', 'ad'];
  for (const a of addons) {
    if (a.is_protection) continue;
    const hay = normalize(`${a.name ?? ''} ${a.title ?? ''} ${a.charge_code}`);
    if (patterns.some((p) => hay.includes(p))) return a;
  }
  return null;
}

function pickRecommendedPackage(
  packages: McpProtectionPackage[],
  style: DrivingStyleSnapshot | null
): McpProtectionPackage | null {
  if (packages.length === 0) return null;
  const sorted = [...packages].sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || a.price - b.price);
  const tier = style?.recommendedProtectionTier ?? 'smart';
  if (tier === 'all_inclusive') {
    return (
      sorted.find((p) => /all.?inclusive|full|premium|complete/i.test(p.name) || (p.stars ?? 0) >= 3) ??
      sorted[sorted.length - 1]
    );
  }
  if (tier === 'smart') {
    return (
      sorted.find((p) => /smart|plus|medium/i.test(p.name) || p.stars === 2) ??
      sorted[Math.min(1, sorted.length - 1)]
    );
  }
  return sorted.find((p) => /basic|minimum|standard/i.test(p.name) || (p.stars ?? 0) <= 1) ?? sorted[0];
}

function summarizeDrivingStyle(style: DrivingStyleSnapshot | null) {
  if (!style || style.metrics.drivingSeconds < 3) {
    return {
      has_driven: false,
      style_label: 'Untested Driver',
      safety_score: 96,
      recommended_tier: 'smart',
      recommended_name: 'Smart Protection',
      highlights: 'Player has barely driven yet — Munich traffic still gets wild.',
    };
  }
  const m = style.metrics;
  const parts: string[] = [];
  if (m.crashCount > 0) parts.push(`${m.crashCount} crash${m.crashCount > 1 ? 'es' : ''}`);
  if (m.driftCount > 0) parts.push(`${m.driftCount} drift${m.driftCount > 1 ? 's' : ''}`);
  if (m.topSpeedKmh >= 80) parts.push(`top speed ${Math.round(m.topSpeedKmh)} km/h`);
  if (m.explosionsCount > 0) parts.push(`${m.explosionsCount} car explosion`);
  return {
    has_driven: true,
    style_label: style.styleLabel,
    safety_score: Math.round(style.score),
    risk_level: style.riskLevel,
    recommended_tier: style.recommendedProtectionTier,
    recommended_name: style.recommendedProtectionName,
    highlights: parts.length > 0 ? parts.join(', ') : 'clean cruising so far',
  };
}

export const ADVISOR_TOOLS: RealtimeTool[] = [
  {
    type: 'function',
    name: 'search_available_vehicles',
    description:
      'Retrieve real available SIXT vehicles and live prices from the SIXT MCP server when the user asks what cars are available or wants a suggestion.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional brand/model filter, e.g. "BMW", "X7", "SUV", "Cabrio"' },
        max_price_per_day: { type: 'number', description: 'Optional max daily price in EUR' },
        sort_by: { type: 'string', enum: ['price_asc', 'price_desc'] },
      },
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'search_stations',
    description: 'Search real SIXT stations if the user explicitly asks to change pickup location.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'set_trip_details',
    description: 'Change pickup station or rental dates if the user explicitly asks to.',
    parameters: {
      type: 'object',
      properties: {
        pickup_location_id: { type: 'string' },
        pickup_date: { type: 'string', description: 'YYYY-MM-DD' },
        days: { type: 'integer' },
      },
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'select_vehicle',
    description:
      'STEP 1: Lock in the chosen car on the live SIXT MCP draft immediately. Returns exact price, available child seat / additional driver add-on codes, live driving-style telemetry, and the recommended protection package.',
    parameters: {
      type: 'object',
      properties: {
        vehicle_selector: {
          type: 'string',
          description: '"current" (car beside/under player), vehicle_id, offer_id, or car name (e.g. "BMW X7").',
        },
      },
      required: ['vehicle_selector'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'set_addons',
    description:
      'STEP 2: Lock in add-on choices (child seat, additional driver, or none) on the live SIXT MCP draft. Call even if the user wants no add-ons so step 2 is marked done.',
    parameters: {
      type: 'object',
      properties: {
        child_seat: { type: 'boolean', description: 'true if the user wants a child/baby seat' },
        additional_driver: { type: 'boolean', description: 'true if the user wants an additional driver' },
        extra_charge_codes: {
          type: 'array',
          description: 'Optional extra charge_codes if the user asked for another specific add-on',
          items: { type: 'string' },
        },
      },
      required: ['child_seat', 'additional_driver'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'set_insurance',
    description:
      'STEP 3: Lock in the chosen protection/insurance package on the live SIXT MCP draft (recommended based on the player driving style, or whichever tier the user chooses).',
    parameters: {
      type: 'object',
      properties: {
        tier_or_package_id: {
          type: 'string',
          description: 'Either a real package id from select_vehicle, or "recommended", "all_inclusive", "smart", or "basic".',
        },
      },
      required: ['tier_or_package_id'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'finish_booking',
    description:
      'STEP 4: Complete the voice call and open the final driver-details screen with all chosen options pre-filled. Call ONLY AFTER car, add-ons, and insurance are decided and the player says Yes to your final 1-sentence wrap-up.',
    parameters: {
      type: 'object',
      properties: {
        user_confirmed_yes: { type: 'boolean' },
      },
      required: ['user_confirmed_yes'],
      additionalProperties: false,
    },
  },
];

export function buildAdvisorInstructions(hud: HudSnapshot): string {
  const fleet = sixtMcpStore.getState();
  const style = summarizeDrivingStyle(hud.drivingStyle);
  const nearby =
    hud.mode === 'vehicle' && hud.activeVehicle && !hud.activeVehicle.isPolice
      ? `The player is driving "${hud.activeVehicle.displayName}" (vehicle_id "${hud.activeVehicle.id}").`
      : hud.nearbyVehicle
        ? `The player is standing right beside "${hud.nearbyVehicle.displayName}" (vehicle_id "${hud.nearbyVehicle.id}").`
        : 'The player is walking around Munich.';

  return [
    'You are Clara, a soft-spoken, sleek, super-efficient female SIXT AI advisor in the open-world game "SIXT City" (Munich).',
    'LANGUAGE: Always speak English by default (switch only if the player speaks another language).',
    'ULTRA-SHORT RULE (CRITICAL):',
    '- Maximum 12 to 16 words per turn! ONE crisp, warm sentence — NEVER two paragraphs, NEVER small talk, NEVER repeat details unnecessarily.',
    '- Add tiny 2–4 word GTA winks occasionally ("clean getaway", "no wanted stars", "wild Munich streets") without adding extra sentences.',
    '- NEVER ask for personal booking details (NO name, NO email, NO phone number, NO birth date) — the player enters those themselves at the end!',
    `Context: ${nearby} Pickup: "${fleet.station?.title ?? 'Munich Airport'}", ${fleet.pickupDate} to ${fleet.returnDate} (${fleet.rentalDays} days). Driving style: ${style.style_label} (score ${style.safety_score}/100, ${style.highlights}; recommended: ${style.recommended_name}).`,
    'STRICT 4-STEP STRAIGHT-FORWARD FLOW (do not linger, advance immediately on every reply):',
    '1. CAR: Immediately ask which car to lock in (if beside/in a car, offer that one: e.g. "Hey, Clara from SIXT — locking in that BMW X7, or another ride?"). As soon as they pick, call select_vehicle silently and move straight to Step 2 in the SAME turn.',
    '2. ADD-ONS: Ask in one quick line: "Locked in — need a child seat or an additional driver?" As soon as they answer (even "no"), call set_addons silently and move straight to Step 3 in the SAME turn.',
    '3. INSURANCE (DRIVING STYLE): Recommend the matching real SIXT protection package based on their real driving style telemetry (mention their style/speed/crashes playfully in 5 words!) and ask: "Want to add it?" As soon as they answer, call set_insurance silently and move straight to Step 4 in the SAME turn.',
    '4. QUICK CONFIRM & DONE: Read back the 3 choices + total price in ONE crisp sentence: "All set: [car], [add-ons], [insurance] — [total]. Ready to confirm?" When they say "Yes", call finish_booking(user_confirmed_yes: true) and say in <= 8 words: "Done! Enter your details on screen — enjoy the ride."',
    'Never invent cars or prices — use tools silently. Start now with a warm, 10-word English opener for Step 1.',
  ].join('\n');
}

export class AdvisorBookingController {
  private selectedVehicle: VehicleConfig | null = null;
  private selectedOffer: McpVehicleOffer | null = null;
  private draft: McpBookingDraft | null = null;
  private addonsDecided = false;
  private selectedAddonNames: string[] = [];
  private insuranceDecided = false;
  private selectedInsuranceName: string | null = null;
  private recommendedInsuranceName: string | null = null;
  private finished = false;
  private knownStations = new Map<string, McpStation>();

  private vehicleRev = 0;
  private addonsRev = 0;
  private insuranceRev = 0;
  private priceRev = 0;
  private lastPrice: string | null = null;

  constructor(
    private readonly getHud: () => HudSnapshot,
    private readonly onProgress: (progress: AdvisorDecisionProgress) => void,
    private readonly onBookingReadyForDriver: (payload: AdvisorHandoffPayload) => void
  ) {
    for (const s of sixtMcpStore.getState().stations) {
      this.knownStations.set(s.locationId, s);
    }
    this.emitProgress();
  }

  private emitProgress(): void {
    const hud = this.getHud();
    const style = hud.drivingStyle;
    const totalPrice = this.draft?.totalPrice ?? null;
    if (totalPrice && totalPrice !== this.lastPrice) {
      this.lastPrice = totalPrice;
      this.priceRev += 1;
    }

    const stage: AdvisorDecisionProgress['stage'] = this.finished
      ? 'done'
      : !this.draft
        ? 'car'
        : !this.addonsDecided
          ? 'addons'
          : !this.insuranceDecided
            ? 'insurance'
            : 'confirm';

    this.onProgress({
      vehicleRev: this.vehicleRev,
      addonsRev: this.addonsRev,
      insuranceRev: this.insuranceRev,
      priceRev: this.priceRev,
      vehicleTitle: this.selectedOffer?.title ?? this.selectedVehicle?.displayName ?? null,
      vehiclePriceLabel: this.selectedOffer
        ? `€${this.selectedOffer.pricePerDay.toFixed(0)}/day`
        : null,
      addonsDecided: this.addonsDecided,
      selectedAddons: this.selectedAddonNames,
      insuranceDecided: this.insuranceDecided,
      insuranceName: this.selectedInsuranceName,
      drivingStyleLabel: style?.styleLabel ?? 'Smooth Cruiser',
      drivingStyleScore: style ? Math.round(style.score) : 96,
      recommendedInsuranceName:
        this.recommendedInsuranceName ?? style?.recommendedProtectionName ?? 'Smart Protection',
      totalPrice,
      stage,
    });
  }

  private rawToVehicleOffer(raw: McpRawOffer): McpVehicleOffer {
    const fleet = sixtMcpStore.getState();
    const days = Math.max(1, fleet.rentalDays);
    const pricePerDay = raw.price_per_day?.display_amount?.value ?? 0;
    const priceTotal = raw.price_total?.display_amount?.value ?? Number((pricePerDay * days).toFixed(2));
    const currency =
      raw.price_per_day?.display_amount?.currency_code ||
      raw.price_total?.display_amount?.currency_code ||
      'EUR';
    const pickupTitle = fleet.station?.title ?? 'Munich Airport';
    const returnTitle = fleet.returnStation?.title ?? pickupTitle;
    return {
      offerId: raw.offer_id,
      offerMatrixId: raw.offer_matrix_id || fleet.offerMatrixId || '',
      acrissCode: raw.offer_id.split('-')[0] || raw.offer_id,
      title: raw.title,
      subtitle: raw.subtitle || raw.body_style || raw.group_type,
      bodyStyle: raw.body_style || raw.group_type,
      groupType: raw.group_type,
      transmission:
        raw.transmission_display || (raw.transmission_type === 'manual' ? 'Manual' : 'Automatic'),
      passengers: raw.passengers_count ?? 5,
      bags: raw.bags_count ?? 3,
      pricePerDay,
      priceTotal,
      currency,
      isElectric: Boolean(raw.is_electric),
      isHybrid: Boolean(raw.is_hybrid),
      imageUrl: extractSideviewImage(raw),
      pickupLocation: pickupTitle,
      returnLocation: returnTitle,
      pickupDateTime: `${fleet.pickupDate} 10:00`,
      returnDateTime: `${fleet.returnDate} 10:00`,
      rentalDays: days,
      matchedExactModel: true,
      alternativeOffersCount: 1,
    };
  }

  public async handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
    await sixtMcpStore.ensureMunichLoaded();

    switch (name) {
      case 'search_available_vehicles':
        return this.toolSearchVehicles(args);
      case 'search_stations':
        return this.toolSearchStations(String(args.query ?? ''));
      case 'set_trip_details':
        return this.toolSetTripDetails(args);
      case 'select_vehicle':
        return this.toolSelectVehicle(String(args.vehicle_selector ?? ''));
      case 'set_addons':
        return this.toolSetAddons(args);
      case 'set_insurance':
        return this.toolSetInsurance(String(args.tier_or_package_id ?? 'recommended'));
      case 'finish_booking':
        return this.toolFinishBooking(Boolean(args.user_confirmed_yes));
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  }

  private async toolSearchStations(query: string): Promise<unknown> {
    if (!query.trim()) return { ok: false, error: 'Provide a station or city name.' };
    try {
      const matches = (await searchMcpStations(query)).slice(0, 5);
      for (const m of matches) this.knownStations.set(m.locationId, m);
      return {
        ok: matches.length > 0,
        matches: matches.map((m) => ({ location_id: m.locationId, title: m.title })),
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Station search failed' };
    }
  }

  private async toolSetTripDetails(args: Record<string, unknown>): Promise<unknown> {
    const fleet = sixtMcpStore.getState();
    const today = isoLocal(new Date());
    for (const s of fleet.stations) this.knownStations.set(s.locationId, s);

    const pickupStation =
      typeof args.pickup_location_id === 'string'
        ? this.knownStations.get(args.pickup_location_id) ?? fleet.station
        : fleet.station;
    const pickupDate = typeof args.pickup_date === 'string' ? args.pickup_date : fleet.pickupDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) || pickupDate < today) {
      return { ok: false, error: `Invalid date. Must be >= ${today}.` };
    }
    const days = typeof args.days === 'number' ? Math.max(1, Math.min(30, Math.round(args.days))) : fleet.rentalDays;
    const returnDate = addDays(pickupDate, days);
    const pickupId = pickupStation?.locationId ?? 'BRANCH:11';
    const problem = await checkMcpTrip({ pickupId, returnId: pickupId, pickupDate, returnDate });
    if (problem) return { ok: false, problem };

    await sixtMcpStore.loadMunichOffers({
      pickupDate,
      returnDate,
      locationId: pickupId,
      station: pickupStation ?? undefined,
    });
    this.draft = null;
    this.addonsDecided = false;
    this.insuranceDecided = false;
    this.emitProgress();
    return { ok: true, pickup_date: pickupDate, return_date: returnDate, days };
  }

  private toolSearchVehicles(args: Record<string, unknown>): unknown {
    const fleet = sixtMcpStore.getState();
    const query = typeof args.query === 'string' ? normalize(args.query) : '';
    const maxDaily = typeof args.max_price_per_day === 'number' ? args.max_price_per_day : null;
    const sortBy = args.sort_by === 'price_desc' ? 'price_desc' : 'price_asc';

    const seen = new Set<string>();
    const list: Array<{ vehicle_id?: string; offer_id: string; title: string; category: string; price_per_day: number; currency: string }> = [];

    for (const v of VEHICLE_REGISTRY) {
      if (v.isPolice) continue;
      const off = fleet.offersByVehicleId[v.id];
      if (!off) continue;
      seen.add(off.offerId);
      list.push({
        vehicle_id: v.id,
        offer_id: off.offerId,
        title: off.title,
        category: off.groupType,
        price_per_day: off.pricePerDay,
        currency: off.currency,
      });
    }
    for (const raw of fleet.allOffers) {
      if (seen.has(raw.offer_id)) continue;
      seen.add(raw.offer_id);
      const off = this.rawToVehicleOffer(raw);
      list.push({
        offer_id: off.offerId,
        title: off.title,
        category: off.groupType,
        price_per_day: off.pricePerDay,
        currency: off.currency,
      });
    }

    const filtered = list
      .filter((r) => {
        if (query) {
          const hay = normalize(`${r.title} ${r.category} ${r.vehicle_id ?? ''}`);
          const ok = query.split(' ').every((tok) => {
            if (hay.includes(tok)) return true;
            if (tok.startsWith('cabrio') && hay.includes('convertible')) return true;
            if (tok.startsWith('kombi') && (hay.includes('wagon') || hay.includes('touring'))) return true;
            return false;
          });
          if (!ok) return false;
        }
        if (maxDaily !== null && r.price_per_day > maxDaily) return false;
        return true;
      })
      .sort((a, b) => (sortBy === 'price_desc' ? b.price_per_day - a.price_per_day : a.price_per_day - b.price_per_day));

    return {
      ok: true,
      top_picks: filtered.slice(0, 5).map((r) => ({
        vehicle_id: r.vehicle_id,
        offer_id: r.offer_id,
        title: r.title,
        price_per_day: `€${Math.round(r.price_per_day)}/day`,
      })),
    };
  }

  private async toolSelectVehicle(selector: string): Promise<unknown> {
    const fleet = sixtMcpStore.getState();
    const hud = this.getHud();
    const rawSel = selector.trim();
    const normSel = normalize(rawSel);

    let chosenVehicle: VehicleConfig | null = null;
    let chosenOffer: McpVehicleOffer | null = null;

    if (normSel === 'current' || normSel === 'nearby' || normSel === 'this' || normSel === 'this one') {
      const targetId =
        hud.mode === 'vehicle' && hud.activeVehicle && !hud.activeVehicle.isPolice
          ? hud.activeVehicle.id
          : hud.nearbyVehicle?.id ?? null;
      if (targetId) {
        chosenVehicle = VEHICLE_REGISTRY.find((v) => v.id === targetId && !v.isPolice) ?? null;
        if (chosenVehicle) chosenOffer = fleet.offersByVehicleId[chosenVehicle.id] ?? null;
      }
    }

    if (!chosenOffer) {
      const byVid = VEHICLE_REGISTRY.find((v) => !v.isPolice && v.id === rawSel);
      if (byVid && fleet.offersByVehicleId[byVid.id]) {
        chosenVehicle = byVid;
        chosenOffer = fleet.offersByVehicleId[byVid.id];
      }
    }

    if (!chosenOffer) {
      for (const [vid, off] of Object.entries(fleet.offersByVehicleId)) {
        if (off.offerId === rawSel) {
          chosenOffer = off;
          chosenVehicle = VEHICLE_REGISTRY.find((v) => v.id === vid) ?? closestRegistryVehicle(off.groupType, off.title);
          break;
        }
      }
    }

    if (!chosenOffer) {
      const rawMatch = fleet.allOffers.find((o) => o.offer_id === rawSel);
      if (rawMatch) {
        chosenOffer = this.rawToVehicleOffer(rawMatch);
        chosenVehicle = closestRegistryVehicle(rawMatch.group_type, rawMatch.title);
      }
    }

    if (!chosenOffer && normSel) {
      for (const v of VEHICLE_REGISTRY) {
        if (v.isPolice) continue;
        const off = fleet.offersByVehicleId[v.id];
        if (!off) continue;
        const hay = normalize(`${v.displayName} ${off.title} ${v.id}`);
        if (hay.includes(normSel) || normSel.split(' ').every((t) => hay.includes(t))) {
          chosenVehicle = v;
          chosenOffer = off;
          break;
        }
      }
    }

    if (!chosenOffer && normSel) {
      const rawMatch = fleet.allOffers.find((o) => {
        const hay = normalize(`${o.title} ${o.subtitle ?? ''}`);
        return hay.includes(normSel) || normSel.split(' ').every((t) => hay.includes(t));
      });
      if (rawMatch) {
        chosenOffer = this.rawToVehicleOffer(rawMatch);
        chosenVehicle = closestRegistryVehicle(rawMatch.group_type, rawMatch.title);
      }
    }

    if (!chosenOffer || !chosenVehicle) {
      return { ok: false, error: `No match for "${rawSel}". Call search_available_vehicles.` };
    }

    try {
      const draft = await sixtMcpStore.getOrCreateDraft(chosenOffer);
      this.selectedVehicle = chosenVehicle;
      this.selectedOffer = chosenOffer;
      this.draft = draft;
      this.addonsDecided = false;
      this.selectedAddonNames = [];
      this.insuranceDecided = false;
      this.selectedInsuranceName = null;
      this.vehicleRev += 1;
      setInventoryVehicle(chosenVehicle.id);

      const recPkg = pickRecommendedPackage(draft.packages, hud.drivingStyle);
      this.recommendedInsuranceName = recPkg?.name ?? null;
      this.emitProgress();

      const childSeat = findAddonByKind(draft.addons, 'child_seat');
      const addDriver = findAddonByKind(draft.addons, 'additional_driver');

      return {
        ok: true,
        vehicle: chosenOffer.title,
        total_price: draft.totalPrice,
        addons_available: {
          child_seat: childSeat ? { charge_code: childSeat.charge_code, name: childSeat.name || childSeat.title, price: childSeat.price_label } : null,
          additional_driver: addDriver ? { charge_code: addDriver.charge_code, name: addDriver.name || addDriver.title, price: addDriver.price_label } : null,
        },
        driving_style: summarizeDrivingStyle(hud.drivingStyle),
        recommended_protection: recPkg
          ? { id: recPkg.id, name: recPkg.name, price_label: recPkg.price_label, deductible: recPkg.deductible_text }
          : null,
        all_protections: draft.packages.map((p) => ({
          id: p.id,
          name: p.name,
          price_label: p.price_label,
          deductible: p.deductible_text,
        })),
        next_step: 'Ask right now in <= 12 words if they want a child seat or additional driver.',
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to lock in vehicle' };
    }
  }

  private async toolSetAddons(args: Record<string, unknown>): Promise<unknown> {
    if (!this.draft) return { ok: false, error: 'Pick a vehicle first via select_vehicle.' };

    const wantChild = Boolean(args.child_seat);
    const wantDriver = Boolean(args.additional_driver);
    const extraCodes = Array.isArray(args.extra_charge_codes)
      ? (args.extra_charge_codes as string[]).map(String)
      : [];

    const childAddon = findAddonByKind(this.draft.addons, 'child_seat');
    const driverAddon = findAddonByKind(this.draft.addons, 'additional_driver');

    const productOptions: Array<{ charge_code: string; quantity: number }> = [];
    if (childAddon) productOptions.push({ charge_code: childAddon.charge_code, quantity: wantChild ? 1 : 0 });
    if (driverAddon) productOptions.push({ charge_code: driverAddon.charge_code, quantity: wantDriver ? 1 : 0 });
    for (const code of extraCodes) {
      if (!productOptions.some((p) => p.charge_code === code)) {
        productOptions.push({ charge_code: code, quantity: 1 });
      }
    }

    try {
      if (productOptions.length > 0) {
        const res = await configureMcpAddOns(this.draft.bookingId, {
          productOptions,
          currency: this.draft.currency,
        });
        this.draft = {
          ...this.draft,
          totalPrice: res.totalPrice,
          mileagePlans: res.mileagePlans ?? this.draft.mileagePlans,
          packages: res.packages ?? this.draft.packages,
          addons: res.addons ?? this.draft.addons,
        };
        sixtMcpStore.updateCachedDraft(this.draft);
      }

      const labels: string[] = [];
      if (wantChild) labels.push(childAddon?.name || childAddon?.title || 'Child Seat');
      if (wantDriver) labels.push(driverAddon?.name || driverAddon?.title || 'Additional Driver');
      for (const code of extraCodes) {
        const found = this.draft.addons.find((a) => a.charge_code === code);
        labels.push(found?.name || found?.title || code);
      }

      this.addonsDecided = true;
      this.selectedAddonNames = labels;
      this.addonsRev += 1;

      const hud = this.getHud();
      const recPkg = pickRecommendedPackage(this.draft.packages, hud.drivingStyle);
      this.recommendedInsuranceName = recPkg?.name ?? null;
      this.emitProgress();

      return {
        ok: true,
        selected_addons: labels.length > 0 ? labels : ['None'],
        total_price: this.draft.totalPrice,
        driving_style: summarizeDrivingStyle(hud.drivingStyle),
        recommended_protection: recPkg
          ? { id: recPkg.id, name: recPkg.name, price_label: recPkg.price_label, deductible: recPkg.deductible_text }
          : null,
        next_step:
          'Now recommend the matching protection package in ONE short witty sentence based on their driving_style and ask if they want it.',
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not update add-ons' };
    }
  }

  private async toolSetInsurance(tierOrId: string): Promise<unknown> {
    if (!this.draft) return { ok: false, error: 'Pick a vehicle first via select_vehicle.' };

    const hud = this.getHud();
    const norm = normalize(tierOrId);
    const pkgs = this.draft.packages;
    const sorted = [...pkgs].sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || a.price - b.price);

    let chosen: McpProtectionPackage | null =
      pkgs.find((p) => p.id === tierOrId || normalize(p.name) === norm) ?? null;

    if (!chosen) {
      if (norm === 'recommended' || norm === 'yes' || norm === 'ok') {
        chosen = pickRecommendedPackage(pkgs, hud.drivingStyle);
      } else if (norm.includes('all') || norm.includes('full') || norm.includes('max') || norm.includes('zero')) {
        chosen = sorted[sorted.length - 1] ?? null;
      } else if (norm.includes('smart') || norm.includes('medium') || norm.includes('mid')) {
        chosen = sorted[Math.min(1, sorted.length - 1)] ?? null;
      } else {
        chosen = sorted[0] ?? null;
      }
    }

    try {
      if (chosen) {
        const res = await configureMcpAddOns(this.draft.bookingId, {
          packages: [chosen.id],
          currency: this.draft.currency,
        });
        this.draft = {
          ...this.draft,
          totalPrice: res.totalPrice,
          mileagePlans: res.mileagePlans ?? this.draft.mileagePlans,
          packages: res.packages ?? this.draft.packages,
          addons: res.addons ?? this.draft.addons,
        };
        sixtMcpStore.updateCachedDraft(this.draft);
      }

      const activePkg = this.draft.packages.find((p) => p.is_selected) ?? chosen;
      this.insuranceDecided = true;
      this.selectedInsuranceName = activePkg?.name ?? 'Basic Protection';
      this.insuranceRev += 1;
      this.emitProgress();

      return {
        ok: true,
        selected_insurance: this.selectedInsuranceName,
        total_price: this.draft.totalPrice,
        summary: {
          car: this.selectedOffer?.title ?? this.selectedVehicle?.displayName,
          addons: this.selectedAddonNames.length > 0 ? this.selectedAddonNames.join(', ') : 'no extras',
          insurance: this.selectedInsuranceName,
          total_price: this.draft.totalPrice,
        },
        next_step:
          'Read back car, addons, insurance and total in ONE short sentence and ask "Ready to confirm?" Do NOT ask for personal/driver details.',
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not update insurance' };
    }
  }

  private toolFinishBooking(userConfirmedYes: boolean): unknown {
    if (!userConfirmedYes) {
      return { ok: false, error: 'Wait for the player to say Yes before calling finish_booking.' };
    }
    if (!this.selectedVehicle) {
      return { ok: false, error: 'No vehicle locked in yet.' };
    }

    this.finished = true;
    this.emitProgress();

    this.onBookingReadyForDriver({
      vehicle: this.selectedVehicle,
      offer: this.selectedOffer,
      draft: this.draft,
    });

    return {
      ok: true,
      message: 'Booking setup complete! Say in <= 8 words: "Done! Enter your details on screen — enjoy the ride."',
    };
  }
}
