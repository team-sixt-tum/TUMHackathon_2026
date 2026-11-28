import { McpBookingDraft } from '../types/mcp';

/**
 * Road upgrades: SIXT booking options (add-ons, protection packages) and road vouchers that float
 * on the upgrade run and are picked up by driving through them.
 */
export type UpsellKind = 'extra' | 'protection' | 'voucher';

export type UpsellIcon =
  | 'childSeat'
  | 'babySeat'
  | 'booster'
  | 'gps'
  | 'driver'
  | 'snow'
  | 'ski'
  | 'border'
  | 'pet'
  | 'roadside'
  | 'interior'
  | 'shieldBasic'
  | 'shield'
  | 'shieldPlus'
  | 'voucher'
  | 'fuel'
  | 'priority'
  | 'terminal'
  | 'mileage';

export interface UpsellItemDef {
  /** 'addon:CS' | 'pkg:2' (protection tier) | 'voucher:10' */
  key: string;
  kind: UpsellKind;
  /** MCP charge_code, MCP package id or the voucher value */
  code: string;
  /** Short GTA-style label (HUD + floating sign) */
  title: string;
  /** Full official SIXT MCP title (e.g. "GPS and Android Auto / Apple CarPlay") */
  officialTitle?: string;
  /** Official SIXT MCP description (add-ons & vouchers) */
  description?: string;
  /** Official SIXT MCP covered items list (protection packages) */
  features?: string[];
  /** Official SIXT MCP deductible label (protection packages) */
  deductibleText?: string;
  /** MCP price label, e.g. "16.99 EUR / day" (vouchers: "-10 €") */
  priceLabel: string;
  /** True when this protection package is already included for €0 in the car's base MCP offer */
  included?: boolean;
  icon: UpsellIcon;
  /** Protection packages: 1 basic, 2 smart, 3 all inclusive */
  tier?: number;
  /** MCP max_quantity */
  maxQty: number;
  /** Single protection add-ons (MCP is_protection) that All Inclusive already covers */
  isProtectionAddon?: boolean;
  /** Voucher value in EUR */
  value?: number;
}

/** Car-seat add-ons share the free rear seats */
export const SEAT_CODES = new Set(['CS', 'BS', 'BO']);

interface AddonMeta {
  title: string;
  officialTitle: string;
  description: string;
  icon: UpsellIcon;
  price: string;
  max: number;
  protection?: boolean;
}

