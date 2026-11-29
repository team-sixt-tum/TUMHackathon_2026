import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Check, Info, ShieldCheck, Sparkles, Star, X } from 'lucide-react';
import { EuroCoinSnapshot, euroCoinStore } from '../coins/euroCoinStore';
import { UpsellHud as UpsellHudState, VehicleConfig } from '../types/game';
import { McpFleetState } from '../types/mcp';
import {
  KIND_COLORS,
  SEAT_CODES,
  UpsellItemDef,
  estimateItemTripCost,
  shortPrice,
} from '../upsell/upsellCatalog';
import { upsellIconImageUrl } from '../upsell/upsellIcons';
import { upsellStore } from '../upsell/upsellStore';

/** Re-renders whenever any car's upgrade loadout changes */
export function useUpsellVersion(): number {
  return useSyncExternalStore(
    (cb) => upsellStore.subscribe(cb),
    () => upsellStore.getVersion()
  );
}

/** Reactive wallet state for hidden 1-Euro exploration coins */
export function useEuroCoins(): EuroCoinSnapshot {
  return useSyncExternalStore(
    (cb) => euroCoinStore.subscribe(cb),
    () => euroCoinStore.getSnapshot()
  );
}

/** Crisp bimetallic 1-Euro coin glyph (gold outer ring + silver inner disc + 1€) */
export const EuroCoinGlyph: React.FC<{ size?: number; className?: string }> = ({ size = 18, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    className={className}
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'inline-block' }}
  >
    <defs>
      <linearGradient id="euro-gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#fff1a8" />
        <stop offset="45%" stopColor="#f5c43d" />
        <stop offset="100%" stopColor="#b87c12" />
      </linearGradient>
      <linearGradient id="euro-silver" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="55%" stopColor="#d7dee7" />
        <stop offset="100%" stopColor="#9faab8" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="16" r="15" fill="url(#euro-gold)" stroke="#8c5b0b" strokeWidth="1.2" />
    <circle cx="16" cy="16" r="10.4" fill="url(#euro-silver)" stroke="#8f6418" strokeWidth="0.9" />
    <text
      x="16"
      y="19.8"
      textAnchor="middle"
      fontSize="11.5"
      fontWeight="800"
      fontFamily="Oswald, Arial Narrow, sans-serif"
      fill="#7f510a"
    >
      1€
    </text>
  </svg>
);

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
export const UpsellFeed: React.FC<{ state: UpsellHudState | null; vehicleId: string | null }> = ({ state, vehicleId }) => {
  const feedItems = state?.feed ?? [];
  if (!feedItems.length || !vehicleId) return null;

  return (
    <div className="ux-feed">
      {feedItems.map((f) => {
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

/** Damage on the car: same blue standard-UI card as Wasted, positioned at the top */
export const DamageCoverCard: React.FC<{ state: UpsellHudState; vehicleId: string }> = ({ state }) => {
  const c = state.cover;
  if (!c || c.state !== 'offer') return null;

  const urgent = c.left !== null && c.left < 4;
  const fullyCovered = c.currentCost === 0;
  const atMinDeductible = c.claim && !fullyCovered;
  const savedEur = Math.max(0, Math.round(c.cost - c.currentCost));
  const where = c.ahead ? `▲ ${c.dist} m` : `▼ ${c.dist} m behind`;
  return (
    <div
      key={`offer-${c.reason}-${c.seq}`}
      className={`fx-level-hud single insurance ux-cover-card${fullyCovered ? ' claim' : ''}${urgent ? ' urgent' : ''}`}
    >
      <div className="fx-level-step active">
        <div className="fx-level-title">
          {fullyCovered ? (
            <>COVERED · <span className="ux-cover-ok">€0</span></>
          ) : (
            <>
              This would cost you{' '}
              <span className="ux-cover-amount">{euro(c.currentCost)}</span> with your current contract
            </>
          )}
        </div>
        <div className="fx-level-sub">
          {fullyCovered ? (
            'Fully covered by your current protection'
          ) : atMinDeductible ? (
            savedEur > 0
              ? `Saved ${euro(savedEur)} · minimum deductible for this car`
              : 'Minimum deductible for this car'
          ) : (
            <>
              Blue bubble for better cover · {where}
              {c.left !== null && <span className="ux-cover-timer"> · {Math.ceil(c.left)}s</span>}
            </>
          )}
        </div>
      </div>
      {c.left !== null && !c.claim && !fullyCovered && (
        <span className="ux-cover-bar" style={{ transform: `scaleX(${Math.max(0, c.left / c.total)})` }} />
      )}
    </div>
  );
};

/** Collected upgrades + live total price + earned coin discount on a single inline row */
export const UpsellTray: React.FC<{ state: UpsellHudState | null; vehicle: VehicleConfig }> = ({ vehicle }) => {
  useUpsellVersion();
  const coins = useEuroCoins();
  const items = upsellStore.getItems(vehicle.id);
  const itemChips = items.filter(({ def }) => def.kind !== 'voucher' && def.kind !== 'protection');
  const loadout = upsellStore.getLoadout(vehicle.id);
  const voucher = coins.discountEur;
  const priceText = loadout.totalPrice ? loadout.totalPrice.replace(' EUR', ' €') : null;

  if (!itemChips.length && !priceText && voucher <= 0) return null;

  return (
    <div className="ux-tray">
      {itemChips.length > 0 && (
        <div className="ux-tray-chips">
          {itemChips.map(({ entry, def }) => (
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
        </div>
      )}
      {itemChips.length > 0 && (priceText || voucher > 0) && <span className="fx-drive-sep" aria-hidden="true" />}
      {(priceText || voucher > 0) && (
        <span className="ux-tray-price-group">
          {priceText && <span className="ux-tray-total">{priceText}</span>}
          {voucher > 0 && (
            <span
              className="ux-voucher ux-coin-pill"
              title={`${coins.collectedCount}/${coins.totalCoins} coins found · −${voucher} € off your booking (max ${coins.maxDiscountEur} €)`}
            >
              <EuroCoinGlyph size={14} />
              <span>−{voucher} €</span>
            </span>
          )}
        </span>
      )}
      <span className="fx-drive-sep" aria-hidden="true" />
    </div>
  );
};

const KIND_LABELS: Record<UpsellItemDef['kind'], string> = {
  extra: 'SIXT EXTRA',
  protection: 'PROTECTION',
  voucher: 'ROAD VOUCHER',
};

function formatCurrencyAmount(amount: number, currency: string): string {
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : `${currency} `;
  return `${sym}${amount.toFixed(2)}`;
}

/**
 * Proximity prompt + expandable live SIXT MCP info card when driving close to a road upgrade.
 * Shows a compact "[I] INFO" prompt within 26 m; pressing [I] reveals the official MCP description,
 * protection features/deductible, live trip cost, and car-specific compatibility for the active car.
 */
export const NearbyItemCard: React.FC<{
  state: UpsellHudState;
  vehicle: VehicleConfig;
  mcpFleet: McpFleetState;
  hidden?: boolean;
}> = ({ state, vehicle, mcpFleet, hidden = false }) => {
  useUpsellVersion();
  const [open, setOpen] = useState(false);

  const nearby = hidden ? null : state.nearby;
  const def = nearby ? upsellStore.getDef(vehicle.id, nearby.key) : undefined;
  const loadout = upsellStore.getLoadout(vehicle.id);

  // Close automatically when driving out of range or collecting the item
  useEffect(() => {
    if (!nearby) setOpen(false);
  }, [nearby === null]);

  // Reset when switching cars
  useEffect(() => {
    setOpen(false);
  }, [vehicle.id]);

  // Ensure live MCP GetAddOns / GetProtectionPackages details are loaded when opened
  useEffect(() => {
    if (open && nearby) {
      void upsellStore.ensureDetails(vehicle.id);
    }
  }, [open, nearby?.key, vehicle.id]);

  // Press [I] to toggle info while near an item, [Esc] to close
  useEffect(() => {
    if (!nearby || hidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.repeat) return;
      if (e.code === 'KeyI') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.code === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nearby !== null, hidden, open]);

  if (!nearby || !def) return null;

  const color = KIND_COLORS[def.kind];
  const rentalDays = Math.max(1, mcpFleet.rentalDays || 1);
  const tripEst = estimateItemTripCost(def, rentalDays);
  const compat = upsellStore.checkCompatibility(vehicle, def.key);
  const noDeductible = Boolean(def.deductibleText && /no deductible|€0|0\.00/i.test(def.deductibleText));

  return (
    <div
      className={`ux-inspect ${open ? 'open' : 'prompt'}`}
      style={{ ['--ux-c' as string]: color }}
    >
      {open ? (
        <div className="ux-inspect-card">
          <div className="ux-inspect-head">
            <span className="ux-inspect-chip lg">
              <UpsellChipIcon def={def} size={30} />
            </span>
            <div className="ux-inspect-head-text">
              <div className="ux-inspect-badges">
                <span className="ux-inspect-kind">{KIND_LABELS[def.kind]}</span>
                {def.tier ? (
                  <span className="ux-inspect-stars" aria-label={`${def.tier} of 3 stars`}>
                    {[1, 2, 3].map((s) => (
                      <Star
                        key={s}
                        size={10}
                        fill={s <= def.tier! ? 'currentColor' : 'none'}
                        strokeWidth={2.2}
                      />
                    ))}
                  </span>
                ) : null}
              </div>
              <div className="ux-inspect-title">{def.officialTitle || def.title}</div>
            </div>
            <div className="ux-inspect-price-col">
              <span className="ux-inspect-price">{shortPrice(def)}</span>
              {tripEst && tripEst.perDay && rentalDays > 1 && (
                <span className="ux-inspect-trip">
                  {formatCurrencyAmount(tripEst.amount, tripEst.currency)} · {rentalDays}d
                </span>
              )}
            </div>
          </div>

          <div className="ux-inspect-body">
            {def.tier ? (
              <>
                {def.deductibleText && (
                  <div className={`ux-inspect-deductible ${noDeductible ? 'zero' : ''}`}>
                    <ShieldCheck size={13} />
                    <span>{def.deductibleText}</span>
                  </div>
                )}
                {def.features && def.features.length > 0 && (
                  <ul className="ux-inspect-features">
                    {def.features.map((feat, i) => (
                      <li key={i}>
                        <Check size={12} strokeWidth={2.8} />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                {def.description && <p className="ux-inspect-desc">{def.description}</p>}
                {((def.kind !== 'voucher' && def.maxQty > 1) || (def.kind === 'voucher' && loadout.totalPrice)) && (
                  <div className="ux-inspect-specs">
                    {def.kind !== 'voucher' && def.maxQty > 1 && (
                      <div className="fx-info-row">
                        <span>Max quantity</span>
                        <b>
                          {def.maxQty} per rental
                          {SEAT_CODES.has(def.code) ? ` · ${vehicle.specs.seats} seats` : ''}
                        </b>
                      </div>
                    )}
                    {def.kind === 'voucher' && loadout.totalPrice && (
                      <div className="fx-info-row">
                        <span>Current total</span>
                        <b>{loadout.totalPrice.replace(' EUR', ' €')}</b>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {compat && (
              <div className={`ux-inspect-compat ${compat.status}`}>
                {compat.status === 'blocked' ? (
                  <AlertTriangle size={12} />
                ) : compat.status === 'upgrade' ? (
                  <Sparkles size={12} />
                ) : (
                  <Info size={12} />
                )}
                <span>{compat.message}</span>
              </div>
            )}
          </div>

          <div className="ux-inspect-foot">
            <span className="ux-inspect-bar-dist">
              {nearby.ahead ? '▲' : '•'} {nearby.dist} m
            </span>
            <button
              type="button"
              className="fx-action ux-inspect-action on"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
              }}
            >
              <kbd>I</kbd>CLOSE
            </button>
          </div>
        </div>
      ) : (
        <div
          className="ux-inspect-bar"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <span className="ux-inspect-chip sm">
            <UpsellChipIcon def={def} size={20} />
          </span>
          <span className="ux-inspect-bar-text">
            <span className="ux-inspect-bar-title">{def.title}</span>
            <span className="ux-inspect-bar-sub">
              <span className="ux-inspect-bar-price">{shortPrice(def)}</span>
              <span className="ux-inspect-bar-dist">
                {nearby.ahead ? '▲' : '•'} {nearby.dist} m
              </span>
            </span>
          </span>
          <span className="fx-drive-sep" aria-hidden="true" />
          <button
            type="button"
            className="fx-action ux-inspect-action"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
          >
            <kbd>I</kbd>INFO
          </button>
        </div>
      )}
    </div>
  );
};
