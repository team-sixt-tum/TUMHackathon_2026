import { euroCoinStore } from '../coins/euroCoinStore';
import { demoMode } from '../config/demoMode';
import { configureMcpAddOns, sixtMcpStore } from '../mcp/sixtMcpService';
import { VehicleConfig } from '../types/game';
import { McpBookingDraft } from '../types/mcp';
import { SEAT_CODES, UpsellItemDef, catalogFromDraft, fallbackCatalog, getDefaultProtectionTier } from './upsellCatalog';

/** One picked-up token of the upgrade run */
export interface LoadoutEntry {
  tokenId: number;
  key: string;
  at: number;
}

export type UpsellSyncState = 'local' | 'syncing' | 'synced' | 'error';

/** Everything one car has collected, and its live SIXT MCP booking draft */
export interface UpsellLoadout {
  vehicleId: string;
  entries: LoadoutEntry[];
  sync: UpsellSyncState;
  /** MCP total of the draft incl. the collected options ("158.28 EUR") */
  totalPrice: string | null;
  error: string | null;
  /** catalogue source: offer-specific MCP options or the saved Munich set */
  catalog: 'live' | 'fallback';
  /** true once GetAddOns / GetProtectionPackages enriched descriptions & features for this car */
  detailsLoaded: boolean;
  /** true while fetching live MCP item descriptions for this car */
  detailsLoading: boolean;
}

export interface ItemCarCompatibility {
  status: 'ok' | 'upgrade' | 'blocked';
  message: string;
}

export type CollectOutcome =
  | { ok: true; def: UpsellItemDef; replaced: UpsellItemDef[]; note: string | null }
  | { ok: false; def: UpsellItemDef; reason: string };

type Listener = (version: number) => void;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUNE', 'JULY', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const SYNC_DEBOUNCE_MS = 350;

interface VehicleRecord {
  loadout: UpsellLoadout;
  catalog: Map<string, UpsellItemDef>;
  /** a road protection package was pushed to the draft (so removing it must reset the draft) */
  pushedPackage: boolean;
  /** add-on codes the last sync put into the draft */
  roadCodes: Set<string>;
  /** add-ons explicitly selected in the booking dialog (combined with road pickups for 3D car visuals) */
  draftAddons: Record<string, number>;
  draftProtectionTier: number;
  /** the player picked a protection on the road (maybe a downgrade or none): the booking default must not lift it again */
  tierPinned: boolean;
  syncing: boolean;
  dirty: boolean;
  timer: number | null;
  preparing: Promise<void> | null;
  enriching: Promise<void> | null;
}

/**
 * Per-car upgrade loadouts with smart rules (one protection package, All Inclusive covers the
 * single protection items, child seats need free seats, one voucher, no snow chains in summer)
 * and live sync into the car's SIXT MCP booking draft via ConfigureAddOns.
 */
class UpsellStore {
  private readonly records = new Map<string, VehicleRecord>();
  private readonly listeners = new Set<Listener>();
  private version = 0;

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getVersion(): number {
    return this.version;
  }

  private emit(): void {
    this.version++;
    for (const l of this.listeners) l(this.version);
  }

  private record(vehicleId: string): VehicleRecord {
    let r = this.records.get(vehicleId);
    if (!r) {
      r = {
        loadout: {
          vehicleId,
          entries: [],
          sync: 'local',
          totalPrice: null,
          error: null,
          catalog: 'fallback',
          detailsLoaded: false,
          detailsLoading: false,
        },
        catalog: fallbackCatalog(),
        pushedPackage: false,
        roadCodes: new Set(),
        draftAddons: {},
        draftProtectionTier: 0,
        tierPinned: false,
        syncing: false,
        dirty: false,
        timer: null,
        preparing: null,
        enriching: null,
      };
      this.records.set(vehicleId, r);
    }
    return r;
  }

  private patch(r: VehicleRecord, p: Partial<UpsellLoadout>): void {
    r.loadout = { ...r.loadout, ...p };
  }

  public getLoadout(vehicleId: string): UpsellLoadout {
    return this.record(vehicleId).loadout;
  }

