import * as THREE from 'three';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { InputManager } from '../engine/InputManager';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { MinimapVehicleMarker, NearbyVehicleInfo, VehicleConfig } from '../types/game';
import { loadVehicleVisuals } from './VehicleAssetLoader';
import { VehicleController } from './VehicleController';

/** Number of showroom hero cars awaited before enabling Play; remaining fleet streams seamlessly in background */
const INITIAL_HERO_COUNT = 6;

export class VehicleManager {
  public readonly vehicles: VehicleController[] = [];
  private activeVehicle: VehicleController | null = null;
  private disposed = false;
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly tempPos = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempForward = new THREE.Vector3();

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene;
    this.physics = physics;
  }

  public getTotalFleetCount(): number {
    return VEHICLE_REGISTRY.length;
  }

  public getLoadedFleetCount(): number {
    return this.vehicles.length;
  }

  public async spawnFleet(onFleetCountChanged?: () => void): Promise<void> {
    const heroBatch = VEHICLE_REGISTRY.slice(0, INITIAL_HERO_COUNT);
    const backgroundBatch = VEHICLE_REGISTRY.slice(INITIAL_HERO_COUNT);

    // Load the 6 showroom hero cars in parallel so the player can enter SIXT City quickly
    const heroVisuals = await Promise.all(heroBatch.map((cfg) => loadVehicleVisuals(cfg)));
    if (this.disposed) return;

    for (let i = 0; i < heroBatch.length; i++) {
      this.attachVehicle(heroBatch[i], heroVisuals[i]);
    }
    onFleetCountChanged?.();

    // Stream remaining 11 SIXT fleet cars smoothly in the background without blocking gameplay
    if (backgroundBatch.length > 0) {
      void this.streamBackgroundFleet(backgroundBatch, onFleetCountChanged);
    }
  }

  private async streamBackgroundFleet(
    configs: VehicleConfig[],
    onFleetCountChanged?: () => void
  ): Promise<void> {
    for (const cfg of configs) {
      if (this.disposed) return;
      try {
        const visuals = await loadVehicleVisuals(cfg);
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
    const controller = new VehicleController(cfg, visuals, this.physics);
    this.vehicles.push(controller);
  }

  public getActiveVehicle(): VehicleController | null {
    return this.activeVehicle;
  }

  public enterVehicle(vehicle: VehicleController): void {
    if (this.activeVehicle && this.activeVehicle !== vehicle) {
      this.activeVehicle.setDriven(false);
    }
    this.activeVehicle = vehicle;
    vehicle.setDriven(true);
  }

  public exitActiveVehicle(): THREE.Vector3 | null {
    if (!this.activeVehicle) return null;
    const exitPos = this.findSafeExitPosition(this.activeVehicle);
    this.activeVehicle.setDriven(false);
    this.activeVehicle = null;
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
      };
    });
  }

  public dispose(): void {
    this.disposed = true;
    for (const v of this.vehicles) {
      this.scene.remove(v.visuals.root);
      v.dispose();
    }
    this.vehicles.length = 0;
  }
}
