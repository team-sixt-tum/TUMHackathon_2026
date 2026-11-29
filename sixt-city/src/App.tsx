import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getSelectedMapId, switchMap } from './world/GameMap';
import { BookingCameraAngle } from './booking/BookingShowroomScene';
import { CITIES, getDefaultCity } from './config/cities';
import {
  isOnlyMcpAvailableModelsEnabled,
  setOnlyMcpAvailableModels,
  subscribeOnlyMcpAvailableModels,
} from './config/featureFlags';
import { VEHICLE_REGISTRY } from './config/vehicleRegistry';
import { GameEngine } from './engine/GameEngine';
import { sixtMcpStore } from './mcp/sixtMcpService';
import { detectMobileDevice, useMobileMode } from './mobile/isMobileDevice';
import { BookingSuccessPayload } from './types/booking';
import { HudSnapshot, VehicleConfig } from './types/game';
import { McpFleetState } from './types/mcp';
import { BookingModal, BookingStep } from './ui/BookingModal';
import { BookingSuccessOutro } from './ui/BookingSuccessOutro';
import { CaraCall } from './ui/CaraCall';
import { demoMode } from './config/demoMode';
import { Hud } from './ui/Hud';
import { InsuranceOptionsModal } from './ui/InsuranceOptionsModal';
import { InsuranceGateHint } from './ui/InsuranceGateHint';
import { buildInsuranceGateRequest } from './upsell/insuranceGateData';
import { IntroCutscene, IntroTrip } from './ui/IntroCutscene';
import { LoadingScreen } from './ui/LoadingScreen';
import { MobileControls } from './ui/MobileControls';
import { RadioWheel } from './ui/RadioWheel';
import { StickerWheel } from './ui/StickerWheel';
import { WardrobePanel } from './ui/WardrobePanel';
import type { WardrobeFocus } from './camera/CameraController';

const INITIAL_HUD: HudSnapshot = {
  ready: false,
  introReady: false,
  insuranceGates: false,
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
  wasted: false,
  audioMuted: false,
  radioOn: false,
  radioTrackIndex: 0,
  radioWheelOpen: false,
  radioWheelSelected: 0,
  caraDialSeq: 0,
  nearMerchStore: false,
  wardrobeOpen: false,
  stickerWheelOpen: false,
  stickerWheelSelected: 0,
  stickerTargetLabel: null,
  stickerFits: null,
  playerX: 10,
  playerZ: -43.5,
  playerYaw: 0,
  cameraYaw: Math.PI,
  currentStreet: 'SIXT Flagship Station',
  currentLandmark: null,
  activeVehicle: null,
  activeVehicleCondition: null,
  drivingStyle: null,
  impactFlash: 0,
  nearbyVehicle: null,
  vehicles: [],
  loadProgress: 0,
  loadStage: 'Starting engine',
  mapId: getSelectedMapId(),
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

/** share of the whole loading bar that is done once the opening call can start (see GameEngine.init) */
const INTRO_LOAD_SHARE = 0.76;

const PENDING_TRIP_KEY = 'sixtcity.pendingTrip';

/** The trip picked on the call before the page reloaded into that city's map */
function takePendingTrip(): IntroTrip | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_TRIP_KEY);
    if (!raw) return null;
    // only peek: removing here would be lost to StrictMode's double render (removed in the effect)
    const trip = JSON.parse(raw) as IntroTrip;
    return trip.city?.mapId === getSelectedMapId() ? trip : null;
  } catch {
    return null;
  }
}

