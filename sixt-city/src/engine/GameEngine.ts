import * as THREE from 'three';
import type { TrafficAudioSource } from '../audio/trafficEngineVoices';
import RAPIER from '@dimforge/rapier3d-compat';
import { BookingCameraAngle, BookingShowroomScene } from '../booking/BookingShowroomScene';
import { InsuranceGates } from '../upsell/InsuranceGates';
import type { InsuranceGateRequest } from '../upsell/insuranceGateData';
import { IntroCutsceneScene, EXIT_SECONDS as INTRO_EXIT_SECONDS } from '../intro/IntroCutsceneScene';
import { DonutCircle, DriveOffCutsceneScene } from '../outro/DriveOffCutsceneScene';
import { GameAudio } from '../audio/GameAudio';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import {
  isOnlyMcpAvailableModelsEnabled,
  setOnlyMcpAvailableModels,
} from '../config/featureFlags';
import { CameraController, WardrobeFocus } from '../camera/CameraController';
import { CharacterController } from '../character/CharacterController';
import { RADIO_CARA, RADIO_OFF, RADIO_TRACKS } from '../config/radioConfig';
import { STICKER_CATALOG } from '../config/stickerConfig';
import { StickerSystem } from '../stickers/StickerSystem';
import { ControlMode, GraphicsQuality, HudSnapshot, HudToast } from '../types/game';
import { getBumpLineIndex, NpcBumpEvent, pickBumpLine, PlayerMotionSnapshot } from '../npcs/npcBump';
import { disableRoadPickups, enableRoadPickups, setInventoryVehicle } from '../inventory/roadPickupBridge';
import { EuroCoinSystem } from '../coins/EuroCoinSystem';
import { euroCoinStore } from '../coins/euroCoinStore';
import { UpsellController, VoiceUpsellResult } from '../upsell/UpsellController';
import { upsellStore } from '../upsell/upsellStore';
import { DrivingStyleTracker } from '../telemetry/DrivingStyleTracker';
import { DrivingTelemetryService } from '../telemetry/DrivingTelemetryService';
import { NpcSystem } from '../npcs/NpcSystem';
import { PoliceSystem } from '../police/PoliceSystem';
import { CarjackSequence, VehicleExitSequence } from '../traffic/CarjackSequence';
import { resolveCarNpcsEnabled } from '../traffic/trafficConfig';
import { TrafficCar, TrafficSystem } from '../traffic/TrafficSystem';
import {
  AiCollisionAgent,
  ExternalVehicleBox,
  OBB_LENGTH_PAD,
  OBB_WIDTH_PAD,
  resolveAiVehicleCollisions,
  testObbOverlap,
} from '../traffic/vehicleCollision';
import { DamageEffects } from '../vehicles/DamageEffects';
import { updateSharedDashboardNavi, updateSharedDashboardNaviDamage } from '../vehicles/DashboardNavi';
import { CabinMirrorRenderer, resetSharedCabinDamage, updateSharedCluster } from '../vehicles/CabinInstruments';
import { TireEffects } from '../vehicles/TireEffects';
import { VehicleController } from '../vehicles/VehicleController';
import { VehicleManager } from '../vehicles/VehicleManager';
import { restingRideHeight } from '../vehicles/rideHeight';
import { GameMap, getSelectedMapId, MAP_LABELS, MapId, setActiveMinimapSource, SpawnPose } from '../world/GameMap';
import { DEMO_LAST_ITEM } from '../config/demoMode';
import { CITY_CONFIGS } from '../world/cities';
import { cullHiddenInterior, CullResult, setInteriorCullingEnabled } from '../vehicles/InteriorCulling';
import { MunichMap } from '../world/munich/MunichMap';
import { MallorcaMap } from '../world/mallorca/MallorcaMap';
import { InputManager } from './InputManager';
import { COLLISION_GROUP_PLAYER, COLLISION_GROUP_VEHICLE, makeCollisionGroups, PhysicsWorld } from './PhysicsWorld';
import { RendererManager } from './RendererManager';
import { clearGltfCache } from './gltfLoader';
import { clearSharedVehicleTemplates } from '../vehicles/VehicleAssetLoader';
import { detectMobileDevice } from '../mobile/isMobileDevice';

/** Keys the radio wheel takes over from steering while it is open */
const RADIO_WHEEL_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

export type HudListener = (snapshot: HudSnapshot) => void;

/**
 * Core SIXT City game engine orchestrator.
 * Owns Three.js renderer, Rapier physics world, Munich city map,
 * fleet vehicles, player character, camera, and input loop completely outside React
 * so UI updates never trigger 3D scene reconstruction.
 */
/** top speed while Cara rings or is on the line */
const CARA_CALL_SPEED_CAP_KMH = 25;
/** world speed while the Wasted screen is up (GTA-style slow motion) */
const WASTED_TIME_SCALE = 0.5;
/** the insurance gates: the world crawls so the player can read the offers and steer through one */
const INSURANCE_TIME_SCALE = 0.06;
/** keys that steer / drive the car: they choose a card instead while the insurance cards are up */
const INSURANCE_DRIVE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'];
const GROUND_RAY_DOWN = new THREE.Vector3(0, -1, 0);