/** Real Munich MCP add-ons (GetAddOns, captured 2026-11-27): used until the live draft arrives */
const ADDONS: Record<string, AddonMeta> = {
  CS: {
    title: 'Child seat',
    officialTitle: 'Child seat',
    description:
      'Built for children approximately 15 months to 12 years old (76–150 cm tall), this seat provides size-appropriate restraint and support for a safer, worry-free trip.',
    icon: 'childSeat',
    price: '16.99 EUR / day',
    max: 3,
  },
  BS: {
    title: 'Baby seat',
    officialTitle: 'Baby seat',
    description:
      'Designed for infants and toddlers up to 4 years old (61–105 cm tall), this rear-facing seat delivers essential early-stage protection and proper positioning.',
    icon: 'babySeat',
    price: '7.50 EUR / day',
    max: 3,
  },
  BO: {
    title: 'Booster seat',
    officialTitle: 'Booster seat',
    description:
      'Ideal for children 8–12 years old (135–150 cm tall), this booster positions the seatbelt correctly across the body for enhanced protection and comfort.',
    icon: 'booster',
    price: '15.73 EUR / day',
    max: 3,
  },
  NG: {
    title: 'GPS + CarPlay',
    officialTitle: 'GPS and Android Auto / Apple CarPlay',
    description:
      'Enjoy a guaranteed GPS navigation system for stress-free routes, or connect your smartphone via Apple CarPlay or Android Auto for maps, music, and hands-free control.',
    icon: 'gps',
    price: '13.84 EUR / day',
    max: 1,
  },
  AD: {
    title: 'Extra driver',
    officialTitle: 'Additional driver',
    description:
      'Share the drive on longer trips by adding extra drivers to your rental. Just make sure every driver brings their valid driver’s license.',
    icon: 'driver',
    price: '13.84 EUR / day & driver',
    max: 2,
  },
  SC: {
    title: 'Snow chains',
    officialTitle: 'Snow chains',
    description:
      'Provides the traction needed to stay in control on icy or snowy roads. Required in some alpine regions, helping you drive safely in winter conditions.',
    icon: 'snow',
    price: '10.65 EUR / day',
    max: 1,
  },
  SR: {
    title: 'Ski rack',
    officialTitle: 'Ski rack',
    description:
      'Carry skis and snowboards safely outside the vehicle to free up passenger space and make winter travel more comfortable.',
    icon: 'ski',
    price: '22.66 EUR / day',
    max: 3,
  },
  UF: {
    title: 'Cross-border',
    officialTitle: 'Cross-border driving',
    description:
      'Drive with authorization and selected protection in approved countries such as Austria, France, Italy, the Netherlands, and Switzerland.',
    icon: 'border',
    price: '28.27 EUR / one-time',
    max: 1,
  },
  VB: {
    title: 'Pet pass',
    officialTitle: 'Pet Travel Pass',
    description:
      'Travel comfortably with your pet on board. Covers standard pet transport authorization and post-trip interior cleaning allowance.',
    icon: 'pet',
    price: '18.87 EUR / one-time',
    max: 1,
  },
  BC: {
    title: 'Roadside help',
    officialTitle: 'Roadside help for common mobility issues',
    description:
      'Protected 24/7 against accidental and self-inflicted mishaps that stop your trip, like lost keys, a dead battery, or an empty tank.',
    icon: 'roadside',
    price: '10.06 EUR / day',
    max: 1,
    protection: true,
  },
  BQ: {
    title: 'Interior cover',
    officialTitle: 'Interior damage (e.g. spills)',
    description:
      'Travel worry-free without stress about interior spills, stains, or scratches during your rental.',
    icon: 'interior',
    price: '6.28 EUR / day',
    max: 1,
    protection: true,
  },
  FF: {
    title: 'Refuel service',
    officialTitle: 'Refueling service',
    description:
      'Return your car with any amount of fuel and go straight to the return lane. You pay only the one-time service fee plus the added fuel at local rates.',
    icon: 'fuel',
    price: '35.24 EUR / one-time',
    max: 1,
  },
  M1: {
    title: 'Priority service',
    officialTitle: 'Priority Service',
    description:
      'Collect your keys and vehicle through dedicated priority counters and parking instead of waiting in standard pickup lines.',
    icon: 'priority',
    price: '44.04 EUR / one-time',
    max: 1,
  },
  C2: {
    title: 'Terminal drop-off',
    officialTitle: 'Terminal Drop-Off Service',
    description:
      'Skip the rental lot and drop off your vehicle directly at your departure terminal. We coordinate a smooth handover right before your flight.',
    icon: 'terminal',
    price: '112.05 EUR / one-time',
    max: 1,
  },
};

const PACKAGES: Record<
  number,
  { title: string; id: string; price: string; deductibleText: string; features: string[] }
> = {
  1: {
    title: 'Basic protection',
    id: '1001616',
    price: '6.89 EUR / day',
    deductibleText: 'Deductible: up to €1,100.00',
    features: ['Collision damages, scratches, bumps & theft'],
  },
  2: {
    title: 'Smart protection',
    id: '1005200',
    price: '13.18 EUR / day',
    deductibleText: 'No deductible',
    features: [
      'Collision damages, scratches, bumps & theft',
      'Tire, windshield & windows',
    ],
  },
  3: {
    title: 'All inclusive',
    id: '1004532',
    price: '21.73 EUR / day',
    deductibleText: 'No deductible',
    features: [
      'Collision damages, scratches, bumps & theft',
      'Tire, windshield & windows',
      'Interior damage (e.g. spills)',
      'Roadside help for common mobility issues (e.g. loss of keys)',
    ],
  },
};

const VOUCHERS = [5, 10];

/**
 * The Item Drive: every unique SIXT extra, protection add-on (green), and voucher (yellow)
 * appears ONCE along Ludwigstraße. Full protection packages (Basic / Smart / All Inclusive)
 * live at the dedicated blue Insurance Point right behind the Item Drive end gate.
 */
export const RUN_LAYOUT: Array<[string | null, string | null]> = [
  ['addon:CS', null],
  [null, 'addon:NG'],
  ['addon:BS', null],
  [null, 'addon:AD'],
  ['voucher:5', null],
  [null, 'addon:SR'],
  ['addon:SC', null],
  [null, 'addon:C2'],
  ['addon:BO', null],
  [null, 'addon:VB'],
  ['addon:BC', null],
  [null, 'addon:UF'],
  ['addon:BQ', null],
  [null, 'addon:FF'],
  ['voucher:10', null],
  [null, 'addon:M1'],
];

/**
 * Side loops off the main boulevard (kept empty so every item sits clearly on Ludwigstraße).
 */
