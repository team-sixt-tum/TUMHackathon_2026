import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VEHICLE_REGISTRY } from './config/vehicleRegistry';
import { GameEngine } from './engine/GameEngine';
import { sixtMcpStore } from './mcp/sixtMcpService';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from './types/game';
import { McpFleetState } from './types/mcp';
import { BookingModal } from './ui/BookingModal';
import { Hud } from './ui/Hud';
import { LoadingScreen } from './ui/LoadingScreen';

const INITIAL_HUD: HudSnapshot = {
  ready: false,
  mode: 'character',
  cameraPerspective: 'chase',
  speedKmh: 0,
  gearLabel: 'P',
  rpmRatio: 0,
  isDrifting: false,
  isHandbraking: false,
  isSprinting: false,
  toast: null,
  fade: false,
  audioMuted: false,
  radioOn: false,
  playerX: 10,
  playerZ: -43.5,
  playerYaw: 0,
  cameraYaw: Math.PI,
  currentStreet: 'SIXT Flagship Station',
  activeVehicle: null,
  nearbyVehicle: null,
  vehicles: [],
  fleetLoadedCount: 0,
  fleetTotalCount: 15,
  fps: 60,
  pointerLocked: false,
  quality: 'high',
  debugMode: false,
};

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mcpFleet, setMcpFleet] = useState<McpFleetState>(() => sixtMcpStore.getState());
  const [hasEnteredWorld, setHasEnteredWorld] = useState(false);
  const [bookingVehicle, setBookingVehicle] = useState<VehicleConfig | null>(null);
  const [initError, setInitError] = useState<string | null>(null);

  // Load live Sixt Munich MCP offers in background right on startup
  useEffect(() => {
    const unsubscribe = sixtMcpStore.subscribe(setMcpFleet);
    void sixtMcpStore.ensureMunichLoaded();
    return unsubscribe;
  }, []);

  // Mount Three.js + Rapier GameEngine once; React state updates never recreate the 3D scene
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new GameEngine(container, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;
    // React StrictMode mounts twice in dev; ignore results from the discarded engine.
    let cancelled = false;

    engine
      .init('high')
      .then(() => {
        if (cancelled) return;
        engine.setPausedForMenu(true);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to initialize SIXT City:', err);
        setInitError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keyboard shortcut 'B' while driving or standing next to a car opens live MCP booking details
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyB' && hasEnteredWorld && !bookingVehicle) {
        if (hud.mode === 'vehicle' && hud.activeVehicle) {
          e.preventDefault();
          setBookingVehicle(hud.activeVehicle);
          engineRef.current?.setPausedForMenu(true);
        } else if (hud.mode === 'character' && hud.nearbyVehicle) {
          const matched = VEHICLE_REGISTRY.find((v) => v.id === hud.nearbyVehicle!.id);
          if (matched) {
            e.preventDefault();
            setBookingVehicle(matched);
            engineRef.current?.setPausedForMenu(true);
          }
        }
      }
      if (e.code === 'Escape' && bookingVehicle) {
        setBookingVehicle(null);
        engineRef.current?.setPausedForMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasEnteredWorld, bookingVehicle, hud.mode, hud.activeVehicle, hud.nearbyVehicle]);

  const handleStartWorld = useCallback(() => {
    setHasEnteredWorld(true);
    engineRef.current?.setPausedForMenu(false);
    engineRef.current?.startAudio();
    engineRef.current?.requestPointerLock();
  }, []);

  const handleCanvasClick = useCallback(() => {
    if (hasEnteredWorld && !bookingVehicle) {
      engineRef.current?.startAudio();
      engineRef.current?.requestPointerLock();
    }
  }, [hasEnteredWorld, bookingVehicle]);

  const handleOpenBooking = useCallback((vehicle: VehicleConfig) => {
    setBookingVehicle(vehicle);
    engineRef.current?.setPausedForMenu(true);
  }, []);

  const handleCloseBooking = useCallback(() => {
    setBookingVehicle(null);
    engineRef.current?.setPausedForMenu(false);
  }, []);

  const handleChangeQuality = useCallback((quality: GraphicsQuality) => {
    engineRef.current?.setQuality(quality);
  }, []);

  const handleToggleDebug = useCallback(() => {
    engineRef.current?.toggleDebugMode();
  }, []);

  const handleToggleCamera = useCallback(() => {
    engineRef.current?.toggleCameraPerspective();
  }, []);

  const handleResetVehicle = useCallback(() => {
    engineRef.current?.resetActiveVehicle();
  }, []);

  return (
    <div className="app-viewport">
      <div
        ref={containerRef}
        className="webgl-canvas-container"
        onClick={handleCanvasClick}
      />

      {initError && (
        <div className="error-banner">
          <strong>Engine Error:</strong> {initError}
        </div>
      )}

      {!hasEnteredWorld && (
        <LoadingScreen ready={hud.ready} onStart={handleStartWorld} />
      )}

      {hasEnteredWorld && (
        <Hud
          hud={hud}
          mcpFleet={mcpFleet}
          onOpenBooking={handleOpenBooking}
          onRetryMcp={() => void sixtMcpStore.loadMunichOffers()}
          onChangeQuality={handleChangeQuality}
          onToggleDebug={handleToggleDebug}
          onToggleCamera={handleToggleCamera}
          onResetVehicle={handleResetVehicle}
        />
      )}

      {bookingVehicle && (
        <BookingModal
          vehicle={bookingVehicle}
          mcpFleet={mcpFleet}
          onClose={handleCloseBooking}
        />
      )}
    </div>
  );
};

export default App;