  public getCatalog(vehicleId: string): Map<string, UpsellItemDef> {
    return this.record(vehicleId).catalog;
  }

  public getDef(vehicleId: string, key: string): UpsellItemDef | undefined {
    return this.record(vehicleId).catalog.get(key);
  }

  /** Collected item definitions in pickup order */
  public getItems(vehicleId: string): Array<{ entry: LoadoutEntry; def: UpsellItemDef }> {
    const r = this.record(vehicleId);
    const out: Array<{ entry: LoadoutEntry; def: UpsellItemDef }> = [];
    for (const e of r.loadout.entries) {
      const def = r.catalog.get(e.key);
      if (def) out.push({ entry: e, def });
    }
    return out;
  }

  public getVoucherValue(_vehicleId?: string): number {
    return euroCoinStore.getDiscountEur();
  }

  /** Merged add-on quantities + protection tier (road pickups + Booking Modal selections) for live 3D car visuals */
  public getVisualLoadout(vehicleId: string): { addons: Record<string, number>; protectionTier: number } {
    const r = this.record(vehicleId);
    const addons: Record<string, number> = { ...r.draftAddons };
    const roadCounts: Record<string, number> = {};
    let protectionTier = r.draftProtectionTier;
    for (const e of r.loadout.entries) {
      const def = r.catalog.get(e.key);
      if (!def || def.kind === 'voucher') continue;
      if (def.tier) {
        protectionTier = Math.max(protectionTier, def.tier);
      } else {
        roadCounts[def.code] = (roadCounts[def.code] ?? 0) + 1;
      }
    }
    for (const [code, count] of Object.entries(roadCounts)) {
      addons[code] = Math.max(addons[code] ?? 0, count);
    }
    return { addons, protectionTier };
  }

  public isCollected(vehicleId: string, tokenId: number): boolean {
    return this.record(vehicleId).loadout.entries.some((e) => e.tokenId === tokenId);
  }

  /**
   * The car already has this or something better (e.g. Smart protection booked through a damage
   * repair: Basic and Smart are no longer offered on the run, All Inclusive still is).
   */
  public isCovered(vehicleId: string, key: string): boolean {
    const def = this.record(vehicleId).catalog.get(key);
    if (!def) return false;
    const items = this.getItems(vehicleId);
    const heldTier = Math.max(
      items.find((i) => i.def.tier)?.def.tier ?? 0,
      this.record(vehicleId).draftProtectionTier
    );
    if (def.tier) return heldTier >= def.tier;
    if (def.isProtectionAddon) return heldTier === 3;
    if (def.kind === 'voucher') return items.some((i) => i.def.kind === 'voucher' && (i.def.value ?? 0) >= (def.value ?? 0));
    return false;
  }

  /**
   * Entering a car: load its live MCP draft so the run shows exactly the options (and prices) of
   * this offer. Without an MCP offer the saved Munich catalogue stays in place.
   */
  public prepare(vehicleId: string): Promise<void> {
    const r = this.record(vehicleId);
    if (r.preparing) return r.preparing;
    const offer = sixtMcpStore.getState().offersByVehicleId[vehicleId];
    if (!offer) return Promise.resolve();
    r.preparing = sixtMcpStore
      .getOrCreateDraft(offer)
      .then((draft) => {
        const live = catalogFromDraft(draft);
        r.catalog = live;
        if (!r.tierPinned) r.draftProtectionTier = Math.max(r.draftProtectionTier, getDefaultProtectionTier(draft));
        // options this offer does not have are dropped
        const entries = r.loadout.entries.filter((e) => live.has(e.key));
        this.patch(r, {
          catalog: 'live',
          entries,
          totalPrice: draft.totalPrice,
          error: null,
          detailsLoaded: Boolean(draft.detailsLoaded),
        });
        this.emit();
        if (entries.length) this.scheduleSync(vehicleId, 0);
        // Fetch rich GetAddOns / GetProtectionPackages descriptions in background so [I] Info is instant
        if (!draft.detailsLoaded) void this.ensureDetails(vehicleId);
      })
      .catch((err) => {
        this.patch(r, { error: err instanceof Error ? err.message : String(err) });
        this.emit();
      })
      .finally(() => {
        r.preparing = null;
      });
    return r.preparing;
  }

