import React, { useState } from 'react';
import {
  Camera,
  Car,
  Compass,
  Gauge,
  HelpCircle,
  KeyRound,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from '../types/game';
import { Minimap } from './Minimap';

interface HudProps {
  hud: HudSnapshot;
  onOpenBooking: (vehicle: VehicleConfig) => void;
  onChangeQuality: (quality: GraphicsQuality) => void;
  onToggleDebug: () => void;
  onToggleCamera: () => void;
  onResetVehicle: () => void;
}

export const Hud: React.FC<HudProps> = ({
  hud,
  onOpenBooking,
  onChangeQuality,
  onToggleDebug,
  onToggleCamera,
  onResetVehicle,
}) => {
  const [controlsOpen, setControlsOpen] = useState(true);

  const speedPct = Math.min(1, hud.speedKmh / (hud.activeVehicle?.physics.maxSpeedKmh ?? 160));
  const arcCircumference = 2 * Math.PI * 42;
  const arcSpan = arcCircumference * 0.72;
  const dashOffset = arcSpan * (1 - speedPct);
  // Inner rev arc
  const revCircumference = 2 * Math.PI * 33;
  const revSpan = revCircumference * 0.72;
  const revOffset = revSpan * (1 - Math.min(1, hud.rpmRatio));
  const revColor = hud.rpmRatio > 0.9 ? '#ff3b30' : hud.rpmRatio > 0.78 ? '#ffb347' : '#f4f1e8';

  return (
    <div className="hud-root">
      <div className={`screen-fade ${hud.fade ? 'on' : ''}`} />

      {hud.toast && (
        <div key={hud.toast.id} className="hud-toast">
          <span className="hud-toast-title">{hud.toast.title}</span>
          <span className="hud-toast-text">{hud.toast.text}</span>
        </div>
      )}
      {/* TOP LEFT: SIXT CITY BRANDING */}
      <div className="hud-top-left">
        <div className="sixt-brand-badge">
          <div className="sixt-logo-box">SIXT</div>
          <div className="sixt-brand-text">
            <span className="sixt-brand-title">SIXT CITY</span>
            <span className="sixt-brand-sub">MIAMI BEACH • OPEN WORLD</span>
          </div>
        </div>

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
                <span><kbd>B</kbd> Book This Car</span>
                <span><kbd>M</kbd> Sound {hud.audioMuted ? 'Off' : 'On'}</span>
                <span><kbd>R</kbd> Radio {hud.radioOn ? 'On' : 'Off'}</span>
                <span><kbd>N</kbd> Next Song</span>
              </div>
            ) : (
              <div className="controls-grid">
                <span><kbd>WASD</kbd> Walk</span>
                <span><kbd>Shift</kbd> Sprint</span>
                <span><kbd>Space</kbd> Jump</span>
                <span><kbd>Mouse</kbd> Look Around</span>
                <span><kbd>E</kbd> Enter Nearby Car</span>
                <span><kbd>M</kbd> Sound {hud.audioMuted ? 'Off' : 'On'}</span>
                <span><kbd>R</kbd> Radio {hud.radioOn ? 'On' : 'Off'}</span>
                <span><kbd>N</kbd> Next Song</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM CENTER: CONTEXTUAL VEHICLE INTERACTION PROMPT */}
      {hud.mode === 'character' && hud.nearbyVehicle && (
        <div className="interaction-prompt">
          <div className="prompt-category">{hud.nearbyVehicle.category}</div>
          <div className="prompt-title">{hud.nearbyVehicle.displayName}</div>
          <div className="prompt-meta">
            <span className="prompt-price">${hud.nearbyVehicle.dailyPrice} / day</span>
            <span className="prompt-cta">
              <kbd>E</kbd> Press E to test drive
            </span>
          </div>
        </div>
      )}

      {/* Subtle hint when pointer is unlocked while exploring */}
      {!hud.pointerLocked && hud.mode === 'character' && !hud.nearbyVehicle && (
        <div className="look-hint">Click canvas or drag mouse to orbit camera • Walk to a SIXT car</div>
      )}

      {/* BOTTOM RIGHT: DRIVING TELEMETRY, SPEEDOMETER & BOOKING CTA */}
      {hud.mode === 'vehicle' && hud.activeVehicle && (
        <div className="hud-bottom-right">
          {/* Active Vehicle Card + Prominent "Book This Car" CTA */}
          <div className="active-car-card">
            <div className="active-car-header">
              <div>
                <div className="active-car-cat">{hud.activeVehicle.category}</div>
                <div className="active-car-name">{hud.activeVehicle.displayName}</div>
              </div>
              <div className="active-car-price">
                <span className="price-amount">${hud.activeVehicle.dailyPrice}</span>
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
                <span>Book this car</span>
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
