import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookingCameraAngle } from './booking/BookingShowroomScene';
import { VEHICLE_REGISTRY } from './config/vehicleRegistry';
import { GameEngine } from './engine/GameEngine';
import { sixtMcpStore } from './mcp/sixtMcpService';
import { BookingSuccessPayload } from './types/booking';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from './types/game';
import { McpFleetState } from './types/mcp';
import { BookingModal, BookingStep } from './ui/BookingModal';
import { BookingSuccessOutro } from './ui/BookingSuccessOutro';
import { CaraCall } from './ui/CaraCall';
import { Hud } from './ui/Hud';
import { IntroCutscene, IntroTrip } from './ui/IntroCutscene';
import { LoadingScreen } from './ui/LoadingScreen';
import { RadioWheel } from './ui/RadioWheel';
import { AdvisorCallMode, VoiceAdvisorOverlay } from './ui/VoiceAdvisorOverlay';
import { AdvisorHandoffPayload } from './advisor/advisorBookingController';
import { getMapIdFromUrl } from './world/GameMap';

/** Map chosen via ?map=munich|miami (Munich is the default) */
const MAP_ID = getMapIdFromUrl();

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
  radioTrackIndex: 0,
  radioWheelOpen: false,
  radioWheelSelected: 0,
  playerX: 10,
  playerZ: -43.5,
  playerYaw: 0,
  cameraYaw: Math.PI,
  currentStreet: 'SIXT Flagship Station',
  activeVehicle: null,
  activeVehicleCondition: null,
  drivingStyle: null,
  impactFlash: 0,
  nearbyVehicle: null,
  vehicles: [],
  loadProgress: 0,
  loadStage: 'Starting engine',
  mapId: 'munich',
  mapSubtitle: '',
  mapAttribution: null,
  fleetLoadedCount: 0,
  fleetTotalCount: 15,
  fps: 60,
  pointerLocked: false,
  quality: 'high',
  debugMode: false,
  upsell: null,
};

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mcpFleet, setMcpFleet] = useState<McpFleetState>(() => sixtMcpStore.getState());
  const [hasEnteredWorld, setHasEnteredWorld] = useState(false);
  const [introActive, setIntroActive] = useState(false);
  const [advisorMode, setAdvisorMode] = useState<AdvisorCallMode | null>(null);
  const [advisorClosing, setAdvisorClosing] = useState(false);
  const advisorCloseTimerRef = useRef<number | null>(null);
  const advisorAutoCalledRef = useRef(false);
  const [bookingVehicle, setBookingVehicle] = useState<VehicleConfig | null>(null);
  const [bookingInitialStep, setBookingInitialStep] = useState<BookingStep>(0);
  const [bookingSuccess, setBookingSuccess] = useState<BookingSuccessPayload | null>(null);

  const openAdvisor = useCallback((nextMode: AdvisorCallMode) => {
    if (advisorCloseTimerRef.current !== null) {
      window.clearTimeout(advisorCloseTimerRef.current);
      advisorCloseTimerRef.current = null;
    }
    setAdvisorClosing(false);
    setAdvisorMode(nextMode);
  }, []);

  const closeAdvisorAnimated = useCallback(() => {
    setAdvisorMode((cur) => {
      if (!cur) return null;
      setAdvisorClosing(true);
      if (advisorCloseTimerRef.current !== null) {
        window.clearTimeout(advisorCloseTimerRef.current);
      }
      advisorCloseTimerRef.current = window.setTimeout(() => {
        advisorCloseTimerRef.current = null;
        setAdvisorClosing(false);
        setAdvisorMode(null);
      }, 380);
      return cur;
    });
  }, []);

  useEffect(
    () => () => {
      if (advisorCloseTimerRef.current !== null) window.clearTimeout(advisorCloseTimerRef.current);
    },
    []
  );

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

    let cancelled = false;
    const engine = new GameEngine(container, (snapshot) => {
      if (!cancelled) {
        setHud(snapshot);
      }
    });
    engineRef.current = engine;

    engine
      .init('high', MAP_ID)
      .then(() => {
        if (!cancelled) {
          engine.setPausedForMenu(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('SIXT City init notice:', err);
        }
      });

    return () => {
      cancelled = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleOpenBooking = useCallback((vehicle: VehicleConfig, initialStep: BookingStep = 0) => {
    // police cars can be driven off the kerb, but SIXT does not rent them out
    if (vehicle.isPolice) return;
    setAdvisorMode(null);
    setBookingInitialStep(initialStep);
    setBookingVehicle(vehicle);
    engineRef.current?.setPausedForMenu(true);
    engineRef.current?.startBookingShowroom(vehicle.id);
  }, []);

  const handleAdvisorReadyForDriver = useCallback(
    (payload: AdvisorHandoffPayload) => {
      // Jump straight to the Driver step (step 2) with all voice-selected options already saved in the MCP draft
      handleOpenBooking(payload.vehicle, 2);
    },
    [handleOpenBooking]
  );

  const handleCloseBooking = useCallback(() => {
    setBookingVehicle(null);
    engineRef.current?.stopBookingShowroom();
    engineRef.current?.setPausedForMenu(false);
  }, []);

  const handleBookingCameraAngle = useCallback((angle: BookingCameraAngle) => {
    engineRef.current?.setBookingCameraAngle(angle);
  }, []);

  const handleBookingConfirmed = useCallback((payload: BookingSuccessPayload) => {
    setAdvisorMode(null);
    setBookingVehicle(null);
    setBookingSuccess(payload);
    engineRef.current?.setPausedForMenu(true, true);
    engineRef.current?.startDriveOffCutscene(payload.vehicle.id);
  }, []);

  const handleReplayOutro = useCallback(() => {
    engineRef.current?.replayDriveOffCutscene();
  }, []);

  // Upgrade run finish: the driving HUD (minimap first) fades out, letterbox bars slide in and the
  // booking page opens for the car you crossed the line with
  const [finishing, setFinishing] = useState<{ seq: number; count: number } | null>(null);
  const lastFinishSeq = useRef(0);
  const finishTimers = useRef<number[]>([]);
  const finishSeq = hud.upsell?.finish?.seq ?? 0;
  useEffect(() => {
    const f = hud.upsell?.finish;
    const vehicle = hud.activeVehicle;
    if (!f || f.seq === lastFinishSeq.current) return;
    lastFinishSeq.current = f.seq;
    if (!vehicle || bookingVehicle || bookingSuccess) return;
    setFinishing({ seq: f.seq, count: f.count });
    finishTimers.current.push(
      window.setTimeout(() => handleOpenBooking(vehicle), 1150),
      window.setTimeout(() => setFinishing(null), 1900)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishSeq]);
  useEffect(() => () => finishTimers.current.forEach((t) => window.clearTimeout(t)), []);

  const handleKeepCruising = useCallback(() => {
    setBookingSuccess(null);
    engineRef.current?.stopDriveOffCutscene(true);
    engineRef.current?.requestPointerLock();
  }, []);

  // Clara automatically rings the player's iPhone once after ~30 seconds in Munich
  useEffect(() => {
    if (!hasEnteredWorld || bookingVehicle || bookingSuccess || advisorMode !== null) return;
    if (advisorAutoCalledRef.current) return;
    const timer = window.setTimeout(() => {
      if (advisorAutoCalledRef.current) return;
      advisorAutoCalledRef.current = true;
      openAdvisor('incoming');
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [hasEnteredWorld, bookingVehicle, bookingSuccess, advisorMode, openAdvisor]);

  // Keyboard shortcuts: 'B' opens booking showroom, 'P' answers / calls / hangs up Clara, 'Esc' declines incoming call
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'KeyP' && hasEnteredWorld && !bookingVehicle && !bookingSuccess) {
        e.preventDefault();
        if (e.repeat) return;
        advisorAutoCalledRef.current = true;
        if (advisorMode === 'active' && !advisorClosing) {
          closeAdvisorAnimated();
        } else {
          openAdvisor('active');
        }
        return;
      }
      if (e.code === 'Escape' && advisorMode === 'incoming' && !advisorClosing) {
        e.preventDefault();
        closeAdvisorAnimated();
        return;
      }
      if (e.code === 'KeyB' && hasEnteredWorld && !bookingVehicle && !bookingSuccess) {
        if (hud.mode === 'vehicle' && hud.activeVehicle) {
          e.preventDefault();
          handleOpenBooking(hud.activeVehicle);
        } else if (hud.mode === 'character' && hud.nearbyVehicle) {
          const matched = VEHICLE_REGISTRY.find((v) => v.id === hud.nearbyVehicle!.id);
          if (matched) {
            e.preventDefault();
            handleOpenBooking(matched);
          }
        }
      }
      if (e.code === 'Escape' && bookingVehicle) {
        handleCloseBooking();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    hasEnteredWorld,
    advisorMode,
    advisorClosing,
    openAdvisor,
    closeAdvisorAnimated,
    bookingVehicle,
    bookingSuccess,
    hud.mode,
    hud.activeVehicle,
    hud.nearbyVehicle,
    handleOpenBooking,
    handleCloseBooking,
  ]);

  // PLAY opens the phone-call cutscene; the world only unpauses once the call is over
  const handlePlay = useCallback(() => {
    setIntroActive(true);
  }, []);

  const handleIntroComplete = useCallback((trip: IntroTrip | null) => {
    if (trip) {
      void sixtMcpStore.loadMunichOffers({
        pickupDate: trip.pickupDate,
        returnDate: trip.returnDate,
        locationId: trip.locationId,
        station: trip.station,
        returnStation: trip.returnStation,
      });
    }
    engineRef.current?.stopIntroCutscene();
    setIntroActive(false);
    setHasEnteredWorld(true);
    engineRef.current?.setPausedForMenu(false);
    engineRef.current?.startAudio();
    engineRef.current?.requestPointerLock();
  }, []);

  const handleCanvasClick = useCallback(() => {
    if (hasEnteredWorld && !bookingVehicle && !bookingSuccess) {
      engineRef.current?.startAudio();
      engineRef.current?.requestPointerLock();
    }
  }, [hasEnteredWorld, bookingVehicle, bookingSuccess]);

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

  const handleDebugCrash = useCallback(() => {
    engineRef.current?.simulateCrashOnActiveVehicle(36);
  }, []);

  const handleDebugExplode = useCallback(() => {
    engineRef.current?.simulateExplosionOnActiveVehicle();
  }, []);

  const handleDebugRepair = useCallback(() => {
    engineRef.current?.repairActiveOrNearestVehicle();
  }, []);

  return (
    <div className="app-viewport">
      <div
        ref={containerRef}
        className="webgl-canvas-container"
        onClick={handleCanvasClick}
      />

      {introActive && (
        <IntroCutscene engine={engineRef.current} mcpFleet={mcpFleet} onComplete={handleIntroComplete} />
      )}

      {!hasEnteredWorld && !introActive && (
        <LoadingScreen
          ready={hud.ready}
          mapId={MAP_ID}
          progress={hud.loadProgress}
          stage={hud.loadStage}
          onStart={handlePlay}
        />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && (
        <Hud
          hud={hud}
          mcpFleet={mcpFleet}
          advisorActive={advisorMode === 'active'}
          onOpenBooking={handleOpenBooking}
          onRetryMcp={() => void sixtMcpStore.loadMunichOffers()}
          finishing={finishing !== null}
          onChangeQuality={handleChangeQuality}
          onToggleDebug={handleToggleDebug}
          onToggleCamera={handleToggleCamera}
          onResetVehicle={handleResetVehicle}
          onDebugCrash={handleDebugCrash}
          onDebugExplode={handleDebugExplode}
          onDebugRepair={handleDebugRepair}
        />
      )}

      {advisorMode && hasEnteredWorld && !bookingVehicle && !bookingSuccess && (
        <VoiceAdvisorOverlay
          mode={advisorMode}
          closing={advisorClosing}
          engine={engineRef.current}
          hud={hud}
          onAccept={() => {
            advisorAutoCalledRef.current = true;
            openAdvisor('active');
          }}
          onClose={closeAdvisorAnimated}
          onBookingReadyForDriver={handleAdvisorReadyForDriver}
        />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && hud.radioWheelOpen && hud.mode === 'vehicle' && (
        <RadioWheel
          selected={hud.radioWheelSelected}
          playingIndex={hud.radioTrackIndex}
          radioOn={hud.radioOn}
        />
      )}

      {hasEnteredWorld && (
        <CaraCall
          engine={engineRef.current}
          hud={hud}
          enabled={!bookingVehicle && !bookingSuccess && !finishing && advisorMode === null}
          onOpenBooking={handleOpenBooking}
        />
      )}

      {finishing && (
        <div className="finish-tx" key={finishing.seq}>
          <div className="finish-tx-flash" />
          <div className="finish-tx-bar top" />
          <div className="finish-tx-bar bottom" />
          <div className="finish-tx-text">
            <span className="finish-tx-title">FINISH</span>
            <span className="finish-tx-sub">
              {finishing.count
                ? `${finishing.count} upgrade${finishing.count === 1 ? '' : 's'} on your booking`
                : 'Your booking is ready'}
            </span>
          </div>
        </div>
      )}

      {bookingVehicle && (
        <BookingModal
          vehicle={bookingVehicle}
          mcpFleet={mcpFleet}
          initialStep={bookingInitialStep}
          onCameraAngleChange={handleBookingCameraAngle}
          onConfirmed={handleBookingConfirmed}
          onClose={handleCloseBooking}
        />
      )}

      {bookingSuccess && (
        <BookingSuccessOutro
          payload={bookingSuccess}
          onReplay={handleReplayOutro}
          onKeepCruising={handleKeepCruising}
        />
      )}
    </div>
  );
};

export default App;
