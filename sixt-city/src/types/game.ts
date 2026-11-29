import { DamageStage, DrivingStyleSnapshot, VehicleConditionSnapshot } from './damage';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type ControlMode = 'character' | 'vehicle';

export type CameraPerspective = 'chase' | 'cockpit';

export type VehicleCategory =
  | 'Sports'
  | 'Coupe'
  | 'Luxury SUV'
  | 'SUV'
  | 'Wagon'
  | 'Sedan'
  | 'Van'
  | 'Compact';

export type ProceduralBodyStyle = 'roadster' | 'coupe' | 'boxySuv' | 'sleekSuv' | 'compact';

export interface Vec3Tuple extends Array<number> {
  0: number;
  1: number;
  2: number;
  length: 3;
}

export interface WheelMeshNames {
  frontLeft?: string;
  frontRight?: string;
  rearLeft?: string;
  rearRight?: string;
}

export interface VehiclePhysicsParams {
  mass: number;
  engineForce: number;
  reverseForce: number;
  maxBrakeForce: number;
  handbrakeForce: number;
  maxSpeedKmh: number;
  maxSteerAngle: number;
  highSpeedSteerAngle: number;
  steerSpeed: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  suspensionCompression: number;
  suspensionRestLength: number;
  maxSuspensionTravel: number;
  wheelRadius: number;
  wheelWidth: number;
  frictionSlip: number;
  driftFrictionSlip: number;
  centerOfMassYOffset: number;
  antiRollStrength: number;
  /** Share of engine torque sent to front wheels (0.08 = RWD sports, 0.35-0.50 = AWD, 0.80+ = FWD) */
  frontDriveRatio?: number;
  /** Throttle ramp speed (4 = calm family car, 9-11 = razor-sharp M/hybrid instant punch) */
  throttleResponse?: number;
  /** Exponent of high-speed power taper (1.5 = small engine runs out of breath early, 2.7 = V8 pulls hard) */
  powerCurveExp?: number;
  /** Lateral tire bite multiplier (0.95 = soft comfort cruiser, 1.4 = sharp track grip) */
  lateralGripBias?: number;
  /** Rear vs front lateral grip balance (< 1 = playful RWD oversteer, > 1 = planted stability) */
  rearGripRatio?: number;
  /** Engine redline RPM for gearbox, rev bar & sound pitch */
  redlineRpm?: number;
  /** Number of forward gears (5, 6, 7 or 8) matching real transmission */
  gearCount?: 5 | 6 | 7 | 8;
  /** Suspension body roll & brake dive character (0.25 = flat track car, 1.8-2.3 = plush leaning SUV/van) */
  bodyRollFactor?: number;
}

export interface VehicleSpecs {
  horsepower: number;
  zeroToHundred: string;
  seats: number;
  transmission: string;
  fuel: string;
}

export interface VehicleConfig {
  id: string;
  /** rebuild the body-paint vertex normals (models whose factory normals show creases / dents) */
  smoothBodyNormals?: boolean;
  displayName: string;
  brand: string;
  category: VehicleCategory;
  dailyPrice: number;
  tagline: string;
  specs: VehicleSpecs;
  /** Optional path under public/, e.g. "/models/vehicles/porsche-911.glb" */
  modelPath?: string;
  scale: [number, number, number];
  rotation: [number, number, number];
  positionOffset: [number, number, number];
  /** Driver eye position in chassis local coordinates for real GLB interior cockpit view */
  cockpitEyeOffset: [number, number, number];
  /** Optional node name of the steering wheel inside the GLB for live steering rotation */
  steeringWheelMeshName?: string;
  /** Optional 3D extraction zone (chassis local space) to split a merged GLB steering wheel automatically */
  steeringWheelZone?: {
    center: [number, number, number];
    radius: number;
    maxZ: number;
    tiltX?: number;
    /** Optional cutoff along the tilted steering column axis (depth behind `center` toward the dash) to exclude stalks/shroud */
    maxColumnDepth?: number;
    /** When true, splits triangles directly by cylinder volume (handles wheels welded to the column) */
    splitByVolume?: boolean;
  };
  wheelMeshNames?: WheelMeshNames;
  /** Wheel attachment points relative to chassis center: FL, FR, RL, RR */
  wheelPositions: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number]
  ];
  /** Physics collider full dimensions [width, height, length] */
  chassisDimensions: [number, number, number];
  /** Procedural fallback styling */
  bodyStyle: ProceduralBodyStyle;
  primaryColor: string;
  accentColor: string;
  interiorColor: string;
  /** Spawn slot index in the SIXT lot or explicit world transform */
  spawnPosition: [number, number, number];
  spawnYaw: number;
  physics: VehiclePhysicsParams;
  /** Police patrol car: drivable when parked at the kerb, never part of the rentable fleet */
  isPolice?: boolean;
  /** Spawned as ambient civilian traffic and claimed by the player */
  isTraffic?: boolean;
}

