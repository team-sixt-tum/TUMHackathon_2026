import React, { useSyncExternalStore } from 'react';
import { Check, X } from 'lucide-react';
import { UpsellHud as UpsellHudState, VehicleConfig } from '../types/game';
import { KIND_COLORS, UpsellItemDef, shortPrice } from '../upsell/upsellCatalog';
import { upsellIconImageUrl } from '../upsell/upsellIcons';
import { upsellStore } from '../upsell/upsellStore';

/** Re-renders whenever any car's upgrade loadout changes */
export function useUpsellVersion(): number {
  return useSyncExternalStore(
    (cb) => upsellStore.subscribe(cb),
    () => upsellStore.getVersion()
  );
}

const UpsellChipIcon: React.FC<{ def: UpsellItemDef | undefined; size?: number }> = ({ def, size = 20 }) => {
  if (!def) return null;
  return (
    <img
      src={upsellIconImageUrl(def.icon)}
      alt={def.title}
      className="ux-chip-img"
      style={{ width: size, height: size }}
      draggable={false}
    />
  );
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
              <UpsellChipIcon def={def} size={30} />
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

const euro = (v: number) => `€${Math.round(v).toLocaleString('de-DE')}`;

/** Damage on the car: nudge towards the protection token on the road ahead (then: repaired) */
export const DamageCoverCard: React.FC<{ state: UpsellHudState; vehicleId: string }> = ({ state, vehicleId }) => {
  const c = state.cover;
  if (!c) return null;
  const def = upsellStore.getDef(vehicleId, c.icon);
  if (c.state === 'done') {
    return (
      <div key={`done-${c.seq}`} className="ux-cover done">
        <span className="ux-cover-chip">
          <Check size={20} strokeWidth={3} />
        </span>
        <span className="ux-cover-text">
          <span className="ux-cover-head">{c.reason === 'nextTime' ? 'PROTECTED' : 'REPAIRED'}</span>
          <span className="ux-cover-main">{c.reason === 'nextTime' ? 'Next crash €0' : 'You pay €0'}</span>
        </span>
      </div>
    );
  }
  if (c.state === 'wreck') {
    return (
      <div key="wreck" className={`ux-cover wreck ${c.claim ? 'claim' : ''}`}>
        <span className="ux-cover-chip">
          <UpsellChipIcon def={def} size={20} />
        </span>
        <span className="ux-cover-text">
          <span className="ux-cover-head">TOTAL LOSS ~{euro(c.cost)}</span>
          <span className="ux-cover-main">{c.claim ? 'Covered · €0' : <strong>{c.title}: €0</strong>}</span>
          <span className="ux-cover-sub">
            <span>
              <kbd>F</kbd> replacement
            </span>
          </span>
        </span>
      </div>
    );
  }
  const next = c.reason === 'nextTime';
  const urgent = c.left !== null && c.left < 4;
  return (
    <div
      key={`offer-${c.reason}-${c.seq}`}
      className={`ux-cover ${c.claim ? 'claim' : ''} ${next ? 'next' : ''} ${urgent ? 'urgent' : ''}`}
    >
      <span className="ux-cover-chip">
        <UpsellChipIcon def={def} size={20} />
      </span>
      <span className="ux-cover-text">
        <span className="ux-cover-head">{next ? `LAST CRASH ~${euro(c.cost)}` : `DAMAGE ~${euro(c.cost)}`}</span>
        <span className="ux-cover-main">{c.claim ? 'Free repair' : <strong>{c.title}</strong>}</span>
        <span className="ux-cover-sub">
          {c.price && <span className="ux-cover-price">{c.price}</span>}
          <span className="ux-cover-dist">{c.ahead ? `▲ ${c.dist} m` : `▼ ${c.dist} m behind`}</span>
        </span>
      </span>
      {c.left !== null && (
        <>
          <span className="ux-cover-timer">{Math.ceil(c.left)}s</span>
          <span className="ux-cover-bar" style={{ transform: `scaleX(${Math.max(0, c.left / c.total)})` }} />
        </>
      )}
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

  if (!items.length && !state.onRun) return null;

  return (
    <div className="ux-tray">
      <div className="ux-tray-head">
        <span className="ux-tray-label">UPGRADES</span>
        {state.onRun && (
          <span className="ux-tray-progress">
            {state.total - state.remaining}/{state.total}
          </span>
        )}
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
        </div>
      ) : (
        <div className="ux-tray-empty">Drive through the glowing tokens</div>
      )}
    </div>
  );
};