  /**
   * Ensures live SIXT MCP descriptions, max quantities, and protection features are fetched
   * (via GetAddOns & GetProtectionPackages) for this specific car's offer.
   */
  public ensureDetails(vehicleId: string): Promise<void> {
    const r = this.record(vehicleId);
    if (r.loadout.detailsLoaded) return Promise.resolve();
    if (r.enriching) return r.enriching;
    const offer = sixtMcpStore.getState().offersByVehicleId[vehicleId];
    if (!offer) return Promise.resolve();

    this.patch(r, { detailsLoading: true });
    this.emit();
    r.enriching = sixtMcpStore
      .enrichDraftDetails(offer)
      .then((draft) => {
        const live = catalogFromDraft(draft);
        r.catalog = live;
        if (!r.tierPinned) r.draftProtectionTier = Math.max(r.draftProtectionTier, getDefaultProtectionTier(draft));
        const entries = r.loadout.entries.filter((e) => live.has(e.key));
        this.patch(r, {
          catalog: 'live',
          entries,
          totalPrice: draft.totalPrice,
          detailsLoaded: true,
          detailsLoading: false,
          error: null,
        });
        this.emit();
      })
      .catch(() => {
        this.patch(r, { detailsLoading: false });
        this.emit();
      })
      .finally(() => {
        r.enriching = null;
      });
    return r.enriching;
  }

  /** Evaluates the smart booking rules for this specific car without mutating the loadout (for [I] Info) */
  public checkCompatibility(vehicle: VehicleConfig, key: string): ItemCarCompatibility | null {
    const r = this.record(vehicle.id);
    const def = r.catalog.get(key);
    if (!def) return null;
    const items = this.getItems(vehicle.id);
    const heldPkg = items.find((i) => i.def.kind === 'protection' && i.def.tier);
    const heldTier = Math.max(heldPkg?.def.tier ?? 0, r.draftProtectionTier);

    if (def.tier) {
      if (heldTier >= def.tier) {
        return {
          status: 'blocked',
          message:
            heldTier === 3
              ? 'Your car already has All Inclusive Protection'
              : `Already covered by your ${heldPkg?.def.title ?? 'protection package'}`,
        };
      }
      if (heldPkg) {
        return {
          status: 'upgrade',
          message:
            def.tier === 3 && items.some((i) => i.def.isProtectionAddon)
              ? `Upgrades ${heldPkg.def.title} and includes all single protection items`
              : `Upgrades your current ${heldPkg.def.title}`,
        };
      }
      return { status: 'ok', message: `Available for your ${vehicle.displayName} — drive through to add` };
    }
    if (def.isProtectionAddon) {
      if (heldTier === 3) {
        return { status: 'blocked', message: 'Already included in your All Inclusive package' };
      }
      return { status: 'ok', message: `Adds standalone protection to your ${vehicle.displayName}` };
    }
    if (def.kind === 'voucher') {
      const held = items.find((i) => i.def.kind === 'voucher');
      if (held) {
        if ((held.def.value ?? 0) >= (def.value ?? 0)) {
          return { status: 'blocked', message: `You already hold a €${held.def.value} voucher` };
        }
        return { status: 'upgrade', message: `Upgrades your €${held.def.value} voucher to €${def.value}` };
      }
      return { status: 'ok', message: `Applies −€${def.value} to this ${vehicle.displayName} booking` };
    }

    const same = items.filter((i) => i.def.key === def.key).length;
    if (same >= def.maxQty) {
      return { status: 'blocked', message: `Maximum quantity (${def.maxQty}) already added` };
    }
    if (SEAT_CODES.has(def.code)) {
      const seats = items.filter((i) => SEAT_CODES.has(i.def.code)).length;
      const free = Math.max(0, (vehicle.specs.seats || 5) - 1);
      if (seats >= free) {
        return {
          status: 'blocked',
          message: `No free passenger seats left in your ${vehicle.specs.seats}-seat ${vehicle.displayName}`,
        };
      }
      return {
        status: 'ok',
        message: `Fits your ${vehicle.specs.seats}-seat ${vehicle.displayName} (${free - seats} passenger ${free - seats === 1 ? 'seat' : 'seats'} free)`,
      };
    }
    if (def.code === 'SC' && !demoMode.get()) {
      const month = new Date(`${sixtMcpStore.getState().pickupDate}T12:00:00`).getMonth();
      if (month >= 4 && month <= 8) {
        return { status: 'blocked', message: `Not needed in ${MONTHS[month]} for your trip dates` };
      }
    }
    if (def.code === 'SR' && (vehicle.bodyStyle === 'roadster' || /convertible|cabrio|mx-?5/i.test(vehicle.displayName))) {
      return { status: 'blocked', message: `Not compatible with your ${vehicle.displayName} (no roof rails)` };
    }
    return { status: 'ok', message: `Available for your ${vehicle.displayName} — drive through to add` };
  }

