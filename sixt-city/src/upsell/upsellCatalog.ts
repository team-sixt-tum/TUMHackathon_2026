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
  /** MCP price label, e.g. "16.99 EUR / day" (vouchers: "-10 €") */
  priceLabel: string;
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
  icon: UpsellIcon;
  price: string;
  max: number;
  protection?: boolean;
}

/** Real Munich MCP add-ons (GetAddOns, captured 2026-11-27): used until the live draft arrives */
const ADDONS: Record<string, AddonMeta> = {
  CS: { title: 'Child seat', icon: 'childSeat', price: '16.99 EUR / day', max: 3 },
  BS: { title: 'Baby seat', icon: 'babySeat', price: '7.50 EUR / day', max: 3 },
  BO: { title: 'Booster seat', icon: 'booster', price: '15.73 EUR / day', max: 3 },
  NG: { title: 'GPS + CarPlay', icon: 'gps', price: '13.84 EUR / day', max: 1 },
  AD: { title: 'Extra driver', icon: 'driver', price: '13.84 EUR / day & driver', max: 2 },
  SC: { title: 'Snow chains', icon: 'snow', price: '10.65 EUR / day', max: 1 },
  SR: { title: 'Ski rack', icon: 'ski', price: '22.66 EUR / day', max: 3 },
  UF: { title: 'Cross-border', icon: 'border', price: '28.27 EUR / one-time', max: 1 },
  VB: { title: 'Pet pass', icon: 'pet', price: '18.87 EUR / one-time', max: 1 },
  BC: { title: 'Roadside help', icon: 'roadside', price: '10.06 EUR / day', max: 1, protection: true },
  BQ: { title: 'Interior cover', icon: 'interior', price: '6.28 EUR / day', max: 1, protection: true },
  FF: { title: 'Refuel service', icon: 'fuel', price: '35.24 EUR / one-time', max: 1 },
  M1: { title: 'Priority service', icon: 'priority', price: '44.04 EUR / one-time', max: 1 },
  C2: { title: 'Terminal drop-off', icon: 'terminal', price: '112.05 EUR / one-time', max: 1 },
};

const PACKAGES: Record<number, { title: string; id: string; price: string }> = {
  1: { title: 'Basic protection', id: '1001616', price: '6.89 EUR / day' },
  2: { title: 'Smart protection', id: '1005200', price: '13.18 EUR / day' },
  3: { title: 'All inclusive', id: '1004532', price: '21.73 EUR / day' },
};

const VOUCHERS = [5, 10];

/**
 * The upgrade run: rows along the road, [left half, right half]. Every option can be collected.
 * Single items are scattered by UpsellRun (across the carriageway and along the road); two items
 * share a row only when they exclude each other (one protection package; All Inclusive already
 * contains the interior cover). Options with a quantity (seats, ski rack, extra driver) show up
 * more than once.
 */
export const RUN_LAYOUT: Array<[string | null, string | null]> = [
  ['addon:CS', null],
  [null, 'addon:NG'],
  ['addon:BS', null],
  ['pkg:1', 'pkg:2'],
  [null, 'addon:AD'],
  ['voucher:5', null],
  [null, 'addon:SR'],
  [null, 'addon:BS'],
  ['addon:SC', null],
  [null, 'addon:C2'],
  ['addon:BO', null],
  ['addon:SR', null],
  [null, 'addon:VB'],
  ['addon:CS', null],
  [null, 'addon:UF'],
  ['pkg:3', 'addon:BQ'],
  ['addon:FF', null],
  [null, 'addon:BO'],
  ['addon:AD', null],
  [null, 'addon:M1'],
];

/**
 * Side loops that leave the run and rejoin it (Munich: the two half-circles around the university
 * fountains). Right: +10 € protection, visible from the road. Left: a hidden -10 € voucher at the
 * far end of the loop, an easter egg without light beam, map marker or counter entry.
 * at: position along the loop (0..1, default: just after the turn-off).
 */
export interface BranchItem {
  key: string;
  at?: number;
  secret?: boolean;
}

