export interface McpAmount {
  currency_code: string;
  value: number;
}

export interface McpPriceField {
  display_amount: McpAmount;
  display_suffix?: string;
}

export interface McpVehicleImageVariant {
  small_url?: string;
  medium_url?: string;
  large_url?: string;
}

export interface McpVehicleImageGroup {
  key?: string;
  images?: McpVehicleImageVariant[];
}

export interface McpRawOffer {
  offer_id: string;
  offer_matrix_id: string;
  group_type: string;
  title: string;
  subtitle?: string;
  body_style?: string;
  vehicle_images_v2?: McpVehicleImageGroup[];
  transmission_type?: string;
  transmission_display?: string;
  passengers_count?: number;
  bags_count?: number;
  price_total?: McpPriceField;
  price_per_day?: McpPriceField;
  booking_url?: string;
  is_electric?: boolean;
  is_hybrid?: boolean;
  minimum_driver_age?: number;
}

export interface McpStation {
  locationId: string;
  title: string;
  type: string;
  formattedAddress?: string;
  openingHoursSummary?: string;
}

export interface McpVehicleOffer {
  offerId: string;
  offerMatrixId: string;
  acrissCode: string;
  title: string;
  subtitle: string;
  bodyStyle: string;
  groupType: string;
  transmission: string;
  passengers: number;
  bags: number;
  pricePerDay: number;
  priceTotal: number;
  currency: string;
  isElectric: boolean;
  isHybrid: boolean;
  imageUrl: string | null;
  /** Exact SIXT pickup branch location_id (e.g. "BRANCH:11") where this best-price offer comes from */
  pickupStationId: string;
  pickupLocation: string;
  pickupAddress?: string;
  pickupHours?: string;
  returnStationId?: string;
  returnLocation: string;
  returnAddress?: string;
  returnHours?: string;
  pickupDateTime: string;
  returnDateTime: string;
  rentalDays: number;
  matchedExactModel: boolean;
  alternativeOffersCount: number;
  /** Number of distinct pickup points in the chosen city that currently offer this model */
  availableStationsCount?: number;
}

export interface McpMileagePlan {
  plan_number: string;
  title: string;
  description?: string;
  extra_mileage_cost?: string;
  price_label?: string;
  is_selected: boolean;
}

export interface McpProtectionPackage {
  id: string;
  name: string;
  features?: string[];
  price: number;
  price_label: string;
  deductible_text?: string;
  is_selected: boolean;
  stars?: number;
  icon_url?: string;
}

export interface McpAddOn {
  charge_code: string;
  name?: string;
  title?: string;
  description?: string;
  price_label: string;
  max_quantity?: number;
  is_selected: boolean;
  /** selected quantity (child seats, extra drivers) */
  quantity?: number;
  is_protection?: boolean;
  icon_url?: string;
}

export interface McpPriceBreakdownLine {
  description: string;
  amount: number;
  currency: string;
}

export interface McpPriceBreakdownSection {
  type?: string;
  title: string;
  lines: McpPriceBreakdownLine[];
}

export interface McpBookingDraft {
  bookingId: string;
  offerId: string;
  offerMatrixId: string;
  totalPrice: string;
  currency: string;
  mileagePlans: McpMileagePlan[];
  packages: McpProtectionPackage[];
  addons: McpAddOn[];
  missingDriverFields: string[];
  fetchedAt: number;
  /** true once GetAddOns / GetProtectionPackages enriched descriptions & features for this draft */
  detailsLoaded?: boolean;
}

export interface McpEstimatedPrice {
  pricePerDay: number;
  priceTotal: number;
  currency: string;
  rentalDays: number;
  pickupLocation: string;
  returnLocation: string;
  /** Short explanation of the live MCP data used to estimate this price */
  basis: string;
  comparableCount: number;
  marketMultiplier: number;
}

export type McpFleetStatus = 'idle' | 'loading' | 'ready' | 'error';
export type McpTransportSource = 'live-proxy' | 'live-direct' | 'snapshot' | null;

export interface McpFleetState {
  status: McpFleetStatus;
  source: McpTransportSource;
  liveError: string | null;
  /** selected city (config/cities.ts id) the stations and offers belong to */
  cityId: string;
  cityQuery: string;
  station: McpStation | null;
  /** drop-off station when it differs from the pickup station */
  returnStation: McpStation | null;
  stations: McpStation[];
  pickupDate: string;
  returnDate: string;
  rentalDays: number;
  offerMatrixId: string | null;
  totalOffers: number;
  loadedPages: number;
  totalPages: number;
  /** Number of pickup stations scanned so far / total stations in this city search */
  loadedStations: number;
  totalStations: number;
  /** Best (lowest) live MCP offer per vehicle across all scanned pickup points in the city */
  offersByVehicleId: Record<string, McpVehicleOffer>;
  /** Best live MCP offer at EACH pickup station where the vehicle is available (sorted cheapest first) */
  stationOffersByVehicleId: Record<string, McpVehicleOffer[]>;
  /** Market-calibrated price estimates for fleet models without an exact live MCP offer */
  estimatedPricesByVehicleId: Record<string, McpEstimatedPrice>;
  allOffers: McpRawOffer[];
  error: string | null;
  lastUpdatedAt: number | null;
}