export interface BranchItem {
  key: string;
  at?: number;
  secret?: boolean;
}

export const RUN_BRANCHES: Record<'left' | 'right', BranchItem[]> = {
  left: [],
  right: [],
};

function voucherDef(value: number): UpsellItemDef {
  return {
    key: `voucher:${value}`,
    kind: 'voucher',
    code: String(value),
    title: `${value} € off`,
    officialTitle: `SIXT Road Voucher (−${value} €)`,
    description: `Instant €${value} discount applied directly to this car’s booking total when you check out. Only the highest collected voucher applies.`,
    priceLabel: `-${value} €`,
    icon: 'voucher',
    maxQty: 1,
    value,
  };
}

/** Catalogue from the saved Munich MCP responses (offline or before the live draft loads) */
export function fallbackCatalog(): Map<string, UpsellItemDef> {
  const out = new Map<string, UpsellItemDef>();
  for (const [code, a] of Object.entries(ADDONS)) {
    out.set(`addon:${code}`, {
      key: `addon:${code}`,
      kind: 'extra',
      code,
      title: a.title,
      officialTitle: a.officialTitle,
      description: a.description,
      priceLabel: a.price,
      icon: a.icon,
      maxQty: a.max,
      isProtectionAddon: a.protection,
    });
  }
  for (const [tier, p] of Object.entries(PACKAGES)) {
    const t = Number(tier);
    out.set(`pkg:${t}`, {
      key: `pkg:${t}`,
      kind: 'protection',
      code: p.id,
      title: p.title,
      officialTitle: p.title,
      deductibleText: p.deductibleText,
      features: p.features,
      priceLabel: p.price,
      icon: t >= 3 ? 'shieldPlus' : t === 2 ? 'shield' : 'shieldBasic',
      tier: t,
      maxQty: 1,
    });
  }
  for (const v of VOUCHERS) out.set(`voucher:${v}`, voucherDef(v));
  return out;
}

function isNoProtectionPackage(p: McpBookingDraft['packages'][number]): boolean {
  if (p.id === '999999') return true;
  if ((!p.stars || p.stars <= 0) && p.price <= 0 && /no\s+(extra\s+)?protection|\bnone\b/i.test(p.name || '')) {
    return true;
  }
  return false;
}

function isPackageIncluded(p: McpBookingDraft['packages'][number]): boolean {
  if (isNoProtectionPackage(p)) return false;
  return p.price <= 0.001 || /\bincluded\b/i.test(p.price_label || '');
}

/** Protection tier of an MCP package (stars, or price order when the stars are missing) */
function packageTiers(draft: McpBookingDraft): Map<number, McpBookingDraft['packages'][number]> {
  const tiers = new Map<number, McpBookingDraft['packages'][number]>();
  const real = draft.packages
    .filter((p) => !isNoProtectionPackage(p))
    .sort((a, b) => (a.stars ?? 0) - (b.stars ?? 0) || a.price - b.price);
  for (const p of real) {
    const t = p.stars && p.stars >= 1 && p.stars <= 3 ? p.stars : Math.min(3, real.indexOf(p) + 1);
    if (!tiers.has(t)) tiers.set(t, p);
  }
  return tiers;
}

/**
 * Highest protection tier already included for free (or pre-selected) in a car's base MCP draft.
 * Ensures the player always starts with the best included protection as their default tariff.
 */
export function getDefaultProtectionTier(draft: McpBookingDraft): number {
  let best = 0;
  for (const [tier, p] of packageTiers(draft)) {
    if (isPackageIncluded(p) || p.is_selected) {
      best = Math.max(best, tier);
    }
  }
  return best;
}

/**
 * Catalogue for one car from its live MCP booking draft: only options this offer really has,
 * with the offer's own prices, descriptions, and coverage details. Unknown add-ons are skipped.
 */
