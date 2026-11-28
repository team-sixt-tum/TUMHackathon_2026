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
import { DamageCoverCard, NearbyItemCard, UpsellFeed, UpsellTray, useUpsellVersion } from './UpsellHud';

interface HudProps {
  hud: HudSnapshot;
  mcpFleet: McpFleetState;
  isMobile?: boolean;
  onOpenBooking: (vehicle: VehicleConfig) => void;
  onRetryMcp: () => void;
  onChangeQuality: (quality: GraphicsQuality) => void;
  onToggleDebug: () => void;
  onToggleCamera: () => void;
  onEnterVehicle?: () => void;
  onClaimWasted?: () => void;
  onDebugCrash?: () => void;
  onDebugExplode?: () => void;
  onDebugRepair?: () => void;
  /** crossed the upgrade-run finish: fade the driving HUD out before the booking opens */
  finishing?: boolean;
}

function formatShortDateRange(pickupDate: string, returnDate: string): string {
  const fmt = (iso: string) => {
    const d = new Date(`${iso}T10:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  return `${fmt(pickupDate)} – ${fmt(returnDate)}`;
}

export const Hud: React.FC<HudProps> = ({
  hud,
  mcpFleet,
  isMobile = false,
  onOpenBooking,
  onRetryMcp,
  onChangeQuality,
  onToggleDebug,
  onToggleCamera,
  onEnterVehicle,
  onClaimWasted,
  onDebugCrash,
  onDebugExplode,
  onDebugRepair,
  finishing = false,
}) => {
  const [controlsOpen, setControlsOpen] = useState(!isMobile);
  useEffect(() => {
    if (isMobile) setControlsOpen(false);
  }, [isMobile]);
  const [showCarInfo, setShowCarInfo] = useState(false);
  const [trunkOpen, setTrunkOpen] = useState(false);
  const [collectedItems, setCollectedItems] = useState<CollectedWorldItem[]>(() =>
    collectedItemsStore.getItems()
  );
  const [nearbyDraft, setNearbyDraft] = useState<McpBookingDraft | null>(null);
  const [nearbyDraftLoading, setNearbyDraftLoading] = useState(false);

  useEffect(() => collectedItemsStore.subscribe(setCollectedItems), []);
  useUpsellVersion();
  const equippedTrunkCount = collectedItems.filter((i) => i.equipped).length;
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
  const nearbyMcpOffer = nearbyVehicleId ? mcpFleet.offersByVehicleId[nearbyVehicleId] ?? null : null;
  const activeMcpOffer = hud.activeVehicle ? mcpFleet.offersByVehicleId[hud.activeVehicle.id] ?? null : null;

  // Debounced live CreateBooking draft lookup when standing near a vehicle
  // so mileage plans & protection info appear right on the inspection card
  useEffect(() => {
    if (!nearbyMcpOffer) {
      setNearbyDraft(null);
      setNearbyDraftLoading(false);
      return;
    }

    const cached = sixtMcpStore.getCachedDraft(nearbyMcpOffer.offerMatrixId, nearbyMcpOffer.offerId);
    if (cached) {
      setNearbyDraft(cached);
      setNearbyDraftLoading(false);
      return;
    }

    let cancelled = false;
    setNearbyDraft(null);
    setNearbyDraftLoading(true);

    const timer = window.setTimeout(() => {
      sixtMcpStore
        .getOrCreateDraft(nearbyMcpOffer)
        .then((draft) => {
          if (!cancelled) {
            setNearbyDraft(draft);
            setNearbyDraftLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setNearbyDraftLoading(false);
          }
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [nearbyMcpOffer?.offerMatrixId, nearbyMcpOffer?.offerId]);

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

  const matchedCount = Object.keys(mcpFleet.offersByVehicleId).length;
  const mcpStatus: { tone: string; label: string; title: string; retry: boolean } =
    mcpFleet.status === 'ready' && mcpFleet.source !== 'snapshot'
      ? { tone: 'ok', label: 'LIVE', title: `Live SIXT MCP · ${mcpFleet.station?.title ?? 'Munich'} · ${matchedCount} offers`, retry: false }
      : mcpFleet.status === 'ready'
        ? { tone: 'warn', label: 'OFFLINE DATA', title: `Saved Munich offers. Live MCP: ${mcpFleet.liveError || 'unreachable'}. Click to retry.`, retry: true }
        : mcpFleet.status === 'loading'
          ? { tone: 'warn', label: 'SYNC', title: 'Syncing SIXT Munich offers', retry: false }
          : { tone: 'bad', label: 'MCP OFFLINE', title: mcpFleet.error || 'Click to retry', retry: true };
  const selectedMileage = nearbyDraft?.mileagePlans.find((m) => m.is_selected) ?? nearbyDraft?.mileagePlans[0];
  const smartProtection =
    nearbyDraft?.packages.find((p) => p.stars === 2) ??
    nearbyDraft?.packages.find((p) => p.price > 0);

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
      {!hud.wasted && (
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
                      Approach it and press <kbd>E</kbd> to enter
                    </>
                  )}
                </div>
              </>
            )}

            {currentLevel === 2 && (
              <>
                <div className="fx-level-title">ENTER THE ITEM DRIVE</div>
                <div className="fx-level-sub">Follow the arrow on the navigation system to find it</div>
              </>
            )}

            {currentLevel === 3 && (
              <>
                <div className="fx-level-title">COLLECT ITEMS</div>
                <div className="fx-level-sub">Drive over them &amp; follow the nav arrow to exit</div>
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
                <div className="fx-level-sub">Take your time to cruise · follow the nav arrow to the finish line</div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TOP LEFT: logo + one status line */}
      <div className="hud-top-left fx-top-left">
        <button
          type="button"
          className={`fx-status ${mcpStatus.tone}`}
          title={mcpStatus.title}
          onClick={(e) => {
            e.stopPropagation();
            if (mcpStatus.retry) onRetryMcp();
          }}
        >
          <span className="fx-dot" />
          {mcpStatus.tone !== 'ok' && <span>{mcpStatus.label}</span>}
          {hud.fleetLoadedCount < hud.fleetTotalCount && (
            <span className="fx-status-dim">
              {hud.fleetLoadedCount}/{hud.fleetTotalCount}
            </span>
          )}
        </button>
      </div>

      {/* TOP RIGHT: quality, fps, help */}
      <div className="hud-top-right">
        <div className="fx-toolbar">
          {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
            <button
              key={q}
              type="button"
              className={`fx-seg ${hud.quality === q ? 'active' : ''}`}
              title={`Graphics: ${q}`}
              onClick={(e) => {
                e.stopPropagation();
                onChangeQuality(q);
              }}
            >
              {q[0].toUpperCase()}
            </button>
          ))}
          <span className="fx-sep" />
          <button
            type="button"
            className={`fx-seg ${hud.debugMode ? 'active' : ''}`}
            title="FPS & debug (F3)"
            onClick={(e) => {
              e.stopPropagation();
              onToggleDebug();
            }}
          >
            <span className={`fx-fps ${hud.fps < 30 ? 'bad' : hud.fps < 50 ? 'warn' : 'ok'}`}>{hud.fps} FPS</span>
          </button>
          <button
            type="button"
            className={`fx-seg ${controlsOpen ? 'active' : ''}`}
            title="Controls"
            onClick={(e) => {
              e.stopPropagation();
              setControlsOpen((v) => !v);
            }}
          >
            ?
          </button>
        </div>

        {controlsOpen && (
          <div className="fx-keys">
            {(hud.mode === 'vehicle'
              ? [
                  ['W / S', 'Gas / Bremse'],
                  ['A / D', 'Lenken'],
                  ['SPACE', 'Handbremse / Drift'],
                  ['C', 'Kamera: ' + (hud.cameraPerspective === 'cockpit' ? 'Innen' : 'Außen')],
                  ['E', 'Aussteigen'],
                  ['F', 'SIXT Reparatur'],
                  ['I', 'Item-Info'],
                  ['Q', 'Upgrade abwerfen'],
                  ['B', 'Buchen'],
                  ['R', 'Radio-Rad'],
                  ['N', 'Nächster Song'],
                  ['M', 'Ton ' + (hud.audioMuted ? 'aus' : 'an')],
                ]
              : [
                  ['WASD', 'Laufen'],
                  ['SHIFT', 'Sprinten'],
                  ['SPACE', 'Springen'],
                  ['MAUS', 'Umschauen'],
                  ['E', 'Einsteigen'],
                  ['K', 'Sticker kleben'],
                  ['I', 'Auto-Infos'],
                  ['B', 'Buchen'],
                  ['R', 'Radio ' + (hud.radioOn ? 'an' : 'aus')],
                  ['N', 'Nächster Song'],
                  ['M', 'Ton ' + (hud.audioMuted ? 'aus' : 'an')],
                ]
            ).map(([k, label]) => (
              <span key={k} className="fx-key">
                <kbd>{k}</kbd>
                {label}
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
              MCP: <strong>{mcpFleet.totalOffers} offers</strong>
            </div>
            {activeCond && (
              <div>
                COND: <strong>{activeCondPct}% ({activeCond.stage})</strong>
              </div>
            )}
            {drivingStyle && (
              <div>
                STYLE: <strong>{drivingStyle.score}/100 · {drivingStyle.recommendedProtectionTier.toUpperCase()}</strong>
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
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM LEFT: DYNAMIC MINIMAP + COMPACT CONTROLS GUIDE */}
      <div className="hud-bottom-left">
        <Minimap
          playerX={hud.playerX}
          playerZ={hud.playerZ}
          playerYaw={hud.playerYaw}
          vehicles={hud.vehicles}
          currentStreet={hud.currentStreet}
          route={hud.upsell?.route}
          upsellMarkers={hud.upsell?.markers}
        />

      </div>

      {/* BOTTOM CENTER: minimal car card */}
      {hud.mode === 'character' && hud.nearbyVehicle && !hud.stickerWheelOpen && (
        <div className="fx-car-card">
          <div className="fx-car-main">
            <div className="fx-car-name">
              <span className={`fx-dot ${nearbyMcpOffer ? (mcpFleet.source === 'snapshot' ? 'warn' : 'ok') : 'dim'}`} />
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
              {nearbyMcpOffer
                ? formatMcpPrice(nearbyMcpOffer.pricePerDay, nearbyMcpOffer.currency)
                : `€${hud.nearbyVehicle.dailyPrice}`}
            </span>
            <span className="fx-price-unit">/TAG</span>
          </div>
          {showCarInfo && (
            <div className="fx-car-info">
              <div className="fx-info-row">
                <span>Typ</span>
                <b>{nearbyMcpOffer ? nearbyMcpOffer.bodyStyle : hud.nearbyVehicle.category}</b>
              </div>
              <div className="fx-info-row">
                <span>Zustand</span>
                <b>
                  {hud.nearbyVehicle.conditionPercent}%
                  {hud.nearbyVehicle.estimatedRepairCostEur > 0
                    ? ` · Schaden ca. €${hud.nearbyVehicle.estimatedRepairCostEur.toLocaleString('de-DE')}`
                    : ' · Neuwertig'}
                </b>
              </div>
              {nearbyMcpOffer && (
                <>
                  <div className="fx-info-row">
                    <span>Sitze · Koffer</span>
                    <b>
                      {nearbyMcpOffer.passengers} · {nearbyMcpOffer.bags}
                    </b>
                  </div>
                  <div className="fx-info-row">
                    <span>Getriebe</span>
                    <b>
                      {nearbyMcpOffer.transmission}
                      {nearbyMcpOffer.isElectric ? ' · Elektro' : nearbyMcpOffer.isHybrid ? ' · Hybrid' : ''}
                    </b>
                  </div>
                  {selectedMileage && (
                    <div className="fx-info-row">
                      <span>Kilometer</span>
                      <b>{selectedMileage.title}</b>
                    </div>
                  )}
                  {smartProtection && (
                    <div className="fx-info-row">
                      <span>Schutz</span>
                      <b>
                        {smartProtection.name} · {smartProtection.price_label}
                      </b>
                    </div>
                  )}
                  {nearbyDraftLoading && !selectedMileage && (
                    <div className="fx-info-row">
                      <span>Optionen</span>
                      <b>lädt…</b>
                    </div>
                  )}
                  <div className="fx-info-row">
                    <span>Station</span>
                    <b>{nearbyMcpOffer.pickupLocation || mcpFleet.station?.title || 'München'}</b>
                  </div>
                  {mcpFleet.returnStation && mcpFleet.returnStation.locationId !== mcpFleet.station?.locationId && (
                    <div className="fx-info-row">
                      <span>Rückgabe</span>
                      <b>{nearbyMcpOffer.returnLocation || mcpFleet.returnStation.title}</b>
                    </div>
                  )}
                  <div className="fx-info-row">
                    <span>Zeitraum</span>
                    <b>{formatShortDateRange(mcpFleet.pickupDate, mcpFleet.returnDate)}</b>
                  </div>
                  <div className="fx-info-row">
                    <span>Gesamt</span>
                    <b>
                      {formatMcpPrice(nearbyMcpOffer.priceTotal, nearbyMcpOffer.currency)} ({nearbyMcpOffer.rentalDays} Tage)
                    </b>
                  </div>
                </>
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

      {/* Subtle hint when pointer is unlocked while exploring */}
      {!isMobile && !hud.pointerLocked && hud.mode === 'character' && !hud.nearbyVehicle && (
        <div className="look-hint fx-hint">CLICK TO LOOK AROUND</div>
      )}

      {hud.mode === 'vehicle' && hud.activeVehicle && hud.upsell && (
        <>
          <UpsellFeed state={hud.upsell} vehicleId={hud.activeVehicle.id} />
          {!hud.wasted && <DamageCoverCard state={hud.upsell} vehicleId={hud.activeVehicle.id} />}
          <NearbyItemCard
            state={hud.upsell}
            vehicle={hud.activeVehicle}
            mcpFleet={mcpFleet}
            hidden={hud.wasted || hud.radioWheelOpen}
          />
        </>
      )}

      {/* BOTTOM RIGHT: DRIVING TELEMETRY, SPEEDOMETER & BOOKING CTA */}
      {hud.mode === 'vehicle' && hud.activeVehicle && (
        <div className="hud-bottom-right">
          {/* Active car: danger banner (fire / wreck only) + upgrades + booking strip */}
          <div className="fx-drive-stack">
            {activeCond && (activeCond.stage === 'critical_fire' || activeCond.isWrecked) && (
              <div className={`fx-danger-banner ${activeCond.isWrecked ? 'wrecked' : 'fire'}`}>
                <span className="fx-danger-dot" />
                {isMobile
                  ? activeCond.isWrecked
                    ? 'WRECKED · TAP FIX OR EXIT'
                    : 'ENGINE FIRE! · TAP FIX OR EXIT'
                  : activeCond.isWrecked
                    ? 'TOTALSCHADEN · [F] SIXT ERSATZ · [E] AUSSTEIGEN'
                    : 'MOTORBRAND! · [E] RAUS · [F] SIXT SERVICE'}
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
              {hud.upsell && <UpsellTray state={hud.upsell} vehicle={hud.activeVehicle} />}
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
