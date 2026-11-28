import React, { useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { UpsellHud as UpsellHudState, VehicleConfig } from '../types/game';
import { KIND_COLORS, UpsellItemDef, shortPrice } from '../upsell/upsellCatalog';
import { UPSELL_ICONS } from '../upsell/upsellIcons';
import { upsellStore } from '../upsell/upsellStore';

/** Re-renders whenever any car's upgrade loadout changes */
export function useUpsellVersion(): number {
  return useSyncExternalStore(
    (cb) => upsellStore.subscribe(cb),
    () => upsellStore.getVersion()
  );
}

const UpsellChipIcon: React.FC<{ def: UpsellItemDef | undefined; size?: number }> = ({ def, size = 15 }) => {
  if (!def) return null;
  const Icon = UPSELL_ICONS[def.icon];
  return <Icon size={size} strokeWidth={2.2} />;
};

/** GTA-style pickup notifications (centre right) */
export const UpsellFeed: React.FC<{ state: UpsellHudState; vehicleId: string }> = ({ state, vehicleId }) => {
  if (!state.feed.length) return null;
  return (
    <div className="ux-feed">
      {state.feed.map((f) => {
        const def = upsellStore.getDef(vehicleId, f.icon);
        const color = f.tone === 'reject' ? '#ff3b4a' : f.tone === 'drop' ? 'rgba(255,255,255,0.55)' : KIND_COLORS[f.kind];
        return (
          <div key={f.id} className={`ux-feed-item ${f.tone}`} style={{ ['--ux-c' as string]: color }}>
            <span className="ux-feed-chip">
              <UpsellChipIcon def={def} size={18} />
            </span>
            <span className="ux-feed-text">
              <span className="ux-feed-title">
                {f.tone === 'add' ? '+ ' : f.tone === 'drop' ? '− ' : ''}
                {f.title}
              </span>
              <span className="ux-feed-detail">{f.detail}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
};

/** Collected upgrades of the car you drive: click one to drop it, Q drops the latest */
export const UpsellTray: React.FC<{ state: UpsellHudState; vehicle: VehicleConfig }> = ({ state, vehicle }) => {
  useUpsellVersion();
  const items = upsellStore.getItems(vehicle.id);
  const loadout = upsellStore.getLoadout(vehicle.id);
  const voucher = upsellStore.getVoucherValue(vehicle.id);
  const syncTone =
    loadout.sync === 'synced' ? 'ok' : loadout.sync === 'syncing' ? 'warn' : loadout.sync === 'error' ? 'bad' : 'dim';
  const syncTitle =
    loadout.sync === 'synced'
      ? 'Saved in your SIXT booking (MCP)'
      : loadout.sync === 'syncing'
        ? 'Updating SIXT booking…'
        : loadout.sync === 'error'
          ? `MCP: ${loadout.error ?? 'error'}`
          : 'Kept locally (no SIXT offer for this car)';

  return (
    <div className="ux-tray">
      <div className="ux-tray-head">
        <span className="ux-tray-label">UPGRADES</span>
        {state.onRun ? (
          <span className="ux-tray-progress">
            {state.total - state.remaining}/{state.total}
          </span>
        ) : state.remaining > 0 ? (
          <span className="ux-tray-progress route">● ROUTE</span>
        ) : null}
        <span className={`fx-dot ${syncTone}`} title={syncTitle} />
        {loadout.totalPrice && <span className="ux-tray-total">{loadout.totalPrice.replace(' EUR', ' €')}</span>}
      </div>
      {items.length > 0 ? (
        <div className="ux-tray-chips">
          {items.map(({ entry, def }) => (
            <button
              key={entry.tokenId}
              type="button"
              className="ux-chip"
              style={{ ['--ux-c' as string]: KIND_COLORS[def.kind] }}
              title={`${def.title} · ${shortPrice(def)} — click to drop`}
              onClick={(e) => {
                e.stopPropagation();
                upsellStore.discard(vehicle.id, entry.tokenId);
              }}
            >
              <UpsellChipIcon def={def} />
              <span className="ux-chip-x">
                <X size={9} strokeWidth={3} />
              </span>
            </button>
          ))}
          {voucher > 0 && <span className="ux-voucher">−{voucher} €</span>}
          <span className="ux-drop-hint">
            <kbd>Q</kbd>
          </span>
        </div>
      ) : (
        <div className="ux-tray-empty">Drive through the glowing tokens</div>
      )}
    </div>
  );
};
