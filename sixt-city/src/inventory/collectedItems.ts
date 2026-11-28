export type WorldItemCategory = 'FAMILY' | 'CREW' | 'TECH' | 'ALPINE' | 'VIP';

export type WorldItemIconKey =
  | 'baby'
  | 'users'
  | 'navigation'
  | 'globe'
  | 'snowflake'
  | 'fuel'
  | 'crown'
  | 'paw'
  | 'sparkles';

/**
 * Canonical catalog entry bridging an in-game collectible item with a real SIXT MCP add-on.
 * When physical world pickups are implemented in the future, picking up an item simply calls
 * `collectedItemsStore.addItem(chargeCode, { foundAt })` using the real SIXT MCP `charge_code`.
 */
export interface WorldItemDefinition {
  /** Real SIXT Customer MCP `charge_code` (matches GetAddOns / ConfigureAddOns) */
  chargeCode: string;
  /** Punchy in-game display name */
  gameName: string;
  /** Official SIXT MCP title fallback */
  mcpTitleFallback: string;
  category: WorldItemCategory;
  /** Short tactical pill label */
  badge: string;
  /** Default Munich pickup location shown on the loadout card */
  defaultFoundAt: string;
  /** Short in-game flavor line */
  flavor: string;
  iconKey: WorldItemIconKey;
  fallbackPriceLabel: string;
  maxQuantity: number;
}

export interface CollectedWorldItem {
  chargeCode: string;
  quantity: number;
  /** Where the player picked this item up in the city */
  foundAt: string;
  /** True when the item came from a world pickup (vs added at the SIXT counter) */
  pickedUpInWorld: boolean;
  /** Whether the player wants this collected item included in the current booking */
  equipped: boolean;
  collectedAt: number;
}

/**
 * Real SIXT MCP add-on catalog mapped to SIXT City in-game gear.
 * Charge codes are verified directly against Sixt Customer MCP GetAddOns responses.
 */
