import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Info,
  Shield,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { DrivingStyleSnapshot } from '../types/damage';
import { VehicleConfig } from '../types/game';
import { McpFleetState } from '../types/mcp';
import {
  UpsellItemDef,
  crashCostWithProtection,
  estimateItemTripCost,
  shortPrice,
} from '../upsell/upsellCatalog';
import { upsellStore } from '../upsell/upsellStore';
import { useUpsellVersion } from './UpsellHud';

interface InsuranceOptionsModalProps {
  vehicle: VehicleConfig;
  mcpFleet: McpFleetState;
  drivingStyle: DrivingStyleSnapshot | null;
  rawDamageEur: number;
  mode: 'repair' | 'nextTime' | 'checkpoint';
  onSelect: (pkgKey: string) => void;
  onClose: () => void;
}

const euro = (v: number) => `€${Math.round(v).toLocaleString('de-DE')}`;
const EXAMPLE_CRASH_EUR = 2500;

function formatTripCost(amount: number, currency: string): string {
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : `${currency} `;
  return `${sym}${amount.toFixed(2)}`;
}

export const InsuranceOptionsModal: React.FC<InsuranceOptionsModalProps> = ({
  vehicle,
  mcpFleet,
  drivingStyle,
  rawDamageEur,
  mode,
  onSelect,
  onClose,
}) => {
  useUpsellVersion();
  /** Key of the package whose [i] info overlay is expanded, or 'all' when toggled via [I] key */
  const [infoKey, setInfoKey] = useState<string | 'all' | null>(null);

  useEffect(() => {
    void upsellStore.ensureDetails(vehicle.id);
  }, [vehicle.id]);

  const catalog = upsellStore.getCatalog(vehicle.id);
  const packages: UpsellItemDef[] = [...catalog.values()]
    .filter((d) => d.kind === 'protection' && typeof d.tier === 'number')
    .sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0));

  const { protectionTier: heldTier } = upsellStore.getVisualLoadout(vehicle.id);
  const heldDef =
    upsellStore.getItems(vehicle.id).find((i) => i.def.tier)?.def ??
    (heldTier > 0 ? catalog.get(`pkg:${heldTier}`) : undefined);
  const rentalDays = Math.max(1, mcpFleet.rentalDays || 1);

  const isCheckpoint = mode === 'checkpoint';
  const metrics = drivingStyle?.metrics ?? null;
  const totalDriveDamageEur = Math.max(rawDamageEur, metrics?.totalEstimatedDamageEur ?? 0);
  const hasRealDamage = isCheckpoint ? totalDriveDamageEur > 0 : rawDamageEur > 0;
  const compareDamageEur = isCheckpoint
    ? hasRealDamage
      ? totalDriveDamageEur
      : EXAMPLE_CRASH_EUR
    : rawDamageEur;

  const currentCostEur = crashCostWithProtection(
    compareDamageEur,
    heldDef?.deductibleText,
    heldTier
  );

  const telemetryRecTier =
    drivingStyle?.recommendedProtectionTier === 'all_inclusive'
      ? 3
      : drivingStyle?.recommendedProtectionTier === 'smart'
        ? 2
        : 1;
  const recommendedKey =
    (isCheckpoint &&
      telemetryRecTier > heldTier &&
      packages.find((p) => p.tier === telemetryRecTier)?.key) ||
    packages.find(
      (p) =>
        (p.tier ?? 0) > heldTier &&
        crashCostWithProtection(compareDamageEur, p.deductibleText, p.tier) === 0
    )?.key ||
    null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'KeyX' || e.code === 'Digit0') {
        e.preventDefault();
        e.stopPropagation();
        if (infoKey !== null) setInfoKey(null);
        else onClose();
        return;
      }
      if (e.code === 'KeyI') {
        e.preventDefault();
        e.stopPropagation();
        setInfoKey((prev) => (prev === null ? 'all' : null));
        return;
      }
      const idx =
        e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : e.code === 'Digit3' ? 2 : -1;
      if (idx >= 0 && idx < packages.length) {
        const pkg = packages[idx];
        if ((pkg.tier ?? 0) > heldTier) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(pkg.key);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [packages, heldTier, infoKey, onSelect, onClose]);

  const incidentCount = (metrics?.crashCount ?? 0) + (metrics?.explosionsCount ?? 0);
  const willRepairNow = mode === 'repair' || (isCheckpoint && rawDamageEur > 0);
  const activeInfoPkg =
    infoKey && infoKey !== 'all' ? packages.find((p) => p.key === infoKey) ?? null : null;

  return (
    <div
      className="ins-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ins-modal" role="dialog" aria-modal="true" aria-label="SIXT Insurance Options">
        <div className="ins-modal-header">
          <div className="ins-modal-header-text">
            <div className="ins-modal-eyebrow">
              <Shield size={13} />
              <span>
                {isCheckpoint ? 'LEVEL 4 · INSURANCE POINT' : 'SIXT PROTECTION'} ·{' '}
                {vehicle.displayName}
              </span>
            </div>
            <div className="ins-modal-title-row">
              <h2 className="ins-modal-title">Choose protection</h2>
              {hasRealDamage ? (
                <span className={`ins-cost-pill${currentCostEur === 0 ? ' covered' : ''}`}>
                  Current cost: <strong>{euro(currentCostEur)}</strong>
                </span>
              ) : (
                <span className="ins-cost-pill neutral">
                  Clean drive · Example <strong>{euro(EXAMPLE_CRASH_EUR)}</strong> crash
                </span>
              )}
              {isCheckpoint && metrics && (
                <span className={`ins-recap-chip${incidentCount > 0 ? ' warn' : ' ok'}`}>
                  <AlertTriangle size={12} />
                  <b>
                    {metrics.crashCount} {metrics.crashCount === 1 ? 'crash' : 'crashes'}
                    {metrics.explosionsCount > 0
                      ? ` · ${metrics.explosionsCount} ${metrics.explosionsCount === 1 ? 'wreck' : 'wrecks'}`
                      : ''}
                  </b>
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="ins-modal-close"
            onClick={onClose}
            aria-label="Close"
            title="Close (X)"
          >
            <X size={18} />
          </button>
        </div>

        <div className="ins-modal-grid">
          {packages.map((pkg, idx) => {
            const tier = pkg.tier ?? idx + 1;
            const optionCost = crashCostWithProtection(compareDamageEur, pkg.deductibleText, tier);
            const savings = Math.max(0, currentCostEur - optionCost);
            const isCurrent = tier === heldTier;
            const isLower = tier < heldTier;
            const isRecommended = pkg.key === recommendedKey;
            const tripEst = estimateItemTripCost(pkg, rentalDays);
            const isZero = optionCost === 0;
            const selectable = !isCurrent && !isLower;
            const infoOpen = infoKey === 'all' || infoKey === pkg.key;

            return (
              <div
                key={pkg.key}
                className={`ins-card${isRecommended ? ' recommended' : ''}${isCurrent ? ' current' : ''}${isLower ? ' lower' : ''}`}
              >
                <div className="ins-card-top">
                  <span className="ins-card-stars" aria-label={`${tier} of 3 stars`}>
                    {[1, 2, 3].map((s) => (
                      <Star
                        key={s}
                        size={12}
                        fill={s <= tier ? 'currentColor' : 'none'}
                        strokeWidth={2.2}
                      />
                    ))}
                  </span>
                  <div className="ins-card-top-right">
                    {isCurrent ? (
                      <span className="ins-card-badge current">CURRENT</span>
                    ) : isLower ? (
                      <span className="ins-card-badge muted">INCLUDED</span>
                    ) : isRecommended ? (
                      <span className="ins-card-badge rec">BEST FIT</span>
                    ) : null}
                    <button
                      type="button"
                      className={`ins-info-btn${infoOpen ? ' on' : ''}`}
                      title="Coverage details (I)"
                      aria-label={`Details for ${pkg.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setInfoKey((prev) => (prev === pkg.key ? null : pkg.key));
                      }}
                    >
                      <Info size={13} />
                    </button>
                  </div>
                </div>

                <div className="ins-card-name">{pkg.title}</div>

                <div className="ins-card-price-row">
                  <span className="ins-card-price">{shortPrice(pkg)}</span>
                  {tripEst && tripEst.perDay && rentalDays > 1 && (
                    <span className="ins-card-trip">
                      {formatTripCost(tripEst.amount, tripEst.currency)} · {rentalDays}d
                    </span>
                  )}
                </div>

                <div className={`ins-card-crash${isZero ? ' zero' : ''}`}>
                  <div className="ins-card-crash-val-row">
                    <div className="ins-card-crash-left">
                      <span className="ins-card-crash-label">
                        {isCheckpoint && hasRealDamage ? 'Your drive' : 'Crash cost'}
                      </span>
                      <span className="ins-card-crash-val">{euro(optionCost)}</span>
                    </div>
                    {savings > 0 && (
                      <span className="ins-card-savings">SAVE {euro(savings)}</span>
                    )}
                  </div>
                </div>

                {infoKey === 'all' && (
                  <div className="ins-card-inline-info">
                    {pkg.deductibleText && (
                      <div className={`ins-card-deductible${isZero ? ' zero' : ''}`}>
                        <ShieldCheck size={12} />
                        <span>{pkg.deductibleText}</span>
                      </div>
                    )}
                    {pkg.features && pkg.features.length > 0 && (
                      <ul className="ins-card-features">
                        {pkg.features.map((feat, fi) => (
                          <li key={fi}>
                            <Check size={11} strokeWidth={2.8} />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  className={`ins-card-btn${isRecommended ? ' primary' : ''}`}
                  disabled={!selectable}
                  onClick={() => selectable && onSelect(pkg.key)}
                >
                  {isCurrent ? (
                    'CURRENT'
                  ) : isLower ? (
                    'INCLUDED'
                  ) : (
                    <>
                      <kbd>{idx + 1}</kbd>
                      <span>{willRepairNow ? 'SELECT & REPAIR' : 'SELECT'}</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {activeInfoPkg && (
          <div className="ins-info-panel">
            <div className="ins-info-panel-head">
              <div className="ins-info-panel-title">
                <Info size={14} />
                <strong>{activeInfoPkg.officialTitle || activeInfoPkg.title}</strong>
                {activeInfoPkg.deductibleText && (
                  <span
                    className={`ins-card-deductible${
                      crashCostWithProtection(compareDamageEur, activeInfoPkg.deductibleText, activeInfoPkg.tier) === 0
                        ? ' zero'
                        : ''
                    }`}
                  >
                    <ShieldCheck size={12} />
                    {activeInfoPkg.deductibleText}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="ins-info-panel-close"
                onClick={() => setInfoKey(null)}
                aria-label="Close details"
              >
                <X size={14} />
              </button>
            </div>
            {activeInfoPkg.features && activeInfoPkg.features.length > 0 && (
              <ul className="ins-info-panel-list">
                {activeInfoPkg.features.map((feat, fi) => (
                  <li key={fi}>
                    <Check size={12} strokeWidth={2.8} />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="ins-modal-footer">
          <button
            type="button"
            className={`ins-modal-skip${infoKey !== null ? ' active' : ''}`}
            onClick={() => setInfoKey((prev) => (prev === null ? 'all' : null))}
          >
            <kbd>I</kbd>
            <span>{infoKey !== null ? 'Hide details' : 'Compare details'}</span>
          </button>
          <button type="button" className="ins-modal-skip" onClick={onClose}>
            <kbd>X</kbd>
            <span>{isCheckpoint ? 'Continue to Finish' : 'Skip'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
