import * as THREE from 'three';
import type { TrafficAudioSource } from '../audio/trafficEngineVoices';
import RAPIER from '@dimforge/rapier3d-compat';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';
import { makeRng } from '../police/policeConfig';
import { Obstacle, PatrolDriver, WHEELBASE } from '../police/PatrolDriver';
import { Lane, sampleLaneAtDistance, TrafficNetwork } from '../police/TrafficNetwork';
import {
  AiCollisionAgent,
  OBB_LENGTH_PAD,
  OBB_WIDTH_PAD,
} from './vehicleCollision';
import { applySeatedDriverPose } from '../npcs/carNpcBehavior';
import { NpcAvatar, NpcFactory } from '../npcs/npcFactory';
import { NearbyVehicleInfo, VehicleConfig } from '../types/game';
import { ParkedCarBatch, ParkedCarBuilder } from '../vehicles/ParkedCarBatch';
import { BuiltVehicleVisuals } from '../vehicles/ProceduralVehicleBuilder';
import { loadVehicleVisualsShared } from '../vehicles/VehicleAssetLoader';
import { VehicleController } from '../vehicles/VehicleController';
import { VehicleManager } from '../vehicles/VehicleManager';
import { GameMap, SpawnPose } from '../world/GameMap';
import {
  isCarNpcsEnabledSync,
  TRAFFIC_DRIVER_ANIM_DISTANCE,
  TRAFFIC_DRIVER_VISIBLE_DISTANCE,
  TRAFFIC_EDGE_MARGIN,
  TRAFFIC_MODEL_IDS,
  TRAFFIC_RECYCLE_DISTANCE,
  TRAFFIC_RECYCLE_FRONT_MAX_DIST,
  TRAFFIC_RECYCLE_FRONT_MIN_DIST,
  TRAFFIC_RECYCLE_SIDE_MAX_DIST,
  TRAFFIC_RECYCLE_SIDE_MIN_DIST,
  TRAFFIC_SHADOW_DISTANCE,
  TRAFFIC_SPEED_SCALE_RANGE,
  TRAFFIC_VISIBLE_DISTANCE,
  trafficSettings,
} from './trafficConfig';

/** Time per frame spent baking a traffic car's static exterior body */
const TRAFFIC_BAKE_BUDGET_MS = 2;
/** Short cooldown between recycles so fast driving keeps the traffic bubble continuously full */
const RECYCLE_COOLDOWN_S = 0.45;
/** Spatial hash cell size (m) for O(1) nearby-lane lookup during recycling */
const LANE_GRID_CELL = 80;
/** Off-screen cars step AI at 15 Hz (every 4th physics tick) to save 75% off-screen CPU */
const OFFSCREEN_STEP_STRIDE = 4;

export interface PlayerHeading {
  fx: number;
  fz: number;
}

export interface TrafficCar {
  id: number;
  config: VehicleConfig;
  driver: PatrolDriver;
  visuals: BuiltVehicleVisuals;
  body: RAPIER.RigidBody;
  rootY: number;
  halfLength: number;
  halfWidth: number;
  speedScale: number;
  bypassWaitSeconds: number;
  prev: { x: number; z: number; yaw: number };
  curr: { x: number; z: number; yaw: number };
  pitch: number;
  roll: number;
  spin: number;
  steer: number;
  visible: boolean;
  stuckTimer: number;
  offscreenTimer: number;
  simAccum: number;
  simPhase: number;
  bakeTried: boolean;
  batch: ParkedCarBatch | null;
  baking: ParkedCarBuilder | null;
  /** Seated Bavarian Trachten NPC driver inside this car (null when VITE_CAR_NPCS=false) */
  driverNpc: NpcAvatar | null;
  /** Seat-space anchor mounted on visuals.chassisMesh at cockpitEyeOffset */
  driverAnchor: THREE.Group | null;
  driverAnimAccum: number;
  driverPhase: number;
  collisionDirty: boolean;
}

export interface ClaimedTrafficVehicle {
  controller: VehicleController;
  driverNpc: NpcAvatar | null;
}

/** Head joint sits this far below eye level inside traffic car cabins (keeps hair safely below roof) */
const DRIVER_HEAD_BELOW_EYE = 0.125;
/** Slight scale factor while seated inside compact car cabins; restored to 1.0 when pulled out */
export const TRAFFIC_DRIVER_SEATED_SCALE = 0.94;

/**
 * Lightweight continuous civilian / oncoming traffic for Munich:
 * - Reuses already-loaded optimized fleet GLB templates (zero extra downloads or GPU textures)
 * - Permanently hides cabin interiors, casts shadows only via 1-draw-call shadowProxy (< 38 m),
 *   and bakes each car's static exterior body into 1 mesh per material via ParkedCarBatch
 * - Steps culled off-screen cars at 15 Hz instead of 60 Hz and avoids per-step heap allocations
 * - Uses a pre-built spatial lane grid + player heading to continuously replenish oncoming and
 *   cross-street cars in the fog rim so streets never empty out over time
 */
export class TrafficSystem {
  private readonly cars: TrafficCar[] = [];
  private net: TrafficNetwork | null = null;
  private eligibleLanes: Lane[] = [];
  private readonly laneGrid = new Map<number, Lane[]>();
  private laneVisitStamp = new Int32Array(0);
  private visitSeq = 0;
  private readonly candidateLanes: Lane[] = [];

  private rng: () => number = Math.random;
  private seed = 4242;
  private recycleSeq = 0;
  private recycleCooldown = 0;
  private physicsTick = 0;
  private carNpcsEnabled = true;

  // Reusable zero-GC buffers
  private readonly obstacles: Obstacle[] = [];
  private readonly vehicleObstaclesOut: Obstacle[] = [];
  private readonly npcObstaclesOut: Array<{ x: number; z: number; r: number; isVehicle: boolean }> = [];
  private readonly tmp = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  private playerPos: () => THREE.Vector3 | null = () => null;
  private playerHeading: () => PlayerHeading | null = () => null;
  private extraPedestrians: () => Array<{ x: number; z: number }> = () => [];
  private extraVehicles: () => Obstacle[] = () => [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager
  ) {}

  public setPlayerSource(fn: () => THREE.Vector3 | null): void {
    this.playerPos = fn;
  }