export const App: React.FC = () => {
  const { isMobile } = useMobileMode();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mcpFleet, setMcpFleet] = useState<McpFleetState>(() => sixtMcpStore.getState());
  const [onlyMcpAvailable, setOnlyMcpAvailable] = useState<boolean>(() =>
    isOnlyMcpAvailableModelsEnabled()
  );
  const [hasEnteredWorld, setHasEnteredWorld] = useState(false);
  const [introActive, setIntroActive] = useState(false);
  /** the call is over but the world is still loading: enter it as soon as it is ready */
  const [pendingEnter, setPendingEnter] = useState<{ trip: IntroTrip | null } | null>(null);
  const worldReadyRef = useRef(false);
  worldReadyRef.current = hud.ready;
  const [bookingVehicle, setBookingVehicle] = useState<VehicleConfig | null>(null);
  const [bookingInitialStep, setBookingInitialStep] = useState<BookingStep>(0);
  const [bookingSuccess, setBookingSuccess] = useState<BookingSuccessPayload | null>(null);
  const [insuranceSummary, setInsuranceSummary] = useState<string | null>(null);
  const [insurancePrompt, setInsurancePrompt] = useState<{
    vehicle: VehicleConfig;
    rawDamageEur: number;
    mode: 'repair' | 'nextTime' | 'checkpoint';
  } | null>(null);

  // Load live city-wide SIXT MCP offers in background right on startup (matching pending city switch or active map)
  useEffect(() => {
    const unsubscribe = sixtMcpStore.subscribe(setMcpFleet);
    const pending = takePendingTrip();
    if (pending) {
      void sixtMcpStore.loadMunichOffers({
        city: pending.city,
        pickupDate: pending.pickupDate,
        returnDate: pending.returnDate,
      });
    } else {
      const mapCity = CITIES.find((c) => c.mapId === getSelectedMapId()) ?? getDefaultCity();
      void sixtMcpStore.ensureMunichLoaded(mapCity);
    }
    return unsubscribe;
  }, []);

  // Keep React in sync if the MCP fleet filter feature flag is toggled at runtime
  useEffect(() => subscribeOnlyMcpAvailableModels(setOnlyMcpAvailable), []);

  // Sync the 3D car park with the feature flag and the chosen station/dates' live MCP offers
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    if (!onlyMcpAvailable || mcpFleet.status === 'error') {
      engine.setAvailableFleetIds(null);
      return;
    }

    // Wait for all GetOffers pages of the current search before hiding unavailable models
    if (mcpFleet.status !== 'ready') return;

    const matchedIds = Object.keys(mcpFleet.offersByVehicleId);
    // Keep the full fleet playable if a station has 0 exact matches among the 17 in-game models
    engine.setAvailableFleetIds(matchedIds.length > 0 ? new Set(matchedIds) : null);
  }, [onlyMcpAvailable, mcpFleet.status, mcpFleet.offersByVehicleId, hud.ready]);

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

    // Phones start on the lean mobile low preset: direct backbuffer rendering (no HalfFloat FBOs),
    // 512 px shadow map, 1.0 DPR cap and shorter draw distance keep GPU memory well inside a
    // phone's WebGL budget while preserving every single gameplay feature (desktop stays on high).
    engine
      .init(detectMobileDevice() ? 'low' : 'high')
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
    setInsurancePrompt(null);
    setBookingInitialStep(initialStep);
    setBookingVehicle(vehicle);
    engineRef.current?.setPausedForMenu(true);
    engineRef.current?.startBookingShowroom(vehicle.id);
  }, []);

  const handleCloseBooking = useCallback(() => {
    setBookingVehicle(null);
    engineRef.current?.stopBookingShowroom();
    engineRef.current?.setPausedForMenu(false);
  }, []);

  const handleBookingCameraAngle = useCallback((angle: BookingCameraAngle) => {
    engineRef.current?.setBookingCameraAngle(angle);
  }, []);

  const handleBookingConfirmed = useCallback((payload: BookingSuccessPayload) => {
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

  // Blue crash bubble pickup -> open full insurance options comparison modal
  const lastInsurancePickerSeq = useRef(0);
  const insurancePickerSeq = hud.upsell?.insurancePicker?.seq ?? 0;
  useEffect(() => {
    const picker = hud.upsell?.insurancePicker;
    const vehicle = hud.activeVehicle;
    if (!picker || picker.seq === lastInsurancePickerSeq.current) return;
    lastInsurancePickerSeq.current = picker.seq;
    if (!vehicle || bookingVehicle || bookingSuccess || hud.wasted) return;
    if (!isMobile) {
      // desktop: the options stand in the world as gates while the game runs in slow motion
      void buildInsuranceGateRequest(vehicle, mcpFleet, hud.drivingStyle, picker.rawDamageEur, picker.mode).then((request) => {
        const eur = (v: number) => `€${Math.round(v).toLocaleString('de-DE')}`;
        setInsuranceSummary(
          request.hasRealDamage
            ? `${request.crashes} ${request.crashes === 1 ? 'crash' : 'crashes'} · damage ${eur(request.compareDamageEur)} · you pay ${eur(request.currentCostEur)} today`
            : `Example crash ${eur(request.compareDamageEur)} · you pay ${eur(request.currentCostEur)} today`
        );
        engineRef.current?.startInsuranceGates(request);
      });
      return;
    }
    setInsurancePrompt({
      vehicle,
      rawDamageEur: picker.rawDamageEur,
      mode: picker.mode,
    });
    engineRef.current?.setPausedForMenu(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insurancePickerSeq]);

  const handleCloseInsurancePrompt = useCallback(() => {
    setInsurancePrompt(null);
    engineRef.current?.setPausedForMenu(false);
    if (!isMobile) {
      engineRef.current?.requestPointerLock();
    }
  }, [isMobile]);

  const handleSelectInsuranceOption = useCallback(
    (pkgKey: string) => {
      if (insurancePrompt) {
        engineRef.current?.applyInsuranceChoice(
          pkgKey,
          insurancePrompt.mode,
          insurancePrompt.rawDamageEur
        );
      }
      setInsurancePrompt(null);
      engineRef.current?.setPausedForMenu(false);
      if (!isMobile) {
        engineRef.current?.requestPointerLock();
      }
    },
    [insurancePrompt, isMobile]
  );

  // "Book another car": the booked car stays behind, the player starts over on foot at
  // a random spot in the SIXT car park
  const handleBookAnother = useCallback(() => {
    setBookingSuccess(null);
    engineRef.current?.bookAnotherCar();
    if (!isMobile) {
      engineRef.current?.requestPointerLock();
    }
  }, [isMobile]);

  // Keyboard shortcuts: 'B' opens booking showroom, 'X' closes it
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'KeyB' && hasEnteredWorld && !bookingVehicle && !bookingSuccess && !insurancePrompt) {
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
      if (e.code === 'KeyX' && bookingVehicle && !e.repeat) {
        e.preventDefault();
        handleCloseBooking();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    hasEnteredWorld,
    bookingVehicle,
    bookingSuccess,
    insurancePrompt,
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

  const enterWorld = useCallback(() => {
    setHasEnteredWorld(true);
    engineRef.current?.setPausedForMenu(false);
    engineRef.current?.startAudio();
    if (demoMode.get()) engineRef.current?.startDemoArrival();
    if (!isMobile) {
      engineRef.current?.requestPointerLock();
    }
  }, [isMobile]);

  const handleIntroComplete = useCallback((trip: IntroTrip | null) => {
    // the picked city has its own map: reload into it and carry the trip over
    if (trip?.city.mapId && trip.city.mapId !== getSelectedMapId()) {
      try {
        window.sessionStorage.setItem(PENDING_TRIP_KEY, JSON.stringify(trip));
      } catch {
        /* storage blocked: the trip is dropped, the map still switches */
      }
      switchMap(trip.city.mapId);
      return;
    }
    if (trip) {
      // Load live offers across all SIXT pickup points in the chosen city and pick the best price per car.
      void sixtMcpStore.loadMunichOffers({
        city: trip.city,
        pickupDate: trip.pickupDate,
        returnDate: trip.returnDate,
      });
    }
    engineRef.current?.stopIntroCutscene();
    setIntroActive(false);
    // the world keeps loading behind the call: if it is not done yet, wait for it on the loading screen
    if (worldReadyRef.current) enterWorld();
    else setPendingEnter({ trip });
  }, [enterWorld]);

  useEffect(() => {
    if (pendingEnter && hud.ready) {
      setPendingEnter(null);
      enterWorld();
    }
  }, [pendingEnter, hud.ready, enterWorld]);

  // back from a city switch on the call: skip the title screen, the call already happened
  const pendingTripRef = useRef<IntroTrip | null | undefined>(undefined);
  if (pendingTripRef.current === undefined) pendingTripRef.current = takePendingTrip();
  useEffect(() => {
    const trip = pendingTripRef.current;
    if (trip && hud.ready && !hasEnteredWorld && !introActive) {
      pendingTripRef.current = null;
      try {
        window.sessionStorage.removeItem(PENDING_TRIP_KEY);
      } catch {
        /* storage blocked */
      }
      handleIntroComplete(trip);
    }
  }, [hud.ready, hasEnteredWorld, introActive, handleIntroComplete]);

  // safety net: once the player is in the world the intro set must be gone
  useEffect(() => {
    if (hasEnteredWorld && !introActive) engineRef.current?.stopIntroCutscene();
  }, [hasEnteredWorld, introActive, hud.ready]);

  // Two loading phases: the screen before the call waits only for what the call needs (the engine
  // flips introReady); the one after it, if it is still shown, waits for the rest of the world
  const waitingForWorld = pendingEnter !== null || pendingTripRef.current != null;
  const introProgress = hud.introReady ? 1 : Math.min(1, hud.loadProgress / INTRO_LOAD_SHARE);
  const worldProgress = Math.min(1, Math.max(0, (hud.loadProgress - INTRO_LOAD_SHARE) / (1 - INTRO_LOAD_SHARE)));

  const handleCanvasClick = useCallback(() => {
    if (hasEnteredWorld && !bookingVehicle && !bookingSuccess && !insurancePrompt) {
      engineRef.current?.startAudio();
      if (!isMobile) {
        engineRef.current?.requestPointerLock();
      }
    }
  }, [hasEnteredWorld, bookingVehicle, bookingSuccess, insurancePrompt, isMobile]);

  const handleDebugCrash = useCallback(() => {
    engineRef.current?.simulateCrashOnActiveVehicle(36);
  }, []);

  const handleDebugExplode = useCallback(() => {
    engineRef.current?.simulateExplosionOnActiveVehicle();
  }, []);

  const handleDebugRepair = useCallback(() => {
    engineRef.current?.repairActiveOrNearestVehicle();
  }, []);

  const handleToggleOnlyMcpAvailable = useCallback(() => {
    setOnlyMcpAvailableModels(!isOnlyMcpAvailableModelsEnabled());
  }, []);

  const handleEnterVehicle = useCallback(() => {
    engineRef.current?.startAudio();
    engineRef.current?.pressVirtualKey('KeyE');
  }, []);

  const handleClaimWasted = useCallback(() => {
    engineRef.current?.claimWastedInsurance();
  }, []);

  const handleSelectRadioSlot = useCallback((slot: number) => {
    engineRef.current?.selectRadioWheelSlot(slot);
  }, []);

  const handleCloseRadioWheel = useCallback(() => {
    engineRef.current?.closeRadioWheel();
  }, []);

  const handleSelectStickerIndex = useCallback((index: number) => {
    engineRef.current?.selectStickerWheelIndex(index);
  }, []);

  const handlePlaceSticker = useCallback(() => {
    engineRef.current?.placeStickerFromUi();
  }, []);

  const handleCloseStickerWheel = useCallback(() => {
    engineRef.current?.closeStickerWheel();
  }, []);

  const handleOpenWardrobe = useCallback(() => {
    engineRef.current?.setWardrobeOpen(true);
  }, []);

  const handleCloseWardrobe = useCallback(() => {
    engineRef.current?.setWardrobeOpen(false);
  }, []);

  const handleWardrobeFocus = useCallback((focus: WardrobeFocus) => {
    engineRef.current?.setWardrobeFocus(focus);
  }, []);

  return (
    <div className={`app-viewport${isMobile ? ' mobile-mode' : ''}`}>
      <div
        ref={containerRef}
        className="webgl-canvas-container"
        onClick={handleCanvasClick}
      />

      {hud.webglContextLost && (
        <div className="webgl-context-lost-overlay" role="alert">
          <div className="webgl-context-lost-card">
            <div className="webgl-context-lost-title">3D GRAPHICS PAUSED</div>
            <div className="webgl-context-lost-sub">
              Your browser reset the mobile GPU context. Tap below to restore the 3D city.
            </div>
            <button
              type="button"
              className="webgl-context-lost-btn"
              onClick={() => window.location.reload()}
            >
              RELOAD 3D VIEW
            </button>
          </div>
        </div>
      )}

      {introActive && (
        <IntroCutscene
          engine={engineRef.current}
          mcpFleet={mcpFleet}
          isMobile={isMobile}
          onComplete={handleIntroComplete}
        />
      )}

      {!hasEnteredWorld && !introActive && (
        <LoadingScreen
          ready={hud.introReady && !waitingForWorld}
          progress={pendingEnter ? worldProgress : waitingForWorld ? hud.loadProgress : introProgress}
          stage={hud.loadStage}
          onlyMcpAvailable={onlyMcpAvailable}
          onChangeOnlyMcpAvailable={setOnlyMcpAvailableModels}
          onStart={handlePlay}
        />
      )}

      {isMobile && hasEnteredWorld && !bookingVehicle && !bookingSuccess && !finishing && !hud.wasted && !insurancePrompt && !hud.wardrobeOpen && (
        <MobileControls engine={engineRef.current} hud={hud} />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && hud.wardrobeOpen && (
        <WardrobePanel isMobile={isMobile} onFocus={handleWardrobeFocus} onClose={handleCloseWardrobe} />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && !hud.wardrobeOpen && (
        <Hud
          hud={hud}
          mcpFleet={mcpFleet}
          onlyMcpAvailable={onlyMcpAvailable}
          isMobile={isMobile}
          onOpenBooking={handleOpenBooking}
          onToggleOnlyMcpAvailable={handleToggleOnlyMcpAvailable}
          finishing={finishing !== null}
          onEnterVehicle={handleEnterVehicle}
          onOpenWardrobe={handleOpenWardrobe}
          onClaimWasted={handleClaimWasted}
          onDebugCrash={handleDebugCrash}
          onDebugExplode={handleDebugExplode}
          onDebugRepair={handleDebugRepair}
        />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && !insurancePrompt && hud.radioWheelOpen && hud.mode === 'vehicle' && (
        <RadioWheel
          selected={hud.radioWheelSelected}
          playingIndex={hud.radioTrackIndex}
          radioOn={hud.radioOn}
          isMobile={isMobile}
          onSelectSlot={handleSelectRadioSlot}
          onClose={handleCloseRadioWheel}
        />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && !insurancePrompt && hud.stickerWheelOpen && hud.mode === 'character' && (
        <StickerWheel
          selected={hud.stickerWheelSelected}
          targetLabel={hud.stickerTargetLabel}
          fits={hud.stickerFits}
          isMobile={isMobile}
          onSelectIndex={handleSelectStickerIndex}
          onPlace={handlePlaceSticker}
          onClose={handleCloseStickerWheel}
        />
      )}

      {hasEnteredWorld && (
        <CaraCall
          engine={engineRef.current}
          hud={hud}
          isMobile={isMobile}
          enabled={!bookingVehicle && !bookingSuccess && !finishing && !hud.wasted && !insurancePrompt}
          onOpenBooking={handleOpenBooking}
        />
      )}

      {insurancePrompt && !bookingVehicle && !bookingSuccess && (
        <InsuranceOptionsModal
          vehicle={insurancePrompt.vehicle}
          mcpFleet={mcpFleet}
          drivingStyle={hud.drivingStyle}
          rawDamageEur={insurancePrompt.rawDamageEur}
          mode={insurancePrompt.mode}
          onSelect={handleSelectInsuranceOption}
          onClose={handleCloseInsurancePrompt}
        />
      )}

      {hud.insuranceGates && <InsuranceGateHint summary={insuranceSummary} />}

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
          onBookAnother={handleBookAnother}
        />
      )}
    </div>
  );
};

export default App;
