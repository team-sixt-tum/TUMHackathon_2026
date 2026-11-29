/** Total 1-Euro coins hidden across each map (1 obvious near parking lot + 24 across the city) */
export const EURO_COIN_TOTAL = 25;

/** Maximum booking discount earned from collecting 1-Euro coins (1 € per coin, capped at 5 €) */
export const EURO_COIN_MAX_DISCOUNT_EUR = 5;

export interface CoinPickupEvent {
  seq: number;
  coinId: number;
  coinNumber: number;
  totalCoins: number;
  discountEur: number;
  maxDiscountEur: number;
  /** true for coins 1..5 that increase the booking discount */
  addedDiscount: boolean;
  /** true on the exact coin that unlocks the full 5 € discount cap */
  reachedCap: boolean;
  at: number;
}

export interface EuroCoinSnapshot {
  collectedCount: number;
  totalCoins: number;
  discountEur: number;
  maxDiscountEur: number;
  lastPickup: CoinPickupEvent | null;
}

type Listener = (version: number) => void;

/**
 * Session-wide wallet for hidden 1-Euro coins collected by driving around the map.
 * Each coin awards €1 off any car booking, up to €5 max discount.
 */
class EuroCoinStore {
  private readonly collected = new Set<number>();
  private readonly listeners = new Set<Listener>();
  private totalCoins = EURO_COIN_TOTAL;
  private version = 0;
  private pickupSeq = 0;
  private lastPickup: CoinPickupEvent | null = null;
  private snapshot: EuroCoinSnapshot = this.buildSnapshot();

  private buildSnapshot(): EuroCoinSnapshot {
    const collectedCount = this.collected.size;
    return {
      collectedCount,
      totalCoins: this.totalCoins,
      discountEur: Math.min(EURO_COIN_MAX_DISCOUNT_EUR, collectedCount),
      maxDiscountEur: EURO_COIN_MAX_DISCOUNT_EUR,
      lastPickup: this.lastPickup,
    };
  }

  private emit(): void {
    this.version++;
    this.snapshot = this.buildSnapshot();
    for (const l of this.listeners) l(this.version);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getVersion(): number {
    return this.version;
  }

  public getSnapshot(): EuroCoinSnapshot {
    return this.snapshot;
  }

  public getCollectedCount(): number {
    return this.collected.size;
  }

  public getTotalCount(): number {
    return this.totalCoins;
  }

  public getDiscountEur(): number {
    return Math.min(EURO_COIN_MAX_DISCOUNT_EUR, this.collected.size);
  }

  public isCollected(coinId: number): boolean {
    return this.collected.has(coinId);
  }

  public setTotalCount(total: number): void {
    const clamped = Math.max(0, Math.round(total));
    if (clamped === this.totalCoins) return;
    this.totalCoins = clamped;
    this.emit();
  }

  public collect(coinId: number): CoinPickupEvent | null {
    if (this.collected.has(coinId)) return null;
    const prevDiscount = this.getDiscountEur();
    this.collected.add(coinId);
    const collectedCount = this.collected.size;
    const discountEur = Math.min(EURO_COIN_MAX_DISCOUNT_EUR, collectedCount);
    const ev: CoinPickupEvent = {
      seq: ++this.pickupSeq,
      coinId,
      coinNumber: collectedCount,
      totalCoins: this.totalCoins,
      discountEur,
      maxDiscountEur: EURO_COIN_MAX_DISCOUNT_EUR,
      addedDiscount: discountEur > prevDiscount,
      reachedCap: prevDiscount < EURO_COIN_MAX_DISCOUNT_EUR && discountEur >= EURO_COIN_MAX_DISCOUNT_EUR,
      at: Date.now(),
    };
    this.lastPickup = ev;
    this.emit();
    return ev;
  }

  public reset(totalCoins = EURO_COIN_TOTAL): void {
    this.collected.clear();
    this.totalCoins = totalCoins;
    this.lastPickup = null;
    this.emit();
  }
}

export const euroCoinStore = new EuroCoinStore();