  public setPlayerHeadingSource(fn: () => PlayerHeading | null): void {
    this.playerHeading = fn;
  }

  public setExtraPedestriansSource(fn: () => Array<{ x: number; z: number }>): void {
    this.extraPedestrians = fn;
  }

  public setExtraVehiclesSource(fn: () => Obstacle[]): void {
    this.extraVehicles = fn;
  }

  /** Summary for diagnostics (`__SIXT_CITY__.getTrafficInfo()`) */
  public getInfo(): {
    cars: number;
    visible: number;
    baked: number;
    recycles: number;
    lanes: number;
    carNpcsEnabled: boolean;
    driversSeated: number;
    driversVisible: number;
  } {
    let visible = 0;
    let baked = 0;
    let driversSeated = 0;
    let driversVisible = 0;
    for (const c of this.cars) {
      if (c.visible) visible++;
      if (c.batch) baked++;
      if (c.driverNpc) driversSeated++;
      if (c.driverAnchor?.visible) driversVisible++;
    }
    return {
      cars: this.cars.length,
      visible,
      baked,
      recycles: this.recycleSeq,
      lanes: this.net?.lanes.length ?? 0,
      carNpcsEnabled: this.carNpcsEnabled,
      driversSeated,
      driversVisible,
    };
  }

  /** Live positions, model IDs and speeds of all traffic cars */
  public getCars(): Array<{
    id: string;
    x: number;
    z: number;
    yaw: number;
    kmh: number;
    visible: boolean;
    driverOutfit: string | null;
  }> {
    return this.cars.map((c) => {
      const pose = c.driver.getPose();
      return {
        id: c.config.id,
        x: Math.round(pose.x),
        z: Math.round(pose.z),
        yaw: +pose.yaw.toFixed(2),
        kmh: Math.round(pose.speed * 3.6),
        visible: c.visible,
        driverOutfit: c.driverNpc?.outfitId ?? null,
      };
    });
  }

  /** Position and speed of every traffic car, for the engine sounds of passing traffic */
  public collectAudioSources(out: TrafficAudioSource[]): void {
    out.length = 0;
    for (const c of this.cars) {
      const pose = c.driver.getPose();
      out.push({
        key: c.id,
        vehicleId: c.config.id,
        horsepower: c.config.specs.horsepower,
        redlineRpm: c.config.physics.redlineRpm ?? 6800,
        topSpeed: c.config.physics.maxSpeedKmh / 3.6,
        x: pose.x,
        z: pose.z,
        speed: pose.speed,
      });
    }
  }

  /** Nearest ambient traffic car the player on foot can board with F */
  public findNearestInteractable(
    playerPos: THREE.Vector3,
    maxDistance = 4.8
  ): { car: TrafficCar; info: NearbyVehicleInfo } | null {
    let best: TrafficCar | null = null;
    let bestDist = maxDistance;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.visible) continue;
      const dist = Math.hypot(playerPos.x - c.curr.x, playerPos.z - c.curr.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    if (!best) return null;
    return {
      car: best,
      info: {
        id: best.config.id,
        displayName: best.config.displayName,
        category: best.config.category,
        dailyPrice: best.config.dailyPrice,
        distance: bestDist,
        conditionPercent: 100,
        damageStage: 'pristine',
        estimatedRepairCostEur: 0,
      },
    };
  }

  /**
   * Hands a traffic car over to full Rapier VehicleController physics so the player can drive it
   * with the exact same handling, cockpit, steering wheel, audio, damage, and booking support
   * as the corresponding showroom model. Detaches any seated Trachten NPC cleanly into world space
   * BEFORE VehicleController builds its cabin collider.
   */
  public claimVehicleWithDriver(car: TrafficCar): ClaimedTrafficVehicle {
    // 0. Ensure visuals sit at exact current world pose before detaching the seated NPC
    this.placeVisuals(car, 1);
    car.visuals.root.updateMatrixWorld(true);

    let driverNpc: NpcAvatar | null = null;
    if (car.driverNpc) {
      driverNpc = car.driverNpc;
      car.driverNpc = null;
      // Reparent NPC into scene while preserving its exact world position/rotation/scale
      driverNpc.root.visible = true;
      NpcFactory.setLod(driverNpc, 0);
      for (const acc of driverNpc.accessories) acc.visible = true;
      this.scene.attach(driverNpc.root);
    }
    if (car.driverAnchor) {
      car.driverAnchor.removeFromParent();
      car.driverAnchor = null;
    }

    // 1. Restore live deformable exterior meshes and full cabin interior + steering wheel
    car.baking?.abort();
    car.baking = null;
    car.batch?.dispose();
    car.batch = null;
    for (const part of car.visuals.interiorParts ?? []) {
      part.visible = true;
    }
    if (car.visuals.steeringWheelNode) {
      car.visuals.steeringWheelNode.visible = true;
    }
    car.visuals.root.visible = true;
    if (car.visuals.shadowProxy) {
      car.visuals.shadowProxy.castShadow = true;
    }

    // 2. Remove the AI kinematic collider and detach from the AI traffic list
    this.physics.world.removeRigidBody(car.body);
    const idx = this.cars.indexOf(car);
    if (idx >= 0) this.cars.splice(idx, 1);

    // 3. Spawn a full drivable VehicleController at the car's exact current pose (zero jump)
    const placed: VehicleConfig = {
      ...car.config,
      isTraffic: true,
      spawnPosition: [car.curr.x, car.rootY + 0.02, car.curr.z],
      spawnYaw: car.curr.yaw,
    };
    const controller = new VehicleController(placed, car.visuals, this.physics);
    this.vehicles.addVehicle(controller);
    return { controller, driverNpc };
  }

  public claimVehicle(car: TrafficCar): VehicleController {
    const { controller, driverNpc } = this.claimVehicleWithDriver(car);
    if (driverNpc) {
      driverNpc.root.removeFromParent();
    }
    return controller;
  }