export const WORLD_ITEM_CATALOG: Record<string, WorldItemDefinition> = {
  CS: {
    chargeCode: 'CS',
    gameName: 'Kindersitz · Child Seat',
    mcpTitleFallback: 'Child seat',
    category: 'FAMILY',
    badge: 'TRUNK LOOT',
    defaultFoundAt: 'Viktualienmarkt',
    flavor: 'ISOFIX child seat (15 mo – 12 yrs) strapped in the back.',
    iconKey: 'baby',
    fallbackPriceLabel: '16.99 EUR / day',
    maxQuantity: 3,
  },
  AD: {
    chargeCode: 'AD',
    gameName: 'Co-Pilot Pass · Additional Driver',
    mcpTitleFallback: 'Additional driver',
    category: 'CREW',
    badge: 'CREW PASS',
    defaultFoundAt: 'Odeonsplatz',
    flavor: 'Licensed second driver cleared to take the wheel anytime.',
    iconKey: 'users',
    fallbackPriceLabel: '13.84 EUR / day',
    maxQuantity: 2,
  },
  NG: {
    chargeCode: 'NG',
    gameName: 'SIXT Nav Core · GPS & CarPlay',
    mcpTitleFallback: 'GPS and Android Auto / Apple CarPlay',
    category: 'TECH',
    badge: 'TECH GEAR',
    defaultFoundAt: 'Karlsplatz (Stachus)',
    flavor: 'Guaranteed built-in sat-nav + wireless Apple CarPlay & Android Auto.',
    iconKey: 'navigation',
    fallbackPriceLabel: '13.84 EUR / day',
    maxQuantity: 1,
  },
  UF: {
    chargeCode: 'UF',
    gameName: 'Alps Border Pass · Cross-Border',
    mcpTitleFallback: 'Cross-border driving',
    category: 'ALPINE',
    badge: 'BORDER PASS',
    defaultFoundAt: 'Siegestor',
    flavor: 'Authorized for Austria, Italy, Switzerland & France with full cover.',
    iconKey: 'globe',
    fallbackPriceLabel: '28.27 EUR / one-time',
    maxQuantity: 1,
  },
  SR: {
    chargeCode: 'SR',
    gameName: 'Alpine Roof Rig · Ski Rack',
    mcpTitleFallback: 'Ski rack',
    category: 'ALPINE',
    badge: 'ALPINE GEAR',
    defaultFoundAt: 'Englischer Garten',
    flavor: 'Roof-mounted ski & snowboard carrier ready for the Zugspitze run.',
    iconKey: 'snowflake',
    fallbackPriceLabel: '22.66 EUR / day',
    maxQuantity: 3,
  },
  SC: {
    chargeCode: 'SC',
    gameName: 'Grip Kit · Snow Chains',
    mcpTitleFallback: 'Snow chains',
    category: 'ALPINE',
    badge: 'WINTER KIT',
    defaultFoundAt: 'Isartor',
    flavor: 'Heavy-duty winter traction chains for icy Alpine passes.',
    iconKey: 'snowflake',
    fallbackPriceLabel: '10.65 EUR / day',
    maxQuantity: 1,
  },
  BS: {
    chargeCode: 'BS',
    gameName: 'Infant Pod · Baby Seat',
    mcpTitleFallback: 'Baby seat',
    category: 'FAMILY',
    badge: 'FAMILY GEAR',
    defaultFoundAt: 'Hofgarten',
    flavor: 'Rear-facing infant carrier for toddlers up to 4 years old.',
    iconKey: 'baby',
    fallbackPriceLabel: '7.50 EUR / day',
    maxQuantity: 3,
  },
  BO: {
    chargeCode: 'BO',
    gameName: 'Junior Boost · Booster Seat',
    mcpTitleFallback: 'Booster seat',
    category: 'FAMILY',
    badge: 'FAMILY GEAR',
    defaultFoundAt: 'Marienplatz',
    flavor: 'Belt-positioning booster cushion for kids 8–12 years old.',
    iconKey: 'baby',
    fallbackPriceLabel: '15.73 EUR / day',
    maxQuantity: 3,
  },
  FF: {
    chargeCode: 'FF',
    gameName: 'Express Tank · Refueling Service',
    mcpTitleFallback: 'Refueling service',
    category: 'VIP',
    badge: 'VIP PERK',
    defaultFoundAt: 'Ludwigstraße',
    flavor: 'Drop the keys with any fuel level — SIXT pit crew handles the refill.',
    iconKey: 'fuel',
    fallbackPriceLabel: '35.24 EUR / one-time',
    maxQuantity: 1,
  },
  M1: {
    chargeCode: 'M1',
    gameName: 'Diamond Lane · Priority Service',
    mcpTitleFallback: 'Priority Service',
    category: 'VIP',
    badge: 'VIP ACCESS',
    defaultFoundAt: 'SIXT Flagship',
    flavor: 'Skip every line with priority counter & dedicated VIP bay.',
    iconKey: 'crown',
    fallbackPriceLabel: '44.04 EUR / one-time',
    maxQuantity: 1,
  },
  VB: {
    chargeCode: 'VB',
    gameName: 'K9 Co-Pilot · Pet Travel Pass',
    mcpTitleFallback: 'Pet Travel Pass',
    category: 'FAMILY',
    badge: 'PET PASS',
    defaultFoundAt: 'Englischer Garten',
    flavor: 'Bring your furry co-pilot along for the Munich road trip.',
    iconKey: 'paw',
    fallbackPriceLabel: '18.87 EUR / one-time',
    maxQuantity: 1,
  },
};

export function getWorldItemDefinition(chargeCode: string, fallbackName?: string): WorldItemDefinition {
  const known = WORLD_ITEM_CATALOG[chargeCode];
  if (known) return known;
  return {
    chargeCode,
    gameName: fallbackName || chargeCode,
    mcpTitleFallback: fallbackName || chargeCode,
    category: 'VIP',
    badge: 'SIXT EXTRA',
    defaultFoundAt: 'SIXT Counter',
    flavor: 'Official SIXT rental equipment linked via live MCP.',
    iconKey: 'sparkles',
    fallbackPriceLabel: 'Included',
    maxQuantity: 1,
  };
}

/**
 * Default assumed items picked up during exploration in Munich.
 * Physical world pickups will later populate this exact store dynamically via `addItem()`.
 */
function createDefaultAssumedItems(): CollectedWorldItem[] {
  const now = Date.now();
  return [
    {
      chargeCode: 'CS',
      quantity: 1,
      foundAt: 'Viktualienmarkt',
      pickedUpInWorld: true,
      equipped: true,
      collectedAt: now - 180_000,
    },
    {
      chargeCode: 'AD',
      quantity: 1,
      foundAt: 'Odeonsplatz',
      pickedUpInWorld: true,
      equipped: true,
      collectedAt: now - 110_000,
    },
    {
      chargeCode: 'NG',
      quantity: 1,
      foundAt: 'Karlsplatz (Stachus)',
      pickedUpInWorld: true,
      equipped: true,
      collectedAt: now - 45_000,
    },
  ];
}

