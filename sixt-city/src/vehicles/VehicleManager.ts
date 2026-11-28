import * as THREE from 'three';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { InputManager } from '../engine/InputManager';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { VehicleConditionSnapshot } from '../types/damage';
import { MinimapVehicleMarker, NearbyVehicleInfo, VehicleConfig } from '../types/game';
import { SpawnPose } from '../world/GameMap';
import { upsellStore } from '../upsell/upsellStore';
import { seatedOccupants } from '../character/SeatedOccupants';
import { loadVehicleVisuals } from './VehicleAssetLoader';
import { ParkedCarBatch } from './ParkedCarBatch';
import { VehicleController } from './VehicleController';

/** Number of showroom hero cars awaited before enabling Play; remaining fleet streams seamlessly in background */
const INITIAL_HERO_COUNT = 6;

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
    }
  }

  public setCockpitDriverHidden(hidden: boolean): void {
    if (this.activeVehicle) {
      this.activeVehicle.upgrades.setHideDriverForCockpit(hidden);
    }
  }

  /** Start downloading/parsing the showroom cars right away (e.g. while the city is being built) */
  public prefetchHeroes(onLoaded?: (loaded: number, total: number) => void): void {
    this.onHeroLoaded = onLoaded ?? null;
    const heroes = VEHICLE_REGISTRY.slice(0, INITIAL_HERO_COUNT);
    let loaded = 0;
    for (const cfg of heroes) {
      void this.visualsFor(cfg).then(() => {
        loaded++;
        this.onHeroLoaded?.(loaded, heroes.length);
      });
    }
  }

  public setStreamGate(gate: () => boolean): void {
    this.streamGate = gate;
  }

  private visualsFor(cfg: VehicleConfig): ReturnType<typeof loadVehicleVisuals> {
    let p = this.visualsCache.get(cfg.id);
    if (!p) {
      p = loadVehicleVisuals(cfg);
      this.visualsCache.set(cfg.id, p);
    }
    return p;
  }

  public getTotalFleetCount(): number {
    return VEHICLE_REGISTRY.length;
  }

  public getLoadedFleetCount(): number {
    return this.vehicles.filter((v) => !v.config.isPolice).length;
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
    return true;
  }

  public async spawnFleet(onFleetCountChanged?: () => void, spawns?: SpawnPose[]): Promise<void> {
    this.spawns = spawns ?? null;
    const heroBatch = VEHICLE_REGISTRY.slice(0, INITIAL_HERO_COUNT);
    const backgroundBatch = VEHICLE_REGISTRY.slice(INITIAL_HERO_COUNT);

    // Load the 6 showroom hero cars in parallel so the player can enter SIXT City quickly
    const heroVisuals = await Promise.all(heroBatch.map((cfg) => this.visualsFor(cfg)));
    if (this.disposed) return;

    for (let i = 0; i < heroBatch.length; i++) {
      this.attachVehicle(heroBatch[i], heroVisuals[i]);
    }
    onFleetCountChanged?.();

    // Stream remaining 11 SIXT fleet cars smoothly in the background without blocking gameplay
    if (backgroundBatch.length > 0) {
      this.fleetComplete = this.streamBackgroundFleet(backgroundBatch, onFleetCountChanged);
    }
  }

  private async streamBackgroundFleet(
    configs: VehicleConfig[],
    onFleetCountChanged?: () => void
  ): Promise<void> {
    for (const cfg of configs) {
      if (this.disposed) return;
      // smart streaming: never parse a big GLB while the player is driving fast (no hitches)
      while (!this.disposed && this.streamGate && !this.streamGate()) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      await new Promise<void>((resolve) => {
        const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
        if (ric) ric(() => resolve(), { timeout: 600 });
        else setTimeout(resolve, 30);
      });
      if (this.disposed) return;
      try {
        const visuals = await this.visualsFor(cfg);
        if (this.disposed) return;
        this.attachVehicle(cfg, visuals);
        onFleetCountChanged?.();
      } catch (err) {
        console.warn(`[VehicleManager] Failed to stream ${cfg.id}:`, err);
      }
      // Brief yield to keep rendering frames silky-smooth while streaming large GLBs
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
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

  private readonly lodMeshes = new Map<VehicleController, THREE.Mesh[]>();
  /** parked cars baked into one mesh per material (see ParkedCarBatch) */
  private readonly parked = new Map<VehicleController, ParkedCarBatch>();
  /** seconds each car has been parked, asleep and unchanged */
  private readonly calm = new Map<VehicleController, number>();
  private parkedEnabled = true;
  private lastLodTime = 0;
  private readonly lodState = new Map<VehicleController, { visible: boolean; shadow: boolean; interior: boolean; level: number; near: boolean }>();

  /** Switch one car's outer meshes to a level of detail (0 full, 1 mid, 2 far) */
  private applyLevel(v: VehicleController, level: number): void {
    for (const mesh of v.visuals.lodMeshes ?? []) {
      const levels = mesh.userData.lodIndex as THREE.BufferAttribute[] | undefined;
      if (levels && mesh.userData.lodLevel !== level) {
        mesh.geometry.setIndex(levels[Math.min(level, levels.length - 1)]);
        mesh.userData.lodLevel = level;
      }
      // only the tiniest details (bolts, badge letters) drop out far away
      if (!mesh.userData.lodKeep) mesh.visible = level < 2 || (mesh.userData.lodSize ?? 1) >= 0.12;
    }
  }

  /** Loading: put every car into each level once so all index buffers get uploaded */
  public forEachLodLevel(fn: () => void): void {
    for (const level of [2, 1, 0]) {
      for (const v of this.vehicles) this.applyLevel(v, level);
      fn();
    }
    this.lodState.clear();
  }

  /**
   * No quality switching: every car always renders its full model with cabin. Cost is only saved
   * where nothing can be seen: the renderer skips every part outside the camera view (each merged
   * part has its own bounds), and shadows come from a one-mesh proxy (no visual difference).
   * Only the shadow caster is limited to nearby cars (called ~10x per second).
   */
  public updateLod(viewer: THREE.Vector3): void {
    for (const v of this.vehicles) {
      v.getPosition(this.tempPos);
      const d = Math.hypot(this.tempPos.x - viewer.x, this.tempPos.z - viewer.z);
      const driven = v === this.activeVehicle;
      const shadow = driven || d < 40;
      const prev = this.lodState.get(v);
      if (prev && prev.shadow === shadow) continue;
      const first = !prev;
      this.lodState.set(v, { visible: true, shadow, interior: true, level: 0, near: false });
      if (first) {
        v.visuals.root.visible = true;
        this.applyLevel(v, 0);
        for (const part of v.visuals.interiorParts ?? []) part.visible = true;
        v.visuals.root.traverse((o) => {
          if (o instanceof THREE.Mesh && o !== v.visuals.shadowProxy) o.castShadow = false;
        });
      }
      if (v.visuals.shadowProxy) v.visuals.shadowProxy.castShadow = shadow;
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
    let built = false;
    for (const v of this.vehicles) {
      const batch = this.parked.get(v);
      const sig = damageSignature(v);
      const still = this.parkedEnabled && v !== this.activeVehicle && v.chassisBody.isSleeping() && this.lodState.has(v);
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
      if (this.parked.has(v) || built || calm < 1.5) continue;
      const exclude = new Set<THREE.Object3D>();
      if (v.visuals.shadowProxy) exclude.add(v.visuals.shadowProxy);
      exclude.add(v.upgrades.object);
      const b = ParkedCarBatch.build(v.visuals.root, exclude, sig);
      if (b) this.parked.set(v, b);
      // a car that has nothing to merge is not retried every tick
      else this.calm.set(v, -1e9);
      built = true;
    }
  }

  /** Debug / A-B: switch parked-car baking on or off */
  public setParkedBatching(on: boolean): void {
    this.parkedEnabled = on;
    if (!on) {
      for (const b of this.parked.values()) b.dispose();
      this.parked.clear();
    }
    this.calm.clear();
  }

  public getParkedStats(): { cars: number; merged: number; drawCalls: number } {
    let merged = 0;
    let drawCalls = 0;
    for (const b of this.parked.values()) {
      merged += b.mergedMeshes;
      drawCalls += b.drawCalls;
    }
    return { cars: this.parked.size, merged, drawCalls };
  }

  public getActiveVehicle(): VehicleController | null {
    return this.activeVehicle;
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
    for (const [v, b] of this.parked) {
      if (v === this.activeVehicle || !v.chassisBody.isSleeping() || b.signature !== damageSignature(v)) {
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
