import { upsellStore } from '../upsell/upsellStore';
import { collectedItemsStore } from './collectedItems';

/**
 * Bridges the SIXT upgrade run (physical tokens collected on the road, per car) into the
 * trunk inventory that the HUD drawer and the booking deal flow render.
 *
 * Once a map has an upgrade run, the "assumed" placeholder items are replaced by what the
 * player really picked up with the car they drive / book.
 */
let live = false;
let vehicleId: string | null = null;
let foundAt = 'Upgrade Run';
let lastCounts = new Map<string, number>();
let unsubscribe: (() => void) | null = null;

function mirror(): void {
  if (!live) return;
  const counts = new Map<string, number>();
  if (vehicleId) {
    for (const { def } of upsellStore.getItems(vehicleId)) {
      // vouchers and protection (packages + single protection add-ons) are not trunk gear:
      // they reach the booking through the MCP draft's packages / protection step
      if (def.kind !== 'extra') continue;
      counts.set(def.code, (counts.get(def.code) ?? 0) + 1);
    }
  }
  let same = counts.size === lastCounts.size;
  if (same) for (const [code, n] of counts) if (lastCounts.get(code) !== n) same = false;
  if (same) return;
  const changed = new Map<string, number>();
  for (const [code, n] of counts) if (lastCounts.get(code) !== n) changed.set(code, n);
  lastCounts = counts;
  collectedItemsStore.applyRoadPickups(counts, changed, foundAt);
}

/** Called by the engine when the active map has an upgrade run */
export function enableRoadPickups(runName?: string): void {
  if (runName) foundAt = runName;
  live = true;
  lastCounts = new Map([['__init__', -1]]);
  unsubscribe ??= upsellStore.subscribe(() => mirror());
  mirror();
}

/** Maps without an upgrade run fall back to the assumed demo items */
export function disableRoadPickups(): void {
  if (!live) return;
  live = false;
  vehicleId = null;
  lastCounts = new Map();
  collectedItemsStore.resetToDefaultAssumedItems();
}

/** The car whose road pickups fill the trunk (the one you drive, or the one being booked) */
export function setInventoryVehicle(id: string | null): void {
  if (!id || id === vehicleId) return;
  vehicleId = id;
  lastCounts = new Map([['__init__', -1]]);
  mirror();
}