type InventoryListener = (items: CollectedWorldItem[]) => void;

class CollectedItemsStore {
  private items: CollectedWorldItem[] = createDefaultAssumedItems();
  private listeners = new Set<InventoryListener>();

  public getItems(): CollectedWorldItem[] {
    return this.items;
  }

  public getEquippedItems(): CollectedWorldItem[] {
    return this.items.filter((i) => i.equipped && i.quantity > 0);
  }

  public subscribe(listener: InventoryListener): () => void {
    this.listeners.add(listener);
    listener(this.items);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = [...this.items];
    this.items = snapshot;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  /** Future hook: called when the player physically picks up an item in Munich */
  public addItem(
    chargeCode: string,
    opts?: { foundAt?: string; pickedUpInWorld?: boolean; quantity?: number }
  ): void {
    const def = getWorldItemDefinition(chargeCode);
    const addQty = Math.max(1, opts?.quantity ?? 1);
    const existing = this.items.find((i) => i.chargeCode === chargeCode);
    if (existing) {
      existing.quantity = Math.min(def.maxQuantity, existing.quantity + addQty);
      existing.equipped = true;
      if (opts?.foundAt) existing.foundAt = opts.foundAt;
    } else {
      this.items.push({
        chargeCode,
        quantity: Math.min(def.maxQuantity, addQty),
        foundAt: opts?.foundAt ?? def.defaultFoundAt,
        pickedUpInWorld: opts?.pickedUpInWorld ?? true,
        equipped: true,
        collectedAt: Date.now(),
      });
    }
    this.emit();
  }

  public setEquipped(chargeCode: string, equipped: boolean): void {
    const existing = this.items.find((i) => i.chargeCode === chargeCode);
    if (!existing) return;
    existing.equipped = equipped;
    if (equipped && existing.quantity < 1) existing.quantity = 1;
    this.emit();
  }

  public setQuantity(chargeCode: string, quantity: number): void {
    const def = getWorldItemDefinition(chargeCode);
    const clamped = Math.max(0, Math.min(def.maxQuantity, Math.round(quantity)));
    const existing = this.items.find((i) => i.chargeCode === chargeCode);
    if (!existing) {
      if (clamped > 0) {
        this.items.push({
          chargeCode,
          quantity: clamped,
          foundAt: 'SIXT Counter',
          pickedUpInWorld: false,
          equipped: true,
          collectedAt: Date.now(),
        });
        this.emit();
      }
      return;
    }
    if (clamped === 0) {
      existing.equipped = false;
      existing.quantity = 1;
    } else {
      existing.quantity = clamped;
      existing.equipped = true;
    }
    this.emit();
  }

  /**
   * Real road pickups (SIXT upgrade run) become the world-collected trunk items.
   * `counts` is everything currently held from the road, `changed` the codes whose road count
   * just changed (only those overwrite a quantity the player tuned in the booking dialog).
   */
  public applyRoadPickups(
    counts: Map<string, number>,
    changed: Map<string, number>,
    foundAt: string
  ): void {
    const next: CollectedWorldItem[] = [];
    for (const item of this.items) {
      if (!item.pickedUpInWorld) {
        next.push(item);
        continue;
      }
      // world items that are no longer held on the road leave the trunk (token is back on the road)
      if (!counts.has(item.chargeCode)) continue;
      const n = changed.get(item.chargeCode);
      next.push(n !== undefined ? { ...item, quantity: n, equipped: true, foundAt } : item);
    }
    for (const [chargeCode, quantity] of counts) {
      const existing = next.find((i) => i.chargeCode === chargeCode);
      if (existing) {
        if (!existing.pickedUpInWorld) {
          existing.pickedUpInWorld = true;
          existing.equipped = true;
          existing.quantity = Math.max(existing.quantity, quantity);
          existing.foundAt = foundAt;
        }
        continue;
      }
      next.push({
        chargeCode,
        quantity,
        foundAt,
        pickedUpInWorld: true,
        equipped: true,
        collectedAt: Date.now(),
      });
    }
    this.items = next;
    this.emit();
  }

  public resetToDefaultAssumedItems(): void {
    this.items = createDefaultAssumedItems();
    this.emit();
  }
}

export const collectedItemsStore = new CollectedItemsStore();