  /** Live traffic cars with heading for police patrol obstacle avoidance (reuses buffer) */
  public getVehicleObstacles(): Obstacle[] {
    const out = this.vehicleObstaclesOut;
    const n = this.cars.length;
    while (out.length < n) {
      out.push({ id: 0, x: 0, z: 0, r: 2.3, hw: 0.95, fx: 0, fz: 1, speed: 0, isVehicle: true });
    }
    out.length = n;
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      const o = out[i];
      o.id = c.id;
      o.x = c.curr.x;
      o.z = c.curr.z;
      o.r = c.halfLength;
      o.hw = c.halfWidth;
      o.fx = Math.sin(c.curr.yaw);
      o.fz = Math.cos(c.curr.yaw);
      o.speed = c.driver.getSpeed();
      o.isVehicle = true;
    }
    return out;
  }

  /** Appends all active traffic cars into the shared AI OBB collision solver list */
  public collectCollisionAgents(out: AiCollisionAgent[]): void {
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      c.collisionDirty = false;
      const fx = Math.sin(c.curr.yaw);
      const fz = Math.cos(c.curr.yaw);
      const vel = c.driver.getWorldVelocityXZ();
      const speed = c.driver.getSpeed();
      const agent: AiCollisionAgent = {
        id: c.id,
        x: c.curr.x,
        z: c.curr.z,
        yaw: c.curr.yaw,
        fx,
        fz,
        hl: c.halfLength + OBB_LENGTH_PAD,
        hw: c.halfWidth + OBB_WIDTH_PAD,
        holdForPlayer: c.driver.isHeldForPlayer(),
        stationary: speed < 0.35,
        speed,
        vx: vel.vx,
        vz: vel.vz,
        dirty: false,
        applySeparation(sx: number, sz: number, allowForwardS: boolean) {
          c.driver.applySeparation(sx, sz, allowForwardS);
          const p = c.driver.getPose();
          agent.x = p.x;
          agent.z = p.z;
          c.collisionDirty = true;
        },
        applyImpact(
          dvx: number,
          dvz: number,
          closingSpeed: number,
          hitFromFront: boolean,
          pitchJolt: number,
          rollJolt: number
        ) {
          c.driver.applyImpact(dvx, dvz, closingSpeed, hitFromFront);
          const vNow = c.driver.getWorldVelocityXZ();
          agent.speed = c.driver.getSpeed();
          agent.vx = vNow.vx;
          agent.vz = vNow.vz;
          c.pitch = THREE.MathUtils.clamp(c.pitch + pitchJolt, -0.075, 0.075);
          c.roll = THREE.MathUtils.clamp(c.roll + rollJolt, -0.07, 0.07);
          c.collisionDirty = true;
        },
      };
      out.push(agent);
    }
  }

  /** Syncs any traffic car pushed by the OBB collision solver back into curr & Rapier */
  public syncAfterCollision(): void {
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.collisionDirty) continue;
      c.collisionDirty = false;
      const pose = c.driver.getPose();
      c.curr.x = pose.x;
      c.curr.z = pose.z;
      c.curr.yaw = pose.yaw;
      if (!c.visible) {
        c.prev.x = pose.x;
        c.prev.z = pose.z;
        c.prev.yaw = pose.yaw;
      }
      const half = pose.yaw * 0.5;
      c.body.setNextKinematicTranslation({ x: pose.x, y: c.rootY, z: pose.z });
      c.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
  }

  /** Live traffic car positions for pedestrian NPC collision avoidance (reuses buffer) */
  public getObstacleList(): Array<{ x: number; z: number; r: number; isVehicle: boolean }> {
    const out = this.npcObstaclesOut;
    const n = this.cars.length;
    while (out.length < n) out.push({ x: 0, z: 0, r: 2.3, isVehicle: true });
    out.length = n;
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      const o = out[i];
      o.x = c.curr.x;
      o.z = c.curr.z;
      o.r = Math.max(2.1, c.halfLength);
    }
    return out;
  }

  public async init(
    map: GameMap,
    playerSpawn: SpawnPose,
    sharedNetwork?: TrafficNetwork | null,
    sharedNpcFactory?: NpcFactory | null,
    carNpcsEnabled = isCarNpcsEnabledSync()
  ): Promise<void> {
    this.carNpcsEnabled = carNpcsEnabled;
    const { count, seed } = trafficSettings();
    if (count <= 0) return;

    this.seed = seed;
    this.rng = makeRng(seed);
    this.net =
      sharedNetwork ??
      (map.getTrafficRoads ? new TrafficNetwork(map.getTrafficRoads(TRAFFIC_EDGE_MARGIN)) : null);
    if (!this.net || this.net.lanes.length === 0) return;

    // Reuse already-loaded NpcFactory from NpcSystem (zero extra GLB loads); fallback if ?npcs=0
    let npcFactory: NpcFactory | null = null;
    if (this.carNpcsEnabled) {
      if (sharedNpcFactory?.ready) {
        npcFactory = sharedNpcFactory;
      } else {
        const localFactory = new NpcFactory();
        await localFactory.load();
        if (localFactory.ready) npcFactory = localFactory;
      }
    }

    const good = this.net.lanes.filter((l) => l.length >= 30 && l.roadClass >= 1);
    this.eligibleLanes = good.length > 0 ? good : this.net.lanes;
    this.buildLaneGrid();

    const byId = new Map(VEHICLE_REGISTRY.map((v) => [v.id, v]));
    const poolConfigs = TRAFFIC_MODEL_IDS.map((id) => byId.get(id)).filter(
      (cfg): cfg is VehicleConfig => !!cfg
    );
    if (poolConfigs.length === 0) return;

    const starts = this.pickStarts(count, playerSpawn);
    const [minScale, maxScale] = TRAFFIC_SPEED_SCALE_RANGE;

    for (let idx = 0; idx < starts.length; idx++) {
      const s = starts[idx];
      const cfg = poolConfigs[idx % poolConfigs.length];
      let visuals: BuiltVehicleVisuals;
      try {
        visuals = await loadVehicleVisualsShared(cfg);
      } catch (err) {
        console.warn(`[traffic] Failed to clone visuals for ${cfg.id}:`, err);
        continue;
      }

      // Keep high-poly cabin interiors hidden while AI drives for high FPS (restored on claimVehicle)
      for (const part of visuals.interiorParts ?? []) {
        part.visible = false;
      }
      if (visuals.steeringWheelNode) {
        visuals.steeringWheelNode.visible = false;
      }

      // Only the 1-draw-call shadowProxy casts shadows (and only when within 38 m)
      visuals.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o !== visuals.shadowProxy) {
          o.castShadow = false;
        }
      });
      if (visuals.shadowProxy) {
        visuals.shadowProxy.castShadow = false;
      }

      this.scene.add(visuals.root);

      // Seat a Bavarian Trachten NPC driver inside the car when VITE_CAR_NPCS is enabled
      let driverNpc: NpcAvatar | null = null;
      let driverAnchor: THREE.Group | null = null;
      if (this.carNpcsEnabled && npcFactory?.ready) {
        const avatar = npcFactory.createTrachten(idx, this.rng);
        if (avatar) {
          const seated = this.mountSeatedDriver(avatar, cfg, visuals);
          driverNpc = avatar;
          driverAnchor = seated;
        }
      }

      const speedScale = minScale + (maxScale - minScale) * this.rng();
      // Patient staggered overtake timers (3.6..6.4 s) — only used when passing corridor is verified clear
      const bypassWaitSeconds = 3.6 + (idx % 5) * 0.7;
      const carId = 1000 + idx;
      const halfLength = cfg.chassisDimensions[2] * 0.5;
      const halfWidth = cfg.chassisDimensions[0] * 0.5;
      const driver = new PatrolDriver(
        this.net,
        makeRng(seed * 9973 + idx * 31 + 1),
        s.lane,
        s.fraction,
        {
          id: carId,
          halfLength,
          halfWidth,
          speedScale,
          startMoving: true,
          preferMainRoads: true,
          bypassWaitSeconds,
          staticObstacles: this.physics.obstacleGrid,
        }
      );
      const pose = driver.getPose();

      // Exact per-model tire-to-ground ride height matching VehicleAssetLoader.wrapExternalGltf
      const wheelY = cfg.wheelPositions[0][1];
      const restingWheelBottomY =
        wheelY - cfg.physics.suspensionRestLength * 0.84 - cfg.physics.wheelRadius;
      const rootY = -restingWheelBottomY - 0.01;

      const body = this.createKinematicBody(cfg, pose.x, rootY, pose.z, pose.yaw);
      const dist = Math.hypot(pose.x - playerSpawn.x, pose.z - playerSpawn.z);
      const visible = dist < TRAFFIC_VISIBLE_DISTANCE;
      visuals.root.visible = visible;
      if (driverAnchor) {
        driverAnchor.visible = visible && dist < TRAFFIC_DRIVER_VISIBLE_DISTANCE;
      }

      const car: TrafficCar = {
        id: carId,
        config: cfg,
        driver,
        visuals,
        body,
        rootY,
        halfLength,
        halfWidth,
        speedScale,
        bypassWaitSeconds,
        prev: { x: pose.x, z: pose.z, yaw: pose.yaw },
        curr: { x: pose.x, z: pose.z, yaw: pose.yaw },
        pitch: 0,
        roll: 0,
        spin: 0,
        steer: 0,
        visible,
        stuckTimer: 0,
        offscreenTimer: 0,
        simAccum: 0,
        simPhase: idx % OFFSCREEN_STEP_STRIDE,
        bakeTried: false,
        batch: null,
        baking: null,
        driverNpc,
        driverAnchor,
        driverAnimAccum: this.rng() * 0.05,
        driverPhase: this.rng() * Math.PI * 2,
        collisionDirty: false,
      };

      this.cars.push(car);
      this.placeVisuals(car, 1);
    }
  }

  /**
   * Seats a Trachten NpcAvatar inside the car's driver seat, aligned cleanly to `config.cockpitEyeOffset`
   * so every model's eyes sit behind the windshield and hair never clips the roof.
   */
  private mountSeatedDriver(
    avatar: NpcAvatar,
    cfg: VehicleConfig,
    visuals: BuiltVehicleVisuals
  ): THREE.Group {
    const anchor = new THREE.Group();
    anchor.name = 'TrafficDriverSeat';
    const [ex, ey, ez] = cfg.cockpitEyeOffset;
    anchor.position.set(ex, ey, ez);

    NpcFactory.setLod(avatar, 0);
    avatar.proxyGroup.visible = false;
    avatar.detailGroup.visible = true;
    for (const m of avatar.detailMeshes) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    for (const acc of avatar.accessories) acc.visible = false;

    avatar.root.position.set(0, 0, 0);
    avatar.root.rotation.set(0, 0, 0);
    avatar.root.scale.setScalar(TRAFFIC_DRIVER_SEATED_SCALE);
    anchor.add(avatar.root);
    visuals.chassisMesh.add(anchor);

    // Put in seated driving pose and align the Head bone precisely to the seat's eye point
    NpcFactory.setGait(avatar, 0);
    avatar.mixer.update(0);
    applySeatedDriverPose(avatar, 0, 0, 0, 1);
    anchor.updateMatrixWorld(true);

    const head = avatar.bones.get('Head');
    if (head) {
      const headWorld = head.getWorldPosition(new THREE.Vector3());
      const headLocal = anchor.worldToLocal(headWorld);
      avatar.root.position.set(-headLocal.x, -headLocal.y - DRIVER_HEAD_BELOW_EYE, -headLocal.z - 0.05);
    } else {
      avatar.root.position.set(0, -1.45, -0.06);
    }
    avatar.root.updateMatrixWorld(true);

    return anchor;
  }

  /** Spatial index of eligible lanes so nearby recycling never scans the entire city */
  private buildLaneGrid(): void {
    this.laneGrid.clear();
    const maxId = this.net ? this.net.lanes.length : 0;
    this.laneVisitStamp = new Int32Array(maxId);
    const register = (x: number, z: number, lane: Lane) => {
      const k = Math.floor(x / LANE_GRID_CELL) * 100003 + Math.floor(z / LANE_GRID_CELL);
      let list = this.laneGrid.get(k);
      if (!list) {
        list = [];
        this.laneGrid.set(k, list);
      }
      if (list[list.length - 1] !== lane) list.push(lane);
    };
    for (const lane of this.eligibleLanes) {
      const pts = lane.pts;
      const mid = Math.floor(pts.length / 4) * 2;
      register(pts[mid], pts[mid + 1], lane);
      if (lane.length > 75) {
        register(pts[0], pts[1], lane);
        register(pts[pts.length - 2], pts[pts.length - 1], lane);
      }
    }
  }

  /** Gathers all unique eligible lanes within `radiusCells` of (cx, cz) in O(1) time */
  private queryNearbyLanes(cx: number, cz: number, radiusCells = 3): Lane[] {
    const out = this.candidateLanes;
    out.length = 0;
    const gx = Math.floor(cx / LANE_GRID_CELL);
    const gz = Math.floor(cz / LANE_GRID_CELL);
    const stamp = ++this.visitSeq;
    const seen = this.laneVisitStamp;
    for (let ix = gx - radiusCells; ix <= gx + radiusCells; ix++) {
      for (let iz = gz - radiusCells; iz <= gz + radiusCells; iz++) {
        const list = this.laneGrid.get(ix * 100003 + iz);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const lane = list[i];
          if (seen[lane.id] === stamp) continue;
          seen[lane.id] = stamp;
          out.push(lane);
        }
      }
    }
    return out;
  }

  private createKinematicBody(
    cfg: VehicleConfig,
    x: number,
    y: number,
    z: number,
    yaw: number
  ): RAPIER.RigidBody {
    const half = yaw * 0.5;
    const body = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(x, y, z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
    );
    const [w, h, l] = cfg.chassisDimensions;
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w * 0.5, h * 0.5, l * 0.5)
        .setTranslation(0, cfg.physics.centerOfMassYOffset, 0)
        .setCollisionGroups(
          makeCollisionGroups(
            COLLISION_GROUP_VEHICLE,
            COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
          )
        ),
      body
    );
    return body;
  }

  /** Pick well-spread initial lanes right in the player's traffic bubble */
  private pickStarts(
    n: number,
    spawn: SpawnPose
  ): Array<{ lane: Lane; fraction: number; x: number; z: number }> {
    const nearby = this.queryNearbyLanes(spawn.x, spawn.z, 3);
    const pool = nearby.length >= n ? nearby : this.eligibleLanes;
    const mainPool = pool.filter((l) => l.roadClass >= 2);
    const out: Array<{ lane: Lane; fraction: number; x: number; z: number }> = [];
    const nearTarget = Math.min(5, Math.ceil(n * 0.4));

    const policeObs = this.extraVehicles();
    for (let attempt = 0; attempt < 900 && out.length < n; attempt++) {
      const wantNear = out.length < nearTarget;
      const src = wantNear && mainPool.length > 0 && attempt < 450 ? mainPool : pool;
      const lane = src[Math.floor(this.rng() * src.length)];
      const fraction = 0.25 + this.rng() * 0.45;
      // Sample by true arc-length matching PatrolDriver's spawn distance
      const startDist = Math.max(3.6, Math.min(lane.length - 10, lane.length * fraction)) + WHEELBASE;
      const sample = sampleLaneAtDistance(lane, Math.min(lane.length - 1, startDist));
      const x = sample.x;
      const z = sample.z;

      const distToSpawn = Math.hypot(x - spawn.x, z - spawn.z);
      if (distToSpawn < 48) continue;
      if (wantNear && attempt < 500 && distToSpawn > 160) continue;
      if (!wantNear && attempt < 650 && distToSpawn > 235) continue;

      const minSpread = attempt < 500 ? 45 : 26;
      if (out.some((o) => Math.hypot(o.x - x, o.z - z) < minSpread)) continue;
      if (!this.isSpotClearOfFleet(x, z, 14)) continue;
      if (policeObs.some((p) => Math.hypot(p.x - x, p.z - z) < 24)) continue;

      out.push({ lane, fraction, x, z });
    }
    return out;
  }

  private isSpotClearOfFleet(x: number, z: number, minDist: number): boolean {
    const minSq = minDist * minDist;
    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      const dx = pos.x - x;
      const dz = pos.z - z;
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  }

  /** Time-sliced baking of each traffic car's static exterior body (wheels stay live) */
  private updateBaking(): void {
    let job = this.cars.find((c) => c.baking);
    if (!job) {
      job = this.cars.find((c) => !c.bakeTried && !c.batch && !c.baking);
      if (!job) return;
      job.bakeTried = true;
      const v = job.visuals;
      const exclude = new Set<THREE.Object3D>([...v.wheelNodes]);
      if (v.shadowProxy) exclude.add(v.shadowProxy);
      if (v.steeringWheelNode) exclude.add(v.steeringWheelNode);
      if (v.driverDoorPivot) exclude.add(v.driverDoorPivot);
      if (v.passengerDoorPivot) exclude.add(v.passengerDoorPivot);
      if (job.driverAnchor) exclude.add(job.driverAnchor);
      job.baking = ParkedCarBatch.start(v.root, exclude, 'traffic');
    }
    const res = job.baking!.step(TRAFFIC_BAKE_BUDGET_MS);
    if (res === 'pending') return;
    job.baking = null;
    job.batch = res;
  }

  /** Fixed-timestep physics & AI driving step (called before physics.step()) */
  public stepPhysics(dt: number): void {
    if (this.cars.length === 0) return;
    this.physicsTick++;

    const obstacles = this.obstacles;
    obstacles.length = 0;

    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      const yaw = v.getYaw();
      obstacles.push({
        x: pos.x,
        z: pos.z,
        r: v.config.chassisDimensions[2] * 0.5,
        hw: v.config.chassisDimensions[0] * 0.5,
        fx: Math.sin(yaw),
        fz: Math.cos(yaw),
        speed: Math.abs(v.getSpeedMs()),
        isVehicle: true,
      });
    }
    const player = this.playerPos();
    if (player) {
      obstacles.push({ x: player.x, z: player.z, r: 0.5, hw: 0.5, isVehicle: false });
    }
    for (const ped of this.extraPedestrians()) {
      obstacles.push({ x: ped.x, z: ped.z, r: 0.5, hw: 0.5, isVehicle: false });
    }
    for (const veh of this.extraVehicles()) {
      obstacles.push(veh);
    }
    for (const c of this.cars) {
      obstacles.push({
        id: c.id,
        x: c.curr.x,
        z: c.curr.z,
        r: c.halfLength,
        hw: c.halfWidth,
        fx: Math.sin(c.curr.yaw),
        fz: Math.cos(c.curr.yaw),
        speed: c.driver.getSpeed(),
        isVehicle: true,
      });
    }

    const tickMod = this.physicsTick % OFFSCREEN_STEP_STRIDE;
    const playerOnFoot = player !== null && this.vehicles.getActiveVehicle() === null;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      // Culled far-away cars step at 15 Hz UNLESS another vehicle is nearby (< 24 m)
      if (!c.visible) {
        c.driver.setHoldForPlayer(false);
        c.simAccum += dt;
        let hasCloseNeighbor = false;
        for (let j = 0; j < this.cars.length; j++) {
          if (i === j) continue;
          const ox = this.cars[j].curr.x - c.curr.x;
          const oz = this.cars[j].curr.z - c.curr.z;
          if (ox * ox + oz * oz < 24 * 24) {
            hasCloseNeighbor = true;
            break;
          }
        }
        if (!hasCloseNeighbor && tickMod !== c.simPhase) continue;
      } else if (playerOnFoot && player) {
        // Politely brake and hold still when the player walks right up to board the car
        const pdx = player.x - c.curr.x;
        const pdz = player.z - c.curr.z;
        c.driver.setHoldForPlayer(pdx * pdx + pdz * pdz < 5.2 * 5.2);
      } else {
        c.driver.setHoldForPlayer(false);
      }
      const stepDt = c.visible ? dt : c.simAccum;
      c.simAccum = 0;

      // PatrolDriver.update handles self-skip & AABB culling inline (no per-car array copy)
      c.driver.update(stepDt, obstacles);
      const pose = c.driver.getPose();

      if (pose.speed < 0.25) {
        c.stuckTimer += stepDt;
      } else {
        c.stuckTimer = 0;
      }

      c.prev.x = c.curr.x;
      c.prev.z = c.curr.z;
      c.prev.yaw = c.curr.yaw;
      c.curr.x = pose.x;
      c.curr.z = pose.z;
      c.curr.yaw = pose.yaw;

      const half = pose.yaw * 0.5;
      c.body.setNextKinematicTranslation({ x: pose.x, y: c.rootY, z: pose.z });
      c.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });

      if (c.visible) {
        c.pitch += (THREE.MathUtils.clamp(-pose.accel * 0.006, -0.025, 0.025) - c.pitch) * 0.08;
        c.roll += (THREE.MathUtils.clamp(pose.lateral * 0.005, -0.022, 0.022) - c.roll) * 0.08;
        c.spin += (pose.speed * stepDt) / c.config.physics.wheelRadius;
        c.steer = pose.steer;
      }
    }
  }

  /** Per-frame visibility, shadow LOD, body baking, and continuous traffic bubble recycling */
  public update(dt: number): void {
    if (this.cars.length === 0) return;
    this.updateBaking();

    const player = this.playerPos();
    if (!player) return;
    const heading = this.playerHeading();
    const hfx = heading ? heading.fx : 0;
    const hfz = heading ? heading.fz : 1;

    this.recycleCooldown = Math.max(0, this.recycleCooldown - dt);

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const dx = c.curr.x - player.x;
      const dz = c.curr.z - player.z;
      const dist = Math.hypot(dx, dz);
      const visible = dist < TRAFFIC_VISIBLE_DISTANCE;
      if (c.visible !== visible) {
        c.visible = visible;
        c.visuals.root.visible = visible;
        if (visible) this.placeVisuals(c, 1);
      }
      if (c.visuals.shadowProxy) {
        c.visuals.shadowProxy.castShadow = visible && dist < TRAFFIC_SHADOW_DISTANCE;
      }

      // Distance-culled & throttled Trachten NPC driver inside the car
      if (c.driverNpc && c.driverAnchor) {
        const showDriver = visible && dist < TRAFFIC_DRIVER_VISIBLE_DISTANCE;
        if (c.driverAnchor.visible !== showDriver) {
          c.driverAnchor.visible = showDriver;
        }
        const closeDriver = showDriver && dist < TRAFFIC_DRIVER_ANIM_DISTANCE;
        if (c.visuals.steeringWheelNode) {
          c.visuals.steeringWheelNode.visible = closeDriver;
          if (closeDriver) {
            c.visuals.steeringWheelNode.rotation.z = -c.steer * 1.1;
          }
        }
        for (const acc of c.driverNpc.accessories) acc.visible = closeDriver;
        if (closeDriver) {
          c.driverAnimAccum += dt;
          if (c.driverAnimAccum >= 0.05) {
            const stepDt = c.driverAnimAccum;
            c.driverAnimAccum = 0;
            c.driverPhase += stepDt * 0.9;
            c.driverNpc.mixer.update(stepDt);
            const lookYaw = c.steer * 0.48 + Math.sin(c.driverPhase) * 0.14;
            applySeatedDriverPose(c.driverNpc, c.steer, lookYaw, 0, 1);
          }
        }
      }

      // Track whether this car has left the player's view or is driving away behind them
      const invDist = dist > 1e-4 ? 1 / dist : 0;
      const dirDot = (dx * hfx + dz * hfz) * invDist; // > 0 = ahead of player, < 0 = behind
      const awayDot = (dx * Math.sin(c.curr.yaw) + dz * Math.cos(c.curr.yaw)) * invDist; // > 0 = moving away

      const behindAndReceding = dist > 145 && dirDot < -0.35 && awayDot > 0.45;
      if (!visible || behindAndReceding) {
        c.offscreenTimer += dt;
      } else {
        c.offscreenTimer = 0;
      }

      // Never recycle a car that is currently visible ahead of the player
      const canRecycle =
        dist > TRAFFIC_RECYCLE_DISTANCE ||
        (!visible && (c.offscreenTimer > 7.5 || c.stuckTimer > 8)) ||
        (behindAndReceding && c.offscreenTimer > 4.5);

      if (this.recycleCooldown <= 0 && canRecycle) {
        if (this.tryRecycleCar(c, player, hfx, hfz)) {
          this.recycleCooldown = RECYCLE_COOLDOWN_S;
        }
      }
    }
  }

  /**
   * Relocates an unseen / behind-and-receding car onto a clear lane in the player's nearby
   * spatial grid, prioritizing roads ahead of the player heading back toward their corridor
   * so oncoming and crossing traffic continuously streams into view without popping in.
   */
  private tryRecycleCar(
    car: TrafficCar,
    player: THREE.Vector3,
    hfx: number,
    hfz: number
  ): boolean {
    if (!this.net) return false;
    // Center search slightly ahead of the player along their driving/look direction
    const focusX = player.x + hfx * 70;
    const focusZ = player.z + hfz * 70;
    const nearby = this.queryNearbyLanes(focusX, focusZ, 3);
    const pool = nearby.length > 0 ? nearby : this.eligibleLanes;
    if (pool.length === 0) return false;

    const policeObs = this.extraVehicles();
    let bestLane: Lane | null = null;
    let bestFrac = 0.35;
    let bestScore = -Infinity;

    const samples = Math.min(pool.length, 44);
    const stride = pool.length > samples ? pool.length / samples : 1;
    const offset = this.rng() * pool.length;

    for (let s = 0; s < samples; s++) {
      const lane = pool[Math.floor((offset + s * stride) % pool.length)];
      const fraction = 0.2 + this.rng() * 0.5;
      const startDist = Math.max(car.halfLength + 1, Math.min(lane.length - 10, lane.length * fraction)) + WHEELBASE;
      const sample = sampleLaneAtDistance(lane, Math.min(lane.length - 1, startDist));
      const x = sample.x;
      const z = sample.z;

      const rx = x - player.x;
      const rz = z - player.z;
      const dist = Math.hypot(rx, rz);
      if (dist < TRAFFIC_RECYCLE_SIDE_MIN_DIST || dist > TRAFFIC_RECYCLE_FRONT_MAX_DIST) continue;

      const dirDot = (rx * hfx + rz * hfz) / dist;
      const inFrontCone = dirDot > 0.3;
      // Ahead of the camera: stay out in the fog rim (>= 172 m) so cars never pop in visibly
      if (inFrontCone && dist < TRAFFIC_RECYCLE_FRONT_MIN_DIST) continue;
      if (!inFrontCone && dist > TRAFFIC_RECYCLE_SIDE_MAX_DIST) continue;

      // Stay clear of other traffic cars, fleet cars, and police patrols
      let crowded = false;
      for (let i = 0; i < this.cars.length; i++) {
        const other = this.cars[i];
        if (other === car) continue;
        const ox = other.curr.x - x;
        const oz = other.curr.z - z;
        if (ox * ox + oz * oz < 32 * 32) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
      if (!this.isSpotClearOfFleet(x, z, 18)) continue;
      for (let i = 0; i < policeObs.length; i++) {
        const px = policeObs[i].x - x;
        const pz = policeObs[i].z - z;
        if (px * px + pz * pz < 24 * 24) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;

      // Direction of the lane at this spawn point
      const ldx = sample.dx;
      const ldz = sample.dz;

      // Strongly favor lanes driving toward the player / their ahead corridor (true oncoming traffic!)
      const toCorridorX = focusX - x;
      const toCorridorZ = focusZ - z;
      const toCorridorLen = Math.hypot(toCorridorX, toCorridorZ) || 1;
      const towardCorridor = (toCorridorX * ldx + toCorridorZ * ldz) / toCorridorLen;
      const towardPlayer = (-rx * ldx - rz * ldz) / dist;
      const approach = Math.max(towardCorridor, towardPlayer);
      // Skip lanes pointing straight away from the player (they'd just leave immediately)
      if (approach < -0.15) continue;

      const score =
        approach * 2.6 +
        (inFrontCone ? 1.4 : dirDot * 0.7) +
        (lane.roadClass >= 2 ? 0.9 : 0) +
        this.rng() * 0.45;

      if (score > bestScore) {
        bestScore = score;
        bestLane = lane;
        bestFrac = fraction;
      }
    }

    if (!bestLane) return false;

    const seq = ++this.recycleSeq;
    const candidateDriver = new PatrolDriver(
      this.net,
      makeRng(this.seed * 131071 + seq * 97 + 7),
      bestLane,
      bestFrac,
      {
        id: car.id,
        halfLength: car.halfLength,
        halfWidth: car.halfWidth,
        speedScale: car.speedScale,
        startMoving: true,
        preferMainRoads: true,
        bypassWaitSeconds: car.bypassWaitSeconds,
        staticObstacles: this.physics.obstacleGrid,
      }
    );
    const pose = candidateDriver.getPose();
    // Final exact-pose clearance verification so recycled cars can never spawn overlapping anything
    for (let i = 0; i < this.cars.length; i++) {
      const other = this.cars[i];
      if (other === car) continue;
      if (Math.hypot(other.curr.x - pose.x, other.curr.z - pose.z) < 14) return false;
    }
    if (!this.isSpotClearOfFleet(pose.x, pose.z, 12)) return false;
    for (let i = 0; i < policeObs.length; i++) {
      if (Math.hypot(policeObs[i].x - pose.x, policeObs[i].z - pose.z) < 14) return false;
    }

    car.driver = candidateDriver;
    car.prev.x = pose.x;
    car.prev.z = pose.z;
    car.prev.yaw = pose.yaw;
    car.curr.x = pose.x;
    car.curr.z = pose.z;
    car.curr.yaw = pose.yaw;
    car.pitch = 0;
    car.roll = 0;
    car.steer = pose.steer;
    car.stuckTimer = 0;
    car.offscreenTimer = 0;
    car.simAccum = 0;

    const newDist = Math.hypot(pose.x - player.x, pose.z - player.z);
    car.visible = newDist < TRAFFIC_VISIBLE_DISTANCE;
    car.visuals.root.visible = car.visible;

    const half = pose.yaw * 0.5;
    car.body.setTranslation({ x: pose.x, y: car.rootY, z: pose.z }, true);
    car.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.placeVisuals(car, 1);
    return true;
  }

  /**
   * Demo mode: one traffic car drives up the lane next to the player (on foot) and stops right
   * beside them, pointing towards `toward` (the Item Drive), ready to be carjacked. Other traffic
   * close by is moved away first so nothing blocks it. False when no fitting lane is found.
   */
  public spawnDemoArrival(player: { x: number; z: number }, toward: { x: number; z: number }): boolean {
    const net = this.net;
    if (!net || this.cars.length === 0) return false;
    let wantX = toward.x - player.x;
    let wantZ = toward.z - player.z;
    const wantLen = Math.hypot(wantX, wantZ) || 1;
    wantX /= wantLen;
    wantZ /= wantLen;

    // the lane next to the player that heads towards the target
    let best: { lane: Lane; s: number; d: number } | null = null;
    for (const lane of net.lanes) {
      if (lane.length < 12) continue;
      const pts = lane.pts;
      let acc = 0;
      for (let i = 0; i < pts.length - 2; i += 2) {
        const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
        const seg = Math.hypot(bx - ax, bz - az);
        if (seg < 1e-6) continue;
        const dx = (bx - ax) / seg;
        const dz = (bz - az) / seg;
        const t = Math.min(seg, Math.max(0, (player.x - ax) * dx + (player.z - az) * dz));
        const d = Math.hypot(ax + dx * t - player.x, az + dz * t - player.z);
        if (d < 14 && dx * wantX + dz * wantZ > 0.6 && (!best || d < best.d)) best = { lane, s: acc + t, d };
        acc += seg;
      }
    }
    if (!best) return false;

    // the car stops a few metres past the player, so the driver's door is right in front of them
    const stop = sampleLaneAtDistance(best.lane, Math.min(best.lane.length - 1, best.s + 3));
    const LEAD = 45;
    const starts: Array<{ lane: Lane; dist: number }> = [];
    if (best.s - LEAD > 4) starts.push({ lane: best.lane, dist: best.s - LEAD });
    else {
      // too close to the junction behind: start on the lane that leads straight into this one
      const head = sampleLaneAtDistance(best.lane, 0.5);
      for (const prev of net.lanes) {
        if (prev.to !== best.lane.from || prev.id === best.lane.reverse || prev.length < 10) continue;
        const tail = sampleLaneAtDistance(prev, prev.length - 0.5);
        if (tail.dx * head.dx + tail.dz * head.dz < 0.85) continue;
        starts.push({ lane: prev, dist: Math.max(4, prev.length - (LEAD - best.s)) });
      }
      starts.push({ lane: best.lane, dist: Math.max(4, best.s - LEAD) });
    }

    // the car farthest away: it vanishes from somewhere nobody looks
    let car = this.cars[0];
    let farthest = -1;
    for (const c of this.cars) {
      const d = Math.hypot(c.curr.x - player.x, c.curr.z - player.z);
      if (d > farthest) {
        farthest = d;
        car = c;
      }
    }

    let driver: PatrolDriver | null = null;
    for (let attempt = 0; attempt < 24 && !driver; attempt++) {
      const start = starts[attempt % starts.length];
      const candidate = new PatrolDriver(net, makeRng(this.seed * 7919 + attempt * 131 + 17), start.lane, start.dist / start.lane.length, {
        id: car.id,
        halfLength: car.halfLength,
        halfWidth: car.halfWidth,
        speedScale: car.speedScale,
        startMoving: true,
        preferMainRoads: true,
        bypassWaitSeconds: car.bypassWaitSeconds,
        staticObstacles: this.physics.obstacleGrid,
      });
      if (candidate.pullUpAt(stop.x, stop.z, 3)) driver = candidate;
    }
    if (!driver) return false;

    const pose = driver.getPose();
    car.driver = driver;
    car.prev.x = car.curr.x = pose.x;
    car.prev.z = car.curr.z = pose.z;
    car.prev.yaw = car.curr.yaw = pose.yaw;
    car.pitch = 0;
    car.roll = 0;
    car.steer = pose.steer;
    car.stuckTimer = 0;
    car.offscreenTimer = 0;
    car.simAccum = 0;
    car.visible = Math.hypot(pose.x - player.x, pose.z - player.z) < TRAFFIC_VISIBLE_DISTANCE;
    car.visuals.root.visible = car.visible;
    const half = pose.yaw * 0.5;
    car.body.setTranslation({ x: pose.x, y: car.rootY, z: pose.z }, true);
    car.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.placeVisuals(car, 1);

    // clear the stretch: other traffic near the player goes elsewhere
    const p3 = new THREE.Vector3(player.x, 0, player.z);
    for (const other of this.cars) {
      if (other === car) continue;
      if (Math.hypot(other.curr.x - player.x, other.curr.z - player.z) < 90) {
        this.tryRecycleCar(other, p3, wantX, wantZ);
      }
    }
    return true;
  }

  /** Render-rate visual interpolation (skips culled far-away cars) */
  public updateVisuals(alpha: number): void {
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.visible) continue;
      this.placeVisuals(c, alpha);
    }
  }

  private placeVisuals(c: TrafficCar, alpha: number): void {
    const x = c.prev.x + (c.curr.x - c.prev.x) * alpha;
    const z = c.prev.z + (c.curr.z - c.prev.z) * alpha;
    const yaw = c.prev.yaw + angleDiff(c.curr.yaw, c.prev.yaw) * alpha;
    const root = c.visuals.root;
    root.position.set(x, c.rootY, z);
    this.euler.set(c.pitch, yaw, c.roll);
    root.quaternion.setFromEuler(this.euler);

    const wp = c.config.wheelPositions;
    const restDrop = c.config.physics.suspensionRestLength * 0.84;
    c.visuals.wheelNodes.forEach((node, i) => {
      if (node.name.startsWith('VirtualWheel_')) return;
      const spinChild = node.getObjectByName(`WheelSpin_${i}`);
      if (spinChild) {
        node.position.set(wp[i][0], wp[i][1] - restDrop, wp[i][2]);
        node.rotation.set(0, i < 2 ? c.steer : 0, 0);
        spinChild.rotation.x = c.spin;
      } else {
        node.rotation.order = 'YXZ';
        node.rotation.y = i < 2 ? c.steer : 0;
        node.rotation.x = c.spin;
      }
    });
  }

  public dispose(): void {
    for (const c of this.cars) {
      c.baking?.abort();
      c.baking = null;
      c.batch?.dispose();
      c.batch = null;
      this.physics.world.removeRigidBody(c.body);
      this.scene.remove(c.visuals.root);
    }
    this.cars.length = 0;
    this.laneGrid.clear();
  }
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
