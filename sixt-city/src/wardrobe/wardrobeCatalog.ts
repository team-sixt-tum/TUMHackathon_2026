/**
 * Merch sold in the SIXT x hackaTUM store. Every slot has a "nothing" entry (id 'none') except
 * the socks, which the character always wears.
 */
export type WardrobeSlot = 'cap' | 'hoodie' | 'shades' | 'chain' | 'socks';
export type MerchBrand = 'SIXT' | 'hackaTUM';

export const SIXT_ORANGE = '#ff5f00';
export const HACKATUM_BLUE = '#8fd0f5';
export const HACKATUM_NAVY = '#12305c';

export interface MerchItem {
  id: string;
  slot: WardrobeSlot;
  name: string;
  brand: MerchBrand | null;
  /** main fabric / frame / metal colour */
  color: string;
  /** stripes, print, lens tint */
  accent: string;
  /** print on the item ('SIXT', 'hackaTUM') */
  print?: string;
  /** chain only: carries a pendant */
  pendant?: boolean;
}

export type Outfit = Record<WardrobeSlot, string>;

export const WARDROBE_SLOTS: Array<{ slot: WardrobeSlot; label: string }> = [
  { slot: 'cap', label: 'Cap' },
  { slot: 'hoodie', label: 'Hoodie' },
  { slot: 'shades', label: 'Shades' },
  { slot: 'chain', label: 'Chain' },
  { slot: 'socks', label: 'Socks' },
];

const none = (slot: WardrobeSlot): MerchItem => ({
  id: 'none',
  slot,
  name: 'None',
  brand: null,
  color: 'transparent',
  accent: 'transparent',
});

export const MERCH_CATALOG: Record<WardrobeSlot, MerchItem[]> = {
  cap: [
    none('cap'),
    { id: 'cap-hackatum-blue', slot: 'cap', name: 'Sky Cap', brand: 'hackaTUM', color: HACKATUM_BLUE, accent: HACKATUM_NAVY, print: 'hackaTUM' },
    { id: 'cap-sixt-orange', slot: 'cap', name: 'Orange Cap', brand: 'SIXT', color: SIXT_ORANGE, accent: '#0b0b0b', print: 'SIXT' },
    { id: 'cap-sixt-black', slot: 'cap', name: 'Black Cap', brand: 'SIXT', color: '#15161a', accent: SIXT_ORANGE, print: 'SIXT' },
    { id: 'cap-hackatum-navy', slot: 'cap', name: 'Navy Cap', brand: 'hackaTUM', color: HACKATUM_NAVY, accent: HACKATUM_BLUE, print: 'hackaTUM' },
  ],
  hoodie: [
    none('hoodie'),
    { id: 'hoodie-hackatum-blue', slot: 'hoodie', name: 'Sky Hoodie', brand: 'hackaTUM', color: HACKATUM_BLUE, accent: HACKATUM_NAVY, print: 'hackaTUM' },
    { id: 'hoodie-sixt-orange', slot: 'hoodie', name: 'Orange Hoodie', brand: 'SIXT', color: SIXT_ORANGE, accent: '#0b0b0b', print: 'SIXT' },
    { id: 'hoodie-sixt-black', slot: 'hoodie', name: 'Black Hoodie', brand: 'SIXT', color: '#1b1c21', accent: SIXT_ORANGE, print: 'SIXT' },
    { id: 'hoodie-hackatum-navy', slot: 'hoodie', name: 'Navy Hoodie', brand: 'hackaTUM', color: HACKATUM_NAVY, accent: HACKATUM_BLUE, print: 'hackaTUM' },
  ],
  shades: [
    none('shades'),
    { id: 'shades-black', slot: 'shades', name: 'Classic Black', brand: 'SIXT', color: '#0c0d10', accent: '#16181d' },
    { id: 'shades-orange', slot: 'shades', name: 'Orange Mirror', brand: 'SIXT', color: '#0c0d10', accent: SIXT_ORANGE },
    { id: 'shades-blue', slot: 'shades', name: 'Sky Mirror', brand: 'hackaTUM', color: '#f3f4f6', accent: '#4fb4f0' },
    { id: 'shades-gold', slot: 'shades', name: 'Gold Aviator', brand: null, color: '#d6a531', accent: '#4a3a1c' },
  ],
  chain: [
    none('chain'),
    { id: 'chain-gold', slot: 'chain', name: 'Gold Chain', brand: null, color: '#e0b040', accent: '#e0b040' },
    { id: 'chain-gold-sixt', slot: 'chain', name: 'Gold Chain + Pendant', brand: 'SIXT', color: '#e0b040', accent: SIXT_ORANGE, pendant: true },
    { id: 'chain-silver', slot: 'chain', name: 'Silver Chain', brand: null, color: '#d9dde3', accent: '#d9dde3' },
  ],
  socks: [
    { id: 'socks-sixt-white', slot: 'socks', name: 'Classic White', brand: 'SIXT', color: '#f6f6f3', accent: SIXT_ORANGE, print: 'SIXT' },
    { id: 'socks-sixt-orange', slot: 'socks', name: 'Orange', brand: 'SIXT', color: SIXT_ORANGE, accent: '#ffffff', print: 'SIXT' },
    { id: 'socks-sixt-black', slot: 'socks', name: 'Black', brand: 'SIXT', color: '#1a1b1f', accent: SIXT_ORANGE, print: 'SIXT' },
    { id: 'socks-hackatum-blue', slot: 'socks', name: 'Sky Blue', brand: 'hackaTUM', color: HACKATUM_BLUE, accent: '#ffffff', print: 'hackaTUM' },
    { id: 'socks-hackatum-navy', slot: 'socks', name: 'Navy', brand: 'hackaTUM', color: HACKATUM_NAVY, accent: HACKATUM_BLUE, print: 'hackaTUM' },
    { id: 'socks-pink', slot: 'socks', name: 'Hot Pink', brand: 'SIXT', color: '#ff5fa8', accent: '#ffffff', print: 'SIXT' },
    { id: 'socks-mint', slot: 'socks', name: 'Mint', brand: 'hackaTUM', color: '#8fe3c4', accent: HACKATUM_NAVY, print: 'hackaTUM' },
  ],
};

export const DEFAULT_OUTFIT: Outfit = {
  cap: 'none',
  hoodie: 'none',
  shades: 'none',
  chain: 'none',
  socks: 'socks-sixt-white',
};

export function findMerch(slot: WardrobeSlot, id: string): MerchItem {
  const list = MERCH_CATALOG[slot];
  return list.find((item) => item.id === id) ?? list[0];
}
