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
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { formatMcpPrice, sixtMcpStore } from '../mcp/sixtMcpService';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from '../types/game';
import { McpBookingDraft, McpFleetState } from '../types/mcp';
import { Minimap } from './Minimap';

interface HudProps {
  hud: HudSnapshot;
  mcpFleet: McpFleetState;
  onOpenBooking: (vehicle: VehicleConfig) => void;
  onRetryMcp: () => void;
  onChangeQuality: (quality: GraphicsQuality) => void;
  onToggleDebug: () => void;
  onToggleCamera: () => void;
  onResetVehicle: () => void;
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
  onOpenBooking,
  onRetryMcp,
  onChangeQuality,
  onToggleDebug,
  onToggleCamera,
  onResetVehicle,
}) => {
  const [controlsOpen, setControlsOpen] = useState(true);
  const [nearbyDraft, setNearbyDraft] = useState<McpBookingDraft | null>(null);
  const [nearbyDraftLoading, setNearbyDraftLoading] = useState(false);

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
  const selectedMileage = nearbyDraft?.mileagePlans.find((m) => m.is_selected) ?? nearbyDraft?.mileagePlans[0];
  const smartProtection =
    nearbyDraft?.packages.find((p) => p.stars === 2) ??
    nearbyDraft?.packages.find((p) => p.price > 0);

  return (
    <div className="hud-root">
      <div className={`screen-fade ${hud.fade ? 'on' : ''}`} />

      {hud.mapAttribution && <div className="map-attribution">{hud.mapAttribution}</div>}

      {hud.toast && (
        <div key={hud.toast.id} className="hud-toast">
          <span className="hud-toast-title">{hud.toast.title}</span>
          <span className="hud-toast-text">{hud.toast.text}</span>
        </div>
      )}

      {/* TOP LEFT: SIXT CITY BRANDING + LIVE MUNICH MCP STATUS */}
      <div className="hud-top-left">
        <div className="sixt-brand-badge">
          <div className="sixt-logo-box">SIXT</div>
          <div className="sixt-brand-text">
            <span className="sixt-brand-title">SIXT CITY</span>
            <span className="sixt-brand-sub">
              {hud.mapId === 'munich' ? 'LIVE MUNICH FLEET • MCP CONNECTED' : hud.mapSubtitle}
            </span>
          </div>
        </div>

        <div className="hud-status-pills">
          <div className="mode-pill">
            {hud.mode === 'vehicle' ? (
              <>
                <Car size={14} />
                <span>TEST DRIVE</span>
              </>
            ) : (
              <>
                <Compass size={14} />
                <span>{hud.isSprinting ? 'SPRINTING' : 'EXPLORING ON FOOT'}</span>
              </>
            )}
            <span style={{ opacity: 0.55 }}>•</span>
            <span>
              {hud.fleetLoadedCount < hud.fleetTotalCount
                ? `LOADING FLEET ${hud.fleetLoadedCount}/${hud.fleetTotalCount}`
                : `${hud.fleetTotalCount} CARS`}
            </span>
          </div>

          {mcpFleet.status === 'ready' && mcpFleet.source !== 'snapshot' && (
            <div className="mcp-status-pill live" title={mcpFleet.station?.formattedAddress || 'SIXT Munich MCP'}>
              <span className="mcp-live-dot" />
              <Wifi size={12} />
              <span>
                LIVE MUNICH MCP • {mcpFleet.station?.title || 'Munich Airport'} ({matchedCount}/{hud.fleetTotalCount})
              </span>
            </div>
          )}

          {mcpFleet.status === 'ready' && mcpFleet.source === 'snapshot' && (
            <button
              type="button"
              className="mcp-status-pill loading"
              onClick={(e) => {
                e.stopPropagation();
                onRetryMcp();
              }}
              title={`Real captured Munich Airport MCP data (116 offers). Live MCP retry failed: ${mcpFleet.liveError || 'unreachable'}. Click to retry live.`}
            >
              <span className="mcp-live-dot" style={{ background: '#fbbf24', boxShadow: '0 0 8px #fbbf24' }} />
              <Wifi size={12} />
              <span>
                MUNICH MCP (SNAPSHOT) • {matchedCount}/{hud.fleetTotalCount}
              </span>
              <RefreshCw size={11} />
            </button>
          )}

          {mcpFleet.status === 'loading' && (
            <div className="mcp-status-pill loading">
              <Loader2 size={12} className="spin-icon" />
              <span>
                SYNCING MUNICH MCP
                {mcpFleet.totalPages > 0 ? ` ${mcpFleet.loadedPages}/${mcpFleet.totalPages}` : '...'}
              </span>
            </div>
          )}

          {mcpFleet.status === 'error' && (
            <button
              type="button"
              className="mcp-status-pill offline"
              onClick={(e) => {
                e.stopPropagation();
                onRetryMcp();
              }}
              title={mcpFleet.error || 'Click to retry SIXT MCP connection'}
            >
              <WifiOff size={12} />
              <span>
                MCP OFFLINE
                {mcpFleet.error ? ` (${mcpFleet.error.slice(0, 38)})` : ''} • RETRY
              </span>
              <RefreshCw size={11} />
            </button>
          )}
        </div>
      </div>

      {/* TOP RIGHT: GRAPHICS QUALITY & DEBUG TELEMETRY */}
      <div className="hud-top-right">
        <div className="hud-toolbar">
          <div className="quality-switcher" title="Graphics Quality Preset">
            <SlidersHorizontal size={13} className="toolbar-icon" />
            {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
              <button
                key={q}
                type="button"
                className={`quality-btn ${hud.quality === q ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeQuality(q);
                }}
              >
                {q.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`icon-pill-btn ${hud.debugMode ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleDebug();
            }}
            title="Toggle FPS & Debug Info (F3)"
          >
            <Gauge size={14} />
            <span>{hud.debugMode ? `${hud.fps} FPS` : 'FPS'}</span>
          </button>

          <button
            type="button"
            className={`icon-pill-btn ${controlsOpen ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setControlsOpen((v) => !v);
            }}
            title="Toggle Controls Guide"
          >
            <HelpCircle size={14} />
          </button>
        </div>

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
        />

        {controlsOpen && (
          <div className="controls-guide">
            <div className="controls-title">
              {hud.mode === 'vehicle' ? 'DRIVING CONTROLS' : 'CONTROLS'}
            </div>
            {hud.mode === 'vehicle' ? (
              <div className="controls-grid">
                <span><kbd>W</kbd><kbd>S</kbd> Drive / Brake</span>
                <span><kbd>A</kbd><kbd>D</kbd> Steer</span>
                <span><kbd>Space</kbd> Handbrake / Drift</span>
                <span><kbd>C</kbd> View: {hud.cameraPerspective.toUpperCase()}</span>
                <span><kbd>E</kbd> Exit Car</span>
                <span><kbd>X</kbd> Reset Car</span>
                <span><kbd>B</kbd> Book in Munich</span>
                <span><kbd>M</kbd> Sound {hud.audioMuted ? 'Off' : 'On'}</span>
                <span><kbd>R</kbd> Radio Wheel</span>
                <span><kbd>N</kbd> Next Song</span>
              </div>
            ) : (
              <div className="controls-grid">
                <span><kbd>WASD</kbd> Walk</span>
                <span><kbd>Shift</kbd> Sprint</span>
                <span><kbd>Space</kbd> Jump</span>
                <span><kbd>Mouse</kbd> Look Around</span>
                <span><kbd>E</kbd> Enter Nearby Car</span>
                <span><kbd>B</kbd> Live SIXT Details / Book</span>
                <span><kbd>M</kbd> Sound {hud.audioMuted ? 'Off' : 'On'}</span>
                <span><kbd>R</kbd> Radio {hud.radioOn ? 'On' : 'Off'}</span>
                <span><kbd>N</kbd> Next Song</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM CENTER: LIVE SIXT MUNICH MCP VEHICLE INSPECTION CARD */}
      {hud.mode === 'character' && hud.nearbyVehicle && (
        <div className="interaction-prompt mcp-vehicle-card">
          <div className="mcp-card-topbar">
            <div className={`mcp-source-tag ${nearbyMcpOffer ? (mcpFleet.source === 'snapshot' ? 'loading' : 'live') : mcpFleet.status === 'loading' ? 'loading' : 'fallback'}`}>
              {nearbyMcpOffer ? (
                <>
                  <span
                    className="mcp-live-dot"
                    style={
                      mcpFleet.source === 'snapshot'
                        ? { background: '#fbbf24', boxShadow: '0 0 8px #fbbf24' }
                        : undefined
                    }
                  />
                  <span>
                    {mcpFleet.source === 'snapshot'
                      ? 'SIXT MUNICH MCP (SNAPSHOT)'
                      : 'LIVE SIXT MUNICH MCP'}
                  </span>
                </>
              ) : mcpFleet.status === 'loading' ? (
                <>
                  <Loader2 size={11} className="spin-icon" />
                  <span>LOADING MUNICH OFFER...</span>
                </>
              ) : (
                <span>LOCAL FLEET FALLBACK</span>
              )}
            </div>

            <div className="mcp-station-meta">
              <MapPin size={11} />
              <span>{nearbyMcpOffer?.pickupLocation || mcpFleet.station?.title || 'Munich Airport'}</span>
              <span className="meta-sep">•</span>
              <span>{formatShortDateRange(mcpFleet.pickupDate, mcpFleet.returnDate)}</span>
            </div>
          </div>

          <div className="mcp-card-body">
            {nearbyMcpOffer?.imageUrl && (
              <div className="mcp-car-thumb">
                <img src={nearbyMcpOffer.imageUrl} alt={nearbyMcpOffer.title} />
              </div>
            )}

            <div className="mcp-car-details">
              <div className="mcp-car-eyebrow">
                <span className="prompt-category">
                  {nearbyMcpOffer ? nearbyMcpOffer.bodyStyle : hud.nearbyVehicle.category}
                </span>
                {nearbyMcpOffer && (
                  <span className="mcp-acriss-pill" title="SIXT Offer / ACRISS Code">
                    {nearbyMcpOffer.acrissCode}
                  </span>
                )}
                {nearbyMcpOffer && nearbyMcpOffer.alternativeOffersCount > 1 && (
                  <span className="mcp-alt-count">
                    {nearbyMcpOffer.alternativeOffersCount} Munich offers
                  </span>
                )}
              </div>

              <div className="prompt-title">
                {nearbyMcpOffer ? nearbyMcpOffer.title : hud.nearbyVehicle.displayName}
              </div>

              <div className="mcp-car-subtitle">
                {nearbyMcpOffer ? (
                  <>
                    <span>{nearbyMcpOffer.subtitle}</span>
                    {nearbyMcpOffer.title.toLowerCase() !== hud.nearbyVehicle.displayName.toLowerCase() && (
                      <span className="mcp-glb-note"> • 3D: {hud.nearbyVehicle.displayName}</span>
                    )}
                  </>
                ) : (
                  <span>{hud.nearbyVehicle.category}</span>
                )}
              </div>

              {nearbyMcpOffer && (
                <div className="mcp-specs-chips">
                  <span className="mcp-chip">
                    <Users size={11} /> {nearbyMcpOffer.passengers} Seats
                  </span>
                  <span className="mcp-chip">
                    <Briefcase size={11} /> {nearbyMcpOffer.bags} Bags
                  </span>
                  <span className="mcp-chip">{nearbyMcpOffer.transmission}</span>
                  {nearbyMcpOffer.isElectric ? (
                    <span className="mcp-chip ev">
                      <Zap size={11} /> Electric
                    </span>
                  ) : nearbyMcpOffer.isHybrid ? (
                    <span className="mcp-chip hybrid">
                      <Fuel size={11} /> Hybrid
                    </span>
                  ) : null}
                  {selectedMileage && (
                    <span className="mcp-chip accent">
                      {selectedMileage.title} incl.
                    </span>
                  )}
                  {smartProtection && (
                    <span className="mcp-chip">
                      <ShieldCheck size={11} /> {smartProtection.name} ({smartProtection.price_label})
                    </span>
                  )}
                  {nearbyDraftLoading && !selectedMileage && (
                    <span className="mcp-chip muted">
                      <Loader2 size={10} className="spin-icon" /> Loading km & protection...
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="mcp-price-col">
              {nearbyMcpOffer ? (
                <>
                  <div className="mcp-price-day">
                    {formatMcpPrice(nearbyMcpOffer.pricePerDay, nearbyMcpOffer.currency)}
                  </div>
                  <div className="mcp-price-unit">/ day</div>
                  <div className="mcp-price-total">
                    {formatMcpPrice(nearbyMcpOffer.priceTotal, nearbyMcpOffer.currency)} total ({nearbyMcpOffer.rentalDays}d)
                  </div>
                </>
              ) : (
                <>
                  <div className="mcp-price-day">€{hud.nearbyVehicle.dailyPrice}</div>
                  <div className="mcp-price-unit">/ day</div>
                </>
              )}
            </div>
          </div>

          <div className="prompt-meta mcp-card-actions">
            <span className="prompt-cta">
              <kbd>E</kbd> Test Drive
            </span>
            <button
              type="button"
              className="prompt-book-btn"
              onClick={(e) => {
                e.stopPropagation();
                const cfg = VEHICLE_REGISTRY.find((v) => v.id === hud.nearbyVehicle!.id);
                if (cfg) onOpenBooking(cfg);
              }}
            >
              <Sparkles size={13} />
              <span>Book in Munich</span>
              <kbd>B</kbd>
            </button>
          </div>
        </div>
      )}

      {/* Subtle hint when pointer is unlocked while exploring */}
      {!hud.pointerLocked && hud.mode === 'character' && !hud.nearbyVehicle && (
        <div className="look-hint">Click canvas or drag mouse to orbit camera • Walk up to any SIXT car for live Munich MCP data</div>
      )}

      {/* BOTTOM RIGHT: DRIVING TELEMETRY, SPEEDOMETER & BOOKING CTA */}
      {hud.mode === 'vehicle' && hud.activeVehicle && (
        <div className="hud-bottom-right">
          {/* Active Vehicle Card + Prominent "Book This Car" CTA */}
          <div className="active-car-card">
            <div className="active-car-header">
              <div>
                <div className="active-car-cat">
                  {activeMcpOffer
                    ? `MUNICH • ${activeMcpOffer.bodyStyle.toUpperCase()} • ${activeMcpOffer.acrissCode}`
                    : hud.activeVehicle.category}
                </div>
                <div className="active-car-name">
                  {activeMcpOffer ? activeMcpOffer.title : hud.activeVehicle.displayName}
                </div>
              </div>
              <div className="active-car-price">
                <span className="price-amount">
                  {activeMcpOffer
                    ? formatMcpPrice(activeMcpOffer.pricePerDay, activeMcpOffer.currency)
                    : `€${hud.activeVehicle.dailyPrice}`}
                </span>
                <span className="price-unit">/ day</span>
              </div>
            </div>

            <div className="active-car-actions">
              <button
                type="button"
                className="book-now-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenBooking(hud.activeVehicle!);
                }}
              >
                <Sparkles size={16} />
                <span>Book in Munich</span>
                <kbd className="btn-kbd">B</kbd>
              </button>

              <button
                type="button"
                className="secondary-drive-btn camera-mode-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCamera();
                }}
                title="Switch Camera: Chase / Cockpit (C)"
              >
                <Camera size={14} />
                <span>{hud.cameraPerspective === 'cockpit' ? 'IN' : '3RD'}</span>
              </button>

              <button
                type="button"
                className="secondary-drive-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onResetVehicle();
                }}
                title="Reset Vehicle Upright (X)"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          {/* Radial Sport Speedometer */}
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
        </div>
      )}
    </div>
  );
};
