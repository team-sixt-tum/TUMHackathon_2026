import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Camera,
  Car,
  Compass,
  Fuel,
  Gauge,
  HelpCircle,
  KeyRound,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import {
  collectedItemsStore,
  CollectedWorldItem,
  getWorldItemDefinition,
} from '../inventory/collectedItems';
import { formatMcpPrice, sixtMcpStore } from '../mcp/sixtMcpService';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from '../types/game';
import { McpBookingDraft, McpFleetState } from '../types/mcp';
import { crashCostWithProtection, shortPrice } from '../upsell/upsellCatalog';
import { upsellStore } from '../upsell/upsellStore';
import { Minimap } from './Minimap';
import { DamageCoverCard, EuroCoinGlyph, NearbyItemCard, UpsellFeed, UpsellTray, useEuroCoins, useUpsellVersion } from './UpsellHud';

interface HudProps {
  hud: HudSnapshot;
  mcpFleet: McpFleetState;
  onlyMcpAvailable?: boolean;
  isMobile?: boolean;
  onOpenBooking: (vehicle: VehicleConfig) => void;
  onToggleOnlyMcpAvailable?: () => void;
  onEnterVehicle?: () => void;
  onOpenWardrobe?: () => void;
  onClaimWasted?: () => void;
  onDebugCrash?: () => void;
  onDebugExplode?: () => void;
  onDebugRepair?: () => void;
  /** crossed the upgrade-run finish: fade the driving HUD out before the booking opens */
  finishing?: boolean;
}