  /** Smart pickup: applies the booking rules, may replace weaker options */
  public collect(vehicle: VehicleConfig, tokenId: number, key: string): CollectOutcome | null {
    const r = this.record(vehicle.id);
    const def = r.catalog.get(key);
    if (!def) return null;
    if (r.loadout.entries.some((e) => e.tokenId === tokenId)) return null;
    const items = this.getItems(vehicle.id);
    const replaced: LoadoutEntry[] = [];
    let note: string | null = null;

    const heldPkg = items.find((i) => i.def.kind === 'protection' && i.def.tier);
    const heldTier = Math.max(heldPkg?.def.tier ?? 0, r.draftProtectionTier);

    if (def.tier) {
      if (heldTier >= def.tier) return { ok: false, def, reason: heldTier === 3 ? 'ALL INCLUSIVE ALREADY' : 'ALREADY COVERED' };
      if (heldPkg) {
        replaced.push(heldPkg.entry);
        note = 'UPGRADED';
      }
      if (def.tier === 3) {
        // All Inclusive covers the single protection add-ons
        for (const i of items) if (i.def.isProtectionAddon) replaced.push(i.entry);
        if (items.some((i) => i.def.isProtectionAddon)) note = 'COVERS ALL PROTECTION';
      }
    } else if (def.isProtectionAddon) {
      if (heldTier === 3) return { ok: false, def, reason: 'IN ALL INCLUSIVE' };
    } else if (def.kind === 'voucher') {
      const held = items.find((i) => i.def.kind === 'voucher');
      if (held) {
        if ((held.def.value ?? 0) >= (def.value ?? 0)) return { ok: false, def, reason: 'BETTER VOUCHER HELD' };
        replaced.push(held.entry);
        note = 'VOUCHER UPGRADED';
      }
    } else {
      const same = items.filter((i) => i.def.key === def.key).length;
      if (same >= def.maxQty) return { ok: false, def, reason: `MAX ${def.maxQty}` };
      if (SEAT_CODES.has(def.code)) {
        const seats = items.filter((i) => SEAT_CODES.has(i.def.code)).length;
        const free = Math.max(0, (vehicle.specs.seats || 5) - 1);
        if (seats >= free) return { ok: false, def, reason: 'NO FREE SEAT' };
      }
      // demo mode: the ski trip always gets its snow chains, whatever the dates
      if (def.code === 'SC' && !demoMode.get()) {
        const month = new Date(`${sixtMcpStore.getState().pickupDate}T12:00:00`).getMonth();
        if (month >= 4 && month <= 8) return { ok: false, def, reason: `NOT NEEDED IN ${MONTHS[month]}` };
      }
      if (def.code === 'SR' && (vehicle.bodyStyle === 'roadster' || /convertible|cabrio|mx-?5/i.test(vehicle.displayName))) {
        return { ok: false, def, reason: 'NO ROOF RAILS' };
      }
    }

    const drop = new Set(replaced);
    const entries = r.loadout.entries.filter((e) => !drop.has(e));
    entries.push({ tokenId, key, at: Date.now() });
    this.patch(r, { entries });
    this.emit();
    this.scheduleSync(vehicle.id);
    return {
      ok: true,
      def,
      replaced: replaced.map((e) => r.catalog.get(e.key)).filter((d): d is UpsellItemDef => !!d),
      note,
    };
  }

