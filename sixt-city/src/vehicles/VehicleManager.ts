import * as THREE from 'three';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { InputManager } from '../engine/InputManager';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { VehicleConditionSnapshot } from '../types/damage';
import { MinimapVehicleMarker, NearbyVehicleInfo, VehicleConfig } from '../types/game';
import { SpawnPose } from '../world/GameMap';
import { upsellStore } from '../upsell/upsellStore';
import { seatedOccupants } from '../character/SeatedOccupants';
import { loadVehicleVisuals, loadVehicleVisualsShared } from './VehicleAssetLoader';
import { TRAFFIC_MODEL_ID_SET } from '../traffic/trafficConfig';
import { ParkedCarBatch, ParkedCarBuilder } from './ParkedCarBatch';
import { VehicleController } from './VehicleController';

/** Time per frame spent baking a parked car (ParkedCarBatch) */
const BAKE_BUDGET_MS = 3;

/** Number of showroom hero cars awaited before enabling Play; remaining fleet streams seamlessly in background */
export const INITIAL_HERO_COUNT = 6;

export class VehicleManager {
  public readonly vehicles: VehicleController[] = [];
  private activeVehicle: VehicleController | null = null;
  private disposed = false;
  private fleetComplete: Promise<void> = Promise.resolve();

  /** Resolves when every car of the registry is loaded */
  public whenFleetLoaded(): Promise<void> {
    return this.fleetComplete;
  }
  /** Parking spots of the active map, one per VEHICLE_REGISTRY entry */
  private spawns: SpawnPose[] | null = null;
  /** In-flight / finished model loads, so downloads can start before the world is built */
  private readonly visualsCache = new Map<string, ReturnType<typeof loadVehicleVisuals>>();
  /** Background streaming only parses a new car while this returns true (e.g. not driving fast) */
  private streamGate: (() => boolean) | null = null;
  private onHeroLoaded: ((loaded: number, total: number) => void) | null = null;
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly tempPos = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempForward = new THREE.Vector3();
  private readonly unsubscribeUpgrades: () => void;
  private readonly unsubscribeOccupants: () => void;

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene;
    this.physics = physics;
    this.unsubscribeUpgrades = upsellStore.subscribe(() => this.syncAllUpgradeVisuals());
    // a character model finished loading: swap the stand-in figures for it
    this.unsubscribeOccupants = seatedOccupants.onChange(() => this.syncAllUpgradeVisuals());
    seatedOccupants.preloadPassenger();
  }

  public syncAllUpgradeVisuals(): void {
    for (const v of this.vehicles) {
      this.syncVehicleUpgrades(v);
    }
  }

  private syncVehicleUpgrades(v: VehicleController): void {
    const loadout = upsellStore.getVisualLoadout(v.config.id);
    v.upgrades.sync({
      addons: loadout.addons,
      protectionTier: loadout.protectionTier,
      hasDriver: v === this.activeVehicle,
    });
  }

  public updateUpgradeAnimations(dt: number): void {
    for (const v of this.vehicles) {
      v.upgrades.update(dt);
      v.stepDoorAnimation(dt);
    }
  }

  public setCockpitDriverHidden(hidden: boolean): void {
    if (this.activeVehicle) {
      this.activeVehicle.upgrades.setHideDriverForCockpit(hidden);
    }
  }

  /** Start downloading & preparing the entire fleet in parallel with bounded concurrency (heroes first) */
  public prefetchFleet(
    onLoaded?: (loaded: number, total: number) => void,
    concurrency = 4
  ): void {
    this.onHeroLoaded = onLoaded ?? null;
    const total = VEHICLE_REGISTRY.length;
    let loaded = 0;
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (!this.disposed) {
        const idx = cursor++;
        if (idx >= total) return;
        const cfg = VEHICLE_REGISTRY[idx];
        try {
          await this.visualsFor(cfg);
        } catch (err) {
          console.warn(`[VehicleManager] Failed to preload ${cfg.id}:`, err);
        }
        loaded++;
        if (!this.disposed) {
          this.onHeroLoaded?.(loaded, total);
        }
      }
    };

    const workers = Math.min(concurrency, total);
    for (let i = 0; i < workers; i++) {
      void worker();
    }
  }

  public setStreamGate(gate: () => boolean): void {
    this.streamGate = gate;
  }

  private visualsFor(cfg: VehicleConfig): ReturnType<typeof loadVehicleVisuals> {
    let p = this.visualsCache.get(cfg.id);
    if (!p) {
      // Models reused by ambient traffic go through loadVehicleVisualsShared so each optimized GLB
      // is downloaded, parsed, extracted, and uploaded to GPU memory exactly once.
      p = TRAFFIC_MODEL_ID_SET.has(cfg.id) ? loadVehicleVisualsShared(cfg) : loadVehicleVisuals(cfg);
      this.visualsCache.set(cfg.id, p);
    }
    return p;
  }

  public getTotalFleetCount(): number {
    return VEHICLE_REGISTRY.length;
  }

  public getLoadedFleetCount(): number {
    return this.vehicles.filter((v) => !v.config.isPolice && !v.config.isTraffic).length;
  }

  /** Runs on every car model once it is loaded (e.g. hidden-interior culling, needs the renderer) */
  private visualsProcessor: ((visuals: Awaited<ReturnType<typeof loadVehicleVisuals>>, cfg: VehicleConfig) => Promise<void>) | null = null;

  public setVisualsProcessor(fn: (visuals: Awaited<ReturnType<typeof loadVehicleVisuals>>, cfg: VehicleConfig) => Promise<void>): void {
    this.visualsProcessor = fn;
  }

  public async processVisuals(visuals: Awaited<ReturnType<typeof loadVehicleVisuals>>, cfg: VehicleConfig): Promise<void> {
    try {
      await this.visualsProcessor?.(visuals, cfg);
    } catch (err) {
      // never lose a car over an optimisation
      console.warn(`[VehicleManager] could not process ${cfg.id}:`, err);
    }
  }

  /** A car managed elsewhere (parked police car) joins the drivable vehicles */
  public addVehicle(controller: VehicleController): void {
    if (!this.vehicles.includes(controller)) this.vehicles.push(controller);
  }

  /** Takes a car out again without disposing its visuals; never the one being driven */
  public removeVehicle(controller: VehicleController): boolean {
    if (controller === this.activeVehicle) return false;
    const i = this.vehicles.indexOf(controller);
    if (i < 0) return false;
    this.vehicles.splice(i, 1);
    this.lodState.delete(controller);
    // Unbake and forget parked-batch state BEFORE the caller detaches/frees the Rapier RigidBody,
    // otherwise updateVisuals() would call isSleeping() on a freed WASM handle and crash!
    const batch = this.parked.get(controller);
    if (batch) {
      batch.dispose();
      this.parked.delete(controller);
    }
    this.calm.delete(controller);
    if (this.baking?.vehicle === controller) {
      this.baking.builder.abort();
      this.baking = null;
    }
    return true;
  }

  /** A rented-out car leaves the world for good: off the fleet list, out of the scene and the physics */
  public despawnVehicle(controller: VehicleController): boolean {
    if (!this.removeVehicle(controller)) return false;
    controller.detachPhysics();
    this.scene.remove(controller.visuals.root);
    return true;
  }

  public async spawnFleet(onFleetCountChanged?: () => void, spawns?: SpawnPose[]): Promise<void> {
    this.spawns = spawns ?? null;
    const heroBatch = VEHICLE_REGISTRY.slice(0, INITIAL_HERO_COUNT);
    const remainingBatch = VEHICLE_REGISTRY.slice(INITIAL_HERO_COUNT);

    // Attach the 6 showroom hero cars as soon as they finish
    const heroVisuals = await Promise.all(heroBatch.map((cfg) => this.visualsFor(cfg)));
    if (this.disposed) return;

    for (let i = 0; i < heroBatch.length; i++) {
      await this.processVisuals(heroVisuals[i], heroBatch[i]);
      if (this.disposed) return;
      this.attachVehicle(heroBatch[i], heroVisuals[i]);
    }
    onFleetCountChanged?.();

    // Attach remaining fleet cars in parallel as each finishes (already prefetched in parallel)
    if (remainingBatch.length > 0) {
      this.fleetComplete = this.attachRemainingFleet(remainingBatch, onFleetCountChanged);
    }
  }

  private async attachRemainingFleet(
    configs: VehicleConfig[],
    onFleetCountChanged?: () => void
  ): Promise<void> {
    await Promise.all(
      configs.map(async (cfg) => {
        if (this.disposed) return;
        try {
          const visuals = await this.visualsFor(cfg);
          if (this.disposed) return;
          await this.processVisuals(visuals, cfg);
          if (this.disposed) return;
          this.attachVehicle(cfg, visuals);
          onFleetCountChanged?.();
        } catch (err) {
          console.warn(`[VehicleManager] Failed to spawn ${cfg.id}:`, err);
        }
      })
    );
  }

  private attachVehicle(cfg: VehicleConfig, visuals: Awaited<ReturnType<typeof loadVehicleVisuals>>): void {
    this.scene.add(visuals.root);
    const spot = this.spawns?.[VEHICLE_REGISTRY.indexOf(cfg)];
    const placed: VehicleConfig = spot
      ? {
          ...cfg,
          spawnPosition: [spot.x, cfg.spawnPosition[1], spot.z],
          spawnYaw: spot.yaw,
        }
      : cfg;
    const controller = new VehicleController(placed, visuals, this.physics);
    this.vehicles.push(controller);
    this.syncVehicleUpgrades(controller);
  }

  /** parked cars baked into one mesh per material (see ParkedCarBatch) */
  private readonly parked = new Map<VehicleController, ParkedCarBatch>();
  /** seconds each car has been parked, asleep and unchanged */
  private readonly calm = new Map<VehicleController, number>();
  private parkedEnabled = true;
  /** the one car currently being baked (a few ms per frame) */
  private baking: { vehicle: VehicleController; builder: ParkedCarBuilder; ms: number } | null = null;
  /** debug: how often and how long parked cars were baked */
  private readonly bakeStats = { builds: 0, drops: 0, totalMs: 0, maxMs: 0 };
  private lastLodTime = 0;
  private readonly lodState = new Map<VehicleController, { visible: boolean; shadow: boolean; interior: boolean; level: number; near: boolean }>();

  /**
   * Distance & interior culling + shadow-proxy LOD (called ~10x per second):
   * - Cars beyond 260m are hidden (well inside Munich's fog haze)
   * - High-poly cabin interiors are hidden beyond 28m (imperceptible through tinted glass)
   * - Shadow-caster proxies are enabled only for the driven car and cars within 40m
   */
  public updateLod(viewer: THREE.Vector3): void {
    for (const v of this.vehicles) {
      v.getPosition(this.tempPos);
      const d = Math.hypot(this.tempPos.x - viewer.x, this.tempPos.z - viewer.z);
      const driven = v === this.activeVehicle;
      const visible = driven || d < 260;
      const interior = driven || d < 28;
      const shadow = driven || d < 40;
      const prev = this.lodState.get(v);
      if (prev && prev.visible === visible && prev.shadow === shadow && prev.interior === interior) continue;
      const first = !prev;
      const interiorChanged = !prev || prev.interior !== interior;
      this.lodState.set(v, { visible, shadow, interior, level: 0, near: interior });
      if (first) {
        v.visuals.root.traverse((o) => {
          if (o instanceof THREE.Mesh && o !== v.visuals.shadowProxy) o.castShadow = false;
        });
      }
      if (interiorChanged) {
        // Drop any baked parked batch before toggling interior visibility so original meshes stay in sync
        const batch = this.parked.get(v);
        if (batch) {
          batch.dispose();
          this.parked.delete(v);
          this.calm.set(v, 0);
        }
        for (const part of v.visuals.interiorParts ?? []) part.visible = interior;
      }
      v.visuals.root.visible = visible;
      if (v.visuals.shadowProxy) v.visuals.shadowProxy.castShadow = shadow && visible;
    }
    this.updateParked();
  }

  /**
   * Parked cars do not change until they are driven, hit or damaged: bake them (one car per call,
   * after it has rested for a moment) and drop the bake the moment anything about them changes.
   */
  private updateParked(): void {
    const now = performance.now();
    const dt = Math.min(1, (now - (this.lastLodTime || now)) / 1000);
    this.lastLodTime = now;
    for (const v of this.vehicles) {
      const batch = this.parked.get(v);
      const lod = this.lodState.get(v);
      const sig = `${damageSignature(v)}|${lod?.interior ? 1 : 0}`;
      const still =
        this.parkedEnabled &&
        v !== this.activeVehicle &&
        !v.isDriverDoorOpen() &&
        v.chassisBody.isSleeping() &&
        Boolean(lod?.visible);
      if (batch && (!still || batch.signature !== sig)) {
        batch.dispose();
        this.parked.delete(v);
      }
      if (!still) {
        this.calm.set(v, 0);
        continue;
      }
      const calm = (this.calm.get(v) ?? 0) + dt;
      this.calm.set(v, calm);
      if (this.parked.has(v) || this.baking || calm < 1.5) continue;
      // one car at a time; the work itself runs in small slices every frame (stepBaking)
      const exclude = new Set<THREE.Object3D>();
      if (v.visuals.shadowProxy) exclude.add(v.visuals.shadowProxy);
      if (v.visuals.driverDoorPivot) exclude.add(v.visuals.driverDoorPivot);
      if (v.visuals.passengerDoorPivot) exclude.add(v.visuals.passengerDoorPivot);
      exclude.add(v.upgrades.object);
      const stickerGroup = v.visuals.root.userData.stickerGroup as THREE.Object3D | undefined;
      if (stickerGroup) exclude.add(stickerGroup);
      this.baking = { vehicle: v, builder: ParkedCarBatch.start(v.visuals.root, exclude, sig), ms: 0 };
    }
  }

  /** A few milliseconds of baking per frame; dropped if the car moves or changes meanwhile */
  private stepBaking(): void {
    const job = this.baking;
    if (!job) return;
    const v = job.vehicle;
    const lod = this.lodState.get(v);
    const sig = `${damageSignature(v)}|${lod?.interior ? 1 : 0}`;
    if (!this.parkedEnabled || v === this.activeVehicle || v.isDriverDoorOpen() || !this.vehicles.includes(v) || !v.chassisBody.isSleeping() || sig !== job.builder.signatureKey) {
      job.builder.abort();
      this.baking = null;
      this.calm.set(v, 0);
      return;
    }
    const t0 = performance.now();
    const res = job.builder.step(BAKE_BUDGET_MS);
    const ms = performance.now() - t0;
    job.ms += ms;
    this.bakeStats.maxMs = Math.max(this.bakeStats.maxMs, ms);
    if (res === 'pending') return;
    this.baking = null;
    this.bakeStats.builds++;
    this.bakeStats.totalMs += job.ms;
    if (res) this.parked.set(v, res);
    // a car that has nothing to merge is not retried every tick
    else this.calm.set(v, -1e9);
  }

  /** Debug / A-B: switch parked-car baking on or off */
  public setParkedBatching(on: boolean): void {
    this.parkedEnabled = on;
    if (!on) {
      this.baking?.builder.abort();
      this.baking = null;
      for (const b of this.parked.values()) b.dispose();
      this.parked.clear();
    }
    this.calm.clear();
  }

  public getParkedStats(): { cars: number; merged: number; drawCalls: number; builds: number; drops: number; avgMs: number; maxMs: number } {
    let merged = 0;
    let drawCalls = 0;
    for (const b of this.parked.values()) {
      merged += b.mergedMeshes;
      drawCalls += b.drawCalls;
    }
    const bs = this.bakeStats;
    return { cars: this.parked.size, merged, drawCalls, builds: bs.builds, drops: bs.drops, avgMs: +(bs.totalMs / Math.max(1, bs.builds)).toFixed(1), maxMs: +bs.maxMs.toFixed(1) };
  }

  public getActiveVehicle(): VehicleController | null {
    return this.activeVehicle;
  }

  /**
   * Unbakes a parked vehicle and reveals its cabin interior immediately before the door-opening
   * entry animation begins so the live hinged 3D door and interior seats render cleanly.
   */
  public prepareVehicleForEntry(vehicle: VehicleController): void {
    if (this.baking?.vehicle === vehicle) {
      this.baking.builder.abort();
      this.baking = null;
    }
    const batch = this.parked.get(vehicle);
    if (batch) {
      batch.dispose();
      this.parked.delete(vehicle);
    }
    this.calm.set(vehicle, 0);
    vehicle.visuals.root.visible = true;
    for (const part of vehicle.visuals.interiorParts ?? []) {
      part.visible = true;
    }
    if (vehicle.visuals.steeringWheelNode) {
      vehicle.visuals.steeringWheelNode.visible = true;
    }
  }

  public enterVehicle(vehicle: VehicleController): void {
    // the live meshes come back before the first driven frame
    this.parked.get(vehicle)?.dispose();
    this.parked.delete(vehicle);
    if (this.activeVehicle && this.activeVehicle !== vehicle) {
      this.activeVehicle.setDriven(false);
    }
    this.activeVehicle = vehicle;
    vehicle.setDriven(true);
    this.syncAllUpgradeVisuals();
  }

  public exitActiveVehicle(): THREE.Vector3 | null {
    if (!this.activeVehicle) return null;
    const exitPos = this.findSafeExitPosition(this.activeVehicle);
    this.activeVehicle.setDriven(false);
    this.activeVehicle = null;
    this.syncAllUpgradeVisuals();
    return exitPos;
  }

  public findNearestInteractable(
    playerPos: THREE.Vector3,
    maxDistance = 4.6
  ): {
    controller: VehicleController;
    info: NearbyVehicleInfo;
  } | null {
    let best: VehicleController | null = null;
    let bestDist = maxDistance;

    for (const v of this.vehicles) {
      v.getPosition(this.tempPos);
      const dist = Math.hypot(playerPos.x - this.tempPos.x, playerPos.z - this.tempPos.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = v;
      }
    }

    if (!best) return null;
    return {
      controller: best,
      info: {
        id: best.config.id,
        displayName: best.config.displayName,
        category: best.config.category,
        dailyPrice: best.config.dailyPrice,
        distance: bestDist,
        conditionPercent: Math.round(best.damage.getConditionPercent()),
        damageStage: best.damage.getStage(),
        estimatedRepairCostEur: best.damage.getEstimatedRepairCostEur(),
      },
    };
  }

  private findSafeExitPosition(vehicle: VehicleController): THREE.Vector3 {
    const carPos = vehicle.getPosition(new THREE.Vector3());
    const carQuat = vehicle.getQuaternion(new THREE.Quaternion());
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const halfL = vehicle.config.chassisDimensions[2] * 0.5;

    this.tempRight.set(1, 0, 0).applyQuaternion(carQuat).normalize();
    this.tempForward.set(0, 0, 1).applyQuaternion(carQuat).normalize();

    const candidates: Array<{ dir: THREE.Vector3; dist: number }> = [
      { dir: this.tempRight.clone(), dist: halfW + 1.15 },
      { dir: this.tempRight.clone().negate(), dist: halfW + 1.15 },
      { dir: this.tempForward.clone().negate(), dist: halfL + 1.35 },
      { dir: this.tempForward.clone(), dist: halfL + 1.35 },
    ];

    const rayOrigin = carPos.clone().add(new THREE.Vector3(0, 0.7, 0));
    for (const c of candidates) {
      const hit = this.physics.raycastWorld(rayOrigin, c.dir, c.dist + 0.5);
      if (!hit) {
        const pt = carPos.clone().addScaledVector(c.dir, c.dist);
        pt.y = Math.max(carPos.y + 0.35, 1.05);
        return pt;
      }
    }

    return new THREE.Vector3(carPos.x, carPos.y + 2.2, carPos.z);
  }

  public capturePreStep(): void {
    for (const v of this.vehicles) {
      v.capturePreStep();
    }
  }

  public stepPhysics(dt: number, input: InputManager): void {
    for (const v of this.vehicles) {
      v.stepPhysics(dt, v === this.activeVehicle ? input : null);
    }
  }

  public capturePostStep(): void {
    for (const v of this.vehicles) {
      v.capturePostStep();
    }
  }

  public updateVisuals(alpha: number): void {
    // a baked car that wakes up (hit, pushed, entered) or gets a dent shows its live meshes this frame
    this.stepBaking();
    for (const [v, b] of this.parked) {
      const lod = this.lodState.get(v);
      const sig = `${damageSignature(v)}|${lod?.interior ? 1 : 0}`;
      if (v === this.activeVehicle || !v.chassisBody.isSleeping() || b.signature !== sig) {
        this.bakeStats.drops++;
        b.dispose();
        this.parked.delete(v);
        this.calm.set(v, 0);
      }
    }
    for (const v of this.vehicles) {
      v.updateVisuals(alpha);
    }
  }

  public getMinimapMarkers(): MinimapVehicleMarker[] {
    return this.vehicles.map((v) => {
      v.getPosition(this.tempPos);
      return {
        id: v.config.id,
        x: this.tempPos.x,
        z: this.tempPos.z,
        yaw: v.getYaw(),
        isActive: v === this.activeVehicle,
        color: v.config.primaryColor,
        conditionPercent: Math.round(v.damage.getConditionPercent()),
        isWrecked: v.damage.isWrecked(),
      };
    });
  }

  public getFleetConditionSnapshots(): VehicleConditionSnapshot[] {
    return this.vehicles.map((v) => v.damage.getSnapshot());
  }

  public dispose(): void {
    this.disposed = true;
    this.unsubscribeUpgrades();
    this.unsubscribeOccupants();
    for (const b of this.parked.values()) b.dispose();
    this.parked.clear();
    this.baking?.builder.abort();
    this.baking = null;
    for (const v of this.vehicles) {
      this.scene.remove(v.visuals.root);
      v.dispose();
    }
    this.vehicles.length = 0;
  }
}

/** Anything that changes how a car looks (dents, cracked glass, scorch, repair) changes this */
function damageSignature(v: VehicleController): string {
  return `${v.damage.getStage()}|${v.damage.getConditionPercent().toFixed(2)}`;
}