export const Hud: React.FC<HudProps> = ({
  hud,
  mcpFleet,
  onlyMcpAvailable = false,
  isMobile = false,
  onOpenBooking,
  onToggleOnlyMcpAvailable,
  onEnterVehicle,
  onOpenWardrobe,
  onClaimWasted,
  onDebugCrash,
  onDebugExplode,
  onDebugRepair,
  finishing = false,
}) => {
  const [controlsOpen, setControlsOpen] = useState(false);
  useEffect(() => {
    if (isMobile) setControlsOpen(false);
  }, [isMobile]);
  const [showCarInfo, setShowCarInfo] = useState(false);

  useUpsellVersion();
  const euroCoins = useEuroCoins();
  const inVehicle = hud.mode === 'vehicle' && hud.activeVehicle !== null;
  const collectedUpgradesCount = hud.activeVehicle ? upsellStore.getItems(hud.activeVehicle.id).length : 0;
  const runTotal = hud.upsell?.total ?? 0;
  const runRemaining = hud.upsell?.remaining ?? 0;
  const allItemsCollected = Boolean(hud.upsell && runTotal > 0 && runRemaining === 0);
  const pastItemDrive = Boolean(
    allItemsCollected || (hud.upsell?.itemDriveCompleted && !hud.upsell?.inItemDrive)
  );
  const currentLevel: 1 | 2 | 3 | 4 | 5 = !inVehicle
    ? 1
    : hud.upsell?.inItemDrive
      ? 3
      : pastItemDrive
        ? hud.upsell?.insurancePointCompleted
          ? 5
          : 4
        : 2;

  const nearbyVehicleId = hud.mode === 'character' ? hud.nearbyVehicle?.id ?? null : null;
  const nearbyOffer = nearbyVehicleId ? mcpFleet.offersByVehicleId[nearbyVehicleId] ?? null : null;
  const nearbyEstimate =
    nearbyVehicleId && !nearbyOffer ? mcpFleet.estimatedPricesByVehicleId[nearbyVehicleId] ?? null : null;
  const nearbyVehicleCfg = nearbyVehicleId
    ? VEHICLE_REGISTRY.find((v) => v.id === nearbyVehicleId) ?? null
    : null;
  const matchedFleetCount = Object.keys(mcpFleet.offersByVehicleId).length;

  useEffect(() => {
    if (!nearbyVehicleId) setShowCarInfo(false);
  }, [nearbyVehicleId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyI' && hud.mode === 'character' && hud.nearbyVehicle) setShowCarInfo((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hud.mode, hud.nearbyVehicle]);

  const speedPct = Math.min(1, hud.speedKmh / (hud.activeVehicle?.physics.maxSpeedKmh ?? 160));
  const arcCircumference = 2 * Math.PI * 42;
  const arcSpan = arcCircumference * 0.72;
  const dashOffset = arcSpan * (1 - speedPct);
  // Inner rev arc
  const revCircumference = 2 * Math.PI * 33;
  const revSpan = revCircumference * 0.72;
  const revOffset = revSpan * (1 - Math.min(1, hud.rpmRatio));
  const revColor = hud.rpmRatio > 0.9 ? '#ff3b30' : hud.rpmRatio > 0.78 ? '#ffb347' : '#f4f1e8';

  const activeCond = hud.activeVehicleCondition;
  const activeCondPct = activeCond ? Math.round(activeCond.conditionPercent) : 100;
  const wastedLossEur =
    hud.upsell?.cover?.state === 'wreck'
      ? hud.upsell.cover.cost
      : activeCond?.estimatedRepairCostEur ?? 0;
  const activeProtectionTier = hud.activeVehicle
    ? upsellStore.getVisualLoadout(hud.activeVehicle.id).protectionTier
    : 0;
  const activeProtectionDef = hud.activeVehicle
    ? upsellStore.getItems(hud.activeVehicle.id).find((i) => i.def.tier)?.def ??
      (activeProtectionTier > 0
        ? upsellStore.getDef(hud.activeVehicle.id, `pkg:${activeProtectionTier}`)
        : undefined)
    : undefined;
  const wastedCostEur = crashCostWithProtection(
    wastedLossEur,
    activeProtectionDef?.deductibleText,
    activeProtectionTier
  );
  const activeCondTone =
    activeCondPct <= 0
      ? 'wrecked'
      : activeCondPct <= 22
        ? 'critical'
        : activeCondPct <= 55
          ? 'warn'
          : 'ok';
  const drivingStyle = hud.drivingStyle;
  const styleTone =
    !drivingStyle || drivingStyle.score >= 72
      ? 'ok'
      : drivingStyle.score >= 42
        ? 'warn'
        : 'critical';

  return (
    <div className={`hud-root${finishing ? ' hud-finishing' : ''}`}>
      <div className={`screen-fade ${hud.fade ? 'on' : ''}`} />
      {hud.wasted && (
        <div
          className="wasted-overlay"
          onClick={isMobile ? () => onClaimWasted?.() : undefined}
        >
          <div className="wasted-band">
            <div className="wasted-title">wasted</div>
          </div>
          <div
            className="wasted-offer"
            onClick={(e) => {
              e.stopPropagation();
              onClaimWasted?.();
            }}
          >
            <div className="wasted-respawn">RESPAWN</div>
            <div className="wasted-press">
              {isMobile ? (
                <span>Tap to respawn</span>
              ) : (
                <>
                  <span>Press</span>
                  <kbd className="wasted-key">ENTER</kbd>
                </>
              )}
            </div>
            {wastedCostEur > 0 && (
              <div className="wasted-sub">Think about insurance for the next time</div>
            )}
            {wastedLossEur > 0 && (
              <div className={`wasted-loss${wastedCostEur === 0 ? ' covered' : ''}`}>
                Such an accident costs you{' '}
                <strong>€{Math.round(wastedCostEur).toLocaleString('de-DE')}</strong> with your current insurance
              </div>
            )}
            {wastedCostEur > 0 && (
              <div className="wasted-cta">Check out other options for better tariffs</div>
            )}
          </div>
        </div>
      )}
      {hud.impactFlash > 0.02 && (
        <div
          className="impact-vignette"
          style={{ opacity: Math.min(0.88, hud.impactFlash) }}
        />
      )}

      {hud.mapAttribution && <div className="map-attribution">{hud.mapAttribution}</div>}

      {/* the insurance card sits in the same spot and says what happened / what to do */}
      {hud.toast && !hud.upsell?.cover && (
        <div key={hud.toast.id} className="hud-toast">
          <span className="hud-toast-title">{hud.toast.title}</span>
          <span className="hud-toast-text">{hud.toast.text}</span>
        </div>
      )}

      {/* TOP CENTER: 5-LEVEL OBJECTIVE HUD */}
      {/* one card at the top: the level, unless there is an insurance message (cover offer / choice) */}
      {!hud.wasted && !hud.insuranceGates && hud.upsell?.cover?.state !== 'offer' && (
        <div
          key={`lvl-${currentLevel}`}
          className={`fx-level-hud single${currentLevel === 4 ? ' insurance' : ''}`}
        >
          <div className="fx-level-step active">
            <div className="fx-level-eyebrow">
              <span className="fx-level-tag">
                <span className={`fx-dot ${currentLevel === 4 ? 'insurance' : 'accent'}`} />
                LEVEL {currentLevel}
              </span>
              <span className="fx-level-right">
                {currentLevel === 3 && collectedUpgradesCount > 0 && (
                  <span className="fx-level-badge">
                    {runTotal > 0
                      ? `${Math.min(collectedUpgradesCount, runTotal)}/${runTotal}`
                      : `${collectedUpgradesCount}`}
                  </span>
                )}
                <span className="fx-level-pips" aria-hidden="true">
                  <span className={`pip ${currentLevel === 1 ? 'active' : 'done'}`} />
                  <span className={`pip ${currentLevel === 2 ? 'active' : currentLevel > 2 ? 'done' : ''}`} />
                  <span className={`pip ${currentLevel === 3 ? 'active' : currentLevel > 3 ? 'done' : ''}`} />
                  <span className={`pip ${currentLevel === 4 ? 'active' : currentLevel > 4 ? 'done' : ''}`} />
                  <span className={`pip ${currentLevel === 5 ? 'active' : ''}`} />
                </span>
              </span>
            </div>

            {currentLevel === 1 && (
              <>
                <div className="fx-level-title">CHOOSE A CAR</div>
                <div className="fx-level-sub">
                  {isMobile ? (
                    'Approach a car and tap ENTER'
                  ) : (
                    <>
                      Walk up and press <kbd>E</kbd> to enter
                    </>
                  )}
                </div>
              </>
            )}

            {currentLevel === 2 && (
              <>
                <div className="fx-level-title">ENTER THE ITEM DRIVE</div>
                <div className="fx-level-sub">Follow the navigation arrow</div>
              </>
            )}

            {currentLevel === 3 && (
              <>
                <div className="fx-level-title">COLLECT ITEMS</div>
                <div className="fx-level-sub">Drive through extras &amp; follow the arrow to exit</div>
              </>
            )}

            {currentLevel === 4 && (
              <>
                <div className="fx-level-title">INSURANCE POINT</div>
                <div className="fx-level-sub">Drive through the blue point ahead to choose your protection</div>
              </>
            )}

            {currentLevel === 5 && (
              <>
                <div className="fx-level-title">FINISH TO BOOK</div>
                <div className="fx-level-sub">Follow the arrow to the finish line</div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TOP RIGHT: compact controls toggle (desktop only) & hidden F3 dev panel */}
      {(!isMobile || hud.debugMode) && (
        <div className="hud-top-right">
          {!isMobile && (
            <button
              type="button"
              className={`fx-controls-btn ${controlsOpen ? 'active' : ''}`}
              title="Toggle controls"
              aria-expanded={controlsOpen}
              onClick={(e) => {
                e.stopPropagation();
                setControlsOpen((v) => !v);
              }}
            >
              <HelpCircle size={13} />
              <span>CONTROLS</span>
            </button>
          )}

          {!isMobile && controlsOpen && (
            <div className="fx-keys">
              {(hud.mode === 'vehicle'
                ? [
                    ['WASD', 'Drive'],
                    ['SPACE', 'Drift / Brake'],
                    ['C', hud.cameraPerspective === 'cockpit' ? 'Outside View' : 'Cockpit View'],
                    ['E', 'Exit Car'],
                    ['R', 'Radio'],
                    ['B', 'Book Car'],
                  ]
                : [
                    ['WASD', 'Move'],
                    ['SHIFT', 'Sprint'],
                    ['SPACE', 'Jump'],
                    ['E', 'Enter Car'],
                    ['K', 'Stickers'],
                    ['E', 'Swag Store (at the store)'],
                    ['B', 'Book Car'],
                  ]
              ).map(([k, label]) => (
                <span key={k} className="fx-key">
                  <kbd>{k}</kbd>
                  <span>{label}</span>
                </span>
              ))}
            </div>
          )}

          {hud.debugMode && (
            <div className="debug-panel">
              <div>
                FPS: <strong>{hud.fps}</strong>
              </div>
              <div>
                POS: <strong>{hud.playerX.toFixed(1)}, {hud.playerZ.toFixed(1)}</strong>
              </div>
              <div>
                CAM: <strong>{hud.mode === 'vehicle' ? hud.cameraPerspective : 'orbit'}</strong>
              </div>
              <div>
                OFFERS: <strong>{mcpFleet.totalOffers} ({matchedFleetCount}/{VEHICLE_REGISTRY.length} fleet · {mcpFleet.loadedStations}/{mcpFleet.totalStations} stns)</strong>
              </div>
              <div>
                FLEET: <strong>{onlyMcpAvailable ? 'MCP AVAILABLE ONLY' : `ALL ${VEHICLE_REGISTRY.length} (EST. RATES)`}</strong>
              </div>
              {activeCond && (
                <div>
                  COND: <strong>{activeCondPct}% ({activeCond.stage})</strong>
                </div>
              )}
              <div className="debug-actions">
                {onDebugCrash && (
                  <button
                    type="button"
                    className="debug-action-btn warn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDebugCrash();
                    }}
                  >
                    CRASH
                  </button>
                )}
                {onDebugExplode && (
                  <button
                    type="button"
                    className="debug-action-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDebugExplode();
                    }}
                  >
                    EXPLODE
                  </button>
                )}
                {onDebugRepair && (
                  <button
                    type="button"
                    className="debug-action-btn ok"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDebugRepair();
                    }}
                  >
                    REPAIR
                  </button>
                )}
                {onToggleOnlyMcpAvailable && (
                  <button
                    type="button"
                    className={`debug-action-btn ${onlyMcpAvailable ? 'ok' : 'warn'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleOnlyMcpAvailable();
                    }}
                  >
                    {onlyMcpAvailable ? 'MCP ONLY' : `ALL ${VEHICLE_REGISTRY.length}`}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* BOTTOM LEFT: DYNAMIC MINIMAP */}
      <div className="hud-bottom-left">
        <Minimap
          playerX={hud.playerX}
          playerZ={hud.playerZ}
          playerYaw={hud.playerYaw}
          vehicles={hud.vehicles}
          currentStreet={hud.currentStreet}
          currentLandmark={hud.currentLandmark}
          route={hud.upsell?.route}
          upsellMarkers={hud.upsell?.markers}
        />
      </div>

      {/* BOTTOM CENTER: minimal car card */}
      {hud.mode === 'character' && hud.nearbyVehicle && !hud.stickerWheelOpen && !hud.nearMerchStore && (
        <div className="fx-car-card">
          <div className="fx-car-main">
            <div className="fx-car-name">
              {hud.nearbyVehicle.displayName}
              {hud.nearbyVehicle.conditionPercent < 100 && (
                <span
                  className={`fx-cond-chip ${
                    hud.nearbyVehicle.conditionPercent <= 0
                      ? 'wrecked'
                      : hud.nearbyVehicle.conditionPercent <= 35
                        ? 'critical'
                        : 'warn'
                  }`}
                >
                  {hud.nearbyVehicle.conditionPercent <= 0
                    ? 'WRECKED'
                    : `${hud.nearbyVehicle.conditionPercent}%`}
                </span>
              )}
            </div>
          </div>
          <div className="fx-car-price">
            <span className="fx-price">
              {nearbyOffer
                ? formatMcpPrice(nearbyOffer.pricePerDay, nearbyOffer.currency)
                : nearbyEstimate
                  ? `~${formatMcpPrice(nearbyEstimate.pricePerDay, nearbyEstimate.currency)}`
                  : `€${hud.nearbyVehicle.dailyPrice}`}
            </span>
            <span className="fx-price-unit">{nearbyOffer ? '/DAY' : nearbyEstimate ? '/DAY · EST.' : '/DAY'}</span>
            {euroCoins.discountEur > 0 && (
              <span
                className="ux-voucher ux-coin-pill"
                style={{ marginLeft: 8 }}
                title={`${euroCoins.collectedCount}/${euroCoins.totalCoins} coins found · −${euroCoins.discountEur} € off your booking`}
              >
                <EuroCoinGlyph size={13} />
                <span>−{euroCoins.discountEur} €</span>
              </span>
            )}
          </div>
          {showCarInfo && (
            <div className="fx-car-info">
              <div className="fx-info-row">
                <span>Type</span>
                <b>{nearbyOffer ? nearbyOffer.bodyStyle : hud.nearbyVehicle.category}</b>
              </div>
              <div className="fx-info-row">
                <span>Seats · Bags</span>
                <b>
                  {nearbyOffer
                    ? `${nearbyOffer.passengers} · ${nearbyOffer.bags}`
                    : `${nearbyVehicleCfg?.specs.seats ?? 5} · 3`}
                </b>
              </div>
              <div className="fx-info-row">
                <span>Drive</span>
                <b>
                  {nearbyOffer
                    ? `${nearbyOffer.transmission}${nearbyOffer.isElectric ? ' · Electric' : nearbyOffer.isHybrid ? ' · Hybrid' : ''}`
                    : nearbyVehicleCfg?.specs.transmission ?? 'Automatic'}
                </b>
              </div>
              {nearbyOffer && (
                <>
                  <div className="fx-info-row">
                    <span>Pickup point</span>
                    <b>
                      {nearbyOffer.pickupLocation}
                      {(nearbyOffer.availableStationsCount ?? 1) > 1
                        ? ` · best of ${nearbyOffer.availableStationsCount}`
                        : ''}
                    </b>
                  </div>
                  <div className="fx-info-row">
                    <span>Trip total</span>
                    <b>
                      {formatMcpPrice(nearbyOffer.priceTotal, nearbyOffer.currency)} ({nearbyOffer.rentalDays}{' '}
                      {nearbyOffer.rentalDays === 1 ? 'day' : 'days'})
                    </b>
                  </div>
                </>
              )}
              {!nearbyOffer && nearbyEstimate && (
                <>
                  <div className="fx-info-row">
                    <span>Pickup point</span>
                    <b>{nearbyEstimate.pickupLocation}</b>
                  </div>
                  <div className="fx-info-row">
                    <span>Rate estimate</span>
                    <b>{nearbyEstimate.basis}</b>
                  </div>
                  <div className="fx-info-row">
                    <span>Est. trip total</span>
                    <b>
                      ~{formatMcpPrice(nearbyEstimate.priceTotal, nearbyEstimate.currency)} ({nearbyEstimate.rentalDays}{' '}
                      {nearbyEstimate.rentalDays === 1 ? 'day' : 'days'})
                    </b>
                  </div>
                </>
              )}
              {hud.nearbyVehicle.conditionPercent < 100 && (
                <div className="fx-info-row">
                  <span>Condition</span>
                  <b>
                    {hud.nearbyVehicle.conditionPercent <= 0
                      ? 'Wrecked'
                      : `${hud.nearbyVehicle.conditionPercent}%`}
                  </b>
                </div>
              )}
            </div>
          )}

          <div className="fx-car-actions">
            {isMobile ? (
              <button
                type="button"
                className="fx-action"
                onClick={(e) => {
                  e.stopPropagation();
                  onEnterVehicle?.();
                }}
              >
                ENTER
              </button>
            ) : (
              <span className="fx-action">
                <kbd>E</kbd>ENTER
              </span>
            )}
            <button
              type="button"
              className={`fx-action info ${showCarInfo ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setShowCarInfo((v) => !v);
              }}
            >
              <kbd>I</kbd>INFO
            </button>
            <button
              type="button"
              className="fx-action primary"
              onClick={(e) => {
                e.stopPropagation();
                const cfg = VEHICLE_REGISTRY.find((v) => v.id === hud.nearbyVehicle!.id);
                if (cfg) onOpenBooking(cfg);
              }}
            >
              <kbd>B</kbd>BOOK
            </button>
          </div>
        </div>
      )}

      {/* At the merch store: step into the fitting room */}
      {hud.mode === 'character' && hud.nearMerchStore && !hud.stickerWheelOpen && !finishing && (
        <button
          type="button"
          className="fx-store-prompt"
          onClick={(e) => {
            e.stopPropagation();
            onOpenWardrobe?.();
          }}
        >
          {!isMobile && <kbd>E</kbd>}
          <span className="fx-store-prompt-text">
            <strong>Swag Store</strong>
            <small>SIXT × hackaTUM · change your outfit</small>
          </span>
        </button>
      )}

      {/* Subtle hint when pointer is unlocked while exploring */}
      {!isMobile && !hud.pointerLocked && hud.mode === 'character' && !hud.nearbyVehicle && !hud.nearMerchStore && (
        <div className="look-hint fx-hint">CLICK TO LOOK AROUND</div>
      )}

      {hud.mode === 'vehicle' && hud.activeVehicle && (
        <UpsellFeed state={hud.upsell} vehicleId={hud.activeVehicle.id} />
      )}

      {hud.mode === 'vehicle' && hud.activeVehicle && hud.upsell && (
        <>
          {!hud.wasted && <DamageCoverCard state={hud.upsell} vehicleId={hud.activeVehicle.id} />}
          <NearbyItemCard
            state={hud.upsell}
            vehicle={hud.activeVehicle}
            mcpFleet={mcpFleet}
            hidden={hud.wasted || hud.radioWheelOpen}
          />
        </>
      )}

      {/* BOTTOM RIGHT: ACTIVE CAR, SPEEDOMETER & BOOKING CTA */}
      {hud.mode === 'vehicle' && hud.activeVehicle && (
        <div className="hud-bottom-right">
          {/* Active car: danger banner (fire / wreck only) + upgrades + booking strip */}
          <div className="fx-drive-stack">
            {/* engine fire only: once the car is wrecked the Wasted screen takes over (Enter continues) */}
            {activeCond && activeCond.stage === 'critical_fire' && !activeCond.isWrecked && (
              <div className="fx-danger-banner fire">
                <span className="fx-danger-dot" />
                {isMobile ? 'ENGINE FIRE · TAP FIX OR EXIT' : 'ENGINE FIRE · [F] REPAIR · [E] EXIT'}
              </div>
            )}

            {/* Current insurance tariff & price/day (same standard HUD card in blue) */}
            <div
              className={`fx-insurance-pill${activeProtectionTier > 0 ? ' active' : ' none'}`}
              title={
                activeProtectionDef?.deductibleText ||
                (activeProtectionTier === 0 ? 'No insurance tariff selected' : undefined)
              }
            >
              <div className="fx-ins-eyebrow">
                <span className="fx-ins-tag">
                  {activeProtectionTier > 0 ? (
                    <ShieldCheck size={11} className="fx-ins-icon" />
                  ) : (
                    <Shield size={11} className="fx-ins-icon" />
                  )}
                  INSURANCE
                </span>
                {activeProtectionTier > 0 && (
                  <span className="fx-ins-stars" aria-label={`${activeProtectionTier} of 3 stars`}>
                    {[1, 2, 3].map((s) => (
                      <Star
                        key={s}
                        size={9}
                        fill={s <= activeProtectionTier ? 'currentColor' : 'none'}
                        strokeWidth={2.2}
                      />
                    ))}
                  </span>
                )}
              </div>
              <div className="fx-ins-row">
                <span className="fx-ins-name">
                  {activeProtectionTier > 0
                    ? activeProtectionDef?.title ||
                      (activeProtectionTier >= 3
                        ? 'All inclusive'
                        : activeProtectionTier === 2
                          ? 'Smart protection'
                          : 'Basic protection')
                    : 'No tariff'}
                </span>
                <span className="fx-ins-price">
                  {activeProtectionTier > 0 && activeProtectionDef
                    ? shortPrice(activeProtectionDef)
                    : '€0/day'}
                </span>
              </div>
            </div>

            {/* Slim active car strip */}
            <div className="fx-drive-strip">
              <UpsellTray state={hud.upsell} vehicle={hud.activeVehicle} />
              <div className="fx-drive-name">{hud.activeVehicle.displayName}</div>
              <button
                type="button"
                className="fx-action primary"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenBooking(hud.activeVehicle!);
                }}
              >
                <kbd>B</kbd>BOOK
              </button>
            </div>
          </div>

          {/* Radial Sport Speedometer (chase view only: in the cockpit the car's own cluster shows it) */}
          {hud.cameraPerspective !== 'cockpit' && (
            <div className="speedometer-card">
              <svg viewBox="0 0 110 110" className="speedo-svg">
                <circle
                  cx="55"
                  cy="55"
                  r="42"
                  fill="none"
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="7"
                  strokeDasharray={`${arcSpan} ${arcCircumference}`}
                  strokeLinecap="round"
                  transform="rotate(140 55 55)"
                />
                <circle
                  cx="55"
                  cy="55"
                  r="42"
                  fill="none"
                  stroke={hud.isDrifting ? '#ffb703' : '#ff5f00'}
                  strokeWidth="7"
                  strokeDasharray={`${arcSpan} ${arcCircumference}`}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  transform="rotate(140 55 55)"
                  style={{ transition: 'stroke-dashoffset 60ms linear' }}
                />
                <circle
                  cx="55"
                  cy="55"
                  r="33"
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="3"
                  strokeDasharray={`${revSpan} ${revCircumference}`}
                  strokeLinecap="round"
                  transform="rotate(140 55 55)"
                />
                <circle
                  className="rev-arc"
                  cx="55"
                  cy="55"
                  r="33"
                  fill="none"
                  stroke={revColor}
                  strokeWidth="3"
                  strokeDasharray={`${revSpan} ${revCircumference}`}
                  strokeDashoffset={revOffset}
                  strokeLinecap="round"
                  transform="rotate(140 55 55)"
                />
              </svg>
              <div className="speedo-readout">
                <span className="speedo-value">{hud.speedKmh}</span>
                <span className="speedo-unit">KM/H</span>
              </div>
              <div className="speedo-footer">
                <span className="gear-badge">
                  <KeyRound size={10} /> {hud.gearLabel}
                </span>
                {hud.isDrifting && <span className="drift-badge">DRIFT</span>}
                {!hud.isDrifting && hud.isHandbraking && <span className="brake-badge">BRAKE</span>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