export function catalogFromDraft(draft: McpBookingDraft): Map<string, UpsellItemDef> {
  const out = new Map<string, UpsellItemDef>();
  for (const a of draft.addons) {
    const meta = ADDONS[a.charge_code];
    if (!meta) continue;
    out.set(`addon:${a.charge_code}`, {
      key: `addon:${a.charge_code}`,
      kind: 'extra',
      code: a.charge_code,
      title: meta.title,
      officialTitle: a.title || a.name || meta.officialTitle,
      description: a.description || meta.description,
      priceLabel: a.price_label || meta.price,
      icon: meta.icon,
      maxQty: Math.max(1, a.max_quantity ?? meta.max),
      isProtectionAddon: Boolean(a.is_protection || meta.protection),
    });
  }
  for (const [t, p] of packageTiers(draft)) {
    const fb = PACKAGES[t];
    const included = isPackageIncluded(p);
    out.set(`pkg:${t}`, {
      key: `pkg:${t}`,
      kind: 'protection',
      code: p.id,
      title: p.name || fb?.title || 'Protection',
      officialTitle: p.name || fb?.title || 'Protection',
      deductibleText: p.deductible_text || fb?.deductibleText,
      features: p.features?.length ? p.features : fb?.features,
      priceLabel: included ? 'Included' : p.price_label,
      included,
      icon: t >= 3 ? 'shieldPlus' : t === 2 ? 'shield' : 'shieldBasic',
      tier: t,
      maxQty: 1,
    });
  }
  for (const v of VOUCHERS) out.set(`voucher:${v}`, voucherDef(v));
  return out;
}

/** Estimates the trip cost for a rental duration from an MCP price_label ("16.99 EUR / day") */
export function estimateItemTripCost(def: UpsellItemDef, rentalDays: number): { amount: number; perDay: boolean; currency: string } | null {
  if (def.kind === 'voucher' || def.included) return null;
  const m = def.priceLabel.match(/([\d]+(?:[.,]\d+)?)\s*([A-Z]{3})?\s*(?:\/\s*(.+))?/);
  if (!m) return null;
  const unitVal = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(unitVal) || unitVal <= 0) return null;
  const currency = m[2] || 'EUR';
  const perDay = Boolean(m[3] && /day/i.test(m[3]));
  const days = Math.max(1, rentalDays || 1);
  return {
    amount: perDay ? unitVal * days : unitVal,
    perDay,
    currency,
  };
}

/** "16.99 EUR / day" -> "+16.99 €/DAY" (compact HUD price), or "Included" for €0 included packages */
export function shortPrice(def: UpsellItemDef): string {
  if (def.kind === 'voucher') return def.priceLabel;
  if (def.included || /^\s*included\s*$/i.test(def.priceLabel)) return 'Included';
  const m = def.priceLabel.match(/([\d.,]+)\s*([A-Z]{3})?\s*(?:\/\s*(.+))?/);
  if (!m) return def.priceLabel;
  const numVal = Number(m[1].replace(',', '.'));
  if (Number.isFinite(numVal) && numVal <= 0) return 'Included';
  const cur = !m[2] || m[2] === 'EUR' ? '€' : ` ${m[2]}`;
  const unit = m[3] ? (/day/i.test(m[3]) ? '/day' : /one/i.test(m[3]) ? ' once' : `/${m[3]}`) : '';
  return `+${m[1]}${cur}${unit}`;
}

/** Parses a SIXT MCP deductible_text (e.g. "No deductible", "Deductible: up to €1,100.00") */
export function parseDeductibleEur(deductibleText?: string, tier?: number): number | null {
  if (deductibleText) {
    if (/no deductible|€\s*0(?:[.,]00)?\b|\b0(?:[.,]00)?\s*(?:€|eur)/i.test(deductibleText)) {
      return 0;
    }
    const m =
      deductibleText.match(/(?:€|EUR\s*)\s*([\d.,]+)/i) ??
      deductibleText.match(/([\d.,]+)\s*(?:€|EUR)/i);
    if (m) {
      let s = m[1];
      if (s.includes(',') && s.includes('.')) {
        s =
          s.lastIndexOf('.') > s.lastIndexOf(',')
            ? s.replace(/,/g, '')
            : s.replace(/\./g, '').replace(',', '.');
      } else if (s.includes(',')) {
        s = /,\d{2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
      }
      const val = Number(s);
      if (Number.isFinite(val)) return val;
    }
  }
  if (tier !== undefined && tier >= 2) return 0;
  if (tier === 1) return 1100;
  return null;
}

/** What a crash with raw damage `rawDamageEur` costs the driver under a given deductible/tier */
export function crashCostWithProtection(
  rawDamageEur: number,
  deductibleText?: string,
  tier?: number
): number {
  const raw = Math.max(0, Math.round(rawDamageEur));
  if (raw <= 0) return 0;
  const cap = parseDeductibleEur(deductibleText, tier);
  return cap === null ? raw : Math.min(raw, Math.round(cap));
}

/** Category colour (HUD + 3D glow) */
export const KIND_COLORS: Record<UpsellKind, string> = {
  extra: '#ff6a00',
  protection: '#2fd2ff',
  voucher: '#ffd23f',
};
