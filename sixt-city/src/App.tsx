import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookingCameraAngle } from './booking/BookingShowroomScene';
import { VEHICLE_REGISTRY } from './config/vehicleRegistry';
import { GameEngine } from './engine/GameEngine';
import { sixtMcpStore } from './mcp/sixtMcpService';
import { useMobileMode } from './mobile/isMobileDevice';
import { BookingSuccessPayload } from './types/booking';
import { GraphicsQuality, HudSnapshot, VehicleConfig } from './types/game';
import { McpFleetState } from './types/mcp';
import { BookingModal, BookingStep } from './ui/BookingModal';
import { BookingSuccessOutro } from './ui/BookingSuccessOutro';
import { CaraCall } from './ui/CaraCall';
import { Hud } from './ui/Hud';
import { InsuranceOptionsModal } from './ui/InsuranceOptionsModal';
import { IntroCutscene, IntroTrip } from './ui/IntroCutscene';
import { LoadingScreen } from './ui/LoadingScreen';
import { MobileControls } from './ui/MobileControls';
import { RadioWheel } from './ui/RadioWheel';
import { StickerWheel } from './ui/StickerWheel';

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
  wasted: false,
  audioMuted: false,
  radioOn: false,
  radioTrackIndex: 0,
  radioWheelOpen: false,
  radioWheelSelected: 0,
  stickerWheelOpen: false,
  stickerWheelSelected: 0,
  stickerTargetLabel: null,
  stickerFits: null,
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
  const { isMobile } = useMobileMode();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mcpFleet, setMcpFleet] = useState<McpFleetState>(() => sixtMcpStore.getState());
  const [hasEnteredWorld, setHasEnteredWorld] = useState(false);
  const [introActive, setIntroActive] = useState(false);
  const [bookingVehicle, setBookingVehicle] = useState<VehicleConfig | null>(null);
  const [bookingInitialStep, setBookingInitialStep] = useState<BookingStep>(0);
  const [bookingSuccess, setBookingSuccess] = useState<BookingSuccessPayload | null>(null);
  const [insurancePrompt, setInsurancePrompt] = useState<{
    vehicle: VehicleConfig;
    rawDamageEur: number;
    mode: 'repair' | 'nextTime' | 'checkpoint';
  } | null>(null);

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
      .init(isMobile ? 'medium' : 'high')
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

  // Keyboard shortcuts: 'B' opens booking showroom, 'Esc' closes it
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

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
      if (e.code === 'Escape' && bookingVehicle) {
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

  const handleIntroComplete = useCallback((trip: IntroTrip | null) => {
    if (trip) {
      // The trip is the picked city's: its stations and prices. Its playable map plugs in here
      // once it exists (trip.city.mapId); until then every city is driven in the default world.
      void sixtMcpStore.loadMunichOffers({
        city: trip.city,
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
    if (!isMobile) {
      engineRef.current?.requestPointerLock();
    }
  }, [isMobile]);

  const handleCanvasClick = useCallback(() => {
    if (hasEnteredWorld && !bookingVehicle && !bookingSuccess && !insurancePrompt) {
      engineRef.current?.startAudio();
      if (!isMobile) {
        engineRef.current?.requestPointerLock();
      }
    }
  }, [hasEnteredWorld, bookingVehicle, bookingSuccess, insurancePrompt, isMobile]);

  const handleChangeQuality = useCallback((quality: GraphicsQuality) => {
    engineRef.current?.setQuality(quality);
  }, []);

  const handleToggleDebug = useCallback(() => {
    engineRef.current?.toggleDebugMode();
  }, []);

  const handleToggleCamera = useCallback(() => {
    engineRef.current?.toggleCameraPerspective();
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

  return (
    <div className={`app-viewport${isMobile ? ' mobile-mode' : ''}`}>
      <div
        ref={containerRef}
        className="webgl-canvas-container"
        onClick={handleCanvasClick}
      />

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
          ready={hud.ready}
          progress={hud.loadProgress}
          stage={hud.loadStage}
          onStart={handlePlay}
        />
      )}

      {isMobile && hasEnteredWorld && !bookingVehicle && !bookingSuccess && !finishing && !hud.wasted && !insurancePrompt && (
        <MobileControls engine={engineRef.current} hud={hud} />
      )}

      {hasEnteredWorld && !bookingVehicle && !bookingSuccess && (
        <Hud
          hud={hud}
          mcpFleet={mcpFleet}
          isMobile={isMobile}
          onOpenBooking={handleOpenBooking}
          onRetryMcp={() => void sixtMcpStore.loadMunichOffers()}
          finishing={finishing !== null}
          onChangeQuality={handleChangeQuality}
          onToggleDebug={handleToggleDebug}
          onToggleCamera={handleToggleCamera}
          onEnterVehicle={handleEnterVehicle}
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