export const RUN_BRANCHES: Record<'left' | 'right', BranchItem[]> = {
  left: [{ key: 'voucher:10', at: 0.52, secret: true }, { key: 'addon:BS', at: 0.24 }, { key: 'addon:CS', at: 0.8 }],
  right: [{ key: 'addon:BC' }, { key: 'addon:SR', at: 0.55 }],
};

function voucherDef(value: number): UpsellItemDef {
  return {
    key: `voucher:${value}`,
    kind: 'voucher',
    code: String(value),
    title: `${value} € off`,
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
      kind: a.protection ? 'protection' : 'extra',
      code,
      title: a.title,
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
      priceLabel: p.price,
      icon: t >= 3 ? 'shieldPlus' : t === 2 ? 'shield' : 'shieldBasic',
      tier: t,
      maxQty: 1,
    });
  }
  for (const v of VOUCHERS) out.set(`voucher:${v}`, voucherDef(v));
  return out;
}

/** Protection tier of an MCP package (stars, or price order when the stars are missing) */
function packageTiers(draft: McpBookingDraft): Map<number, McpBookingDraft['packages'][number]> {
  const tiers = new Map<number, McpBookingDraft['packages'][number]>();
  const paid = draft.packages.filter((p) => p.price > 0).sort((a, b) => a.price - b.price);
  for (const p of paid) {
    const t = p.stars && p.stars >= 1 && p.stars <= 3 ? p.stars : Math.min(3, paid.indexOf(p) + 1);
    if (!tiers.has(t)) tiers.set(t, p);
  }
  return tiers;
}

/**
 * Catalogue for one car from its live MCP booking draft: only options this offer really has,
 * with the offer's own prices. Unknown add-ons are skipped (no icon / place on the run).
 */
export function catalogFromDraft(draft: McpBookingDraft): Map<string, UpsellItemDef> {
  const out = new Map<string, UpsellItemDef>();
  for (const a of draft.addons) {
    const meta = ADDONS[a.charge_code];
    if (!meta) continue;
    out.set(`addon:${a.charge_code}`, {
      key: `addon:${a.charge_code}`,
      kind: a.is_protection || meta.protection ? 'protection' : 'extra',
      code: a.charge_code,
      title: meta.title,
      priceLabel: a.price_label || meta.price,
      icon: meta.icon,
      maxQty: Math.max(1, a.max_quantity ?? meta.max),
      isProtectionAddon: Boolean(a.is_protection || meta.protection),
    });
  }
  for (const [t, p] of packageTiers(draft)) {
    out.set(`pkg:${t}`, {
      key: `pkg:${t}`,
      kind: 'protection',
      code: p.id,
      title: p.name || PACKAGES[t]?.title || 'Protection',
      priceLabel: p.price_label,
      icon: t >= 3 ? 'shieldPlus' : t === 2 ? 'shield' : 'shieldBasic',
      tier: t,
      maxQty: 1,
    });
  }
  for (const v of VOUCHERS) out.set(`voucher:${v}`, voucherDef(v));
  return out;
}

/** "16.99 EUR / day" -> "+16.99 €/DAY" (compact HUD price) */
export function shortPrice(def: UpsellItemDef): string {
  if (def.kind === 'voucher') return def.priceLabel;
  const m = def.priceLabel.match(/([\d.,]+)\s*([A-Z]{3})?\s*(?:\/\s*(.+))?/);
  if (!m) return def.priceLabel;
  const cur = !m[2] || m[2] === 'EUR' ? '€' : ` ${m[2]}`;
  const unit = m[3] ? (/day/i.test(m[3]) ? '/day' : /one/i.test(m[3]) ? ' once' : `/${m[3]}`) : '';
  return `+${m[1]}${cur}${unit}`;
}

/** Category colour (HUD + 3D glow) */
export const KIND_COLORS: Record<UpsellKind, string> = {
  extra: '#ff6a00',
  protection: '#2fd2ff',
  voucher: '#ffd23f',
};
