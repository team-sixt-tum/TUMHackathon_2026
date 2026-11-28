import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Armchair,
  Baby,
  BadgeEuro,
  Briefcase,
  CalendarClock,
  CalendarRange,
  CarFront,
  Disc,
  Fuel,
  Gauge,
  Globe,
  HeartPulse,
  LifeBuoy,
  Link2,
  Lock,
  Mail,
  MountainSnow,
  Navigation,
  PawPrint,
  Plane,
  PlusCircle,
  Radio,
  Shield,
  ShieldCheck,
  ShieldPlus,
  Sliders,
  Snowflake,
  Sparkles,
  UserPlus,
  Zap,
  type LucideProps,
} from 'lucide-react';
import type { UpsellIcon } from './upsellCatalog';

/** Photorealistic studio product cutouts with transparent PNG backgrounds (public/icons/upgrades/) */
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
  tireWindshield: 'tireWindshield.png',
  comfort: 'comfort.png',
  winterTires: 'winterTires.png',
  towBar: 'towBar.png',
  allWheelDrive: 'allWheelDrive.png',
  cancel6m: 'cancel6m.png',
  cancelMonthly: 'cancelMonthly.png',
  evCharging: 'evCharging.png',
  receiptMail: 'receiptMail.png',
  tollPass: 'tollPass.png',
  diesel: 'diesel.png',
  prepaidFuel: 'prepaidFuel.png',
  theftProtection: 'theftProtection.png',
  personalAccident: 'personalAccident.png',
  personalBelongings: 'personalBelongings.png',
  extraDefault: 'extraDefault.png',
};

/** Fallback vector icons if an image ever fails to load */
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
  tireWindshield: Disc,
  comfort: Sliders,
  winterTires: Snowflake,
  towBar: Link2,
  allWheelDrive: CarFront,
  cancel6m: CalendarRange,
  cancelMonthly: CalendarClock,
  evCharging: Zap,
  receiptMail: Mail,
  tollPass: Radio,
  diesel: Fuel,
  prepaidFuel: Fuel,
  theftProtection: Lock,
  personalAccident: HeartPulse,
  personalBelongings: Briefcase,
  extraDefault: PlusCircle,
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
  TG: 'tireWindshield',
  CM: 'comfort',
  L: 'winterTires',
  TR: 'towBar',
  '4W': 'allWheelDrive',
  S4: 'cancel6m',
  S5: 'cancelMonthly',
  LG: 'evCharging',
  P1: 'receiptMail',
  T1: 'tollPass',
  DI: 'diesel',
  TF: 'prepaidFuel',
  D: 'theftProtection',
  I: 'personalAccident',
  IP: 'personalBelongings',
  LD: 'shieldBasic',
  V: 'shieldBasic',
  BE: 'shield',
  BF: 'shieldPlus',
  GF: 'shieldPlus',
};

function assetBase(): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/** Public URL for the photorealistic transparent PNG of an upgrade class */
export function upsellIconImageUrl(icon: UpsellIcon): string {
  return `${assetBase()}icons/upgrades/${UPSELL_ICON_FILES[icon]}`;
}