export interface NearbyVehicleInfo {
  id: string;
  displayName: string;
  category: VehicleCategory;
  dailyPrice: number;
  distance: number;
  conditionPercent: number;
  damageStage: DamageStage;
  estimatedRepairCostEur: number;
}

export interface MinimapVehicleMarker {
  id: string;
  x: number;
  z: number;
  yaw: number;
  isActive: boolean;
  color: string;
  conditionPercent: number;
  isWrecked: boolean;
}

/** Pickup / drop notification of the upgrade run */
export interface UpsellFeedItem {
  id: number;
  /** item key (catalogue) for the icon */
  icon: string;
  kind: 'extra' | 'protection' | 'voucher';
  title: string;
  detail: string;
  tone: 'add' | 'reject' | 'drop';
}

/** Closest nearby upgrade token that can be inspected with [I] while driving */
export interface NearbyUpsellItem {
  tokenId: number;
  key: string;
  dist: number;
  isCover: boolean;
  ahead: boolean;
}

/** Upgrade run state for the HUD (only while driving) */
export interface UpsellHud {
  /** minimap navigation line (flat x, z), null when nothing is left to collect */
  route: number[] | null;
  /** tokens still on the road: x, z, kind index (0 extra, 1 protection, 2 voucher) */
  markers: number[];
  onRun: boolean;
  /** true strictly while the car is physically inside the invisible Item Drive box (Start Gate -> End Gate) */
  inItemDrive: boolean;
  /** true once the car has driven past the Item Drive End Gate into the north corridor */
  itemDriveCompleted: boolean;
  /** true once the car has visited (or driven past) the blue Insurance Point behind the Item Drive */
  insurancePointCompleted: boolean;
  remaining: number;
  total: number;
  feed: UpsellFeedItem[];
  /** set for a few seconds after crossing the finish line (seq changes per finish) */
  finish: { seq: number; count: number } | null;
  /** the car is damaged: protection token on the road ahead, or the repair just happened */
  cover: UpsellCover | null;
  /** driving through a blue crash bubble or the Insurance Point opens the full comparison modal */
  insurancePicker: InsurancePickerRequest | null;
  /** closest road upgrade in proximity range (press [I] for live SIXT MCP info) */
  nearby: NearbyUpsellItem | null;
}

export interface InsurancePickerRequest {
  seq: number;
  rawDamageEur: number;
  mode: 'repair' | 'nextTime' | 'checkpoint';
}

export interface UpsellCover {
  /** wreck: total loss right now (wasted screen); offer: blue bubble ahead after a crash */
  state: 'offer' | 'wreck';
  /** repair: fixes the current damage; nextTime: insures the next crash after a total loss */
  reason: 'repair' | 'nextTime';
  seq: number;
  /** token label ("Insurance options" or "Free repair") */
  title: string;
  /** estimated raw repair cost in EUR */
  cost: number;
  /** what this crash costs under the car's current insurance (0 if covered with no deductible) */
  currentCost: number;
  /** metres to the token */
  dist: number;
  /** in front of the car (false: behind) */
  ahead: boolean;
  claim: boolean;
  /** seconds until the offer runs out (null: no time limit) */
  left: number | null;
  total: number;
}

export interface HudToast {
  id: number;
  title: string;
  text: string;
}

export interface HudNpcSpeech {
  id: number;
  speaker: 'POLIZEI' | 'PEDESTRIAN';
  text: string;
}