  /**
   * The insurance choice on the road: this package replaces whatever protection is held, also a
   * lower one; null removes the protection altogether.
   */
  public setProtection(vehicle: VehicleConfig, tokenId: number, key: string | null): CollectOutcome | null {
    const r = this.record(vehicle.id);
    const def = key ? r.catalog.get(key) : undefined;
    if (key && !def) return null;
    const items = this.getItems(vehicle.id);
    const drop = new Set<LoadoutEntry>();
    for (const i of items) {
      if (i.def.kind === 'protection' && i.def.tier) drop.add(i.entry);
      // All Inclusive covers the single protection add-ons
      if (def?.tier === 3 && i.def.isProtectionAddon) drop.add(i.entry);
    }
    const entries = r.loadout.entries.filter((e) => !drop.has(e));
    if (key) entries.push({ tokenId, key, at: Date.now() });
    r.draftProtectionTier = 0;
    r.tierPinned = true;
    this.patch(r, { entries });
    this.emit();
    this.scheduleSync(vehicle.id);
    return {
      ok: true,
      def: def ?? ({ key: 'none', title: 'No protection', kind: 'protection' } as unknown as UpsellItemDef),
      replaced: [...drop].map((e) => r.catalog.get(e.key)).filter((d): d is UpsellItemDef => !!d),
      note: null,
    };
  }

  /** Drops the most recent pickup (Q while driving) */
  public discardLast(vehicleId: string): UpsellItemDef | null {
    const r = this.record(vehicleId);
    const last = r.loadout.entries[r.loadout.entries.length - 1];
    return last ? this.discard(vehicleId, last.tokenId) : null;
  }

  /** Drops one pickup; its token returns to the road */
  public discard(vehicleId: string, tokenId: number): UpsellItemDef | null {
    const r = this.record(vehicleId);
    const e = r.loadout.entries.find((x) => x.tokenId === tokenId);
    if (!e) return null;
    this.patch(r, { entries: r.loadout.entries.filter((x) => x !== e) });
    this.emit();
    this.scheduleSync(vehicleId);
    return r.catalog.get(e.key) ?? null;
  }

  /**
   * The booking dialog changed the draft directly: road pickups that are no longer selected
   * leave the loadout (their tokens return to the road). Nothing is pushed back to MCP.
   */
  public reconcileWithDraft(vehicleId: string, draft: McpBookingDraft): void {
    const r = this.records.get(vehicleId);
    if (!r || !r.loadout.entries.length) return;
    const qty = new Map<string, number>();
    for (const a of draft.addons) qty.set(a.charge_code, a.is_selected ? Math.max(1, a.quantity ?? 1) : 0);
    const selectedPkg = draft.packages.find((p) => p.is_selected)?.id ?? null;
    const keep: LoadoutEntry[] = [];
    const counts = new Map<string, number>();
    // oldest first: when the dialog lowered a quantity, the most recent pickups are the ones that go
    const ordered = [...r.loadout.entries].sort((a, b) => a.at - b.at);
    for (const e of ordered) {
      const def = r.catalog.get(e.key);
      if (!def) continue;
      if (def.kind === 'voucher') {
        keep.push(e);
      } else if (def.tier) {
        if (selectedPkg === def.code) keep.push(e);
      } else {
        const n = counts.get(def.code) ?? 0;
        if (n < (qty.get(def.code) ?? 0)) {
          counts.set(def.code, n + 1);
          keep.push(e);
        }
      }
    }
    if (!keep.some((e) => r.catalog.get(e.key)?.tier)) r.pushedPackage = false;
    const nextDraftAddons: Record<string, number> = {};
    for (const [code, q] of qty.entries()) {
      if (q > 0) nextDraftAddons[code] = q;
    }
    r.draftAddons = nextDraftAddons;
    const selPkgObj = draft.packages.find((p) => p.is_selected);
    r.draftProtectionTier = Math.max(selPkgObj?.stars ?? 0, getDefaultProtectionTier(draft));
    r.tierPinned = false;
    r.catalog = catalogFromDraft(draft);
    this.patch(r, { entries: keep, totalPrice: draft.totalPrice, sync: 'synced', error: null });
    this.emit();
  }