/** What the finale needs of a donut area (a turnaround plaza, or open street) */
type DonutPlazaLike = NonNullable<ReturnType<NonNullable<GameMap['getDonutPlaza']>>>;

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly onHudUpdate: HudListener;
  private readonly isMobile = detectMobileDevice();

  private rendererManager!: RendererManager;
  private physics!: PhysicsWorld;
  private gameMap!: GameMap;
  private readonly mapId: MapId = getSelectedMapId();
  private landmarkTimer = 0;
  private currentLandmark: string | null = null;
  private vehicleManager!: VehicleManager;
  private character!: CharacterController;
  private cameraController!: CameraController;
  private input!: InputManager;
  private readonly audio = new GameAudio();
  private tireEffects!: TireEffects;
  /** SIXT upgrade run (collectable booking options), maps with a suitable boulevard only */
  private upsell: UpsellController | null = null;
  /** Hidden 1-Euro coins scattered across the map (€1 discount per coin, up to €5 max) */
  private euroCoins: EuroCoinSystem | null = null;
  /** Police patrols (every map that provides traffic roads) */
  private police: PoliceSystem | null = null;
  /** Lightweight civilian ambient / oncoming traffic (every map that provides traffic roads) */
  private traffic: TrafficSystem | null = null;
  private demoArrivalDone = false;
  private readonly trafficAudioSources: TrafficAudioSource[] = [];
  /** Civilian NPCs strolling on pavements and pedestrian zones (every map that provides pedestrian data) */
  private npcs: NpcSystem | null = null;
  /** Feature flag (VITE_CAR_NPCS): seated Trachten NPC drivers in traffic cars + GTA carjacking */
  private carNpcsEnabled = true;
  /** Active GTA-style vehicle entry/carjacking or door-exit animation (null when free) */
  private carjack: CarjackSequence | VehicleExitSequence | null = null;
  private damageEffects!: DamageEffects;
  private stickerSystem!: StickerSystem;
  private readonly drivingStyle = new DrivingStyleTracker();
  private readonly telemetryService = new DrivingTelemetryService(this.drivingStyle.sessionId);
  private telemetrySyncTimer = 0;
  private impactFlash = 0;

  // Notifications & roadside rescue
  private toast: (HudToast & { expiresAt: number }) | null = null;
  private toastSeq = 0;
  private lastBumpSpeechAt = -10;
  private fade = false;
  /** active car totalled: "wasted" screen until Enter (SIXT Insurance) */
  private wasted = false;
  /** world playback speed: eases to WASTED_TIME_SCALE while wasted (GTA-style slow motion) */
  private timeScale = 1;
  private safeSpot: { x: number; y: number; z: number; yaw: number } | null = null;
  private safeTimer = 0;
  private rescueTimer = 0;
  private flipTimer = 0;
  private lastImpact = 0;
  private lodTimer = 0;
  /** Soft fill light inside the cabin (cockpit view only); always in the scene so no shader recompiles */
  private cabinLight!: THREE.PointLight;
  private readonly cabinPos = new THREE.Vector3();
  private readonly cabinUp = new THREE.Vector3();
  private readonly cabinFwd = new THREE.Vector3();
  private readonly sharpenedVehicles = new WeakSet<VehicleController>();
  private loadProgress = 0;
  private loadStage = 'Starting engine';
  /** Debug/tests: fixed camera [px, py, pz, tx, ty, tz] overriding the game camera */
  private readonly interiorCullStats: Array<CullResult & { id: string }> = [];
  private debugView: number[] | null = null;
  private introCutscene: IntroCutsceneScene | null = null;
  /** The opening call plays once per page load: once it is over it can never be staged again */
  private introFinished = false;
  /** the insurance choice standing on the road ahead (null: none) */
  private insuranceGates: InsuranceGates | null = null;
  private insuranceGateMeta: { mode: 'repair' | 'nextTime' | 'checkpoint'; rawDamageEur: number } | null = null;
  /** Desired MCP fleet filter (null = all 17 models); deferred while the intro cutscene is active */
  private pendingAvailableFleetIds: ReadonlySet<string> | null = null;
  private bookingShowroom: BookingShowroomScene | null = null;
  private driveOffCutscene: DriveOffCutsceneScene | null = null;
  private readonly groundRayOrigin = new THREE.Vector3();

  private mode: ControlMode = 'character';
  private radioWheelOpen = false;
  private radioWheelSelected = 0;
  private caraDialSeq = 0;
  private caraCallActive = false;
  private stickerWheelOpen = false;
  private wardrobeOpen = false;
  private stickerWheelSelected = 0;
  private stickerTargetLabel: string | null = null;
  private stickerFits: boolean | null = null;
  private debugMode = false;
  private pausedForMenu = false;
  private ready = false;
  /** the opening call can start (map, fleet and character are in); the rest still loads behind it */
  private introReady = false;
  /** GPU prewarm queue, worked off inside the frame loop while the intro plays */
  private warmJob: { steps: Array<() => void>; done: () => void } | null = null;
  private warmTick = 0;
  private disposed = false;

  private rafId: number | null = null;
  private readonly pendingTimeouts = new Set<number>();
  private loopErrorCount = 0;
  private lastFrameTime = 0;
  private elapsedTime = 0;
  private accumulator = 0;
  private lastHudPublishTime = 0;

  // Rolling FPS tracker
  private fpsFrames = 0;
  private fpsWindowStart = 0;
  private currentFps = 60;

  private readonly tempPlayerPos = new THREE.Vector3();
  /** live mirrors + instrument cluster of the car being driven */
  private readonly cabinMirrors = new CabinMirrorRenderer();
  private cabinLiveCar: VehicleController | null = null;
  private readonly tempFocusPos = new THREE.Vector3();
  private readonly tempViewDir = new THREE.Vector3();
  private readonly tempImpactDelta = new THREE.Vector3();
  private readonly tempVehPos = new THREE.Vector3();
  private readonly tempVehQuat = new THREE.Quaternion();
  private readonly aiCollisionAgents: AiCollisionAgent[] = [];
  private readonly externalVehicleBoxes: ExternalVehicleBox[] = [];
  private lastAiImpactSoundAt = -10;
  private readonly onResizeBound: () => void;
  private containerResizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, onHudUpdate: HudListener) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.onResizeBound = () => {
      if (!this.disposed) this.rendererManager?.resize();
    };
  }

  /**
   * Keep the canvas matched to its container. Window / orientation events alone are not enough on
   * phones: iOS fires orientationchange before the new layout exists, so the container itself is
   * observed too.
   */
  private watchViewportSize(): void {
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('orientationchange', this.onResizeBound);
    window.visualViewport?.addEventListener('resize', this.onResizeBound);
    if (typeof ResizeObserver !== 'undefined') {
      this.containerResizeObserver = new ResizeObserver(this.onResizeBound);
      this.containerResizeObserver.observe(this.container);
    }
  }

  public async init(initialQuality: GraphicsQuality = 'high'): Promise<void> {
    // Kick off independent network & WASM work immediately in parallel
    const mallorca = this.mapId === 'mallorca';
    const cityConfig = CITY_CONFIGS[this.mapId];
    const mapDataPromise: Promise<any> = mallorca || !cityConfig ? MallorcaMap.prefetchData() : MunichMap.prefetchData(cityConfig);
    const carNpcsPromise = resolveCarNpcsEnabled();
    CharacterController.prefetchAssets();

    this.rendererManager = new RendererManager(this.container, initialQuality, 'daylight', this.isMobile);
    this.rendererManager.setContextChangeHandler((lost) => {
      if (this.disposed) return;
      if (this.ready) {
        this.publishHudSnapshot(true);
      } else {
        this.onHudUpdate({ ...this.buildLoadingSnapshot(), webglContextLost: lost });
      }
    });
    // Follow the viewport from the very first frame: phones are often turned to landscape while
    // the world still loads, and a canvas stuck at the portrait size hides the player off-screen
    this.watchViewportSize();
    this.physics = new PhysicsWorld();
    await this.physics.init();
    this.carNpcsEnabled = await carNpcsPromise;

    if (this.disposed) return;

    this.input = new InputManager(this.rendererManager.renderer.domElement);

    // Weighted progress across ALL real loading phases (strictly capped below 100% until ready):
    //   0.03 engine init
    // + 0.18 city map build
    // + 0.48 SIXT fleet models (all 15)
    // + 0.08 police patrols & officers
    // + 0.08 civilian NPCs
    // + 0.05 player character & animation retargeting
    // + 0.08 physics warmup, stickers, GPU prewarm & intro staging
    // = 0.98 max while loading -> transitions directly to ready (BOOK MY CAR) when done.
    let worldFraction = 0;
    let fleetFraction = 0;
    let policeFraction = 0;
    let npcFraction = 0;
    let characterFraction = 0;
    let finalizeFraction = 0;

    const updateProgress = (stage?: string) => {
      const total =
        0.03 +
        worldFraction * 0.18 +
        fleetFraction * 0.48 +
        policeFraction * 0.08 +
        npcFraction * 0.08 +
        characterFraction * 0.05 +
        finalizeFraction * 0.08;
      this.setLoadProgress(total, stage);
    };
    updateProgress(mallorca ? 'Loading Palma airport map data' : `Loading ${cityConfig!.cityName} map data`);

    // Start building player character & animation retargeting right away (in parallel with map & fleet)
    this.character = new CharacterController(this.rendererManager.scene, this.physics);
    void this.character.modelReady.then(() => {
      characterFraction = 1;
      updateProgress();
    });

    // Smart parallel loading: bounded concurrency (1 on mobile, 2 on desktop) avoids peak RAM/VRAM spikes
    this.vehicleManager = new VehicleManager(this.rendererManager.scene, this.physics);
    // cabin / engine-bay triangles no viewpoint can ever see are dropped once per model (?nocull: off)
    // Skipped on mobile: hundreds of async GPU readbacks (readRenderTargetPixelsAsync) and extra
    // 1024x1024 FBOs trigger Android/iOS GPU watchdog context loss during startup.
    if (!this.isMobile && !new URLSearchParams(window.location.search).has('nocull')) {
      this.vehicleManager.setVisualsProcessor(async (visuals, cfg) => {
        const res = await cullHiddenInterior(this.rendererManager.renderer, visuals, cfg);
        if (res) this.interiorCullStats.push({ id: cfg.id, ...res });
      });
    }
    this.vehicleManager.prefetchFleet((loaded, total) => {
      fleetFraction = loaded / Math.max(1, total);
      updateProgress(worldFraction >= 1 ? `Preparing the SIXT fleet ${loaded}/${total}` : undefined);
    }, this.isMobile ? 1 : 2);

    const onWorldProgress = (p: number, stage: string) => {
      worldFraction = p;
      updateProgress(stage);
    };
    this.gameMap =
      mallorca || !cityConfig
        ? await MallorcaMap.load(this.physics, VEHICLE_REGISTRY.length, onWorldProgress, mapDataPromise)
        : await MunichMap.load(this.physics, VEHICLE_REGISTRY.length, onWorldProgress, mapDataPromise, cityConfig);
    if (this.disposed) return;
    this.rendererManager.scene.add(this.gameMap.group);
    setActiveMinimapSource(this.gameMap.minimap);
    this.rendererManager.setAtmosphere(this.gameMap.atmosphere);
    updateProgress('Preparing the SIXT fleet');

    // Start police & civilian NPC initialization concurrently with finishing the SIXT fleet
    let policePromise: Promise<void> = Promise.resolve();
    if (this.gameMap.getTrafficRoads) {
      PoliceSystem.prefetchAssets();
      this.police = new PoliceSystem(this.rendererManager.scene, this.physics, this.vehicleManager);
      policePromise = this.police
        .init(this.gameMap, this.gameMap.playerSpawn, (n, total) => {
          policeFraction = n / Math.max(1, total);
          updateProgress(fleetFraction >= 1 ? `Police on patrol ${n}/${total}` : undefined);
        })
        .then(() => {
          policeFraction = 1;
          updateProgress();
        });
    } else {
      policeFraction = 1;
    }

    let npcPromise: Promise<void> = Promise.resolve();
    if (this.gameMap.getPedestrianData) {
      NpcSystem.prefetchAssets();
      this.npcs = new NpcSystem(this.rendererManager.scene, this.physics, this.vehicleManager);
      npcPromise = this.npcs
        .init(
          this.gameMap,
          this.gameMap.playerSpawn,
          (stage) => {
            npcFraction = Math.max(npcFraction, 0.45);
            updateProgress(fleetFraction >= 1 && policeFraction >= 1 ? stage : undefined);
          },
          this.carNpcsEnabled
        )
        .then(() => {
          npcFraction = 1;
          updateProgress();
        });
    } else {
      npcFraction = 1;
    }

    const fleetPromise = this.vehicleManager
      .spawnFleet(() => {
        this.publishHudSnapshot(true);
      }, this.gameMap.vehicleSpawns)
      .then(() => this.vehicleManager.whenFleetLoaded());

    // Phase 1 = what the opening call needs: the map, the fleet (the call borrows a car) and the
    // player character. Police, civilians, traffic and the GPU prewarm load in phase 2, while the
    // call is already playing.
    await Promise.all([
      fleetPromise,
      Promise.race([this.character.modelReady, new Promise((r) => setTimeout(r, 20000))]),
    ]);
    if (this.disposed) return;

    // ---- Phase 1 ends here: stage the opening call and let the player start it ----
    const spawn = this.gameMap.playerSpawn;
    this.character.placeAt(spawn.x, spawn.z, spawn.yaw);
    this.cabinLight = new THREE.PointLight('#ffe6cf', 0, 3.4, 1.3);
    this.cabinLight.castShadow = false;
    this.rendererManager.scene.add(this.cabinLight);
    finalizeFraction = 0.25;
    updateProgress('Staging the call');
    this.stageIntroCutscene();
    // the traffic on the intro road is baked from the fleet models: wait for it (briefly) so
    // nothing pops in once the call starts
    if (this.introCutscene) {
      updateProgress('Putting traffic on the Autobahn');
      await Promise.race([this.introCutscene.trafficReady, new Promise((r) => setTimeout(r, 2500))]);
      if (this.disposed) return;
    }
    // From here the call can play: the frame loop runs (paused world, intro scene only) while
    // everything below keeps loading in the background
    this.introReady = true;
    this.setPausedForMenu(true);
    this.startLoop();
    updateProgress('Call ready');

    // ---- Phase 2: the rest of the world, loaded while the call plays ----
    updateProgress('Putting police on patrol');
    await Promise.all([policePromise, npcPromise]);
    if (this.disposed) return;

    if (this.gameMap.getTrafficRoads) {
      this.traffic = new TrafficSystem(this.rendererManager.scene, this.physics, this.vehicleManager);
      // Wire police obstacles before init() so initial traffic spawns also clear police cars
      this.traffic.setExtraVehiclesSource(() => this.police?.getVehicleObstacles() ?? []);
      await this.traffic.init(
        this.gameMap,
        this.gameMap.playerSpawn,
        this.police?.getNetwork() ?? null,
        this.npcs?.getFactory() ?? null,
        this.carNpcsEnabled
      );
      if (this.disposed) return;
    }

    this.police?.setExtraVehiclesSource(() => this.traffic?.getVehicleObstacles() ?? []);
    if (this.npcs) {
      this.police?.setExtraPedestriansSource(() => this.npcs?.getObstaclePositions() ?? []);
      this.traffic?.setExtraPedestriansSource(() => this.npcs?.getObstaclePositions() ?? []);
      this.npcs.setExtraObstacleSource(() => [
        ...(this.police?.getObstacleList() ?? []),
        ...(this.traffic?.getObstacleList() ?? []),
      ]);
    }

    finalizeFraction = 0.4;
    updateProgress('Setting up the streets');
    this.damageEffects = new DamageEffects();
    this.rendererManager.scene.add(this.damageEffects.group);
    void this.telemetryService.initSession(this.mapId, this.vehicleManager.getFleetConditionSnapshots());

    this.euroCoins = new EuroCoinSystem(this.gameMap.group, this.gameMap, this.audio);

    let upsellPrewarmRoot: THREE.Object3D | null = null;
    if (this.gameMap.upsellRun) {
      this.upsell = new UpsellController(
        this.rendererManager.scene,
        this.gameMap,
        this.physics,
        this.audio,
        (title, text, seconds) => this.showToast(title, text, seconds),
        () => {
          const active = this.vehicleManager.getActiveVehicle();
          if (active) this.repairVehicleInstance(active, false);
        }
      );
      upsellPrewarmRoot = this.upsell.beginPrewarm();
      // trunk inventory + booking deal flow show what is really collected on this run
      enableRoadPickups(this.gameMap.upsellRun.name);
    } else {
      disableRoadPickups();
    }

    this.cameraController = new CameraController(this.rendererManager.camera, this.physics);
    // patrols & civilian NPCs react to the player position
    const policePlayerPos = new THREE.Vector3();
    const getPlayerPos = () => {
      const car = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
      return car ? car.getPosition(policePlayerPos) : this.character.getPosition(policePlayerPos);
    };
    const playerMotionPos = new THREE.Vector3();
    const playerMotionSnapshot: PlayerMotionSnapshot = { x: 0, y: 0, z: 0, vx: 0, vz: 0, onFoot: false };
    const getPlayerMotion = (): PlayerMotionSnapshot => {
      const onFoot = this.mode === 'character' && !this.wasted && !this.pausedForMenu;
      const pos = this.character.getPosition(playerMotionPos);
      const vel = this.character.getDesiredVelocity();
      playerMotionSnapshot.x = pos.x;
      playerMotionSnapshot.y = pos.y;
      playerMotionSnapshot.z = pos.z;
      playerMotionSnapshot.vx = onFoot ? vel.x : 0;
      playerMotionSnapshot.vz = onFoot ? vel.z : 0;
      playerMotionSnapshot.onFoot = onFoot;
      return playerMotionSnapshot;
    };
    const playerHeading = { fx: 0, fz: 1 };
    const getPlayerHeading = () => {
      const car = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
      if (car && car.getSpeedMs() > 1.5) {
        const yaw = car.getYaw();
        playerHeading.fx = Math.sin(yaw);
        playerHeading.fz = Math.cos(yaw);
      } else {
        this.rendererManager.camera.getWorldDirection(this.tempViewDir);
        const len = Math.hypot(this.tempViewDir.x, this.tempViewDir.z) || 1;
        playerHeading.fx = this.tempViewDir.x / len;
        playerHeading.fz = this.tempViewDir.z / len;
      }
      return playerHeading;
    };
    const onNpcBump = (ev: NpcBumpEvent) => this.handleNpcBump(ev);
    this.police?.setPlayerSource(getPlayerPos);
    this.police?.setPlayerMotionSource(getPlayerMotion);
    this.police?.setOnBump(onNpcBump);
    this.traffic?.setPlayerSource(getPlayerPos);
    this.traffic?.setPlayerHeadingSource(getPlayerHeading);
    this.npcs?.setPlayerSource(getPlayerPos);
    this.npcs?.setPlayerMotionSource(getPlayerMotion);
    this.npcs?.setOnBump(onNpcBump);
    this.tireEffects = new TireEffects();
    this.rendererManager.scene.add(this.tireEffects.group);

    // Warm up a few physics steps so cars settle smoothly on their suspension immediately
    for (let i = 0; i < 20; i++) {
      this.vehicleManager.capturePreStep();
      this.vehicleManager.stepPhysics(this.physics.fixedTimestep, this.input);
      this.physics.step();
      this.vehicleManager.capturePostStep();
    }
    this.vehicleManager.updateVisuals(1);

    // Place decorative SIXT stickers on curated Munich house facades and selected fleet cars
    this.stickerSystem = new StickerSystem(this.rendererManager.scene, this.gameMap.group);
    // no stickers at start: they only get into the world when the player places them (K wheel)
    finalizeFraction = 0.6;
    updateProgress('Compiling shaders & staging scene');
    await new Promise((r) => setTimeout(r, 0));
    if (this.disposed) return;

    // Batched GPU prewarm using representative roots per shared template (avoids 20+ redundant renders)
    const prewarmRoots: THREE.Object3D[] = [
      ...this.vehicleManager.vehicles.map((v) => v.visuals.root),
      ...(this.police ? this.police.getPrewarmRoots() : []),
      ...(this.npcs ? this.npcs.getPrewarmRoots() : []),
      ...(upsellPrewarmRoot ? [upsellPrewarmRoot] : []),
      ...(this.euroCoins ? [this.euroCoins.group] : []),
      // GTA map props (totem textures, bridge flags, flamingos) so driving never hitches
      ...['ViceCityProps', 'ViceWelcomeArch']
        .map((name) => this.gameMap.group.getObjectByName(name))
        .filter((obj): obj is THREE.Object3D => !!obj),
    ];
    // The prewarm runs inside the frame loop (one small step every other frame, drawn before the
    // frame itself so none of it is ever shown): the call keeps playing smoothly meanwhile.
    // Step 1 draws the city once from the player's spawn, so its textures and shaders are on the
    // GPU when the call ends and the player lands in it.
    const warmSteps: Array<() => void> = [
      () => {
        this.cameraController.snapBehindCharacter(this.character.getPosition(this.tempPlayerPos), spawn.yaw);
        this.rendererManager.render(this.elapsedTime);
      },
      () => this.rendererManager.compileScene(),
    ];
    const batch = this.isMobile ? 1 : 3;
    for (let i = 0; i < prewarmRoots.length; i += batch) {
      const slice = prewarmRoots.slice(i, i + batch);
      const f = Math.min(1, (i + slice.length) / Math.max(1, prewarmRoots.length));
      warmSteps.push(() => {
        this.rendererManager.prewarmSlice(slice);
        finalizeFraction = 0.6 + f * 0.35;
        updateProgress('Compiling shaders & staging scene');
      });
    }
    await new Promise<void>((resolve) => {
      this.warmJob = { steps: warmSteps, done: resolve };
    });
    if (this.disposed) return;
    this.upsell?.endPrewarm();
    // everything is compiled: the city stays out of the picture until the intro call is over
    if (this.introCutscene) this.gameMap.group.visible = false;
    // call already over: the camera belongs behind the player again
    else this.cameraController.snapBehindCharacter(this.character.getPosition(this.tempPlayerPos), spawn.yaw);

    // Release raw GLTF / template caches once all startup instances are cloned into the scene
    clearGltfCache();
    clearSharedVehicleTemplates();

    finalizeFraction = 1;
    updateProgress('Finalizing scene');
    this.rendererManager.render(this.elapsedTime);

    this.ready = true;
    this.lastFrameTime = performance.now();
    this.fpsWindowStart = this.lastFrameTime;
    this.publishHudSnapshot(true);

    // Expose a clean read-only debug handle on window for testing & diagnostics
    (window as unknown as Record<string, unknown>).__SIXT_CITY__ = {
      getSnapshot: () => this.buildHudSnapshot(),
      getMapInfo: () => ({
        id: this.gameMap.id,
        playerSpawn: this.gameMap.playerSpawn,
        vehicleSpawns: this.gameMap.vehicleSpawns,
        upsellRun: this.gameMap.upsellRun ?? null,
        driveOffRoute: this.gameMap.getDriveOffRoute?.() ?? [],
      }),
      getMerchStore: () => this.gameMap.merchStore ?? null,
      /** walk-up position in front of the merch store door (debug / tests) */
      gotoMerchStore: () => {
        const store = this.gameMap.merchStore;
        if (!store || this.mode !== 'character') return false;
        this.character.standAt(store.x + Math.sin(store.yaw) * 3.4, store.z + Math.cos(store.yaw) * 3.4, store.yaw + Math.PI);
        return true;
      },
      setWardrobeOpen: (open: boolean) => this.setWardrobeOpen(open),
      getStickerCount: () => this.stickerSystem?.getPlacedCount() ?? 0,
      getStickerPlan: () => this.stickerSystem?.getDebugPlan() ?? null,
      stickerWhyNot: () => this.stickerSystem?.debugWhyNot(this.rendererManager.camera) ?? [],
      stickerAimAt: (from: [number, number, number], to: [number, number, number]) =>
        this.stickerSystem?.debugAimAt(
          new THREE.Vector3(...from),
          new THREE.Vector3(...to),
          this.stickerWheelSelected,
          this.character.getPosition(this.tempPlayerPos),
          this.vehicleManager.vehicles
        ) ?? null,
      setStickerWheelOpen: (open: boolean) => this.setStickerWheelOpen(open),
      placeSelectedSticker: () => this.placeSelectedSticker(),
      getPoliceInfo: () => this.police?.getInfo() ?? null,
      getPolicePatrols: () => this.police?.getPatrols() ?? [],
      getFootPatrols: () => this.police?.getFootPatrols() ?? [],
      simulatePolice: (seconds?: number, cars?: number, seed?: number) => this.police?.simulate(seconds, cars, seed) ?? null,
      getTrafficInfo: () => this.traffic?.getInfo() ?? null,
      getTrafficCars: () => this.traffic?.getCars() ?? [],
      /** lane graph shared by police and civilian traffic (ends, length, class, one-way) */
      getTrafficLanes: () =>
        (this.police?.getNetwork()?.lanes ?? []).map((l) => ({
          x0: Math.round(l.pts[0]),
          z0: Math.round(l.pts[1]),
          x1: Math.round(l.pts[l.pts.length - 2]),
          z1: Math.round(l.pts[l.pts.length - 1]),
          length: Math.round(l.length),
          roadClass: l.roadClass,
          oneWay: l.reverse < 0,
        })),
      getTrafficOverlaps: () => this.countAiVehicleOverlaps(),
      getCarNpcStatus: () => ({
        enabled: this.carNpcsEnabled,
        traffic: this.traffic?.getInfo() ?? null,
        carjackActive: this.carjack !== null,
        carjackPhase: this.carjack?.getPhase() ?? null,
        entryViaPassengerDoor: this.carjack instanceof CarjackSequence ? this.carjack.usesPassengerDoor() : null,
        entryPathLength: this.carjack instanceof CarjackSequence ? this.carjack.getApproachPathLength() : null,
        adoptedDrivers: this.npcs?.getAdoptedDrivers() ?? [],
        fleetDoorCoverage: {
          withDoor: this.vehicleManager.vehicles.filter((v) => !!v.visuals.driverDoorPivot).length,
          withPassengerDoor: this.vehicleManager.vehicles.filter((v) => !!v.visuals.passengerDoorPivot).length,
          total: this.vehicleManager.vehicles.length,
        },
      }),
      getNpcInfo: () => this.npcs?.getInfo() ?? null,
      getNpcs: () => this.npcs?.getNpcs() ?? [],
      simulateNpcs: (seconds?: number, count?: number, seed?: number) => this.npcs?.simulate(seconds, count, seed) ?? null,
      toggleNpcHeatmap: () => this.npcs?.toggleHeatmap() ?? false,
      introTalk: (talking: boolean) => this.setIntroPlayerTalking(talking),
      introCity: (cityId: string | null) => this.setIntroCity(cityId),
      getIntroTraffic: () => this.introCutscene?.getTrafficInfo() ?? [],
      enterNearestVehicle: () => this.tryToggleVehicle(),
      teleportToOceanDrive: () => this.debugTeleportOceanDrive(),
      /** on foot only: put the player down at (x, z) facing yaw (map inspection) */
      placePlayer: (x: number, z: number, yaw = 0) => {
        if (this.mode !== 'character') return;
        this.character.placeAt(x, z, yaw);
        this.cameraController.snapBehindCharacter(new THREE.Vector3(x, 0, z), yaw);
      },
      startInsuranceGates: (request: InsuranceGateRequest) => this.startInsuranceGates(request),
      bookAnotherCar: () => this.bookAnotherCar(),
      getSkidSegmentCount: () => this.tireEffects.getSkidSegmentCount(),
      getLastSkidSample: () => this.tireEffects.getLastSkidSample(),
      getLastImpact: () => this.lastImpact,
      enterVehicleById: (id: string) => this.debugEnterVehicleById(id),
      getVehiclePose: (id: string) => {
        const v = this.vehicleManager.vehicles.find((c) => c.config.id === id);
        if (!v) return null;
        const p = v.visuals.root.getWorldPosition(new THREE.Vector3());
        const f = new THREE.Vector3(0, 0, 1).applyQuaternion(v.visuals.root.getWorldQuaternion(new THREE.Quaternion()));
        return { x: p.x, y: p.y, z: p.z, fx: f.x, fz: f.z };
      },
      startFinishFinale: (id?: string) => this.debugStartFinishFinale(id),
      startDriveOff: (id: string) => this.startDriveOffCutscene(id),
      groundHeightAt: (x: number, z: number, nearY = 0.5) => this.groundHeightAt(x, z, nearY),
      stepFinale: (seconds: number) => this.debugStepFinale(seconds),
      getCameraPose: () => {
        const c = this.rendererManager.camera;
        const d = c.getWorldDirection(new THREE.Vector3());
        return {
          x: c.position.x,
          y: c.position.y,
          z: c.position.z,
          dx: d.x,
          dy: d.y,
          dz: d.z,
          fov: c.fov,
          ...this.driveOffCutscene?.getShotState(),
        };
      },
      getRenderInfo: () => {
        const i = this.rendererManager.renderer.info;
        return {
          calls: i.render.calls,
          triangles: i.render.triangles,
          geometries: i.memory.geometries,
          textures: i.memory.textures,
          pixelRatio: this.rendererManager.renderer.getPixelRatio(),
          isMobile: this.isMobile,
          directRender: this.rendererManager.isDirectRender(),
          contextLost: this.rendererManager.isContextLost(),
          hasGavinModel: this.character.getModelGroup() !== null,
        };
      },
      getFleetTriangleStats: () =>
        this.vehicleManager.vehicles.map((v) => {
          let inside = 0;
          let outside = 0;
          v.visuals.root.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            const g = o.geometry as THREE.BufferGeometry;
            const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
            let isIn = false;
            for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.interior || (v.visuals.interiorParts ?? []).includes(p)) isIn = true;
            if (isIn) inside += t;
            else outside += t;
          });
          let meshes = 0;
          let visibleMeshes = 0;
          let transparent = 0;
          v.visuals.root.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            meshes++;
            let vis = true;
            for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) vis = false;
            if (vis) visibleMeshes++;
            if (vis && (o.material as THREE.Material).transparent) transparent++;
          });
          return { id: v.config.id, inside: Math.round(inside / 1000), outside: Math.round(outside / 1000), meshes, visibleMeshes, transparent };
        }),
      setParkedBatching: (on: boolean) => this.vehicleManager.setParkedBatching(on),
      setPhysicsRestSkip: (on: boolean) => {
        this.physics.restSkip = on;
      },
      setStaticStreaming: (on: boolean) => {
        this.physics.streamStatics = on;
        this.physics.updateStreaming();
      },
      getStreamStats: () => this.physics.getStreamStats(),
      setFixedResolution: (on: boolean) => this.rendererManager.setShowroomQuality(on),
      /** measurement only: top-level scene parts with their triangle counts */
      getSceneParts: () => {
        const out: Array<{ path: string; meshes: number; tris: number }> = [];
        const walk = (o: THREE.Object3D, path: string, depth: number) => {
          let meshes = 0;
          let tris = 0;
          o.traverse((c) => {
            if (!(c instanceof THREE.Mesh) || !c.visible) return;
            meshes++;
            const g = c.geometry as THREE.BufferGeometry;
            const n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
            tris += (n / 3) * ((c as THREE.InstancedMesh).count ?? 1);
          });
          out.push({ path, meshes, tris: Math.round(tris) });
          if (depth < 2) o.children.forEach((c, i) => walk(c, `${path}/${c.name || c.type + i}`, depth + 1));
        };
        walk(this.rendererManager.scene, 'scene', 0);
        return out.filter((p) => p.meshes > 0);
      },
      /** measurement only: hide scene parts whose path matches */
      setScenePartVisible: (pattern: string, visible: boolean) => {
        const re = new RegExp(pattern);
        const walk = (o: THREE.Object3D, path: string, depth: number) => {
          if (re.test(path)) o.visible = visible;
          if (depth < 2) o.children.forEach((c, i) => walk(c, `${path}/${c.name || c.type + i}`, depth + 1));
        };
        walk(this.rendererManager.scene, 'scene', 0);
      },
      setRenderFeature: (feature: 'bloom' | 'shadows', on: boolean) => this.rendererManager.debugFeature(feature, on),
      /** measurement only: meshes under the first top-level object whose name matches */
      getMeshStats: (pattern: string) => {
        const re = new RegExp(pattern);
        const root = this.rendererManager.scene.children.find((c) => re.test(c.name));
        if (!root) return null;
        const rows: Array<{ name: string; tris: number; mat: string; transparent: boolean; visible: boolean; cast: boolean }> = [];
        root.traverse((c) => {
          if (!(c instanceof THREE.Mesh)) return;
          let vis = true;
          for (let p: THREE.Object3D | null = c; p; p = p.parent) if (!p.visible) vis = false;
          const g = c.geometry as THREE.BufferGeometry;
          const m = Array.isArray(c.material) ? c.material[0] : c.material;
          rows.push({ name: c.name, tris: Math.round((g.index ? g.index.count : g.attributes.position.count) / 3), mat: `${m.type}:${m.name}`, transparent: m.transparent, visible: vis, cast: c.castShadow });
        });
        const mats = new Set(rows.filter((r) => r.visible).map((r) => r.mat));
        return { meshes: rows.length, visible: rows.filter((r) => r.visible).length, materials: mats.size, top: rows.sort((a, b) => b.tris - a.tris).slice(0, 25) };
      },
      getParkedStats: () => this.vehicleManager.getParkedStats(),
      getInteriorCullStats: () => this.interiorCullStats,
      setInteriorCulling: (on: boolean) => setInteriorCullingEnabled(this.rendererManager.scene, on),
      getPhysicsStats: () => {
        const w = this.physics.world;
        let dyn = 0, awake = 0, fixed = 0, kin = 0;
        w.bodies.forEach((b) => {
          if (b.isFixed()) fixed++;
          else if (b.isKinematic()) kin++;
          else {
            dyn++;
            if (!b.isSleeping()) awake++;
          }
        });
        const cars = this.vehicleManager.vehicles.map((v) => (v.chassisBody.isSleeping() ? 0 : 1)).reduce((a: number, b: number) => a + b, 0);
        let nodes = 0;
        this.rendererManager.scene.traverse(() => nodes++);
        let carNodes = 0;
        for (const v of this.vehicleManager.vehicles) v.visuals.root.traverse(() => carNodes++);
        const stepAvg = this.physics.stepCount ? this.physics.stepMs / this.physics.stepCount : 0;
        const ranSteps = this.physics.stepCount;
        this.physics.stepCount = 0;
        const skipped = this.physics.skippedSteps;
        this.physics.skippedSteps = 0;
        this.physics.stepMs = 0;
        this.physics.stepCount = 0;
        const ran = ranSteps;
        return { stepAvg: +stepAvg.toFixed(3), ran, skipped, bodies: w.bodies.len(), colliders: w.colliders.len(), dyn, awake, fixed, kin, carsAwake: cars, nodes, carNodes };
      },
      setFleetHidden: (hidden: boolean, keepActive = false) => {
        const active = this.vehicleManager.getActiveVehicle();
        for (const v of this.vehicleManager.vehicles) v.visuals.root.visible = !hidden || (keepActive && v === active);
        this.lodTimer = -1e9; // freeze LOD so it does not re-show them
      },
      /** per car: largest gap (m) between visible body top and what the player stands on */
      probeCarRoofs: () => this.debugProbeCarRoofs(),
      /** simulate Cara being on the line (speed cap, radio off) */
      simulateCaraCall: (on: boolean) => this.setCallKeys(on ? ['KeyE', 'KeyR'] : []),
      teleportPlayer: (x: number, y: number, z: number) => {
        if (this.mode === 'character') this.character.setActive(true, new THREE.Vector3(x, y, z));
      },
      setCharacterHidden: (hidden: boolean) => {
        this.rendererManager.scene.traverse((o) => {
          if (o.name === 'PlayerCharacter') o.visible = !hidden;
        });
      },
      setDebugView: (view: number[] | null) => {
        this.debugView = view;
      },
      getWheelPivotRotationX: () => {
        const v = this.vehicleManager.getActiveVehicle();
        return v ? v.visuals.wheelNodes.map((n) => +n.rotation.x.toFixed(3)) : null;
      },
      getUpsellTokens: () =>
        this.upsell?.run.tokens.map((t) => ({ id: t.id, key: t.key, gate: t.gate, x: t.x, z: t.z, s: t.s, state: t.state, available: t.available })) ?? [],
      getUpsellLoadout: () => {
        const v = this.vehicleManager.getActiveVehicle();
        if (!v) return null;
        return {
          vehicle: v.config.id,
          items: upsellStore.getItems(v.config.id).map((i) => i.def.key),
          loadout: upsellStore.getLoadout(v.config.id),
          voucher: upsellStore.getVoucherValue(v.config.id),
        };
      },
      getUpsellCover: () => {
        const c = this.upsell?.run.cover;
        return c ? { x: c.x, z: c.z, key: c.key, state: c.state, labelKey: c.labelKey } : null;
      },
      getUpsellRun: () => (this.gameMap.upsellRun ? { ...this.gameMap.upsellRun, startS: this.upsell?.run.startS, endS: this.upsell?.run.endS } : null),
      getEuroCoins: () => this.euroCoins?.getDebugCoins() ?? [],
      getEuroCoinWallet: () => euroCoinStore.getSnapshot(),
      teleportVehicle: (x: number, y: number, z: number, yaw = 0) =>
        this.vehicleManager.getActiveVehicle()?.teleportTo(x, y, z, yaw),
      getDrivingStyle: () => this.drivingStyle.getSnapshot(),
      getFleetCondition: () => this.vehicleManager.getFleetConditionSnapshots(),
      damageVehicle: (id?: string, amount = 35, dir?: [number, number, number]) =>
        this.debugDamageVehicle(id, amount, dir),
      explodeVehicle: (id?: string) => this.debugExplodeVehicle(id),
      repairVehicle: (id?: string) => this.debugRepairVehicle(id),
      getProtectionRecommendation: (vehicleId?: string) =>
        this.telemetryService.fetchProtectionRecommendation(vehicleId),
      isOnlyMcpAvailableModelsEnabled: () => isOnlyMcpAvailableModelsEnabled(),
      setOnlyMcpAvailableModels: (enabled: boolean) => setOnlyMcpAvailableModels(enabled),
      getVisibleFleetIds: () =>
        this.vehicleManager.vehicles
          .filter((v) => !v.config.isPolice && !v.config.isTraffic)
          .map((v) => v.config.id),
    };

  }

  private startLoop(): void {
    if (this.rafId !== null || this.disposed) return;
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    if (this.rendererManager.isContextLost()) {
      this.lastFrameTime = now;
      return;
    }

    const frameDt = Math.min(0.05, Math.max(0.0001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.elapsedTime += frameDt;

    // FPS tracking
    this.fpsFrames++;
    if (now - this.fpsWindowStart >= 500) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsWindowStart));
      this.fpsFrames = 0;
      this.fpsWindowStart = now;
    }

    try {
      this.tickFrame(now, frameDt);
      this.loopErrorCount = 0;
    } catch (err) {
      this.loopErrorCount++;
      if (this.loopErrorCount <= 3) {
        console.error('[GameEngine] Frame error:', err);
      }
      // Avoid tight crash loops if Rapier WASM or WebGL enters an unrecoverable state
      if (this.loopErrorCount >= 10 && this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
        console.error('[GameEngine] Loop halted after repeated errors');
      }
    }
  };

  private tickFrame(now: number, realDt: number): void {
    let frameDt = realDt;

    if (!this.pausedForMenu) {
      this.handleGlobalInputs();

      // Wasted slow motion: ease the world clock down to WASTED_TIME_SCALE (and back up after the claim)
      const targetScale = this.wasted ? WASTED_TIME_SCALE : this.insuranceGates?.isDeciding() ? INSURANCE_TIME_SCALE : 1;
      this.timeScale += (targetScale - this.timeScale) * Math.min(1, realDt * 4);
      if (Math.abs(targetScale - this.timeScale) < 0.001) this.timeScale = targetScale;
      frameDt = realDt * this.timeScale;

      // Fixed-timestep physics accumulator (60 Hz)
      this.accumulator += frameDt;
      const fixedDt = this.physics.fixedTimestep;
      let steps = 0;
      while (this.accumulator >= fixedDt && steps < 4) {
        this.physics.capturePreStepTransforms();
        this.vehicleManager.capturePreStep();
        this.character.capturePreStep();
        // static colliders around the cars / the character before anything ray-casts this step
        this.physics.updateStreaming();

        if (this.mode === 'character' && !this.carjack) {
          if (this.stickerWheelOpen) {
            const cy = this.cameraController.getYaw();
            this.character.aimYaw = Math.atan2(-Math.sin(cy), -Math.cos(cy));
          }
          this.character.stepPhysics(fixedDt, this.input, this.cameraController.getYaw());
        }
        this.vehicleManager.stepPhysics(fixedDt, this.input);
        this.police?.stepPhysics(fixedDt);
        this.traffic?.stepPhysics(fixedDt);
        this.resolveAiVehicleCollisions();
        this.physics.step();

        this.vehicleManager.capturePostStep();
        this.character.capturePostStep();

        this.accumulator -= fixedDt;
        steps++;
      }

      const alpha = this.accumulator / fixedDt;
      this.physics.interpolateDynamicProps(alpha);
      this.vehicleManager.updateVisuals(alpha);
      this.police?.updateVisuals(alpha);
      this.police?.update(frameDt);
      this.traffic?.updateVisuals(alpha);
      this.traffic?.update(frameDt);
      this.npcs?.update(frameDt, this.rendererManager.camera.position);
      this.vehicleManager.updateUpgradeAnimations(frameDt);
      this.vehicleManager.setCockpitDriverHidden(
        this.mode === 'vehicle' && this.cameraController.getPerspective() === 'cockpit'
      );
      this.character.updateVisuals(alpha, frameDt);

      const charPos = this.character.getPosition(this.tempPlayerPos);
      if (this.carjack) {
        this.carjack.update(frameDt);
      } else {
        this.cameraController.update(
          frameDt,
          this.mode,
          this.input,
          charPos,
          this.vehicleManager.getActiveVehicle()
        );
      }
      if (this.stickerSystem) {
        this.stickerTargetLabel = this.stickerSystem.update(
          frameDt,
          this.stickerWheelOpen && this.mode === 'character',
          this.stickerWheelSelected,
          this.rendererManager.camera,
          charPos,
          this.character.getYaw(),
          this.vehicleManager.vehicles
        );
        this.stickerFits = this.stickerSystem.planFits();
      }
      this.updateDrivingFeedback(frameDt);
      if (this.euroCoins) {
        const activeCar = this.mode === 'vehicle' && !this.wasted ? this.vehicleManager.getActiveVehicle() : null;
        const coinCarPos = activeCar ? activeCar.getPosition(this.tempFocusPos) : null;
        this.euroCoins.update(frameDt, this.rendererManager.camera, coinCarPos);
      }
      if (this.upsell) {
        const car = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
        let carState = null;
        let carPos: THREE.Vector3 | null = null;
        if (car) {
          carPos = car.getPosition(this.tempFocusPos);
          car.getQuaternion(this.tempVehQuat);
          const fwd = this.tempImpactDelta.set(0, 0, 1).applyQuaternion(this.tempVehQuat);
          const fl = Math.hypot(fwd.x, fwd.z) || 1;
          carState = { fwdX: fwd.x / fl, fwdZ: fwd.z / fl, speed: car.getSpeedMs(), condition: car.damage.getSnapshot() };
        }
        this.upsell.update(frameDt, this.rendererManager.camera, carPos, carState);
        if (car && carPos && carState) {
          const target = this.upsell.getDashboardNaviTarget(carPos.x, carPos.z);
          const hasCarPlay = upsellStore.getItems(car.config.id).some((x) => x.def.code === 'NG');
          updateSharedDashboardNavi(
            carPos.x,
            carPos.z,
            carState.fwdX,
            carState.fwdZ,
            target,
            hasCarPlay,
            this.elapsedTime
          );
        }
      }
      this.lodTimer += frameDt;
      if (this.lodTimer > 0.1) {
        this.lodTimer = 0;
        this.vehicleManager.updateLod(this.rendererManager.camera.position);
      }
      if (this.debugView) {
        const [px, py, pz, tx, ty, tz] = this.debugView;
        this.rendererManager.camera.position.set(px, py, pz);
        this.rendererManager.camera.lookAt(tx, ty, tz);
        if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(tx, tz);
      }
      this.input.endFrame();
    }

    if (this.introCutscene) {
      this.introCutscene.update(frameDt);
    } else if (this.driveOffCutscene) {
      // the finale seats its own driver: no second copy of the character in the same seat
      this.vehicleManager.setCockpitDriverHidden(true);
      this.driveOffCutscene.update(frameDt);
      // the finale's donut lays real rubber and smoke through the driving effects
      this.tireEffects.updateFromSource(frameDt, this.driveOffCutscene.getTireFx());
      this.audio.update(this.driveOffCutscene.getAudioState());
    } else if (this.bookingShowroom) {
      this.vehicleManager.setCockpitDriverHidden(false);
      this.vehicleManager.updateUpgradeAnimations(frameDt);
      this.bookingShowroom.update(frameDt);
    }

    this.updateInsuranceGates(realDt);
    this.runWarmStep();

    // Animate ocean waves, palm breeze, SIXT glow, and render frame
    this.gameMap.update(this.elapsedTime, this.rendererManager.camera);
    if (!this.pausedForMenu) this.rendererManager.adaptResolution(realDt);
    this.updateCabinInstruments();
    this.rendererManager.render(this.elapsedTime);
    this.renderCabinMirrors();

    // Throttled HUD update (~18 Hz) so React stays lightweight
    if (now - this.lastHudPublishTime >= 55) {
      this.lastHudPublishTime = now;
      this.publishHudSnapshot(false);
    }
  }

  /**
   * Unified 2D OBB non-penetration & ram/bump pass across all AI traffic cars,
   * driving police patrols, and parked/player fleet vehicles. Runs every fixed
   * physics step right before Rapier world.step() so kinematic AI cars can bump
   * or ram into each other cleanly but never overlap or glitch inside each other.
   */
  private resolveAiVehicleCollisions(): void {
    const agents = this.aiCollisionAgents;
    agents.length = 0;
    this.police?.collectCollisionAgents(agents);
    this.traffic?.collectCollisionAgents(agents);
    if (agents.length === 0) return;

    const externals = this.externalVehicleBoxes;
    const fleet = this.vehicleManager.vehicles;
    while (externals.length < fleet.length) {
      externals.push({ x: 0, z: 0, fx: 0, fz: 1, hl: 2.4, hw: 1.0, vx: 0, vz: 0, isMoving: false });
    }
    externals.length = fleet.length;
    for (let i = 0; i < fleet.length; i++) {
      const v = fleet[i];
      const pos = v.getPosition(this.tempVehPos);
      const yaw = v.getYaw();
      const linvel = v.chassisBody.linvel();
      const box = externals[i];
      box.x = pos.x;
      box.z = pos.z;
      box.fx = Math.sin(yaw);
      box.fz = Math.cos(yaw);
      box.hl = v.config.chassisDimensions[2] * 0.5 + OBB_LENGTH_PAD;
      box.hw = v.config.chassisDimensions[0] * 0.5 + OBB_WIDTH_PAD;
      box.vx = linvel.x;
      box.vz = linvel.z;
      box.isMoving = Math.abs(v.getSpeedMs()) > 0.6;
    }

    const impact = resolveAiVehicleCollisions(agents, externals);
    this.police?.syncAfterCollision();
    this.traffic?.syncAfterCollision();

    if (impact && this.elapsedTime - this.lastAiImpactSoundAt > 0.35) {
      const active = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
      const listener = active ? active.getPosition(this.tempPlayerPos) : this.character.getPosition(this.tempPlayerPos);
      const dist = Math.hypot(impact.x - listener.x, impact.z - listener.z);
      if (dist < 32) {
        const atten = Math.max(0.15, 1 - dist / 32);
        this.audio.thud(Math.min(5.0, impact.strength * 0.75 * atten));
        this.lastAiImpactSoundAt = this.elapsedTime;
      }
    }
  }

  /** Diagnostic: counts any currently overlapping AI vehicle OBB pairs (should always be 0) */
  private countAiVehicleOverlaps(): { aiPairs: number; aiVsFleet: number; maxDepth: number } {
    const agents: AiCollisionAgent[] = [];
    this.police?.collectCollisionAgents(agents);
    this.traffic?.collectCollisionAgents(agents);
    const hit = { nx: 0, nz: 0, depth: 0 };
    let aiPairs = 0;
    let aiVsFleet = 0;
    let maxDepth = 0;
    for (let i = 0; i < agents.length; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        if (testObbOverlap(agents[i], agents[j], hit)) {
          aiPairs++;
          if (hit.depth > maxDepth) maxDepth = hit.depth;
        }
      }
      for (const v of this.vehicleManager.vehicles) {
        const pos = v.getPosition(this.tempVehPos);
        const yaw = v.getYaw();
        if (
          testObbOverlap(
            agents[i],
            {
              x: pos.x,
              z: pos.z,
              fx: Math.sin(yaw),
              fz: Math.cos(yaw),
              hl: v.config.chassisDimensions[2] * 0.5,
              hw: v.config.chassisDimensions[0] * 0.5,
            },
            hit
          )
        ) {
          aiVsFleet++;
          if (hit.depth > maxDepth) maxDepth = hit.depth;
        }
      }
    }
    return { aiPairs, aiVsFleet, maxDepth: +maxDepth.toFixed(4) };
  }

  private handleGlobalInputs(): void {
    if (this.insuranceGates) {
      for (let i = 0; i < 4; i++) {
        if (this.input.consumePress(`Digit${i + 1}`) || this.input.consumePress(`Numpad${i + 1}`)) this.insuranceGates.select(i);
      }
      if (this.input.consumePress('ArrowLeft') || this.input.consumePress('KeyA')) this.insuranceGates.move(-1);
      if (this.input.consumePress('ArrowRight') || this.input.consumePress('KeyD')) this.insuranceGates.move(1);
      if (this.input.consumePress('Enter') || this.input.consumePress('NumpadEnter')) {
        const key = this.insuranceGates.confirm();
        if (key) this.applyGateChoice(key);
      }
      if (this.input.consumePress('KeyX') || this.input.consumePress('Digit0')) this.insuranceGates.skip();
      // while the cards are up nothing else answers keys: no radio, no leaving the car, no camera
      return;
    }
    // Wasted screen: the active car is a total loss; Enter = continue with SIXT Insurance
    const activeCar = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
    const wreckedNow = !!activeCar && activeCar.damage.isWrecked();
    if (wreckedNow !== this.wasted) {
      this.wasted = wreckedNow;
      this.audio.setWasted(wreckedNow);
      this.publishHudSnapshot(true);
    }
    if (this.wasted && activeCar) {
      if (this.input.consumePress('Enter') || this.input.consumePress('NumpadEnter')) {
        this.wasted = false;
        this.audio.setWasted(false);
        this.repairVehicleInstance(activeCar, false);
        this.showToast('Respawn', `${activeCar.config.displayName} is back on the road.`, 2.6);
        this.publishHudSnapshot(true);
      }
      return;
    }
    if (this.carjack) {
      // Keep audio mute & debug toggle responsive, but let the GTA pull-out animation play out cleanly
      if (this.input.consumePress('KeyM')) {
        this.audio.setMuted(!this.audio.isMuted());
        this.showToast('Sound', this.audio.isMuted() ? 'Muted (M)' : 'On (M)', 1.4);
      }
      if (this.input.consumePress('F3')) {
        this.debugMode = !this.debugMode;
        this.publishHudSnapshot(true);
      }
      return;
    }
    // E: next to the merch store it opens the fitting room (the store comes before any car
    // parked beside it); E / Enter / Esc leave it again
    if (this.wardrobeOpen) {
      if (
        this.mode !== 'character' ||
        this.input.consumePress('KeyE') ||
        this.input.consumePress('Enter') ||
        this.input.consumePress('Escape')
      ) {
        this.setWardrobeOpen(false);
      }
      // trying things on: no cars, stickers or radio until the player is done
      return;
    }
    if (this.input.consumePress('KeyE')) {
      if (this.isNearMerchStore()) {
        this.setWardrobeOpen(true);
        return;
      }
      this.tryToggleVehicle();
    }
    if (this.input.consumePress('KeyC') && this.mode === 'vehicle') {
      this.cameraController.togglePerspective();
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('KeyQ') && this.mode === 'vehicle') {
      this.upsell?.dropLast();
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('KeyM')) {
      this.audio.setMuted(!this.audio.isMuted());
      this.showToast('Sound', this.audio.isMuted() ? 'Muted (M)' : 'On (M)', 1.4);
    }
    // R: in the car it opens / closes the radio wheel; on foot it does nothing
    if (!this.caraCallActive && this.input.consumePress('KeyR') && this.mode === 'vehicle') {
      if (!this.audio.hasRadio()) {
        this.showToast('Radio', 'Radio unavailable', 2);
      } else {
        this.setRadioWheelOpen(!this.radioWheelOpen);
      }
      this.publishHudSnapshot(true);
    }
    if (this.radioWheelOpen) {
      this.handleRadioWheelInput();
    }
    // K: on foot it opens / closes the sticker selection wheel (Enter places the chosen sticker)
    if (this.input.consumePress('KeyK')) {
      if (this.mode === 'character') {
        this.setStickerWheelOpen(!this.stickerWheelOpen);
      } else {
        this.showToast('Sticker', 'Steig aus (E), um Sticker zu kleben', 2.0);
      }
      this.publishHudSnapshot(true);
    }
    if (this.stickerWheelOpen) {
      this.handleStickerWheelInput();
    }
    // N: next song in the fixed playlist order (in the car only)
    if (!this.caraCallActive && this.input.consumePress('KeyN') && this.mode === 'vehicle') {
      if (!this.audio.hasRadio()) {
        this.showToast('Radio', 'Radio unavailable', 2);
      } else {
        const track = this.audio.nextTrack();
        this.radioWheelSelected = this.audio.getTrackIndex();
        if (track && !this.radioWheelOpen) {
          this.showToast('Radio', `⏭ ${track.title} — ${track.artist}`, 2.2);
        }
      }
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('KeyF') && this.mode === 'vehicle') {
      const active = this.vehicleManager.getActiveVehicle();
      if (active && (active.damage.getSnapshot().conditionPercent < 100 || active.getUpY() < 0.85)) {
        this.repairVehicleInstance(active);
      }
    }
    if (this.input.consumePress('F3')) {
      this.debugMode = !this.debugMode;
      this.publishHudSnapshot(true);
    }
  }

  /**
   * Radio wheel (in the car): arrow keys step around the circle and tune in live.
   * Slots: "Radio off" (RADIO_OFF, bottom centre) followed by every song in RADIO_TRACKS.
   * R, Enter or Esc close it.
   */
  private setRadioWheelOpen(open: boolean, silent = false): void {
    if (open === this.radioWheelOpen) return;
    this.radioWheelOpen = open;
    // the arrows steer the car otherwise; W/S/A/D keep driving while the wheel is open
    this.input.setSuppressedKeys(this.radioWheelOpen || this.stickerWheelOpen ? RADIO_WHEEL_KEYS : []);
    if (open) {
      this.radioWheelSelected = this.audio.isRadioOn() ? this.audio.getTrackIndex() : RADIO_OFF;
    } else if (!silent) {
      if (this.audio.isRadioOn()) {
        const track = RADIO_TRACKS[this.audio.getTrackIndex()];
        if (track) this.showToast('Radio', `♪ ${track.title} — ${track.artist}`, 2.2);
      } else {
        this.showToast('Radio', 'Off', 1.4);
      }
    }
    this.publishHudSnapshot(true);
  }

  private isNearMerchStore(): boolean {
    const store = this.gameMap?.merchStore;
    if (!store || this.mode !== 'character' || this.carjack) return false;
    const p = this.character.getPosition(this.tempPlayerPos);
    return Math.hypot(p.x - store.x, p.z - store.z) < store.r;
  }

  /**
   * Merch store fitting room: the character steps in front of the glass door and faces the
   * street, the camera comes round to look at him, and the wardrobe panel (React) dresses him
   * through wardrobeStore. Walking is locked while it is open.
   */
  public setWardrobeOpen(open: boolean): void {
    if (open === this.wardrobeOpen) return;
    const store = this.gameMap?.merchStore;
    if (open && (!store || !this.isNearMerchStore())) return;
    this.wardrobeOpen = open;
    this.character.inputLocked = open;
    if (open && store) {
      this.setStickerWheelOpen(false);
      const out = 2.7;
      this.character.standAt(store.x + Math.sin(store.yaw) * out, store.z + Math.cos(store.yaw) * out, store.yaw);
      // the panel is used with the mouse
      if (document.pointerLockElement) document.exitPointerLock();
      this.cameraController.setWardrobeMode(true, store.yaw, this.isMobile ? 0 : 0.2);
    } else {
      this.cameraController.setWardrobeMode(false);
    }
    this.publishHudSnapshot(true);
  }

  /** Which part of the character the fitting-room camera frames */
  public setWardrobeFocus(focus: WardrobeFocus): void {
    this.cameraController.setWardrobeFocus(focus);
  }

  /**
   * Sticker wheel (on foot, K): arrow keys cycle through the 15 SIXT stickers,
   * Enter sticks the chosen sticker onto the surface ahead, K or Esc closes it.
   */
  private setStickerWheelOpen(open: boolean): void {
    if (open === this.stickerWheelOpen) return;
    if (open && this.mode !== 'character') return;
    this.stickerWheelOpen = open;
    this.input.setSuppressedKeys(this.radioWheelOpen || this.stickerWheelOpen ? RADIO_WHEEL_KEYS : []);
    // aim like in GTA: camera over the shoulder, body turns with the view, laser from the eyes
    this.cameraController.setAimMode(open);
    if (!open) this.character.aimYaw = null;
    if (!open) {
      this.stickerTargetLabel = null;
      this.stickerFits = null;
    }
    this.publishHudSnapshot(true);
  }

  private placeSelectedSticker(): boolean {
    if (this.mode !== 'character' || !this.stickerSystem) return false;
    const charPos = this.character.getPosition(this.tempPlayerPos);
    const placed = this.stickerSystem.placePlayerSticker(
      this.stickerWheelSelected,
      this.rendererManager.camera,
      charPos,
      this.character.getYaw(),
      this.vehicleManager.vehicles
    );
    if (!placed) return false;
    this.audio.playStickerSlap();
    this.showToast('Sticker geklebt', `${placed.sticker.title} → ${placed.targetLabel}`, 2.2);
    return true;
  }

  private handleStickerWheelInput(): void {
    const count = STICKER_CATALOG.length;
    let step = 0;
    if (this.input.consumePress('ArrowRight') || this.input.consumePress('ArrowDown')) step += 1;
    if (this.input.consumePress('ArrowLeft') || this.input.consumePress('ArrowUp')) step -= 1;
    if (step !== 0 && count > 0) {
      this.stickerWheelSelected = (((this.stickerWheelSelected + step) % count) + count) % count;
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('Enter')) {
      // no spot where the sticker lies flat (red preview): keep the wheel open and say so
      if (this.placeSelectedSticker()) this.setStickerWheelOpen(false);
      else this.showToast('Sticker', 'Hier passt er nicht drauf. Ziel auf eine andere Stelle.', 1.8);
    } else if (this.input.consumePress('Escape')) {
      this.setStickerWheelOpen(false);
    }
  }

  private handleRadioWheelInput(): void {
    const count = RADIO_TRACKS.length;
    let step = 0;
    if (this.input.consumePress('ArrowRight') || this.input.consumePress('ArrowDown')) step += 1;
    if (this.input.consumePress('ArrowLeft') || this.input.consumePress('ArrowUp')) step -= 1;
    if (step !== 0 && count > 0) {
      // positions around the wheel: 0 = Radio off, 1..count = songs, count + 1 = Call Cara
      const slots = count + 2;
      const pos =
        this.radioWheelSelected === RADIO_OFF ? 0 : this.radioWheelSelected === RADIO_CARA ? count + 1 : this.radioWheelSelected + 1;
      const next = (((pos + step) % slots) + slots) % slots;
      this.radioWheelSelected = next === 0 ? RADIO_OFF : next === count + 1 ? RADIO_CARA : next - 1;
      // the Cara slot only highlights: the music keeps playing until Enter dials her
      if (this.radioWheelSelected === RADIO_OFF) this.audio.turnRadioOff();
      else if (this.radioWheelSelected !== RADIO_CARA) this.audio.selectTrack(this.radioWheelSelected);
      this.publishHudSnapshot(true);
    }
    if (this.input.consumePress('Enter')) {
      if (this.radioWheelSelected === RADIO_CARA) this.dialCara();
      else this.setRadioWheelOpen(false);
    } else if (this.input.consumePress('Escape')) {
      this.setRadioWheelOpen(false);
    }
  }

  public tryToggleVehicle(): boolean {
    if (this.carjack) return false;
    if (this.mode === 'character') {
      const charPos = this.character.getPosition(this.tempPlayerPos);
      const nearestFleet = this.vehicleManager.findNearestInteractable(charPos);
      const nearestTraffic = this.traffic?.findNearestInteractable(charPos) ?? null;
      if (
        nearestTraffic &&
        (!nearestFleet || nearestTraffic.info.distance < nearestFleet.info.distance)
      ) {
        this.startTrafficVehicleEntry(nearestTraffic.car);
        return true;
      }
      if (nearestFleet) {
        this.startVehicleEntrySequence(nearestFleet.controller, null);
        return true;
      }
      return false;
    } else {
      const activeVehicle = this.vehicleManager.getActiveVehicle();
      this.setRadioWheelOpen(false);
      const exitPos = this.vehicleManager.exitActiveVehicle();
      this.upsell?.setVehicle(null);
      this.rescueTimer = 0;
      this.fade = false;
      this.mode = 'character';

      if (activeVehicle) {
        this.startVehicleExitSequence(activeVehicle, exitPos);
      } else {
        this.audio.thud(2.2);
        if (exitPos) {
          this.character.setActive(true, exitPos);
        } else {
          this.character.setActive(true);
        }
        this.cameraController.onModeChanged('character', null);
        this.publishHudSnapshot(true);
      }
      return true;
    }
  }

  /**
   * Plays a snappy door-opening & step-out animation when exiting ANY vehicle, then hands control
   * back on foot while the 3D driver's door finishes swinging smoothly shut with a door slam SFX.
   */
  private startVehicleExitSequence(vehicle: VehicleController, fallbackExitPos: THREE.Vector3 | null): void {
    this.vehicleManager.prepareVehicleForEntry(vehicle);

    // Verify there is room on the driver's left (+X) side for the door & Gavin to step out
    const carPos = vehicle.getPosition(new THREE.Vector3());
    const carQuat = vehicle.getQuaternion(new THREE.Quaternion());
    const leftDir = new THREE.Vector3(1, 0, 0).applyQuaternion(carQuat);
    leftDir.y = 0;
    if (leftDir.lengthSq() < 1e-4) leftDir.set(1, 0, 0);
    else leftDir.normalize();
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const wallHit = this.physics.raycastWorld(
      new THREE.Vector3(carPos.x, Math.max(0.95, carPos.y + 0.55), carPos.z),
      leftDir,
      halfW + 1.35
    );
    const driverSideBlocked = wallHit !== null && wallHit.distance < halfW + 0.88;

    if (driverSideBlocked) {
      // Wall flush on driver's side: place Gavin at safe fallback side & gently crack-open/close the door
      this.audio.playCarDoorOpen();
      vehicle.animateDriverDoor(0.38, 0.18, 'open', () => {
        vehicle.animateDriverDoor(0, 0.28, 'close', () => {
          this.audio.playCarDoorSlam();
        });
      });
      if (fallbackExitPos) {
        this.character.setActive(true, fallbackExitPos);
      } else {
        this.character.setActive(true);
      }
      this.cameraController.onModeChanged('character', null);
      this.publishHudSnapshot(true);
      return;
    }

    this.carjack = new VehicleExitSequence({
      vehicle,
      character: this.character,
      camera: this.rendererManager.camera,
      physics: this.physics,
      audio: this.audio,
      onFinished: (exitFeetPos) => {
        this.carjack = null;
        const capsulePos = new THREE.Vector3(
          exitFeetPos.x,
          Math.max(exitFeetPos.y + 0.95, 1.05),
          exitFeetPos.z
        );
        this.character.setActive(true, capsulePos);
        this.cameraController.onModeChanged('character', null);
        this.publishHudSnapshot(true);
      },
    });
    this.publishHudSnapshot(true);
  }

  /** Claims a civilian traffic car and runs the door-opening (+ NPC pull-out if occupied) entry animation */
  private startTrafficVehicleEntry(car: TrafficCar): void {
    const { controller, driverNpc } = this.traffic!.claimVehicleWithDriver(car);
    this.startVehicleEntrySequence(controller, this.carNpcsEnabled ? driverNpc : null);
  }

  /**
   * Launches the GTA-style door-opening entry animation for ANY vehicle (SIXT fleet, police, or traffic).
   * Always opens the car's 3D driver door first; when `driverNpc` is present, pulls the Trachten NPC out
   * before climbing in and closing the door.
   */
  private startVehicleEntrySequence(
    controller: VehicleController,
    driverNpc: import('../npcs/npcFactory').NpcAvatar | null
  ): void {
    this.setStickerWheelOpen(false);
    this.vehicleManager.prepareVehicleForEntry(controller);

    this.carjack = new CarjackSequence({
      vehicle: controller,
      driverNpc,
      character: this.character,
      camera: this.rendererManager.camera,
      physics: this.physics,
      audio: this.audio,
      onTriggerAngryVoice: () => {
        if (!this.audio.isMuted() && !this.caraCallActive) {
          this.lastBumpSpeechAt = this.elapsedTime;
          this.audio.playNpcBumpVoice('PEDESTRIAN', getBumpLineIndex(pickBumpLine()));
        }
      },
      onEjectComplete: (handoff) => {
        this.npcs?.adoptEjectedDriver(handoff);
      },
      onFinished: () => {
        this.carjack = null;
        this.enterVehicle(controller, true);
      },
    });
    this.publishHudSnapshot(true);
  }

  private enterVehicle(vehicle: VehicleController, skipThud = false): void {
    this.setStickerWheelOpen(false);
    this.character.setActive(false);
    this.vehicleManager.enterVehicle(vehicle);
    if (!skipThud) this.audio.thud(2.2);
    this.rememberSafeSpot(vehicle, true);
    this.flipTimer = 0;
    this.mode = 'vehicle';
    this.upsell?.setVehicle(vehicle.config, vehicle.getPosition(this.tempFocusPos));
    setInventoryVehicle(vehicle.config.id);
    this.cameraController.onModeChanged('vehicle', vehicle);
    this.publishHudSnapshot(true);
  }

  /** Updates loading progress (strictly capped below 100% until ready === true) */
  private setLoadProgress(progress: number, stage?: string): void {
    const cap = this.ready ? 1 : 0.99;
    this.loadProgress = Math.max(this.loadProgress, Math.min(cap, progress));
    if (stage) this.loadStage = stage;
    if (!this.ready) this.onHudUpdate({ ...this.buildLoadingSnapshot() });
  }

  /** Minimal snapshot while the world is still loading (most systems do not exist yet) */
  private buildLoadingSnapshot(): HudSnapshot {
    return {
      ready: false,
      introReady: this.introReady,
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
      playerX: 0,
      playerZ: 0,
      playerYaw: 0,
      cameraYaw: 0,
      currentStreet: '',
      currentLandmark: null,
      loadProgress: this.loadProgress,
      loadStage: this.loadStage,
      mapId: this.mapId,
      mapSubtitle: MAP_LABELS[this.mapId].subtitle,
      mapAttribution: null,
      activeVehicle: null,
      activeVehicleCondition: null,
      drivingStyle: null,
      impactFlash: 0,
      nearbyVehicle: null,
      vehicles: [],
      fleetLoadedCount: 0,
      fleetTotalCount: VEHICLE_REGISTRY.length,
      fps: 0,
      pointerLocked: false,
      quality: this.rendererManager?.getQuality() ?? (this.isMobile ? 'low' : 'high'),
      debugMode: false,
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
      upsell: null,
      webglContextLost: this.rendererManager?.isContextLost() ?? false,
    };
  }

  private debugEnterVehicleById(id: string): boolean {
    const vehicle = this.vehicleManager.vehicles.find((v) => v.config.id === id);
    if (!vehicle) return false;
    this.carjack?.dispose();
    this.carjack = null;
    if (this.mode === 'vehicle') {
      this.vehicleManager.exitActiveVehicle();
    }
    this.enterVehicle(vehicle);
    return true;
  }

  /** Debug: put a car in front of the finish gate and run the booking finale from there */
  private debugStartFinishFinale(id?: string): Record<string, unknown> | null {
    const fg = this.gameMap.upsellRun?.finishGate;
    const vehicle = this.vehicleManager.vehicles.find((v) => v.config.id === id) ?? this.vehicleManager.vehicles[0];
    if (!fg || !vehicle) return null;
    this.stageAtFinishGate(vehicle);
    this.startDriveOffCutscene(vehicle.config.id);
    const plan = this.buildFinishRollRoute(vehicle);
    const plaza = plan?.donut ? this.gameMap.getDonutPlaza?.(plan.donut.cx, plan.donut.cz, 5) ?? null : null;
    const nearest = this.gameMap.getDonutPlaza?.(fg.x, fg.z, 3000) ?? null;
    return { gate: fg, donut: plan?.donut ?? null, route: plan?.route ?? null, plaza, nearest };
  }

  /**
   * Debug: fast-forward the running finale and report how close the car's footprint came to the
   * plaza island and props on the way (negative = it went through something).
   */
  private debugStepFinale(seconds: number): Record<string, number> | null {
    const scene = this.driveOffCutscene;
    if (!scene) return null;
    const vehicle = scene.getVehicle();
    const root = vehicle.visuals.root;
    const plaza = this.gameMap.getDonutPlaza?.(root.position.x, root.position.z, 400) ?? null;
    const wp = vehicle.config.wheelPositions;
    const halfLen = Math.max(Math.abs(wp[0][2]), Math.abs(wp[2][2])) + 1.1;
    const halfWid = Math.abs(wp[0][0]) + 0.2;
    const local = new THREE.Vector3();
    let islandGap = Infinity;
    let propGap = Infinity;
    const dt = 1 / 60;
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      scene.update(dt);
      this.tireEffects.updateFromSource(dt, scene.getTireFx());
      if (!plaza) continue;
      // distance from a circle to the car's footprint rectangle
      const gap = (x: number, z: number, r: number) => {
        root.worldToLocal(local.set(x, root.position.y, z));
        const dx = Math.max(0, Math.abs(local.x) - halfWid);
        const dz = Math.max(0, Math.abs(local.z) - halfLen);
        return Math.hypot(dx, dz) - r;
      };
      islandGap = Math.min(islandGap, gap(plaza.x, plaza.z, plaza.islandRadius));
      for (const o of plaza.obstacles) propGap = Math.min(propGap, gap(o.x, o.z, o.r));
    }
    return {
      elapsed: scene.getElapsed(),
      islandGap,
      propGap,
      skidSegments: this.tireEffects.getSkidSegmentCount(),
    };
  }

  public setPausedForMenu(paused: boolean, keepAudio = false): void {
    if (paused) {
      this.setRadioWheelOpen(false);
      this.setStickerWheelOpen(false);
    }
    this.pausedForMenu = paused;
    this.input?.setUiBlocked(paused);
    this.audio.setSuspended(paused && !keepAudio);
    this.publishHudSnapshot(true);
  }

  /** Live 3D showroom camera orbiting the chosen car while the booking console is open */
  public startBookingShowroom(vehicleId: string): void {
    this.stopBookingShowroom();
    const active = this.vehicleManager.getActiveVehicle();
    const vehicle =
      (active?.config.id === vehicleId ? active : null) ??
      this.vehicleManager.vehicles.find((v) => v.config.id === vehicleId) ??
      active ??
      this.vehicleManager.vehicles[0];
    if (!vehicle) return;
    this.bookingShowroom = new BookingShowroomScene({
      camera: this.rendererManager.camera,
      vehicle,
      physics: this.physics,
      glowLight: this.cabinLight,
      setShadowFocus: (x, z) => {
        if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(x, z);
      },
    });
    this.vehicleManager.updateLod(vehicle.getPosition(new THREE.Vector3()));
    // the booking page shows the car big: full resolution and crisp textures
    this.sharpenVehicle(vehicle);
    this.rendererManager.setShowroomQuality(true);
  }

  public setBookingCameraAngle(angle: BookingCameraAngle): void {
    this.bookingShowroom?.setAngle(angle);
  }

  public stopBookingShowroom(): void {
    if (!this.bookingShowroom) return;
    this.bookingShowroom.dispose();
    this.bookingShowroom = null;
    this.rendererManager.setShowroomQuality(false);
  }

  /** Launch the GTA-style drive-off finale cutscene with live engine audio & celebratory chord */
  public startDriveOffCutscene(vehicleId: string): void {
    this.stopBookingShowroom();
    this.stopDriveOffCutscene(false);
    const active = this.vehicleManager.getActiveVehicle();
    const vehicle =
      (active?.config.id === vehicleId ? active : null) ??
      this.vehicleManager.vehicles.find((v) => v.config.id === vehicleId) ??
      active ??
      this.vehicleManager.vehicles[0];
    if (!vehicle) return;

    // booked at the upgrade run's finish gate: the finale carries on from where the car was left
    let rollOn = this.buildFinishRollRoute(vehicle);
    // booked anywhere else (car park, mid-drive): the outro's opening flash covers a cut to the
    // gate, so every booking ends with the donuts round the plaza
    if (!rollOn?.donut && this.stageAtFinishGate(vehicle)) {
      const staged = this.buildFinishRollRoute(vehicle);
      if (staged?.donut) rollOn = staged;
    }
    const route = rollOn?.route ?? this.gameMap.getDriveOffRoute?.() ?? [];
    this.setPausedForMenu(true, true);
    this.audio.start();
    this.audio.thud(1.8);
    this.audio.playMissionPassedStinger();

    this.driveOffCutscene = new DriveOffCutsceneScene({
      camera: this.rendererManager.camera,
      vehicle,
      allVehicles: this.vehicleManager.vehicles,
      route,
      continueFromCar: rollOn !== null,
      donut: rollOn?.donut ?? null,
      getCharacterModel: () => this.character.getModelGroup(),
      getGroundHeight: (x, z, nearY) => this.groundHeightAt(x, z, nearY),
      setShadowFocus: (x, z) => {
        if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(x, z);
      },
    });
    this.vehicleManager.updateLod(vehicle.visuals.root.position);
  }

  /** Height of the driveable surface at a point: the first static geometry below nearY + 1 m */
  private groundHeightAt(x: number, z: number, nearY: number): number | null {
    const hit = this.physics.raycastWorld(this.groundRayOrigin.set(x, nearY + 1, z), GROUND_RAY_DOWN, 6);
    // a ray that starts inside solid geometry (a wall the car drove into) is no ground: taking it
    // would lift the car one metre per frame up the wall
    return hit && hit.distance > 0.02 ? hit.point.y : null;
  }

  /** Puts the car on the road just before the finish gate, facing through it. False: the map has no gate */
  private stageAtFinishGate(vehicle: VehicleController): boolean {
    const fg = this.gameMap.upsellRun?.finishGate;
    if (!fg) return false;
    const d = fg.depth / 2 + 6;
    const x = fg.x + Math.sin(fg.yaw) * d;
    const z = fg.z + Math.cos(fg.yaw) * d;
    vehicle.teleportTo(
      x,
      (this.groundHeightAt(x, z, 0.5) ?? 0) + restingRideHeight(vehicle.config),
      z,
      fg.yaw + Math.PI
    );
    vehicle.updateVisuals(1);
    return true;
  }

  /**
   * A short route from the car's own position out through the finish gate (Munich: the Siegestor)
   * and a little way up the road behind it. Null when the car is not standing at the gate.
   */
  private buildFinishRollRoute(
    vehicle: VehicleController
  ): { route: Array<{ x: number; z: number }>; donut: DonutCircle | null } | null {
    const fg = this.gameMap.upsellRun?.finishGate;
    if (!fg) return null;
    const pos = vehicle.visuals.root.position;
    const fwd = vehicle.getForwardDirection(new THREE.Vector3());
    // the run drives through the gate against its yaw
    const nx = -Math.sin(fg.yaw);
    const nz = -Math.cos(fg.yaw);
    const ahead = (pos.x - fg.x) * nx + (pos.z - fg.z) * nz;
    const lateral = (pos.x - fg.x) * nz - (pos.z - fg.z) * nx;
    const facing = fwd.x * nx + fwd.z * nz;
    if (ahead < -45 || ahead > 40 || Math.abs(lateral) > 14 || facing < 0.3) return null;

    const axis = (d: number) => ({ x: fg.x + nx * d, z: fg.z + nz * d });
    // stop at most this far behind the gate: the road carries on, the map does not for long
    let endD = Math.max(ahead + 14, Math.min(ahead + 45, 55));
    // ... and short of any building across the road behind the gate (a border block ends the street)
    const wallStart = axis(ahead);
    const wall = this.physics.raycastWorld(
      this.groundRayOrigin.set(wallStart.x, (this.groundHeightAt(wallStart.x, wallStart.z, 0.5) ?? 0) + 1.2, wallStart.z),
      new THREE.Vector3(nx, 0, nz),
      endD - ahead + 12
    );
    if (wall && wall.distance > 0.02) endD = Math.max(ahead + 10, Math.min(endD, ahead + wall.distance - 10));
    const joinD = ahead + Math.min(18, (endD - ahead) * 0.5);
    const p0 = { x: pos.x, z: pos.z };
    const c1 = { x: pos.x + fwd.x * 7, z: pos.z + fwd.z * 7 };
    const c2 = axis(joinD - 7);
    const p3 = axis(joinD);
    const route = [p0];
    // ease from the car's own heading onto the gate axis
    for (let i = 1; i <= 10; i++) {
      const t = i / 10;
      const u = 1 - t;
      route.push({
        x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
        z: u * u * u * p0.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * p3.z,
      });
    }

    const donut = this.buildFinishDonut(vehicle, route, { nx, nz }, axis(Math.max(joinD, fg.depth / 2 + 5)));
    if (donut) return { route, donut };
    route.push(axis(endD));
    return { route, donut: null };
  }

  /**
   * Extends the roll-out route from `exit` (on the gate axis, clear of the gate) onto a circle
   * round the island of the turnaround plaza beyond the gate, where the finale drifts donuts.
   * The circle is sized so the sideways car clears the island, the plaza's bollards, lanterns and
   * planters and the buildings round it. Null (route untouched) when no plaza fits.
   */
  private buildFinishDonut(
    vehicle: VehicleController,
    route: Array<{ x: number; z: number }>,
    dir: { nx: number; nz: number },
    exit: { x: number; z: number }
  ): DonutCircle | null {
    const plaza = this.gameMap.getDonutPlaza?.(exit.x + dir.nx * 80, exit.z + dir.nz * 80, 220);
    return (
      (plaza ? this.fitFinishDonut(vehicle, route, dir, exit, plaza) : null) ??
      // no turnaround plaza behind the gate (most cities): drift on open street instead
      this.fitFinishDonut(vehicle, route, dir, exit, this.findOpenDonutSpace(exit, dir))
    );
  }

  /**
   * An island-less donut area on the street behind the gate: the nearest point on the gate axis
   * with a clear disc round it (nothing solid within reach at car height, flat ground).
   */
  private findOpenDonutSpace(exit: { x: number; z: number }, dir: { nx: number; nz: number }): DonutPlazaLike | null {
    const NEED = 17;
    const dirV = new THREE.Vector3();
    for (let d = 28; d <= 100; d += 4) {
      const cx = exit.x + dir.nx * d;
      const cz = exit.z + dir.nz * d;
      const g0 = this.groundHeightAt(cx, cz, 0.5);
      if (g0 === null || Math.abs(g0) > 0.4) continue;
      let free = Infinity;
      let flat = true;
      for (let k = 0; k < 24 && flat; k++) {
        const a = (k / 24) * Math.PI * 2;
        dirV.set(Math.cos(a), 0, Math.sin(a));
        const hit = this.physics.raycastWorld(this.groundRayOrigin.set(cx, g0 + 1.2, cz), dirV, NEED + 4);
        if (hit && hit.distance > 0.02) free = Math.min(free, hit.distance);
        else if (hit) free = 0;
        // the ground ring must be as level as the centre (no kerbs, steps, planters)
        for (const r of [8, 14]) {
          const g = this.groundHeightAt(cx + dirV.x * r, cz + dirV.z * r, g0 + 0.3);
          if (g === null || Math.abs(g - g0) > 0.4) flat = false;
        }
      }
      if (flat && free >= NEED) return { x: cx, z: cz, islandRadius: 0, clearRadius: Math.min(free, 15), obstacles: [] };
    }
    return null;
  }

  private fitFinishDonut(
    vehicle: VehicleController,
    route: Array<{ x: number; z: number }>,
    dir: { nx: number; nz: number },
    exit: { x: number; z: number },
    plaza: DonutPlazaLike | null
  ): DonutCircle | null {
    if (!plaza) return null;

    // Footprint of the car sliding at the donut's drift angle: how far its corners reach
    // inside and outside the circle its centre travels on
    const wp = vehicle.config.wheelPositions;
    const halfLen = Math.max(Math.abs(wp[0][2]), Math.abs(wp[2][2])) + 1.1;
    const halfWid = Math.abs(wp[0][0]) + 0.2;
    const slide = THREE.MathUtils.degToRad(35 * 1.1);
    // corners in (along the travel direction, away from the island) coordinates: the nose-in and
    // tail-out corners reach furthest across the circle, the other two furthest along it
    const reachA = halfLen * Math.sin(slide) + halfWid * Math.cos(slide);
    const sideA = halfLen * Math.cos(slide) - halfWid * Math.sin(slide);
    const reachB = Math.abs(halfLen * Math.sin(slide) - halfWid * Math.cos(slide));
    const sideB = halfLen * Math.cos(slide) + halfWid * Math.sin(slide);
    const margin = 0.6;

    let outer = plaza.clearRadius;
    for (const o of plaza.obstacles) {
      outer = Math.min(outer, Math.hypot(o.x - plaza.x, o.z - plaza.z) - o.r);
    }
    // a corner sits hypot(R ± reach, side) from the centre: solve for R against island and props
    const inner = plaza.islandRadius + margin;
    const outerReach = outer - margin;
    if (outerReach <= sideB) return null;
    const minR = Math.sqrt(Math.max(0, inner * inner - sideA * sideA)) + reachA;
    const maxR = Math.min(
      Math.sqrt(outerReach * outerReach - sideA * sideA) - reachA,
      Math.sqrt(outerReach * outerReach - sideB * sideB) - reachB
    );
    if (maxR < minR) return null;
    // midway between island and props: the same clearance on both sides of the car
    const radius = (minR + maxR) / 2;

    const ex = exit.x - plaza.x;
    const ez = exit.z - plaza.z;
    const d = Math.hypot(ex, ez);
    const along = -(ex * dir.nx + ez * dir.nz);
    const lateral = Math.abs(ex * dir.nz - ez * dir.nx);
    // the plaza has to lie ahead down the road behind the gate
    if (d < radius + 14 || along < radius + 14 || lateral > 16) return null;

    // tangent point from the exit, on the side that keeps the car's heading
    const base = Math.atan2(ez, ex);
    const alpha = Math.acos(radius / d);
    let best: { x: number; z: number; tx: number; tz: number } | null = null;
    let bestDot = -Infinity;
    for (const sgn of [1, -1]) {
      const th = base + sgn * alpha;
      const x = plaza.x + Math.cos(th) * radius;
      const z = plaza.z + Math.sin(th) * radius;
      const l = Math.hypot(x - exit.x, z - exit.z) || 1;
      const tx = (x - exit.x) / l;
      const tz = (z - exit.z) / l;
      const dot = tx * dir.nx + tz * dir.nz;
      if (dot > bestDot) {
        bestDot = dot;
        best = { x, z, tx, tz };
      }
    }
    if (!best) return null;

    const last = route[route.length - 1];
    if (Math.hypot(exit.x - last.x, exit.z - last.z) > 0.5) route.push(exit);
    // ease off the gate axis onto the tangent
    const reach = Math.hypot(best.x - exit.x, best.z - exit.z) * 0.35;
    const c1 = { x: exit.x + dir.nx * reach, z: exit.z + dir.nz * reach };
    const c2 = { x: best.x - best.tx * reach, z: best.z - best.tz * reach };
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const u = 1 - t;
      route.push({
        x: u * u * u * exit.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * best.x,
        z: u * u * u * exit.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * best.z,
      });
    }
    return { cx: plaza.x, cz: plaza.z, radius };
  }

  public replayDriveOffCutscene(): void {
    if (!this.driveOffCutscene) return;
    this.driveOffCutscene.replay();
    this.audio.thud(1.6);
    this.audio.playMissionPassedStinger();
  }

  public stopDriveOffCutscene(enterCarOnRoad: boolean): void {
    if (!this.driveOffCutscene) return;
    const vehicle = this.driveOffCutscene.getVehicle();
    const pose = this.driveOffCutscene.getHandoverPose();
    this.driveOffCutscene.dispose(!enterCarOnRoad);
    this.driveOffCutscene = null;

    if (enterCarOnRoad) {
      vehicle.teleportTo(pose.x, pose.y, pose.z, pose.yaw);
      if (this.mode === 'vehicle' && this.vehicleManager.getActiveVehicle() !== vehicle) {
        this.vehicleManager.exitActiveVehicle();
      }
      this.enterVehicle(vehicle);
      this.vehicleManager.updateLod(vehicle.getPosition(new THREE.Vector3()));
      this.setPausedForMenu(false);
      this.showToast('SIXT KEYS ACTIVE', `Driving your booked ${vehicle.config.displayName}`, 4);
    }
  }

  /**
   * After the booking finale: the booked car stays behind and the player starts over on foot
   * at a random spot in the SIXT car park, next to the fleet cars.
   */
  public bookAnotherCar(): void {
    const booked = this.driveOffCutscene?.getVehicle() ?? null;
    this.stopDriveOffCutscene(false);
    if (this.mode === 'vehicle') {
      this.setRadioWheelOpen(false);
      this.vehicleManager.exitActiveVehicle();
      this.upsell?.setVehicle(null);
      this.mode = 'character';
    }
    // the booked car is rented out: SIXT closes its booking, so it cannot be booked again and
    // leaves the world (left at the finish gate it would also stand where the next finale
    // stages its car)
    if (booked) this.vehicleManager.despawnVehicle(booked);

    const spot = this.pickCarParkSpot();
    this.character.placeAt(spot.x, spot.z, spot.yaw);
    this.cameraController.onModeChanged('character', null);
    this.rescueTimer = 0;
    this.fade = false;
    this.vehicleManager.updateLod(this.character.getPosition(new THREE.Vector3()));
    this.setPausedForMenu(false);
    this.publishHudSnapshot(true);
    this.showToast('NEXT BOOKING', `Pick your next SIXT · ${this.gameMap.getLocationName(spot.x, spot.z)}`, 4);
  }

  /**
   * A random standing spot in the SIXT car park: on the lane side of a random parking bay,
   * facing that bay, clear of every car (wherever the fleet stands right now).
   */
  private pickCarParkSpot(): SpawnPose {
    const bays = this.gameMap.vehicleSpawns;
    if (bays.length === 0) return this.gameMap.playerSpawn;
    const tmp = new THREE.Vector3();
    const cars = this.vehicleManager.vehicles.map((v) => v.getPosition(tmp).clone());
    // Prefer bays that currently hold an available fleet car when MCP filtering is active
    const occupiedBays = bays.filter((bay) =>
      this.vehicleManager.vehicles.some((v) => {
        if (v.config.isPolice || v.config.isTraffic) return false;
        v.getPosition(tmp);
        return Math.hypot(tmp.x - bay.x, tmp.z - bay.z) < 4.0;
      })
    );
    const pool = occupiedBays.length > 0 ? occupiedBays : bays;
    for (let attempt = 0; attempt < 80; attempt++) {
      const bay = pool[Math.floor(Math.random() * pool.length)];
      const fx = Math.sin(bay.yaw);
      const fz = Math.cos(bay.yaw);
      // bays hug the kerb on the car's right: the open lane is on its left (fz, -fx)
      const side = 2.6 + Math.random() * 1.2;
      const along = (Math.random() - 0.5) * 5;
      const x = bay.x + fz * side + fx * along;
      const z = bay.z - fx * side + fz * along;
      if (this.gameMap.isInWater(x, 0, z)) continue;
      if (cars.some((c) => Math.hypot(c.x - x, c.z - z) < 2.6)) continue;
      return { x, z, yaw: Math.atan2(bay.x - x, bay.z - z) };
    }
    return this.gameMap.playerSpawn;
  }

  /** Opening cutscene: the engine stays paused while a scripted camera films the seated player */
  private stageIntroCutscene(): void {
    if (this.introCutscene) return;
    this.introCutscene = new IntroCutsceneScene({
      scene: this.rendererManager.scene,
      sunDirection: this.rendererManager.sunLight.position.clone().sub(this.rendererManager.sunLight.target.position).normalize(),
      camera: this.rendererManager.camera,
      vehicles: this.vehicleManager.vehicles,
      near: this.character.getPosition(new THREE.Vector3()),
      glowLight: this.cabinLight,
      getCharacterModel: () => this.character.getModelGroup(),
      setShadowFocus: (x, z) => {
        if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(x, z);
      },
    });
    // the borrowed car now stands on the intro set: full detail there, the city cars are out of range
    this.vehicleManager.updateLod(this.introCutscene.getFocus());
    this.introCutscene.update(0);
  }

  /** Roll the opening cutscene from its first shot (it is already staged during loading) */
  public startIntroCutscene(): void {
    // a late call (after the player is already in the world) would put the city out of the picture
    // and freeze the camera on the intro set
    if (this.introFinished) return;
    if (!this.introCutscene) this.stageIntroCutscene();
    // the intro location belongs to no city: the city map (and its camera-following horizon) is hidden
    this.gameMap.group.visible = false;
    this.rendererManager.setIntroMood(true);
    this.introCutscene?.restart();
  }

  public setIntroVoiceLevel(level: number): void {
    this.introCutscene?.setVoiceLevel(level);
  }

  public setIntroPlayerTalking(talking: boolean): void {
    this.introCutscene?.setPlayerTalking(talking);
  }

  /** City picked on the intro call (cities.ts id, null = none yet): lights its gantry sign */
  public setIntroCity(cityId: string | null): void {
    this.introCutscene?.setCity(cityId);
  }

  /** How long startIntroExit() runs, in seconds */
  public readonly introExitSeconds = INTRO_EXIT_SECONDS;

  /** Closing shot of the intro: the camera dives into the tunnel towards the chosen city */
  public startIntroExit(): void {
    this.introCutscene?.startExit();
  }

  /**
   * Filter the car-park rental fleet to only the given MCP-available model IDs (`null` = all 17).
   * Deferred while the opening intro cutscene is active so its borrowed car & Autobahn traffic stay intact.
   */
  public setAvailableFleetIds(ids: ReadonlySet<string> | null): void {
    this.pendingAvailableFleetIds = ids ? new Set(ids) : null;
    if (!this.ready || this.introCutscene) return;
    this.vehicleManager.setAvailableFleetIds(this.pendingAvailableFleetIds);
    const focus =
      this.mode === 'vehicle'
        ? this.vehicleManager.getActiveVehicle()?.getPosition(this.tempFocusPos) ??
          this.rendererManager.camera.position
        : this.character.getPosition(this.tempFocusPos);
    this.vehicleManager.updateLod(focus);
    this.publishHudSnapshot(true);
  }

  public stopIntroCutscene(): void {
    this.introFinished = true;
    this.rendererManager.setIntroMood(false);
    if (!this.introCutscene) return;
    this.introCutscene.dispose();
    this.introCutscene = null;
    this.gameMap.group.visible = true;
    // Apply any MCP fleet availability filter now that the borrowed intro car is back in its bay
    this.vehicleManager.setAvailableFleetIds(this.pendingAvailableFleetIds);
    // the borrowed car is back in its bay: level of detail and shadows return to the player
    const at = this.character.getPosition(new THREE.Vector3());
    this.vehicleManager.updateLod(at);
    if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(at.x, at.z);
    // the call's camera is gone: back behind the player (the controller exists once phase 2 got there)
    this.cameraController?.snapBehindCharacter(at, this.gameMap.playerSpawn.yaw);
    this.publishHudSnapshot(true);
  }

  /**
   * Demo mode, once the player is in the world: a car pulls up next to them facing the Item Drive
   * (ready to carjack) and the pet pass becomes the last item on the Item Drive.
   */
  public startDemoArrival(): void {
    if (this.demoArrivalDone) return;
    this.demoArrivalDone = true;
    this.upsell?.run.moveTokenToEnd(DEMO_LAST_ITEM);
    const pos = this.character.getPosition(this.tempPlayerPos);
    const run = this.gameMap.upsellRun;
    const toward = run?.itemDriveStart ?? (run ? { x: run.pts[2] ?? pos.x, z: run.pts[3] ?? pos.z + 1 } : null);
    if (!toward || !this.traffic?.spawnDemoArrival({ x: pos.x, z: pos.z }, toward)) {
      console.warn('[demo] no lane next to the player for the demo car');
    }
  }

  /** Cara (voice concierge) books an option for the car you drive; see UpsellController.addByVoice */
  public voiceUpsellAdd(key: string): VoiceUpsellResult {
    const res = this.upsell?.addByVoice(key) ?? { ok: false, reason: 'NO UPGRADES ON THIS MAP' };
    this.publishHudSnapshot(true);
    return res;
  }

  public voiceUpsellRemove(key: string): VoiceUpsellResult {
    const res = this.upsell?.removeByVoice(key) ?? { ok: false, reason: 'NO UPGRADES ON THIS MAP' };
    this.publishHudSnapshot(true);
    return res;
  }

  /** Phone call running: engine, radio and effects step back behind the voice */
  public setCallAudio(active: boolean): void {
    this.audio.setDucked(active);
  }

  public playPhoneRing(): void {
    this.audio.phoneRing();
  }

  /** Cara rings or is on the line: reserve phone keys (E / R) and shut off the radio */
  public setCallKeys(codes: string[]): void {
    const active = codes.length > 0;
    const changed = this.caraCallActive !== active;
    this.caraCallActive = active;
    this.input?.setCallKeys(codes);
    if (active && this.radioWheelOpen) {
      this.setRadioWheelOpen(false, true);
    }
    this.audio.setRadioCallShutoff(active);
    // on the phone you only roll: every car is capped to walking-pace traffic speed
    for (const v of this.vehicleManager.vehicles) v.speedCapKmh = active ? CARA_CALL_SPEED_CAP_KMH : null;
    if (changed && this.ready) {
      this.publishHudSnapshot(true);
    }
  }

  /** Drive the 3D phone-to-ear pose (on foot), reserve Space for push-to-talk, and duck city audio */
  public setAdvisorCallState(active: boolean, voiceLevel = 0, playerTalking = false): void {
    this.character?.setPhoneCallState(active && this.mode === 'character', voiceLevel, playerTalking);
    this.input?.setBlockedKeys(active ? ['Space'] : []);
    this.audio.setCallDucking(active);
  }

  /** Call from a user gesture: browsers only allow audio after interaction */
  public startAudio(): void {
    this.audio.start();
  }

  public requestPointerLock(): void {
    if (!this.pausedForMenu && !this.wardrobeOpen) {
      this.input?.requestPointerLock();
    }
  }

  public setVirtualKey(code: string, down: boolean): void {
    this.input?.setVirtualKey(code, down);
  }

  public pressVirtualKey(code: string): void {
    this.input?.pressVirtualKey(code);
  }

  public addLookDelta(dx: number, dy: number): void {
    this.input?.addLookDelta(dx, dy);
  }

  public setAnalogMove(x: number, y: number): void {
    this.input?.setAnalogMove(x, y);
  }

  public setAnalogSteer(value: number | null): void {
    this.input?.setAnalogSteer(value);
  }

  public selectRadioWheelSlot(slot: number): void {
    if (!this.radioWheelOpen) return;
    this.radioWheelSelected = slot;
    if (slot === RADIO_CARA) {
      this.dialCara();
      return;
    }
    if (slot === RADIO_OFF) this.audio.turnRadioOff();
    else this.audio.selectTrack(slot);
    this.publishHudSnapshot(true);
  }

  /** Radio wheel "Call Cara" slot: closes the wheel and asks the phone UI to dial her */
  private dialCara(): void {
    this.caraDialSeq++;
    this.setRadioWheelOpen(false, true);
    this.publishHudSnapshot(true);
  }

  public closeRadioWheel(): void {
    this.setRadioWheelOpen(false);
  }

  public selectStickerWheelIndex(index: number): void {
    if (!this.stickerWheelOpen || STICKER_CATALOG.length === 0) return;
    const count = STICKER_CATALOG.length;
    this.stickerWheelSelected = ((index % count) + count) % count;
    this.publishHudSnapshot(true);
  }

  public placeStickerFromUi(): void {
    if (!this.stickerWheelOpen) return;
    if (this.placeSelectedSticker()) this.setStickerWheelOpen(false);
    else this.showToast('Sticker', 'Hier passt er nicht drauf. Ziel auf eine andere Stelle.', 1.8);
  }

  public closeStickerWheel(): void {
    this.setStickerWheelOpen(false);
  }

  public claimWastedInsurance(): void {
    const activeCar = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;
    if (!this.wasted || !activeCar) return;
    this.wasted = false;
    this.audio.setWasted(false);
    this.repairVehicleInstance(activeCar, false);
    this.showToast('Respawn', `${activeCar.config.displayName} is back on the road.`, 2.6);
    this.publishHudSnapshot(true);
  }

  /**
   * The insurance choice as holographic gates across the road ahead, with the world in slow
   * motion (see InsuranceGates). The player drives through one or presses 1-3; X skips.
   */
  public startInsuranceGates(request: InsuranceGateRequest): void {
    const car = this.vehicleManager.getActiveVehicle();
    if (!car || this.mode !== 'vehicle') return;
    this.insuranceGates?.dispose();
    this.setRadioWheelOpen(false);
    this.insuranceGates = new InsuranceGates(this.rendererManager.overlayScene, request, this.rendererManager.camera);
    this.insuranceGateMeta = { mode: request.mode, rawDamageEur: request.rawDamageEur };
    // no steering while choosing: the arrows / WASD pick a card (the world crawls anyway)
    this.input.setSuppressedKeys(INSURANCE_DRIVE_KEYS);
    this.publishHudSnapshot(true);
  }

  private applyGateChoice(key: string): void {
    const meta = this.insuranceGateMeta;
    if (meta) this.applyInsuranceChoice(key, meta.mode, meta.rawDamageEur);
  }

  private updateInsuranceGates(realDt: number): void {
    const gates = this.insuranceGates;
    if (!gates) return;
    const car = this.mode === 'vehicle' && !this.wasted ? this.vehicleManager.getActiveVehicle() : null;
    if (!car) gates.skip();
    const res = gates.update(realDt, this.rendererManager.camera);
    if (res.done) {
      gates.dispose();
      this.insuranceGates = null;
      this.insuranceGateMeta = null;
      this.input.setSuppressedKeys(this.radioWheelOpen || this.stickerWheelOpen ? RADIO_WHEEL_KEYS : []);
      this.publishHudSnapshot(true);
    }
  }

  public applyInsuranceChoice(
    pkgKey: string,
    mode: 'repair' | 'nextTime' | 'checkpoint',
    rawDamageEur: number
  ): void {
    this.upsell?.applyInsuranceChoice(pkgKey, mode, rawDamageEur);
    this.publishHudSnapshot(true);
  }

  /**
   * Shows the live cluster on the car being driven and, in the cockpit view, renders its real
   * mirrors (rear-view mirror into the cabin and behind, both door mirrors) right before the frame.
   */
  /**
   * One step of the GPU prewarm queue (every other frame). It draws with the main camera moved and
   * the city shown, then puts both back: the frame rendered right after is the only one presented.
   */
  private runWarmStep(): void {
    const job = this.warmJob;
    if (!job) return;
    if (++this.warmTick % (this.isMobile ? 3 : 2) !== 0) return;
    const step = job.steps.shift();
    if (!step) {
      this.warmJob = null;
      job.done();
      return;
    }
    const cam = this.rendererManager.camera;
    const pos = cam.position.clone();
    const quat = cam.quaternion.clone();
    const { fov, near, far } = cam;
    const cityHidden = !this.gameMap.group.visible;
    if (cityHidden) this.gameMap.group.visible = true;
    try {
      step();
    } finally {
      if (cityHidden) this.gameMap.group.visible = false;
      cam.position.copy(pos);
      cam.quaternion.copy(quat);
      cam.fov = fov;
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  }

  private updateCabinInstruments(): void {
    const inCutscene = !!(this.introCutscene || this.driveOffCutscene || this.bookingShowroom);
    const active = this.mode === 'vehicle' && !inCutscene ? this.vehicleManager.getActiveVehicle() : null;
    if (this.cabinLiveCar && this.cabinLiveCar !== active) this.cabinLiveCar.cabin.setLive(false, false);
    this.cabinLiveCar = active;
    if (!active) {
      resetSharedCabinDamage();
      updateSharedDashboardNaviDamage(null, 0, 0);
      return;
    }

    const cockpit = this.cameraController.getPerspective() === 'cockpit';
    active.cabin.setLive(true, cockpit);
    const heat = active.damage.getVisualHeatState();
    active.cabin.setDamageVisuals(heat.scorch, heat.emberGlow);
    updateSharedDashboardNaviDamage(active.dashNavi, heat.scorch, heat.emberGlow);
    const t = active.getTelemetry();
    updateSharedCluster(t.speedKmh, t.rpm, t.rpmRatio, t.gearLabel, active.config, active.isElectric, this.elapsedTime);
  }

  /** after the main render: one live mirror per frame (shown next frame) */
  private renderCabinMirrors(): void {
    const active = this.cabinLiveCar;
    if (!active || !active.cabin.mirrorsActive()) return;
    const rm = this.rendererManager;
    if (rm.isContextLost()) return;
    this.cabinMirrors.setQuality(rm.getQuality());
    this.cabinMirrors.render(rm.renderer, rm.scene, rm.camera, active.cabin, rm.skyMesh, rm.hemiLight, active.upgrades, this.cabinLight);
  }

  public setQuality(quality: GraphicsQuality): void {
    this.rendererManager?.setQuality(quality);
    this.publishHudSnapshot(true);
  }

  public toggleDebugMode(): void {
    this.debugMode = !this.debugMode;
    this.publishHudSnapshot(true);
  }

  public toggleCameraPerspective(): void {
    if (this.mode === 'vehicle') {
      this.cameraController.togglePerspective();
      this.publishHudSnapshot(true);
    }
  }

  public repairActiveOrNearestVehicle(): boolean {
    const active = this.vehicleManager.getActiveVehicle();
    if (this.mode === 'vehicle' && active) {
      this.repairVehicleInstance(active);
      return true;
    }
    const charPos = this.character.getPosition(this.tempPlayerPos);
    const nearest = this.vehicleManager.findNearestInteractable(charPos, 6.0);
    if (nearest) {
      this.repairVehicleInstance(nearest.controller);
      return true;
    }
    return false;
  }

  private repairVehicleInstance(vehicle: VehicleController, toast = true): void {
    const repairedCostEur = vehicle.damage.getEstimatedRepairCostEur();
    vehicle.repair();
    const pos = vehicle.getPosition(this.tempVehPos);
    const street = this.gameMap.getLocationName(pos.x, pos.z);
    this.drivingStyle.recordRepair(vehicle.config.id, street, repairedCostEur);
    this.syncFleetTelemetryNow();
    if (toast) this.showToast('SIXT Assistance', `${vehicle.config.displayName} restored to 100% condition.`, 2.8);
    this.publishHudSnapshot(true);
  }

  private resolveTargetVehicle(id?: string): VehicleController | null {
    if (id) {
      return this.vehicleManager.vehicles.find((v) => v.config.id === id) ?? null;
    }
    return this.vehicleManager.getActiveVehicle() ?? this.vehicleManager.vehicles[0] ?? null;
  }

  public simulateCrashOnActiveVehicle(amount = 34): void {
    this.debugDamageVehicle(undefined, amount, [0, 0, -1]);
  }

  public simulateExplosionOnActiveVehicle(): void {
    this.debugExplodeVehicle(undefined);
  }

  private debugProbeCarRoofs(): Array<{ id: string; worstSinkCm: number; worstFloatCm: number; samples: number }> {
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const groups = makeCollisionGroups(COLLISION_GROUP_PLAYER, COLLISION_GROUP_VEHICLE);
    const out: Array<{ id: string; worstSinkCm: number; worstFloatCm: number; samples: number }> = [];
    for (const veh of this.vehicleManager.vehicles) {
      const root = veh.visuals.root;
      root.updateMatrixWorld(true);
      const [, , cl] = veh.config.chassisDimensions;
      const meshes: THREE.Object3D[] = [];
      root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.visible && !o.userData.interior) meshes.push(o);
      });
      let sink = 0;
      let float = 0;
      let n = 0;
      for (let i = 0; i <= 20; i++) {
        for (const lx of [-0.35, 0, 0.35]) {
          const local = new THREE.Vector3(lx, 4, -cl * 0.5 + (cl * i) / 20);
          const origin = local.applyMatrix4(root.matrixWorld);
          ray.set(origin, down);
          ray.far = 6;
          const vis = ray.intersectObjects(meshes, false)[0];
          if (!vis) continue;
          const hit = this.physics.world.castRay(
            new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 }), 6, true, undefined, groups
          );
          if (!hit) continue;
          const physY = origin.y - hit.timeOfImpact;
          const d = vis.point.y - physY;
          // only where you can stand: near-horizontal body surface above the sill
          if (vis.point.y - root.position.y < 0.5) continue;
          n++;
          if (d > sink) sink = d;
          if (-d > float) float = -d;
        }
      }
      out.push({ id: veh.config.id, worstSinkCm: Math.round(sink * 100), worstFloatCm: Math.round(float * 100), samples: n });
    }
    return out;
  }

  private debugDamageVehicle(id?: string, amount = 35, dir?: [number, number, number]): unknown {
    const v = this.resolveTargetVehicle(id);
    if (!v) return null;
    v.getPosition(this.tempVehPos);
    v.getQuaternion(this.tempVehQuat);
    const localDir = dir ? new THREE.Vector3(dir[0], dir[1], dir[2]) : new THREE.Vector3(0, 0, -1);
    const res = v.damage.applyDirectDamage(amount, this.tempVehPos, this.tempVehQuat, localDir);
    if (res) {
      this.onVehicleDamaged(v, res, Math.max(4, res.severity * 22));
    }
    return v.damage.getSnapshot();
  }

  private debugExplodeVehicle(id?: string): unknown {
    const v = this.resolveTargetVehicle(id);
    if (!v) return null;
    v.getPosition(this.tempVehPos);
    v.getQuaternion(this.tempVehQuat);
    const res = v.damage.triggerExplosion(this.tempVehPos, this.tempVehQuat);
    if (res) {
      this.handleVehicleExplosion(v);
    }
    return v.damage.getSnapshot();
  }

  private debugRepairVehicle(id?: string): unknown {
    const v = this.resolveTargetVehicle(id);
    if (!v) return null;
    this.repairVehicleInstance(v);
    return v.damage.getSnapshot();
  }

  private debugTeleportOceanDrive(): void {
    const active = this.vehicleManager.getActiveVehicle();
    if (active) {
      active.chassisBody.setTranslation({ x: 40, y: 1.0, z: -20 }, true);
      active.chassisBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      active.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      active.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  /** Crisp texture filtering for a car seen up close (capped at 4x desktop / 2x mobile to avoid GPU bandwidth spikes) */
  private sharpenVehicle(vehicle: VehicleController): void {
    if (this.sharpenedVehicles.has(vehicle)) return;
    this.sharpenedVehicles.add(vehicle);
    const aniso = Math.min(this.isMobile ? 2 : 4, this.rendererManager.getMaxAnisotropy());
    vehicle.visuals.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'] as const) {
          const tex = (m as THREE.MeshStandardMaterial)[key];
          if (tex && tex.anisotropy < aniso) {
            tex.anisotropy = aniso;
            tex.needsUpdate = true;
          }
        }
      }
    });
  }

  /** Sound, tyre effects, collision feedback and roadside rescue (per frame) */
  private updateDrivingFeedback(dt: number): void {
    const vehicle = this.mode === 'vehicle' ? this.vehicleManager.getActiveVehicle() : null;

    // Cockpit: the roof shadows the whole cabin, so light it softly from above the driver's head
    const cockpit = vehicle !== null && this.cameraController.getPerspective() === 'cockpit';
    this.rendererManager.setDetailBoost(cockpit);
    if (cockpit && vehicle) this.sharpenVehicle(vehicle);
    const target = cockpit ? 1.5 : 0;
    this.cabinLight.intensity += (target - this.cabinLight.intensity) * Math.min(1, 6 * dt);
    if (vehicle && this.cabinLight.intensity > 0.01) {
      vehicle.getCockpitEyeWorldPosition(this.cabinPos);
      const q = vehicle.getQuaternion();
      this.cabinUp.set(0, 1, 0).applyQuaternion(q);
      this.cabinFwd.set(0, 0, 1).applyQuaternion(q);
      // between the driver's eyes and the dashboard, below the roof / rear-view mirror
      this.cabinLight.position
        .copy(this.cabinPos)
        .addScaledVector(this.cabinFwd, 0.2)
        .addScaledVector(this.cabinUp, 0.08);
    }

    const focus = vehicle ? vehicle.getPosition(this.tempFocusPos) : this.character.getPosition(this.tempFocusPos);
    if (this.gameMap.followShadows) this.rendererManager.setShadowFocus(focus.x, focus.z);
    this.updateLandmarks(dt, focus.x, focus.z);

    if (this.impactFlash > 0) {
      this.impactFlash = Math.max(0, this.impactFlash - dt * 2.2);
    }

    // --- Simulate collisions, mesh deformation, smoke, fire & explosions for EVERY vehicle in the fleet
    let totalEstimatedDamageEur = 0;
    let needsImmediateTelemetrySync = false;

    for (const v of this.vehicleManager.vehicles) {
      const impact = v.consumeImpactVector(this.tempImpactDelta);
      if (impact > 1.2) {
        const isActive = v === vehicle;
        if (isActive) {
          this.lastImpact = impact;
        }
        v.getPosition(this.tempVehPos);
        v.getQuaternion(this.tempVehQuat);
        const dmgResult = v.damage.applyImpact(this.tempImpactDelta, this.tempVehPos, this.tempVehQuat);
        if (dmgResult) {
          this.onVehicleDamaged(v, dmgResult, impact);
          needsImmediateTelemetrySync = true;
        } else if (isActive) {
          this.audio.thud(impact);
          this.cameraController.addShake(impact * 0.6);
        }
      }

      // Per-frame fire burn-down & charring update (triggers explosion when engine burns out)
      const explodedFromFire = v.damage.update(dt);
      if (explodedFromFire) {
        this.handleVehicleExplosion(v);
        needsImmediateTelemetrySync = true;
      }

      totalEstimatedDamageEur += v.damage.getEstimatedRepairCostEur();
    }

    if (vehicle) {
      this.updateRoadsideRescue(dt, vehicle);
    }

    // Update continuous driving style tracking & sync background condition % to API endpoints
    const currentStreet = this.gameMap.getLocationName(focus.x, focus.z);
    this.drivingStyle.update(dt, vehicle, {
      isOnRoad: this.gameMap.isOnRoadSurface(focus.x, focus.z),
      street: currentStreet,
    });
    this.drivingStyle.syncFleetEstimatedDamage(totalEstimatedDamageEur);

    this.telemetrySyncTimer += dt;
    if (needsImmediateTelemetrySync || this.telemetrySyncTimer >= 2.5) {
      this.telemetrySyncTimer = 0;
      this.syncFleetTelemetryNow(needsImmediateTelemetrySync);
    }

    const { nearestFireIntensity } = this.damageEffects.update(
      dt,
      this.vehicleManager.vehicles,
      this.rendererManager.camera.position
    );

    this.tireEffects.update(dt, vehicle);
    this.audio.update({
      active: vehicle !== null && !vehicle.damage.isWrecked(),
      inside: this.cameraController.getPerspective() !== 'chase',
      electric: vehicle?.isElectric ?? false,
      cylinders: vehicle?.cylinders ?? 8,
      sound: vehicle?.sound,
      horsepower: vehicle?.config.specs.horsepower,
      redlineRpm: vehicle?.redlineRpm,
      topSpeed: vehicle ? vehicle.config.physics.maxSpeedKmh / 3.6 : undefined,
      engineHealth: vehicle?.damage.getEngineHealthMultiplier(),
      rpm: vehicle?.getRpm() ?? 0,
      throttle: vehicle?.getThrottle() ?? 0,
      speed: vehicle?.getSpeedMs() ?? 0,
      slip: vehicle?.getTireSlip() ?? 0,
      fireIntensity: nearestFireIntensity,
    });
    // engines of passing traffic, heard from the camera
    const camera = this.rendererManager.camera;
    this.trafficAudioSources.length = 0;
    this.traffic?.collectAudioSources(this.trafficAudioSources);
    const e = camera.matrixWorld.elements;
    const rightLen = Math.hypot(e[0], e[2]) || 1;
    this.audio.updateTraffic(
      {
        x: camera.position.x,
        z: camera.position.z,
        rightX: e[0] / rightLen,
        rightZ: e[2] / rightLen,
        insideCar: vehicle !== null && this.cameraController.getPerspective() !== 'chase',
      },
      this.trafficAudioSources,
      dt
    );
  }

  private onVehicleDamaged(
    v: VehicleController,
    res: NonNullable<ReturnType<VehicleController['damage']['applyImpact']>>,
    impact: number
  ): void {
    const isActive = v === this.vehicleManager.getActiveVehicle();
    const camDist = res.worldHitPoint.distanceTo(this.rendererManager.camera.position);

    // Sparks, debris chunks & impact puff at exact 3D crash site
    this.damageEffects.spawnImpactBurst(res.worldHitPoint, res.severity, res.glassShattered);

    // Layered metallic crunch & glass shatter audio + camera shake
    if (isActive || camDist < 38) {
      const distScale = isActive ? 1 : Math.max(0.2, 1 - camDist / 38);
      this.audio.crash(impact * distScale, res.glassShattered);
      if (isActive || camDist < 12) {
        this.cameraController.addShake(impact * (isActive ? 1.15 : 0.45));
        this.impactFlash = Math.min(1, Math.max(this.impactFlash, res.severity * (isActive ? 0.78 : 0.35)));
      }
    }

    // Track driving style collision telemetry when player is driving (or rams another fleet car)
    if (isActive || (this.mode === 'vehicle' && camDist < 14)) {
      const pos = v.getPosition(this.tempVehPos);
      this.drivingStyle.recordCrash({
        vehicleId: v.config.id,
        impactForce: impact,
        appliedDamage: res.appliedDamage,
        severity: res.severity,
        speedKmh: v.getTelemetry().speedKmh,
        zone: res.zone,
        street: this.gameMap.getLocationName(pos.x, pos.z),
      });
    }

    if (res.triggeredExplosion) {
      this.handleVehicleExplosion(v);
    } else if (res.triggeredFire && (isActive || camDist < 24)) {
      this.showToast(
        'ENGINE FIRE!',
        isActive ? 'Engine burning — bail out [E] or press [F] for SIXT Service!' : `${v.config.displayName} is on fire!`,
        3.5
      );
    }
    this.publishHudSnapshot(true);
  }

  /** Dramatic GTA 6 car explosion: fireball, blast physics, chain-reaction shockwave, audio & telemetry */
  private handleVehicleExplosion(vehicle: VehicleController): void {
    const blastPos = vehicle.getPosition(new THREE.Vector3());
    const camDist = blastPos.distanceTo(this.rendererManager.camera.position);
    const isActive = vehicle === this.vehicleManager.getActiveVehicle();

    this.damageEffects.spawnExplosion(blastPos);
    vehicle.applyExplosionLaunch();
    this.audio.explosion(camDist);

    // Heavy cinematic shockwave camera shake & flash
    const shakeStrength = Math.max(0, 26 / (1 + camDist * 0.085));
    if (shakeStrength > 1.2) {
      this.cameraController.addShake(shakeStrength);
    }
    this.impactFlash = Math.min(1, Math.max(this.impactFlash, 0.95 / (1 + camDist * 0.08)));

    const street = this.gameMap.getLocationName(blastPos.x, blastPos.z);
    this.drivingStyle.recordExplosion({
      vehicleId: vehicle.config.id,
      speedKmh: vehicle.getTelemetry().speedKmh,
      street,
    });

    // Chain-reaction shockwave damages & pushes nearby fleet vehicles within 11.5m!
    const BLAST_RADIUS = 11.5;
    for (const other of this.vehicleManager.vehicles) {
      if (other === vehicle) continue;
      const otherPos = other.getPosition(new THREE.Vector3());
      const dist = otherPos.distanceTo(blastPos);
      if (dist >= BLAST_RADIUS) continue;
      const falloff = Math.pow(1 - dist / BLAST_RADIUS, 1.35);
      other.applyBlastImpulse(blastPos, falloff);
      if (!other.damage.isWrecked() && falloff > 0.14) {
        const otherQuat = other.getQuaternion(new THREE.Quaternion());
        const pushWorld = otherPos.clone().sub(blastPos).normalize();
        const pushLocal = pushWorld.applyQuaternion(otherQuat.clone().invert());
        const blastDamage = 24 + falloff * 72;
        const chainRes = other.damage.applyDirectDamage(blastDamage, otherPos, otherQuat, pushLocal);
        if (chainRes) {
          this.damageEffects.spawnImpactBurst(chainRes.worldHitPoint, chainRes.severity, chainRes.glassShattered);
          if (chainRes.triggeredExplosion) {
            // Slight stagger for epic GTA chain explosions!
            const tid = window.setTimeout(() => {
              this.pendingTimeouts.delete(tid);
              if (!this.disposed) this.handleVehicleExplosion(other);
            }, 260 + Math.random() * 240);
            this.pendingTimeouts.add(tid);
          }
        }
      }
    }

    this.syncFleetTelemetryNow(true);
    this.showToast(
      'VEHICLE WRECKED',
      isActive
        ? `${vehicle.config.displayName} exploded! Press [F] for SIXT replacement, or [E] to exit.`
        : `${vehicle.config.displayName} exploded!`,
      4.5
    );
    this.publishHudSnapshot(true);
  }

  private syncFleetTelemetryNow(force = false): void {
    const events = this.drivingStyle.drainPendingEvents();
    void this.telemetryService.syncTelemetry(
      this.drivingStyle.getSnapshot(),
      events,
      this.vehicleManager.getFleetConditionSnapshots(),
      force
    );
  }

  private updateRoadsideRescue(dt: number, vehicle: VehicleController): void {
    const pos = vehicle.getPosition(this.tempPlayerPos);

    if (this.rescueTimer > 0) {
      this.rescueTimer -= dt;
      if (this.rescueTimer <= 0) {
        const s = this.safeSpot;
        if (s) vehicle.teleportTo(s.x, s.y, s.z, s.yaw);
        else vehicle.resetUpright();
        this.fade = false;
        this.flipTimer = 0;
        this.publishHudSnapshot(true);
      }
      return;
    }

    // Drove into the surf (the pier deck is higher up) or fell out of the world
    if (this.gameMap.isInWater(pos.x, pos.y, pos.z) || pos.y < -3) {
      this.rescueTimer = 0.9;
      this.fade = true;
      this.drivingStyle.recordWaterRescue(vehicle.config.id, this.gameMap.getLocationName(pos.x, pos.z));
      this.syncFleetTelemetryNow(true);
      this.showToast(
        'Splash!',
        'The Isar is not a parking spot — towing you back.',
        3
      );
      this.publishHudSnapshot(true);
      return;
    }

    // Stuck on the roof or side
    if (vehicle.getUpY() < 0.3 && vehicle.getSpeedMs() < 4) {
      this.flipTimer += dt;
      if (this.flipTimer > 2) {
        this.flipTimer = 0;
        vehicle.resetUpright();
        this.drivingStyle.recordFlip(vehicle.config.id, this.gameMap.getLocationName(pos.x, pos.z));
        this.syncFleetTelemetryNow(true);
        this.showToast('SIXT Assistance', 'Back on four wheels. Drive safe!', 2.5);
      }
    } else {
      this.flipTimer = 0;
    }

    this.safeTimer += dt;
    if (this.safeTimer > 0.5) {
      this.safeTimer = 0;
      this.rememberSafeSpot(vehicle, false);
    }
  }

  private rememberSafeSpot(vehicle: VehicleController, force: boolean): void {
    const pos = vehicle.getPosition(new THREE.Vector3());
    const ok =
      force ||
      (this.gameMap.isOnRoadSurface(pos.x, pos.z) &&
        vehicle.getUpY() > 0.9 &&
        vehicle.countGroundedWheels() >= 3 &&
        vehicle.getSpeedMs() < 30);
    if (ok) this.safeSpot = { x: pos.x, y: Math.max(pos.y, 0.4) + 0.6, z: pos.z, yaw: vehicle.getYaw() };
  }

  /** Track the nearby named sight (rendered inside the bottom-left minimap instead of HUD toasts) */
  private updateLandmarks(dt: number, x: number, z: number): void {
    this.landmarkTimer += dt;
    if (this.landmarkTimer < 0.35) return;
    this.landmarkTimer = 0;
    const name = this.gameMap.landmarkNear(x, z);
    if (name !== this.currentLandmark) {
      this.currentLandmark = name;
      this.publishHudSnapshot(true);
    }
  }

  private showToast(title: string, text: string, seconds = 3): void {
    this.toast = { id: ++this.toastSeq, title, text, expiresAt: this.elapsedTime + seconds };
    this.publishHudSnapshot(true);
  }

  /** Player bumped into a solid pedestrian or foot police officer */
  private handleNpcBump(ev: NpcBumpEvent): void {
    if (this.wasted || this.pausedForMenu || this.disposed) return;
    this.audio.thud(1.3 + ev.strength * 0.8);

    // Play pre-recorded ultra-realistic human voice clip (audio-only, no subtitle; never talks over CARa)
    if (
      !this.audio.isMuted() &&
      !this.caraCallActive &&
      this.elapsedTime - this.lastBumpSpeechAt >= 0.75
    ) {
      this.lastBumpSpeechAt = this.elapsedTime;
      this.audio.playNpcBumpVoice(ev.speaker, getBumpLineIndex(ev.line));
    }
  }

  private buildHudSnapshot(): HudSnapshot {
    const activeVehicle = this.vehicleManager.getActiveVehicle();
    let px = 0;
    let pz = 0;
    let pyaw = 0;
    let speedKmh = 0;
    let gearLabel = 'P';
    let rpmRatio = 0;
    let isDrifting = false;
    let isHandbraking = false;
    let nearbyVehicle = null;

    if (this.mode === 'vehicle' && activeVehicle) {
      activeVehicle.getPosition(this.tempPlayerPos);
      px = this.tempPlayerPos.x;
      pz = this.tempPlayerPos.z;
      pyaw = activeVehicle.getYaw();
      const t = activeVehicle.getTelemetry();
      speedKmh = t.speedKmh;
      gearLabel = t.gearLabel;
      rpmRatio = t.rpmRatio;
      isDrifting = t.isDrifting;
      isHandbraking = t.isHandbraking;
    } else {
      this.character.getPosition(this.tempPlayerPos);
      px = this.tempPlayerPos.x;
      pz = this.tempPlayerPos.z;
      pyaw = this.character.getYaw();
      if (!this.carjack) {
        const nearestFleet = this.vehicleManager.findNearestInteractable(this.tempPlayerPos);
        const nearestTraffic = this.traffic?.findNearestInteractable(this.tempPlayerPos) ?? null;
        if (
          nearestTraffic &&
          (!nearestFleet || nearestTraffic.info.distance < nearestFleet.info.distance)
        ) {
          nearbyVehicle = nearestTraffic.info;
        } else {
          nearbyVehicle = nearestFleet ? nearestFleet.info : null;
        }
      }
    }

    return {
      ready: this.ready,
      introReady: this.introReady,
      insuranceGates: this.insuranceGates !== null,
      mode: this.mode,
      cameraPerspective: this.cameraController.getPerspective(),
      speedKmh,
      gearLabel,
      rpmRatio,
      isDrifting,
      isHandbraking,
      isSprinting: this.mode === 'character' && this.character.getIsSprinting(),
      playerX: px,
      playerZ: pz,
      playerYaw: pyaw,
      cameraYaw: this.cameraController.getYaw(),
      currentStreet: this.gameMap.getLocationName(px, pz),
      currentLandmark: this.currentLandmark,
      loadProgress: 1,
      loadStage: 'Ready',
      mapId: this.mapId,
      mapSubtitle: MAP_LABELS[this.mapId].subtitle,
      mapAttribution: this.gameMap.attribution ?? null,
      activeVehicle: activeVehicle ? activeVehicle.config : null,
      activeVehicleCondition: activeVehicle ? activeVehicle.damage.getSnapshot() : null,
      drivingStyle: this.drivingStyle.getSnapshot(),
      impactFlash: this.impactFlash,
      nearbyVehicle,
      vehicles: this.vehicleManager.getMinimapMarkers(),
      fleetLoadedCount: this.vehicleManager.getLoadedFleetCount(),
      fleetTotalCount: this.vehicleManager.getTotalFleetCount(),
      fps: this.currentFps,
      pointerLocked: this.input.isPointerLocked(),
      quality: this.rendererManager.getQuality(),
      debugMode: this.debugMode,
      toast:
        this.toast && this.toast.expiresAt > this.elapsedTime
          ? { id: this.toast.id, title: this.toast.title, text: this.toast.text }
          : null,
      fade: this.fade,
      wasted: this.wasted,
      audioMuted: this.audio.isMuted(),
      radioOn: this.audio.isRadioOn(),
      radioTrackIndex: this.audio.getTrackIndex(),
      radioWheelOpen: this.radioWheelOpen,
      radioWheelSelected: this.radioWheelSelected,
      caraDialSeq: this.caraDialSeq,
      nearMerchStore: this.isNearMerchStore(),
      wardrobeOpen: this.wardrobeOpen,
      stickerWheelOpen: this.stickerWheelOpen,
      stickerWheelSelected: this.stickerWheelSelected,
      stickerTargetLabel: this.stickerTargetLabel,
      stickerFits: this.stickerFits,
      upsell: this.mode === 'vehicle' ? this.upsell?.snapshot() ?? null : null,
      webglContextLost: this.rendererManager.isContextLost(),
    };
  }

  private publishHudSnapshot(_force: boolean): void {
    if (!this.ready) return;
    this.onHudUpdate(this.buildHudSnapshot());
  }

  public dispose(): void {
    this.disposed = true;
    for (const tid of this.pendingTimeouts) window.clearTimeout(tid);
    this.pendingTimeouts.clear();
    this.introCutscene?.dispose();
    this.introCutscene = null;
    this.insuranceGates?.dispose();
    this.insuranceGates = null;
    this.carjack?.dispose();
    this.carjack = null;
    this.bookingShowroom?.dispose();
    this.bookingShowroom = null;
    this.driveOffCutscene?.dispose(false);
    this.driveOffCutscene = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('orientationchange', this.onResizeBound);
    window.visualViewport?.removeEventListener('resize', this.onResizeBound);
    this.containerResizeObserver?.disconnect();
    this.containerResizeObserver = null;
    this.input?.dispose();
    this.audio.dispose();
    this.tireEffects?.dispose();
    this.upsell?.dispose();
    this.euroCoins?.dispose();
    this.euroCoins = null;
    this.police?.dispose();
    this.traffic?.dispose();
    this.npcs?.dispose();
    this.damageEffects?.dispose();
    this.stickerSystem?.dispose();
    this.character?.dispose();
    this.vehicleManager?.dispose();
    this.gameMap?.dispose();
    setActiveMinimapSource(null);
    this.physics?.dispose();
    this.rendererManager?.dispose();
  }
}