/** Resolve the icon key for any SIXT MCP add-on charge_code (with English/German title fallback) */
export function addonIconKey(chargeCode?: string, title?: string): UpsellIcon {
  const code = (chargeCode || '').toUpperCase().trim();
  if (code && CHARGE_CODE_TO_ICON[code]) return CHARGE_CODE_TO_ICON[code];
  const t = (title || '').toLowerCase();
  if (t) {
    if (t.includes('baby') || t.includes('infant')) return 'babySeat';
    if (t.includes('booster') || t.includes('sitzerhöhung')) return 'booster';
    if (t.includes('child') || t.includes('toddler') || t.includes('kindersitz')) return 'childSeat';
    if (t.includes('gps') || t.includes('carplay') || t.includes('nav')) return 'gps';
    if (t.includes('driver') || t.includes('zusatzfahrer')) return 'driver';
    if (t.includes('snow') || t.includes('chain') || t.includes('schneeketten')) return 'snow';
    if (t.includes('ski')) return 'ski';
    if (t.includes('border') || t.includes('foreign') || t.includes('auslandsfahrt')) return 'border';
    if (t.includes('pet') || t.includes('dog') || t.includes('haustier')) return 'pet';
    if (t.includes('roadside') || t.includes('mobility') || t.includes('pannenhilfe')) return 'roadside';
    if (t.includes('interior') || t.includes('spill') || t.includes('innenraum')) return 'interior';
    if (t.includes('windshield') || t.includes('windschutz') || t.includes('window') || t.includes('fenster')) {
      return 'tireWindshield';
    }
    if (t.includes('winter') && (t.includes('tire') || t.includes('tyre') || t.includes('bereifung') || t.includes('reifen'))) {
      return 'winterTires';
    }
    if (t.includes('comfort') || t.includes('komfort') || t.includes('parking') || t.includes('bluetooth')) {
      return 'comfort';
    }
    if (t.includes('trailer') || t.includes('tow') || t.includes('hitch') || t.includes('anhänger')) {
      return 'towBar';
    }
    if (t.includes('all-wheel') || t.includes('all wheel') || t.includes('allrad') || t.includes('4x4') || t.includes('awd')) {
      return 'allWheelDrive';
    }
    if ((t.includes('cancel') || t.includes('kündigung')) && t.includes('6')) return 'cancel6m';
    if (t.includes('cancel') || t.includes('kündigung')) return 'cancelMonthly';
    if (t.includes('charg') || t.includes('electra') || t.includes('lade-')) return 'evCharging';
    if (t.includes('invoice') || t.includes('receipt') || t.includes('rechnung') || t.includes('per post')) {
      return 'receiptMail';
    }
    if (t.includes('toll') || t.includes('maut') || t.includes('express lane')) return 'tollPass';
    if (t.includes('diesel')) return 'diesel';
    if (t.includes('prepaid fuel') || t.includes('tankfüllung') || t.includes('full tank')) return 'prepaidFuel';
    if (t.includes('fuel') || t.includes('refuel') || t.includes('tankservice')) return 'fuel';
    if (t.includes('priority') || t.includes('vip')) return 'priority';
    if (t.includes('terminal') || t.includes('airport') || t.includes('flight')) return 'terminal';
    if (t.includes('medical') || t.includes('accident') || t.includes('medizin')) return 'personalAccident';
    if (t.includes('belonging') || t.includes('luggage') || t.includes('gegenstände')) return 'personalBelongings';
    if (t.includes('theft') || t.includes('diebstahl')) return 'theftProtection';
    if (/0[.,]00\s*€|€\s*0[.,]00/.test(t)) return 'shieldPlus';
    if (t.includes('financial responsibility') || t.includes('deductible') || t.includes('excess')) return 'shield';
    if (t.includes('collision') || t.includes('unfallschäden') || t.includes('scratch')) return 'shieldBasic';
  }
  return 'extraDefault';
}

export function addonImageUrl(chargeCode?: string, title?: string): string {
  return upsellIconImageUrl(addonIconKey(chargeCode, title));
}

/** Resolve the photorealistic metallic shield PNG for a protection tier */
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

/** Resolve the transparent PNG for a mileage plan */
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

/** Loads the photorealistic transparent PNG for 3D road tokens (with Lucide SVG fallback) */
export function loadUpsellIcon(icon: UpsellIcon, strokeWidth = 2): Promise<HTMLImageElement> {
  const key = `${icon}:${strokeWidth}`;
  let p = imageCache.get(key);
  if (!p) {
    p = loadImage(upsellIconImageUrl(icon)).catch(() => loadImage(upsellIconUrl(icon, strokeWidth)));
    imageCache.set(key, p);
  }
  return p;
}
