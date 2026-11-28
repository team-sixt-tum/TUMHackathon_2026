import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Armchair,
  Baby,
  BadgeEuro,
  Fuel,
  Globe,
  LifeBuoy,
  MountainSnow,
  Navigation,
  PawPrint,
  ShieldCheck,
  ShieldPlus,
  Snowflake,
  Sparkles,
  UserPlus,
  Zap,
  type LucideProps,
} from 'lucide-react';
import { UpsellIcon } from './upsellCatalog';

/** One lucide pictogram per upgrade: the HUD and the 3D tokens use the same artwork */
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
  shield: ShieldCheck,
  shieldPlus: ShieldPlus,
  voucher: BadgeEuro,
  fuel: Fuel,
  priority: Zap,
};

/** The icon as a white SVG data URL (for drawing onto canvases) */
export function upsellIconUrl(icon: UpsellIcon, strokeWidth = 2): string {
  const svg = renderToStaticMarkup(
    createElement(UPSELL_ICONS[icon], { size: 96, color: '#ffffff', strokeWidth, absoluteStrokeWidth: false })
  );
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadUpsellIcon(icon: UpsellIcon, strokeWidth = 2): Promise<HTMLImageElement> {
  const key = `${icon}:${strokeWidth}`;
  let p = imageCache.get(key);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = upsellIconUrl(icon, strokeWidth);
    });
    imageCache.set(key, p);
  }
  return p;
}
