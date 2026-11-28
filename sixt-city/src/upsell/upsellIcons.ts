import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Armchair,
  Baby,
  BadgeEuro,
  Fuel,
  Gauge,
  Globe,
  LifeBuoy,
  MountainSnow,
  Navigation,
  PawPrint,
  Plane,
  Shield,
  ShieldCheck,
  ShieldPlus,
  Snowflake,
  Sparkles,
  UserPlus,
  Zap,
  type LucideProps,
} from 'lucide-react';
import { UpsellIcon } from './upsellCatalog';

/** Transparent-background PNG icon for each upgrade class (served from public/icons/upgrades/) */
export const UPSELL_ICON_FILES: Record<UpsellIcon, string> = {
  childSeat: 'childSeat.png',
  babySeat: 'babySeat.png',
  booster: 'booster.png',
  gps: 'gps.png',
  driver: 'driver.png',
  snow: 'snow.png',
  ski: 'ski.png',
  border: 'border.png',
  pet: 'pet.png',
  roadside: 'roadside.png',
  interior: 'interior.png',
  shieldBasic: 'shieldBasic.png',
  shield: 'shield.png',
  shieldPlus: 'shieldPlus.png',
  voucher: 'voucher.png',
  fuel: 'fuel.png',
  priority: 'priority.png',
  terminal: 'terminal.png',
  mileage: 'mileage.png',
};

/** Fallback Lucide vector icons if an image fails to load */
export const UPSELL_ICONS: Record<UpsellIcon, ComponentType<LucideProps>> = {
  childSeat: Armchair,
  babySeat: Baby,
  booster: Armchair,
  gps: Navigation,
  driver: UserPlus,
  snow: Snowflake,
  ski: MountainSnow,
  border: Globe,
  pet: PawPrint,
  roadside: LifeBuoy,
  interior: Sparkles,
  shieldBasic: Shield,
  shield: ShieldCheck,
  shieldPlus: ShieldPlus,
  voucher: BadgeEuro,
  fuel: Fuel,
  priority: Zap,
  terminal: Plane,
  mileage: Gauge,
};

const CHARGE_CODE_TO_ICON: Record<string, UpsellIcon> = {
  CS: 'childSeat',
  BS: 'babySeat',
  BO: 'booster',
  NG: 'gps',
  AD: 'driver',
  SC: 'snow',
  SR: 'ski',
  UF: 'border',
  VB: 'pet',
  BC: 'roadside',
  BQ: 'interior',
  FF: 'fuel',
  M1: 'priority',
  C2: 'terminal',
};

function assetBase(): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/** Public URL for the transparent PNG icon of an upgrade class */
export function upsellIconImageUrl(icon: UpsellIcon): string {
  return `${assetBase()}icons/upgrades/${UPSELL_ICON_FILES[icon]}`;
}

/** Resolve the icon class for any SIXT MCP add-on charge_code (with title fallback) */
export function addonIconKey(chargeCode?: string, title?: string): UpsellIcon | null {
  const code = (chargeCode || '').toUpperCase().trim();
  if (code && CHARGE_CODE_TO_ICON[code]) return CHARGE_CODE_TO_ICON[code];
  const t = (title || '').toLowerCase();
  if (!t) return null;
  if (t.includes('baby') || t.includes('infant')) return 'babySeat';
  if (t.includes('booster')) return 'booster';
  if (t.includes('child') || t.includes('toddler')) return 'childSeat';
  if (t.includes('gps') || t.includes('carplay') || t.includes('nav')) return 'gps';
  if (t.includes('driver')) return 'driver';
  if (t.includes('snow') || t.includes('chain')) return 'snow';
  if (t.includes('ski')) return 'ski';
  if (t.includes('border') || t.includes('foreign')) return 'border';
  if (t.includes('pet') || t.includes('dog')) return 'pet';
  if (t.includes('roadside') || t.includes('mobility')) return 'roadside';
  if (t.includes('interior') || t.includes('spill')) return 'interior';
  if (t.includes('fuel') || t.includes('refuel')) return 'fuel';
  if (t.includes('priority') || t.includes('vip')) return 'priority';
  if (t.includes('terminal') || t.includes('airport') || t.includes('flight')) return 'terminal';
  return null;
}

export function addonImageUrl(chargeCode?: string, title?: string): string | null {
  const key = addonIconKey(chargeCode, title);
  return key ? upsellIconImageUrl(key) : null;
}

/** Resolve the transparent shield PNG for a protection package tier */
export function protectionImageUrl(stars?: number, name?: string): string | null {
  const n = (name || '').toLowerCase();
  if (stars === 0 || n.includes('no extra') || n.includes('no protection')) return null;
  if ((stars && stars >= 3) || n.includes('all inclusive') || n.includes('full')) {
    return upsellIconImageUrl('shieldPlus');
  }
  if (stars === 2 || n.includes('smart')) {
    return upsellIconImageUrl('shield');
  }
  if (stars === 1 || n.includes('basic') || n.includes('light')) {
    return upsellIconImageUrl('shieldBasic');
  }
  return upsellIconImageUrl('shield');
}

/** Resolve the transparent PNG for a mileage plan (infinity icon for unlimited km) */
export function mileageImageUrl(title?: string): string | null {
  if (!title) return null;
  return /unlimited|unbegrenzt/i.test(title) ? upsellIconImageUrl('mileage') : null;
}

/** Fallback white SVG data URL */
export function upsellIconUrl(icon: UpsellIcon, strokeWidth = 2): string {
  const svg = renderToStaticMarkup(
    createElement(UPSELL_ICONS[icon], { size: 96, color: '#ffffff', strokeWidth, absoluteStrokeWidth: false })
  );
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Loads the transparent PNG upgrade image for 3D canvas tokens (with Lucide SVG fallback) */
export function loadUpsellIcon(icon: UpsellIcon, strokeWidth = 2): Promise<HTMLImageElement> {
  const key = `${icon}:${strokeWidth}`;
  let p = imageCache.get(key);
  if (!p) {
    p = loadImage(upsellIconImageUrl(icon)).catch(() => loadImage(upsellIconUrl(icon, strokeWidth)));
    imageCache.set(key, p);
  }
  return p;
}