export interface HudSnapshot {
  ready: boolean;
  /** the opening call can start while the rest of the world still loads */
  introReady: boolean;
  /** the insurance gates are standing on the road (slow motion) */
  insuranceGates: boolean;
  mode: ControlMode;
  cameraPerspective: CameraPerspective;
  speedKmh: number;
  gearLabel: string;
  /** 0..1 engine speed for the rev bar */
  rpmRatio: number;
  isDrifting: boolean;
  isHandbraking: boolean;
  isSprinting: boolean;
  /** Short notification (rescue, hints); id changes for every new toast */
  toast: HudToast | null;
  /** Live GTA-style bark when the player bumps into an NPC or police officer */
  npcSpeech?: HudNpcSpeech | null;
  /** Black screen fade during roadside rescue */
  fade: boolean;
  /** active car totalled: wasted screen, Enter = SIXT Insurance */
  wasted: boolean;
  audioMuted: boolean;
  /** In-car radio playing (false when off or the music file is missing) */
  radioOn: boolean;
  /** Index into RADIO_TRACKS of the song that is loaded / playing */
  radioTrackIndex: number;
  /** In-car radio wheel (R while driving) is open */
  radioWheelOpen: boolean;
  /** Highlighted song in the radio wheel */
  radioWheelSelected: number;
  /** Bumped every time the player dials Cara from the radio wheel */
  caraDialSeq: number;
  /** On foot next to the merch store: the wardrobe can be opened (E) */
  nearMerchStore: boolean;
  /** Fitting room of the merch store is open */
  wardrobeOpen: boolean;
  /** On-foot sticker wheel (K while walking) is open */
  stickerWheelOpen: boolean;
  /** Highlighted sticker index in STICKER_CATALOG */
  stickerWheelSelected: number;
  /** Surface currently targeted for sticker placement (e.g. "Hauswand", "BMW M4 Competition") */
  stickerTargetLabel: string | null;
  /** false: the sticker does not fit where the laser points (null: wheel closed) */
  stickerFits: boolean | null;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  cameraYaw: number;
  currentStreet: string;
  /** Nearby named landmark (Sehenswürdigkeit), shown integrated inside the minimap */
  currentLandmark: string | null;
  /** 0..1 loading progress and the current loading step (start screen) */
  loadProgress: number;
  loadStage: string;
  /** Active map ('munich') and its HUD subtitle */
  mapId: string;
  mapSubtitle: string;
  /** Map data attribution that must be shown (OpenStreetMap), if any */
  mapAttribution: string | null;
  activeVehicle: VehicleConfig | null;
  activeVehicleCondition: VehicleConditionSnapshot | null;
  drivingStyle: DrivingStyleSnapshot | null;
  /** 0..1 brief red/orange vignette intensity on crash or explosion */
  impactFlash: number;
  nearbyVehicle: NearbyVehicleInfo | null;
  vehicles: MinimapVehicleMarker[];
  fleetLoadedCount: number;
  fleetTotalCount: number;
  fps: number;
  pointerLocked: boolean;
  quality: GraphicsQuality;
  debugMode: boolean;
  upsell: UpsellHud | null;
  /** True while the browser's WebGL context is lost and waiting to recover */
  webglContextLost?: boolean;
}

export interface BookingExtra {
  id: string;
  name: string;
  description: string;
  dailyPrice: number;
}

export interface BookingRequest {
  vehicle: VehicleConfig;
  pickupDate: string;
  returnDate: string;
  pickupLocation: string;
  returnLocation: string;
  selectedExtraIds: string[];
  driverName: string;
  driverEmail: string;
  /** Optional dynamically estimated daily price when no exact MCP offer exists */
  dailyPriceOverride?: number;
}

export interface BookingConfirmation {
  confirmationCode: string;
  vehicle: VehicleConfig;
  days: number;
  baseTotal: number;
  extrasTotal: number;
  grandTotal: number;
  pickupDate: string;
  returnDate: string;
  pickupLocation: string;
  returnLocation: string;
  extras: BookingExtra[];
  driverName: string;
  isMock: true;
}
