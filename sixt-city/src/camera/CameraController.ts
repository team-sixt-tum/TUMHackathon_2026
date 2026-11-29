import * as THREE from 'three';
import { InputManager } from '../engine/InputManager';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { CameraPerspective, ControlMode } from '../types/game';
import { VehicleController } from '../vehicles/VehicleController';

export type WardrobeFocus = 'full' | 'head' | 'torso' | 'feet';

/** Fitting-room framing per focus: height above the character's centre, distance, pitch */
const WARDROBE_VIEWS: Record<WardrobeFocus, { height: number; distance: number; pitch: number }> = {
  full: { height: 0.06, distance: 3.9, pitch: 0.06 },
  head: { height: 0.74, distance: 1.45, pitch: 0.04 },
  torso: { height: 0.42, distance: 2.1, pitch: 0.05 },
  feet: { height: -0.62, distance: 1.7, pitch: 0.22 },
};

/**
 * Unified cinematic camera system:
 * - Third-person character orbit camera
 * - Smooth third-person vehicle chase camera with auto-centering + free mouse look
 * - True first-person driver's seat cockpit camera inside the real GLB cabin
 * - C toggles Chase <-> Cockpit
 * - Speed-dependent FOV & Rapier raycast camera collision avoidance
 */
export class CameraController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly physics: PhysicsWorld;

  private yaw = Math.PI;
  private pitch = 0.24;
  private vehicleOrbitOffset = 0;
  private vehiclePitch = 0.22;
  private cockpitLookYaw = 0;
  private cockpitLookPitch = -0.07;
  private timeSinceMouseMove = 5;
  /** over-the-shoulder aim (sticker laser): 0 = normal chase, 1 = shoulder */
  private aimTarget = 0;
  private aimBlend = 0;
  /** fitting room (merch store): camera in front of the character, mouse drag turns around him */
  private wardrobe = false;
  private wardrobeFocus: WardrobeFocus = 'full';
  private wardrobeSideShift = 0;
  private yawBeforeWardrobe = 0;
  private perspective: CameraPerspective = 'chase';

  private readonly currentPos = new THREE.Vector3(10, 4.5, -50);
  private readonly currentLookAt = new THREE.Vector3(10, 1.5, -36);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly tempVec = new THREE.Vector3();
  private readonly tempFwd = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempUp = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();

  private currentFov = 60;
  private transitionBlend = 1.0;

  // Smooth pose blend when switching camera mode / perspective
  private readonly blendFromPos = new THREE.Vector3();
  private readonly blendFromQuat = new THREE.Quaternion();
  private readonly blendTargetQuat = new THREE.Quaternion();
  private blendFromFov = 60;
  private blendT = 1;
  private blendDuration = 0.5;

  // Collision camera shake (0..1, decays exponentially)
  private shake = 0;

  constructor(camera: THREE.PerspectiveCamera, physics: PhysicsWorld) {
    this.camera = camera;
    this.physics = physics;
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }

  public togglePerspective(): CameraPerspective {
    if (this.perspective === 'chase') {
      this.perspective = 'cockpit';
      this.cockpitLookYaw = 0;
      this.cockpitLookPitch = -0.07;
    } else {
      this.perspective = 'chase';
    }
    this.transitionBlend = 0.2;
    this.startBlend(0.45);
    this.syncNearPlane('vehicle');
    return this.perspective;
  }

  /** Kick the camera after a collision; strength is the velocity change in m/s */
  public addShake(impactStrength: number): void {
    this.shake = Math.min(1, Math.max(this.shake, impactStrength / 14));
  }

  private startBlend(duration: number): void {
    this.blendFromPos.copy(this.camera.position);
    this.blendFromQuat.copy(this.camera.quaternion);
    this.blendFromFov = this.camera.fov;
    this.blendT = 0;
    this.blendDuration = duration;
  }

  /** Jump straight behind the character (map start), no blend */
  public snapBehindCharacter(characterPos: THREE.Vector3, facingYaw: number): void {
    this.yaw = facingYaw + Math.PI;
    this.pitch = 0.24;
    const distance = 4.6;
    const pivotY = characterPos.y + 0.72;
    this.currentLookAt.set(characterPos.x, pivotY, characterPos.z);
    this.currentPos.set(
      characterPos.x + Math.sin(this.yaw) * Math.cos(this.pitch) * distance,
      pivotY + Math.sin(this.pitch) * distance,
      characterPos.z + Math.cos(this.yaw) * Math.cos(this.pitch) * distance
    );
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
    this.blendT = 1;
  }

  public getPerspective(): CameraPerspective {
    return this.perspective;
  }

  public onModeChanged(newMode: ControlMode, vehicle?: VehicleController | null): void {
    this.transitionBlend = 0.15;
    this.startBlend(newMode === 'vehicle' ? 0.9 : 0.7);
    if (newMode === 'vehicle' && vehicle) {
      this.perspective = 'cockpit';
      this.vehicleOrbitOffset = 0;
      this.vehiclePitch = 0.20;
      this.cockpitLookYaw = 0;
      this.cockpitLookPitch = -0.07;
      this.timeSinceMouseMove = 5;
    } else if (newMode === 'character') {
      this.pitch = 0.24;
    }
    this.syncNearPlane(newMode);
  }

  private syncNearPlane(mode: ControlMode): void {
    // Tight near clip inside the real GLB cabin so the steering wheel & dashboard never clip
    const targetNear = mode === 'vehicle' && this.perspective === 'cockpit' ? 0.04 : 0.25;
    if (Math.abs(this.camera.near - targetNear) > 0.001) {
      this.camera.near = targetNear;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Over-the-shoulder view while aiming the sticker laser, so the character never covers the crosshair */
  public setAimMode(on: boolean): void {
    this.aimTarget = on ? 1 : 0;
  }

  /**
   * Fitting-room view: looks at the character from the front. `sideShift` moves him off-centre
   * (fraction of the camera distance) to leave room for the wardrobe panel.
   */
  public setWardrobeMode(on: boolean, facingYaw = 0, sideShift = 0): void {
    if (on === this.wardrobe) return;
    this.wardrobe = on;
    if (on) {
      this.yawBeforeWardrobe = this.yaw;
      this.yaw = facingYaw + 0.32;
      this.wardrobeSideShift = sideShift;
      this.wardrobeFocus = 'full';
    } else {
      this.yaw = this.yawBeforeWardrobe;
      this.pitch = 0.24;
    }
    this.transitionBlend = 0.15;
    this.startBlend(0.7);
  }

  public setWardrobeFocus(focus: WardrobeFocus): void {
    this.wardrobeFocus = focus;
  }

  public getYaw(): number {
    return this.yaw;
  }

  public update(
    dt: number,
    mode: ControlMode,
    input: InputManager,
    characterPos: THREE.Vector3,
    activeVehicle: VehicleController | null
  ): void {
    const mouse = input.consumeMouseDelta();
    const mouseSensitivity = 0.0028;

    if (Math.abs(mouse.x) > 0.01 || Math.abs(mouse.y) > 0.01) {
      this.timeSinceMouseMove = 0;
    } else {
      this.timeSinceMouseMove += dt;
    }

    this.transitionBlend = Math.min(1, this.transitionBlend + dt * 2.8);

    if (mode === 'vehicle' && activeVehicle) {
      this.updateVehicleCamera(dt, mouse, mouseSensitivity, activeVehicle);
    } else {
      this.updateCharacterCamera(dt, mouse, mouseSensitivity, characterPos);
    }

    let fov = this.currentFov;
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);

    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDuration);
      const k = this.blendT * this.blendT * (3 - 2 * this.blendT);
      this.blendTargetQuat.copy(this.camera.quaternion);
      this.camera.position.lerpVectors(this.blendFromPos, this.currentPos, k);
      this.camera.quaternion.slerpQuaternions(this.blendFromQuat, this.blendTargetQuat, k);
      fov = this.blendFromFov + (this.currentFov - this.blendFromFov) * k;
    }

    if (this.shake > 0.01) {
      const amp = mode === 'vehicle' && this.perspective !== 'chase' ? 0.06 : 0.25;
      this.camera.position.x += (Math.random() - 0.5) * this.shake * amp;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * amp * 0.8;
      this.shake *= Math.exp(-7 * dt);
    }

    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateCharacterCamera(
    dt: number,
    mouse: { x: number; y: number },
    sens: number,
    characterPos: THREE.Vector3
  ): void {
    if (this.wardrobe) {
      this.updateWardrobeCamera(dt, mouse, sens, characterPos);
      return;
    }
    this.yaw -= mouse.x * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + mouse.y * sens, -0.35, 1.15);

    this.aimBlend += (this.aimTarget - this.aimBlend) * Math.min(1, 9 * dt);
    const aim = this.aimBlend;
    const distance = THREE.MathUtils.lerp(4.6, 2.5, aim);
    const pivotY = characterPos.y + 0.72 + 0.12 * aim;
    // camera right is (cos(yaw), -sin(yaw)): aiming shifts the view over the right shoulder
    const shoulder = 0.62 * aim;
    const rx = Math.cos(this.yaw) * shoulder;
    const rz = -Math.sin(this.yaw) * shoulder;
    this.desiredLookAt.set(characterPos.x + rx, pivotY, characterPos.z + rz);

    const horizDist = Math.cos(this.pitch) * distance;
    const vertDist = Math.sin(this.pitch) * distance;
    this.desiredPos.set(
      characterPos.x + rx + Math.sin(this.yaw) * horizDist,
      pivotY + vertDist,
      characterPos.z + rz + Math.cos(this.yaw) * horizDist
    );

    this.applyWorldCollisionAvoidance(this.desiredLookAt, this.desiredPos);

    const posLerp = Math.min(1, (8 + 8 * this.transitionBlend) * dt);
    const lookLerp = Math.min(1, 14 * dt);
    this.currentPos.lerp(this.desiredPos, posLerp);
    this.currentLookAt.lerp(this.desiredLookAt, lookLerp);

    this.currentFov = THREE.MathUtils.lerp(this.currentFov, 60 - 8 * aim, Math.min(1, 6 * dt));
  }

  private updateWardrobeCamera(
    dt: number,
    mouse: { x: number; y: number },
    sens: number,
    characterPos: THREE.Vector3
  ): void {
    // the pointer is free here: only a drag reaches us, and it walks the camera round the character
    this.yaw -= mouse.x * sens * 1.6;
    const view = WARDROBE_VIEWS[this.wardrobeFocus];
    this.pitch += (view.pitch - this.pitch) * Math.min(1, 6 * dt);

    const shift = view.distance * this.wardrobeSideShift;
    const rx = Math.cos(this.yaw) * shift;
    const rz = -Math.sin(this.yaw) * shift;
    const pivotY = characterPos.y + view.height;
    this.desiredLookAt.set(characterPos.x + rx, pivotY, characterPos.z + rz);
    const horizDist = Math.cos(this.pitch) * view.distance;
    this.desiredPos.set(
      characterPos.x + rx + Math.sin(this.yaw) * horizDist,
      pivotY + Math.sin(this.pitch) * view.distance,
      characterPos.z + rz + Math.cos(this.yaw) * horizDist
    );
    this.applyWorldCollisionAvoidance(this.desiredLookAt, this.desiredPos);
    // something stands where the camera wants to be (lamp post, parked car): walk round the
    // character until the view is clear instead of ending up inside his head
    if (this.desiredPos.distanceTo(this.desiredLookAt) < view.distance * 0.6) this.yaw += 1.4 * dt;

    const lerp = Math.min(1, 7 * dt);
    this.currentPos.lerp(this.desiredPos, lerp);
    this.currentLookAt.lerp(this.desiredLookAt, lerp);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, 40, Math.min(1, 6 * dt));
  }

  private updateVehicleCamera(
    dt: number,
    mouse: { x: number; y: number },
    sens: number,
    vehicle: VehicleController
  ): void {
    const carPos = vehicle.getPosition(this.tempVec);
    const carQuat = vehicle.getQuaternion(this.tempQuat);
    const forward = vehicle.getForwardDirection(this.tempFwd);
    const telemetry = vehicle.getTelemetry();
    const speedRatio = Math.min(1, telemetry.speedKmh / 145);

    if (this.perspective === 'cockpit') {
      // True driver's seat inside the real GLB interior looking right over the real steering wheel!
      this.cockpitLookYaw = THREE.MathUtils.clamp(
        this.cockpitLookYaw - mouse.x * sens * 0.9,
        -1.35,
        1.35
      );
      this.cockpitLookPitch = THREE.MathUtils.clamp(
        this.cockpitLookPitch - mouse.y * sens * 0.75,
        -0.42,
        0.35
      );

      // Gently recenter driver head-look straight ahead while driving
      if (this.timeSinceMouseMove > 1.35 && telemetry.speedKmh > 6) {
        const recenter = Math.min(1, 3.0 * dt);
        this.cockpitLookYaw = THREE.MathUtils.lerp(this.cockpitLookYaw, 0, recenter);
        this.cockpitLookPitch = THREE.MathUtils.lerp(this.cockpitLookPitch, -0.07, recenter);
      }

      vehicle.getCockpitEyeWorldPosition(this.desiredPos);

      this.tempUp.set(0, 1, 0).applyQuaternion(carQuat).normalize();
      this.tempRight.set(1, 0, 0).applyQuaternion(carQuat).normalize();

      // Driver's head leans with the g-forces (into corners, back on throttle, forward on brakes)
      const g = vehicle.getSmoothedAcceleration();
      this.desiredPos
        .addScaledVector(this.tempRight, -THREE.MathUtils.clamp(g.lat / 9.81, -1, 1) * 0.035)
        .addScaledVector(forward, -THREE.MathUtils.clamp(g.long / 9.81, -1, 1) * 0.04);

      const cosP = Math.cos(this.cockpitLookPitch);
      const localLookX = Math.sin(this.cockpitLookYaw) * cosP;
      const localLookY = Math.sin(this.cockpitLookPitch);
      const localLookZ = Math.cos(this.cockpitLookYaw) * cosP;

      this.desiredLookAt
        .copy(this.desiredPos)
        .addScaledVector(this.tempRight, localLookX * 14)
        .addScaledVector(this.tempUp, localLookY * 14)
        .addScaledVector(forward, localLookZ * 14);

      this.currentPos.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);

      // Wide natural cockpit FOV so the real steering wheel, dashboard & road are all comfortably visible
      const targetFov = THREE.MathUtils.lerp(72, 82, speedRatio);
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, 6 * dt));
      this.yaw = Math.atan2(-forward.x, -forward.z);
      return;
    }

    // Third-person cinematic chase camera
    this.vehicleOrbitOffset -= mouse.x * sens;
    this.vehiclePitch = THREE.MathUtils.clamp(this.vehiclePitch + mouse.y * sens, 0.06, 0.82);

    if (this.timeSinceMouseMove > 1.35 && telemetry.speedKmh > 4) {
      const recenterRate = Math.min(1, (2.2 + speedRatio * 2.5) * dt);
      this.vehicleOrbitOffset = THREE.MathUtils.lerp(this.vehicleOrbitOffset, 0, recenterRate);
      this.vehiclePitch = THREE.MathUtils.lerp(this.vehiclePitch, 0.21, recenterRate);
    }

    const behindYaw = Math.atan2(-forward.x, -forward.z);
    const targetYaw = behindYaw + this.vehicleOrbitOffset;
    let dyaw = targetYaw - this.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this.yaw += dyaw * Math.min(1, (5.5 + speedRatio * 3.0) * dt);

    const baseDist = vehicle.config.chassisDimensions[2] * 1.48 + 0.9;
    const distance = baseDist + speedRatio * 1.35;
    const lookHeight = vehicle.config.chassisDimensions[1] * 0.55 + 0.72;

    this.desiredLookAt.set(
      carPos.x + forward.x * 1.6,
      carPos.y + lookHeight,
      carPos.z + forward.z * 1.6
    );

    const horizDist = Math.cos(this.vehiclePitch) * distance;
    const vertDist = Math.sin(this.vehiclePitch) * distance + 0.65;
    this.desiredPos.set(
      carPos.x + Math.sin(this.yaw) * horizDist,
      carPos.y + lookHeight + vertDist,
      carPos.z + Math.cos(this.yaw) * horizDist
    );

    this.applyWorldCollisionAvoidance(this.desiredLookAt, this.desiredPos);

    const followRate = Math.min(1, (7.5 + 6 * this.transitionBlend) * dt);
    this.currentPos.lerp(this.desiredPos, followRate);
    this.currentLookAt.lerp(this.desiredLookAt, Math.min(1, 14 * dt));

    const targetFov = THREE.MathUtils.lerp(60, 75, speedRatio);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, 5 * dt));
  }

  private applyWorldCollisionAvoidance(pivot: THREE.Vector3, targetPos: THREE.Vector3): void {
    this.rayDir.subVectors(targetPos, pivot);
    const dist = this.rayDir.length();
    if (dist < 0.2) return;
    this.rayDir.divideScalar(dist);

    const hit = this.physics.raycastWorld(pivot, this.rayDir, dist);
    if (hit) {
      const safeDist = Math.max(0.85, hit.distance - 0.42);
      targetPos.copy(pivot).addScaledVector(this.rayDir, safeDist);
    }

    if (targetPos.y < 0.65) {
      targetPos.y = 0.65;
    }
  }
}
