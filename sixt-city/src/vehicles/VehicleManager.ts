import * as THREE from 'three';
import { VEHICLE_REGISTRY } from '../config/vehicleRegistry';
import { InputManager } from '../engine/InputManager';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { MinimapVehicleMarker, NearbyVehicleInfo } from '../types/game';
import { loadVehicleVisuals } from './VehicleAssetLoader';
import { VehicleController } from './VehicleController';

export class VehicleManager {
  public readonly vehicles: VehicleController[] = [];
  private activeVehicle: VehicleController | null = null;
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly tempPos = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempForward = new THREE.Vector3();

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene;
    this.physics = physics;
  }

  public async spawnFleet(): Promise<void> {
    const visualsList = await Promise.all(VEHICLE_REGISTRY.map((cfg) => loadVehicleVisuals(cfg)));

    for (let i = 0; i < VEHICLE_REGISTRY.length; i++) {
      const cfg = VEHICLE_REGISTRY[i];
      const visuals = visualsList[i];
      this.scene.add(visuals.root);
      const controller = new VehicleController(cfg, visuals, this.physics);
      this.vehicles.push(controller);
    }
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

  public findNearestInteractable(playerPos: THREE.Vector3, maxDistance = 4.6): {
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

  /**
   * Computes a collision-checked safe exit point next to the driver's side,
   * falling back to passenger side, rear, or roof if blocked by walls/curbs.
   */
  private findSafeExitPosition(vehicle: VehicleController): THREE.Vector3 {
    const carPos = vehicle.getPosition(new THREE.Vector3());
    const carQuat = vehicle.getQuaternion(new THREE.Quaternion());
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const halfL = vehicle.config.chassisDimensions[2] * 0.5;

    this.tempRight.set(1, 0, 0).applyQuaternion(carQuat).normalize();
    this.tempForward.set(0, 0, 1).applyQuaternion(carQuat).normalize();

    const candidates: Array<{ dir: THREE.Vector3; dist: number }> = [
      // Driver side (left = +X in +Z forward right-handed space)
      { dir: this.tempRight.clone(), dist: halfW + 1.15 },
      // Passenger side
      { dir: this.tempRight.clone().negate(), dist: halfW + 1.15 },
      // Behind car
      { dir: this.tempForward.clone().negate(), dist: halfL + 1.35 },
      // In front of car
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

    // Fallback safely above vehicle if boxed in on all 4 sides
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
    for (const v of this.vehicles) {
      this.scene.remove(v.visuals.root);
      v.dispose();
    }
    this.vehicles.length = 0;
  }
}