  private scheduleSync(vehicleId: string, delay = SYNC_DEBOUNCE_MS): void {
    const r = this.record(vehicleId);
    if (r.timer !== null) window.clearTimeout(r.timer);
    r.timer = window.setTimeout(() => {
      r.timer = null;
      void this.sync(vehicleId);
    }, delay);
  }

  /** Pushes the loadout into the car's MCP booking draft (only what differs from the draft) */
  private async sync(vehicleId: string): Promise<void> {
    const r = this.record(vehicleId);
    if (r.syncing) {
      r.dirty = true;
      return;
    }
    const offer = sixtMcpStore.getState().offersByVehicleId[vehicleId];
    if (!offer) {
      this.patch(r, { sync: 'local' });
      this.emit();
      return;
    }
    r.syncing = true;
    r.dirty = false;
    this.patch(r, { sync: 'syncing', error: null });
    this.emit();
    try {
      const draft = await sixtMcpStore.getOrCreateDraft(offer);
      // the offer can change (new dates / station): ids and prices always come from this draft
      r.catalog = catalogFromDraft(draft);
      const items = this.getItems(vehicleId);

      const want = new Map<string, number>();
      for (const i of items) if (i.def.kind !== 'voucher' && !i.def.tier) want.set(i.def.code, (want.get(i.def.code) ?? 0) + 1);
      const productOptions: Array<{ charge_code: string; quantity: number }> = [];
      for (const a of draft.addons) {
        const has = a.is_selected ? Math.max(1, a.quantity ?? 1) : 0;
        const road = want.get(a.charge_code);
        // only codes the run handles; options chosen in the booking dialog stay untouched
        if (road !== undefined && road !== has) productOptions.push({ charge_code: a.charge_code, quantity: road });
        if (road === undefined && has > 0 && r.roadCodes.has(a.charge_code)) {
          productOptions.push({ charge_code: a.charge_code, quantity: 0 });
        }
      }

      const pkg = items.find((i) => i.def.tier)?.def ?? null;
      const selected = draft.packages.find((p) => p.is_selected)?.id ?? null;
      let packages: string[] | undefined;
      if (pkg && selected !== pkg.code) packages = [pkg.code];
      if (!pkg && r.pushedPackage) {
        const none = draft.packages.find((p) => p.price === 0) ?? null;
        if (none && selected !== none.id) packages = [none.id];
      }

      let next: McpBookingDraft = draft;
      if (productOptions.length || packages) {
        const res = await configureMcpAddOns(draft.bookingId, {
          packages,
          productOptions: productOptions.length ? productOptions : undefined,
          currency: draft.currency,
        });
        next = {
          ...draft,
          totalPrice: res.totalPrice || draft.totalPrice,
          mileagePlans: res.mileagePlans ?? draft.mileagePlans,
          packages:
            res.packages ??
            (packages ? draft.packages.map((p) => ({ ...p, is_selected: p.id === packages![0] })) : draft.packages),
          addons:
            res.addons ??
            draft.addons.map((a) => {
              const o = productOptions.find((x) => x.charge_code === a.charge_code);
              return o ? { ...a, is_selected: o.quantity > 0, quantity: o.quantity } : a;
            }),
        };
        sixtMcpStore.updateCachedDraft(next);
        next = sixtMcpStore.getCachedDraft(next.offerMatrixId, next.offerId) ?? next;
      }
      // prices can change with the configuration (e.g. per-day rates under a package)
      r.catalog = catalogFromDraft(next);
      if (!r.tierPinned) r.draftProtectionTier = Math.max(r.draftProtectionTier, getDefaultProtectionTier(next));
      r.pushedPackage = Boolean(pkg);
      r.roadCodes = new Set(want.keys());
      this.patch(r, { sync: 'synced', totalPrice: next.totalPrice, error: null, catalog: 'live' });
    } catch (err) {
      this.patch(r, { sync: 'error', error: err instanceof Error ? err.message : String(err) });
    } finally {
      r.syncing = false;
      this.emit();
      if (r.dirty) this.scheduleSync(vehicleId, 0);
    }
  }
}

export const upsellStore = new UpsellStore();
