import { getEngineSoundProfile, type EngineSoundProfile } from '../audio/engineSoundProfiles';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { InputManager } from '../engine/InputManager';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';
import { VehicleConfig } from '../types/game';
import { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import { createDashboardNaviDisplay } from './DashboardNavi';
import { CabinInstruments } from './CabinInstruments';
import { VehicleDamage } from './VehicleDamage';
import { VehicleUpgradeVisuals } from './VehicleUpgradeVisuals';

export interface VehicleTelemetry {
  speedKmh: number;
  forwardSpeedMs: number;
  gearLabel: string;
  rpm: number;
  /** 0..1 of the redline (electric: share of top speed) */
  rpmRatio: number;
  isDrifting: boolean;
  isHandbraking: boolean;
}

/** Simulated automatic gearboxes (drives HUD + engine sound; Rapier handles the actual forces) */
const GEAR_RATIO_SETS: Record<5 | 6 | 7 | 8, readonly number[]> = {
  5: [3.45, 2.05, 1.38, 1.02, 0.79],
  6: [3.6, 2.25, 1.55, 1.18, 0.95, 0.78],
  7: [3.85, 2.48, 1.78, 1.34, 1.06, 0.88, 0.74],
  8: [4.1, 2.75, 1.98, 1.5, 1.2, 0.99, 0.84, 0.72],
};
const IDLE_RPM = 850;
const DEFAULT_REDLINE_RPM = 6800;
const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * Physics-driven arcade vehicle controller powered by Rapier's DynamicRayCastVehicleController.
 * Supports smooth acceleration, progressive braking, reverse, speed-sensitive steering,
 * suspension, handbrake drifting, anti-roll stabilization, wheel animations, and safe reset.
 */
export class VehicleController {
  public readonly config: VehicleConfig;
  /** temporary top speed (km/h), e.g. while Cara is on the phone; null = no cap */
  public speedCapKmh: number | null = null;
  public readonly visuals: BuiltVehicleVisuals;
  public readonly damage: VehicleDamage;
  public readonly upgrades: VehicleUpgradeVisuals;
  /** live mirrors + instrument cluster (only shown on the driven car) */
  public readonly cabin: CabinInstruments;
  /** built-in center-console dashboard navigation display */
  public readonly dashNavi: THREE.Group;
  public readonly chassisBody: RAPIER.RigidBody;
  public readonly chassisCollider: RAPIER.Collider;
  public readonly vehicleController: RAPIER.DynamicRayCastVehicleController;

  private readonly physics: PhysicsWorld;
  private physicsDetached = false;
  private isDriven = false;
  private settleStepsRemaining = 55;
  private currentSteer = 0;
  private visualSteeringWheelAngle = 0;
  private driverDoorAngle = 0;
  private passengerDoorAngle = 0;
  private doorAnim: {
    startAngle: number;
    targetAngle: number;
    duration: number;
    elapsed: number;
    ease: 'open' | 'close';
    onComplete?: () => void;
  } | null = null;
  private currentThrottle = 0;
  private isBrakingVisual = false;
  private isReversingVisual = false;
  private isDrifting = false;
  private isHandbraking = false;
  private speedKmh = 0;
  private forwardSpeedMs = 0;

  // Drivetrain / feedback telemetry
  public readonly isElectric: boolean;
  public readonly cylinders: number;
  /** This car's own engine voice for GameAudio */
  public readonly sound: EngineSoundProfile;
  public readonly redlineRpm: number;
  private readonly gearRatios: readonly number[];
  private readonly finalDrive: number;
  private gear = 0;
  private shiftTimer = 0;
  private rpm = 0;
  private wheelSpin = 0;
  private tireSlip = 0;
  private impact = 0;
  private readonly impactDeltaWorld = new THREE.Vector3();
  private suppressImpact = false;
  private spawnImmunitySteps = 70;
  private sputterTimer = 0;
  private readonly preStepVel = new THREE.Vector3();
  private readonly smoothedAccel = { long: 0, lat: 0 };

  // Render interpolation buffers
  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();
  private readonly interpPos = new THREE.Vector3();
  private readonly interpQuat = new THREE.Quaternion();

  // Reusable math scratch vectors (zero per-frame heap allocations)
  private readonly tempForward = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempUp = new THREE.Vector3();
  private readonly tempVel = new THREE.Vector3();
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly resetRayOrigin = new THREE.Vector3();

  private readonly wheelRayFilterGroups = makeCollisionGroups(
    COLLISION_GROUP_VEHICLE,
    COLLISION_GROUP_WORLD | COLLISION_GROUP_PROP
  );

  constructor(config: VehicleConfig, visuals: BuiltVehicleVisuals, physics: PhysicsWorld) {
    this.config = config;
    this.visuals = visuals;
    this.damage = new VehicleDamage(config, visuals);
    this.upgrades = new VehicleUpgradeVisuals(config, visuals);
    // not in interiorParts: the LOD would switch it on for parked cars; it is shown only when driven
    this.cabin = new CabinInstruments(config, visuals);
    // Built-in in-car dashboard navigation screen snapped flush onto each model's center screen
    this.dashNavi = createDashboardNaviDisplay(config, visuals);
    visuals.chassisMesh.add(this.dashNavi);
    visuals.interiorParts?.push(this.dashNavi);
    this.physics = physics;

    this.isElectric = /electric/i.test(config.specs.fuel);
    const hp = config.specs.horsepower;
    this.sound = getEngineSoundProfile(config.id, hp);
    this.cylinders = this.sound.preset.layout.cylinders;
    this.redlineRpm = config.physics.redlineRpm ?? DEFAULT_REDLINE_RPM;
    this.gearRatios = GEAR_RATIO_SETS[config.physics.gearCount ?? 6];
    // Pick the final drive so top gear sits just below the redline at top speed
    const topWheelRpm = (config.physics.maxSpeedKmh / 3.6 / config.physics.wheelRadius) * 9.549;
    this.finalDrive = (this.redlineRpm * 0.95) / (topWheelRpm * this.gearRatios[this.gearRatios.length - 1]);

    const [sx, sy, sz] = config.spawnPosition;
    const halfYaw = config.spawnYaw * 0.5;
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(sx, sy, sz)
      .setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) })
      .setLinearDamping(0.08)
      .setAngularDamping(0.55)
      .setCcdEnabled(true);

    this.chassisBody = physics.world.createRigidBody(rbDesc);

    const [cw, ch, cl] = config.chassisDimensions;
    // Lower center of mass slightly for rock-solid arcade cornering stability
    const colliderDesc = RAPIER.ColliderDesc.cuboid(cw * 0.5, ch * 0.5, cl * 0.5)
      .setMass(config.physics.mass)
      .setFriction(0.45)
      .setRestitution(0.08)
      .setTranslation(0, config.physics.centerOfMassYOffset, 0)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_VEHICLE,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
        )
      )
      // Exclude player from solver forces so the character can collide with cars without moving them
      .setSolverGroups(
        makeCollisionGroups(
          COLLISION_GROUP_VEHICLE,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PROP
        )
      );
    this.chassisCollider = physics.world.createCollider(colliderDesc, this.chassisBody);
    this.addCabinCollider(physics);

    // Create Rapier raycast vehicle controller (+Y up, +Z forward)
    this.vehicleController = physics.world.createVehicleController(this.chassisBody);
    this.vehicleController.indexUpAxis = 1;
    this.vehicleController.setIndexForwardAxis = 2;

    const p = config.physics;
    const wheelDirection = { x: 0, y: -1, z: 0 };
    const wheelAxle = { x: -1, y: 0, z: 0 };

    for (let i = 0; i < 4; i++) {
      const wp = config.wheelPositions[i];
      this.vehicleController.addWheel(
        { x: wp[0], y: wp[1], z: wp[2] },
        wheelDirection,
        wheelAxle,
        p.suspensionRestLength,
        p.wheelRadius
      );
      this.vehicleController.setWheelSuspensionStiffness(i, p.suspensionStiffness);
      this.vehicleController.setWheelSuspensionCompression(i, p.suspensionCompression);
      this.vehicleController.setWheelSuspensionRelaxation(i, p.suspensionDamping);
      this.vehicleController.setWheelMaxSuspensionTravel(i, p.maxSuspensionTravel);
      this.vehicleController.setWheelMaxSuspensionForce(i, p.mass * 24);
      this.vehicleController.setWheelFrictionSlip(i, p.frictionSlip);
      const sideStiff = 1.25 * (p.lateralGripBias ?? 1.0) * (i >= 2 ? (p.rearGripRatio ?? 1.0) : 1.0);
      this.vehicleController.setWheelSideFrictionStiffness(i, sideStiff);
    }

    // Initialize visual transform
    this.syncFromBodyImmediate();
  }

  public setDriven(driven: boolean): void {
    this.isDriven = driven;
    this.impact = 0;
    if (driven) {
      this.setDriverDoorAngle(0);
      this.setPassengerDoorAngle(0);
      this.chassisBody.wakeUp();
      this.rpm = this.isElectric || this.damage.isWrecked() ? 0 : IDLE_RPM;
      this.gear = 0;
    } else {
      this.rpm = 0;
      this.wheelSpin = 0;
      this.tireSlip = 0;
      this.currentThrottle = 0;
      this.isHandbraking = false;
      this.isDrifting = false;
      this.isBrakingVisual = false;
      this.isReversingVisual = false;
    }
  }

  /**
   * Swings the front-left driver's door immediately to `angleRad` (0 = closed, ~1.08 rad ≈ 62° wide open),
   * cancelling any independent open/close animation.
   * Hinge is at the front A-pillar (+Z edge), so negative rotation.y opens outward (+X).
   */
  public setDriverDoorAngle(angleRad: number): void {
    this.doorAnim = null;
    this.driverDoorAngle = THREE.MathUtils.clamp(angleRad, 0, 1.35);
    if (this.visuals.driverDoorPivot) {
      this.visuals.driverDoorPivot.rotation.y = -this.driverDoorAngle;
    }
  }

  public getDriverDoorAngle(): number {
    return this.driverDoorAngle;
  }

  /**
   * Swings the front passenger door (-X side, mirrored hinge: positive rotation.y opens outward).
   * Used when the player gets in from the passenger side and slides across to the driver's seat.
   */
  public setPassengerDoorAngle(angleRad: number): void {
    this.passengerDoorAngle = THREE.MathUtils.clamp(angleRad, 0, 1.35);
    if (this.visuals.passengerDoorPivot) {
      this.visuals.passengerDoorPivot.rotation.y = this.passengerDoorAngle;
    }
  }

  public getPassengerDoorBounds(): { minZ: number; maxZ: number } | null {
    const b = this.visuals.passengerDoorPivot?.userData?.doorBounds;
    return b ? (b as { minZ: number; maxZ: number }) : null;
  }

  /**
   * Smoothly animates the 3D driver's door from its current angle to `targetAngleRad` over `durationSec`
   * (used when doors finish swinging shut after exiting a car, or when opening/closing independently).
   */
  public animateDriverDoor(
    targetAngleRad: number,
    durationSec: number,
    ease: 'open' | 'close',
    onComplete?: () => void
  ): void {
    const target = THREE.MathUtils.clamp(targetAngleRad, 0, 1.35);
    if (durationSec <= 0.005) {
      this.setDriverDoorAngle(target);
      onComplete?.();
      return;
    }
    this.doorAnim = {
      startAngle: this.driverDoorAngle,
      targetAngle: target,
      duration: durationSec,
      elapsed: 0,
      ease,
      onComplete,
    };
  }

  /** Steps any active independent driver-door open/close swing animation */
  public stepDoorAnimation(dt: number): void {
    const anim = this.doorAnim;
    if (!anim) return;
    anim.elapsed += Math.min(0.05, Math.max(0, dt));
    const u = THREE.MathUtils.clamp(anim.elapsed / anim.duration, 0, 1);
    const eased =
      anim.ease === 'open'
        ? 1 - (1 - u) * (1 - u) * (1 - u)
        : u * u * u;
    this.driverDoorAngle = THREE.MathUtils.lerp(anim.startAngle, anim.targetAngle, eased);
    if (this.visuals.driverDoorPivot) {
      this.visuals.driverDoorPivot.rotation.y = -this.driverDoorAngle;
    }
    if (u >= 1) {
      this.doorAnim = null;
      anim.onComplete?.();
    }
  }

  public isDriverDoorOpen(): boolean {
    return this.driverDoorAngle > 0.005 || this.passengerDoorAngle > 0.005 || this.doorAnim !== null;
  }

  public getDriverDoorBounds(): {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
    hingeX: number;
    hingeY: number;
    hingeZ: number;
  } | null {
    const b = this.visuals.driverDoorPivot?.userData?.doorBounds;
    return b ? (b as {
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      minZ: number;
      maxZ: number;
      hingeX: number;
      hingeY: number;
      hingeZ: number;
    }) : null;
  }

  public getIsDriven(): boolean {
    return this.isDriven;
  }

  public getSteerNormalized(): number {
    const maxSteer = Math.max(0.05, this.config.physics.maxSteerAngle);
    return THREE.MathUtils.clamp(this.currentSteer / maxSteer, -1, 1);
  }

  public getCockpitEyeWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const [ex, ey, ez] = this.config.cockpitEyeOffset;
    return out.set(ex, ey, ez).applyQuaternion(this.interpQuat).add(this.interpPos);
  }

  public capturePreStep(): void {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
  }

  public stepPhysics(dt: number, input: InputManager | null): void {
    const p = this.config.physics;
    const bodyRot = this.chassisBody.rotation();
    this.tempQuatFromRapier(bodyRot, this.currQuat);

    this.tempForward.set(0, 0, 1).applyQuaternion(this.currQuat);
    this.tempRight.set(1, 0, 0).applyQuaternion(this.currQuat);
    this.tempUp.set(0, 1, 0).applyQuaternion(this.currQuat);

    const linvel = this.chassisBody.linvel();
    this.tempVel.set(linvel.x, linvel.y, linvel.z);
    this.preStepVel.copy(this.tempVel);

    this.forwardSpeedMs = this.tempVel.dot(this.tempForward);
    const lateralSpeedMs = this.tempVel.dot(this.tempRight);
    const totalSpeedMs = Math.hypot(linvel.x, linvel.z);
    this.speedKmh = totalSpeedMs * 3.6;

    // Fast-path for completely settled parked vehicles: skip redundant wheel raycasts while asleep
    if (!this.isDriven && this.settleStepsRemaining <= 0) {
      const speed3d = Math.hypot(linvel.x, linvel.y, linvel.z);
      if (speed3d < 0.06 && this.chassisBody.isSleeping()) {
        return;
      }
      if (speed3d > 0.12) {
        this.settleStepsRemaining = 40;
      }
    } else if (this.settleStepsRemaining > 0) {
      this.settleStepsRemaining--;
    }

    let engineForce = 0;
    let frontBrake = 0;
    let rearBrake = 0;
    let handbrake = false;

    if (this.isDriven && input) {
      const wrecked = this.damage.isWrecked();
      // Keep the active vehicle awake while driven: Rapier's DynamicRayCastVehicleController
      // wakes a sleeping chassis on positive (forward) engine force, but not on negative (reverse) force.
      if (!wrecked) {
        this.chassisBody.wakeUp();
      }
      const accelInput = !wrecked && input.isAnyDown(['KeyW', 'ArrowUp']) ? 1 : 0;
      const brakeInput = !wrecked && input.isAnyDown(['KeyS', 'ArrowDown']) ? 1 : 0;
      const steerLeft = !wrecked && input.isAnyDown(['KeyA', 'ArrowLeft']) ? 1 : 0;
      const steerRight = !wrecked && input.isAnyDown(['KeyD', 'ArrowRight']) ? 1 : 0;
      handbrake = wrecked || input.isDown('Space');

      // Speed-sensitive steering: tighter at city corners, calm at high speed, fast crisp self-centering
      const speedNorm = Math.min(1, this.speedKmh / 125);
      const dynamicMaxSteer = THREE.MathUtils.lerp(
        p.maxSteerAngle,
        p.highSpeedSteerAngle,
        Math.pow(speedNorm, 1.65)
      );
      const analogSteer = !wrecked ? input.getAnalogSteer() : null;
      const rawSteer = analogSteer !== null ? analogSteer : steerLeft - steerRight; // +left, -right
      const pullBias = totalSpeedMs > 3 ? this.damage.getSteeringPullBias() : 0;
      const targetSteer = rawSteer * dynamicMaxSteer + pullBias;
      const steerRate = rawSteer === 0 ? p.steerSpeed * 1.9 : p.steerSpeed;
      this.currentSteer = THREE.MathUtils.lerp(
        this.currentSteer,
        targetSteer,
        Math.min(1, steerRate * dt)
      );

      // Smooth throttle & intelligent brake/reverse transition
      const capMs = this.speedCapKmh !== null ? this.speedCapKmh / 3.6 : Infinity;
      const maxSpeedMs = Math.min(p.maxSpeedKmh / 3.6, capMs);
      const maxReverseMs = 11.5;

      this.isBrakingVisual = false;
      this.isReversingVisual = false;

      // Engine health & critical misfire sputtering
      const healthMult = this.damage.getEngineHealthMultiplier();
      let sputterMult = 1;
      if (!wrecked && this.damage.getConditionPercent() < 28) {
        this.sputterTimer += dt * 11;
        if (Math.sin(this.sputterTimer * 2.3) * Math.cos(this.sputterTimer * 0.9) > 0.45) {
          sputterMult = 0.25;
        }
      }

      if (wrecked) {
        this.currentThrottle = 0;
        engineForce = 0;
        frontBrake = 90;
        rearBrake = 110;
      } else if (accelInput > 0) {
        if (this.forwardSpeedMs < -1.0) {
          // Braking out of reverse
          frontBrake = p.maxBrakeForce;
          rearBrake = p.maxBrakeForce;
          this.isBrakingVisual = true;
        } else {
          const throttleResp = p.throttleResponse ?? 6.5;
          const powerExp = p.powerCurveExp ?? 2.2;
          this.currentThrottle = THREE.MathUtils.lerp(this.currentThrottle, 1, Math.min(1, throttleResp * dt));
          // Taper force toward top speed using each engine's power-band exponent
          const speedRatio = Math.max(0, this.forwardSpeedMs) / maxSpeedMs;
          const topSpeedFactor =
            this.forwardSpeedMs < maxSpeedMs
              ? Math.max(0.08, 1 - Math.pow(speedRatio, powerExp))
              : 0;
          engineForce = this.currentThrottle * p.engineForce * topSpeedFactor * healthMult * sputterMult;
        }
      } else if (brakeInput > 0) {
        this.currentThrottle = 0;
        if (this.forwardSpeedMs > 1.2) {
          // Progressive service braking
          frontBrake = p.maxBrakeForce;
          rearBrake = p.maxBrakeForce * 0.85;
          this.isBrakingVisual = true;
        } else if (this.forwardSpeedMs > -maxReverseMs) {
          // Smooth reverse
          engineForce = -p.reverseForce * healthMult;
          this.isReversingVisual = true;
        }
      } else {
        this.currentThrottle = THREE.MathUtils.lerp(this.currentThrottle, 0, Math.min(1, 8 * dt));
        // Subtle natural engine braking / rolling resistance so car coasts nicely and stops smoothly
        if (totalSpeedMs < 0.8) {
          frontBrake = 18;
          rearBrake = 18;
        } else {
          frontBrake = 4.5;
          rearBrake = 4.5;
        }
      }

      // Over the temporary cap (call came in at speed): no throttle, ease down to it
      if (this.forwardSpeedMs > capMs + 0.4) {
        engineForce = 0;
        this.currentThrottle = 0;
        const over = Math.min(1, (this.forwardSpeedMs - capMs) / 8);
        frontBrake = Math.max(frontBrake, 6 + 18 * over);
        rearBrake = Math.max(rearBrake, 5 + 15 * over);
      }

      // Handbrake & controlled Miami drift
      if (handbrake) {
        rearBrake = Math.max(rearBrake, p.handbrakeForce);
        frontBrake = Math.max(frontBrake, 12);
        this.isBrakingVisual = true;
      }

      // Per-model drivetrain torque split (FWD / AWD / rear-biased xDrive / RWD sports)
      const frontRatio = THREE.MathUtils.clamp(p.frontDriveRatio ?? 0.35, 0, 1);
      const rearRatio = 1 - frontRatio;
      this.vehicleController.setWheelEngineForce(0, engineForce * frontRatio);
      this.vehicleController.setWheelEngineForce(1, engineForce * frontRatio);
      this.vehicleController.setWheelEngineForce(2, engineForce * rearRatio);
      this.vehicleController.setWheelEngineForce(3, engineForce * rearRatio);

      // Front steering
      this.vehicleController.setWheelSteering(0, this.currentSteer);
      this.vehicleController.setWheelSteering(1, this.currentSteer);

      // Brakes
      this.vehicleController.setWheelBrake(0, frontBrake);
      this.vehicleController.setWheelBrake(1, frontBrake);
      this.vehicleController.setWheelBrake(2, rearBrake);
      this.vehicleController.setWheelBrake(3, rearBrake);

      // Tire lateral grip — combine per-model rear balance with handbrake drift drop
      const rearBalance = p.rearGripRatio ?? 1.0;
      const rearGrip = handbrake ? p.driftFrictionSlip : p.frictionSlip * rearBalance;
      const frontGrip = handbrake ? p.frictionSlip * 0.92 : p.frictionSlip;
      this.vehicleController.setWheelFrictionSlip(0, frontGrip);
      this.vehicleController.setWheelFrictionSlip(1, frontGrip);
      this.vehicleController.setWheelFrictionSlip(2, rearGrip);
      this.vehicleController.setWheelFrictionSlip(3, rearGrip);

      this.isHandbraking = handbrake;
      this.isDrifting =
        this.speedKmh > 24 && (Math.abs(lateralSpeedMs) > 3.6 || (handbrake && Math.abs(this.currentSteer) > 0.1));

      // Launch wheelspin for powerful cars (RWD breaks traction slightly earlier than AWD)
      const powerToWeight = p.engineForce / p.mass;
      const spinThreshold = frontRatio <= 0.2 ? 4.0 : 4.55;
      const launch =
        accelInput > 0 && engineForce > 0
          ? this.currentThrottle *
            THREE.MathUtils.clamp(1 - totalSpeedMs / 7.5, 0, 1) *
            THREE.MathUtils.clamp((powerToWeight - spinThreshold) / 1.35, 0, 1)
          : 0;
      this.wheelSpin += (launch - this.wheelSpin) * Math.min(1, 8 * dt);

      let slip = totalSpeedMs > 2 ? THREE.MathUtils.clamp((Math.abs(lateralSpeedMs) - 1.8) / 4, 0, 1) : 0;
      if (handbrake && totalSpeedMs > 4) slip = Math.max(slip, 0.55);
      this.tireSlip = Math.max(slip, this.wheelSpin);

      // Cornering polish & realistic suspension body roll / brake nose-dive per vehicle
      const rollFactor = p.bodyRollFactor ?? 1.0;
      const steerNorm = this.getSteerNormalized();
      if (totalSpeedMs > 2.5) {
        // Soft-suspension SUVs/vans lean noticeably outward in corners; track cars stay flat
        const cornerIntensity = THREE.MathUtils.clamp(totalSpeedMs / 18, 0, 1.4) * steerNorm;
        const rollTorque = cornerIntensity * p.mass * 1.35 * rollFactor;
        const diveTorque = this.isBrakingVisual
          ? THREE.MathUtils.clamp(this.forwardSpeedMs / 20, 0, 1) * p.mass * 0.9 * rollFactor
          : -this.currentThrottle * THREE.MathUtils.clamp(1 - totalSpeedMs / 28, 0, 1) * p.mass * 0.55 * rollFactor;
        this.chassisBody.applyTorqueImpulse(
          {
            x: (this.tempForward.x * rollTorque + this.tempRight.x * diveTorque) * dt,
            y: 0,
            z: (this.tempForward.z * rollTorque + this.tempRight.z * diveTorque) * dt,
          },
          true
        );

        // Clean cornering turn-in & yaw damping at city intersections (only when not handbraking)
        if (!handbrake && Math.abs(lateralSpeedMs) > 0.4) {
          const angVelY = this.chassisBody.angvel().y;
          const gripHelp = (p.lateralGripBias ?? 1.0) * 0.32;
          // Dampen unwanted post-corner wobble when straightening out
          if (rawSteer === 0 && Math.abs(angVelY) > 0.08) {
            this.chassisBody.applyTorqueImpulse(
              { x: 0, y: -angVelY * p.mass * 0.45 * gripHelp * dt, z: 0 },
              true
            );
          }
        }
      }

      this.updateDrivetrain(dt, this.currentThrottle, this.isReversingVisual);
    } else {
      // Parked fleet car: engage parking brake firmly and keep wheels straight
      this.currentSteer = THREE.MathUtils.lerp(this.currentSteer, 0, Math.min(1, 5 * dt));
      for (let i = 0; i < 4; i++) {
        this.vehicleController.setWheelEngineForce(i, 0);
        this.vehicleController.setWheelBrake(i, 65);
        this.vehicleController.setWheelFrictionSlip(i, p.frictionSlip);
      }
      this.vehicleController.setWheelSteering(0, this.currentSteer);
      this.vehicleController.setWheelSteering(1, this.currentSteer);
    }

    // Step Rapier raycast vehicle physics
    this.vehicleController.updateVehicle(dt, undefined, this.wheelRayFilterGroups);

    // Anti-roll & upright stability assist (prevents flipping while preserving lively corner body roll)
    this.applyStabilityAssist(p.antiRollStrength);
  }

  private updateDrivetrain(dt: number, throttle: number, reversing: boolean): void {
    const p = this.config.physics;
    const wheelRpm = (Math.abs(this.forwardSpeedMs) / p.wheelRadius) * 9.549;

    if (this.isElectric) {
      // Single-speed motor: "rpm" just follows road speed
      this.rpm = wheelRpm * 9;
      return;
    }

    let ratio: number;
    if (reversing) {
      ratio = 3.3;
      this.gear = 0;
    } else {
      const upshiftRpm = this.redlineRpm * (0.44 + 0.49 * throttle);
      if (this.shiftTimer <= 0) {
        const rpmNow = wheelRpm * this.gearRatios[this.gear] * this.finalDrive;
        if (rpmNow > upshiftRpm && this.gear < this.gearRatios.length - 1) {
          this.gear++;
          this.shiftTimer = 0.16;
        } else if (
          this.gear > 0 &&
          wheelRpm * this.gearRatios[this.gear - 1] * this.finalDrive < upshiftRpm * 0.62
        ) {
          this.gear--;
          this.shiftTimer = 0.12;
        }
      }
      ratio = this.gearRatios[this.gear];
    }
    if (this.shiftTimer > 0) this.shiftTimer -= dt;

    let target = wheelRpm * ratio * this.finalDrive;
    // torque-converter style launch: revs rise before the car moves
    if (this.gear === 0 || reversing) target = Math.max(target, IDLE_RPM + throttle * 2600);
    target = Math.max(IDLE_RPM, target);
    if (this.shiftTimer > 0) target *= 0.86;
    target += this.wheelSpin * 1400;
    target = Math.min(target, this.redlineRpm * 1.02);
    this.rpm += (target - this.rpm) * Math.min(1, 10 * dt);
  }

  private applyStabilityAssist(strength: number): void {
    // Progressive anti-roll: allow natural cornering lean on soft-suspension cars,
    // then ramp up firmly past ~10 deg so no vehicle ever flips over.
    const upY = this.tempUp.y;
    const rollFactor = this.config.physics.bodyRollFactor ?? 1.0;
    const softAllow = THREE.MathUtils.clamp(rollFactor, 0.25, 2.4);
    if (upY < 0.996) {
      const tilt = 1 - upY;
      // Gentle uprighting for small tilts on soft cars; strong safety wall above ~12 deg (tilt > 0.022)
      const progressiveScale =
        tilt < 0.022
          ? THREE.MathUtils.clamp(1.1 / softAllow, 0.22, 1.35)
          : 1.0 + (tilt - 0.022) * 35;
      const effStrength = strength * progressiveScale;
      const tx = -this.tempUp.z * effStrength * (1.15 - upY);
      const tz = this.tempUp.x * effStrength * (1.15 - upY);
      const angVel = this.chassisBody.angvel();
      const damp = effStrength * (tilt < 0.022 ? 0.16 : 0.28);
      this.chassisBody.applyTorqueImpulse(
        {
          x: (tx - angVel.x * damp) * this.physics.fixedTimestep,
          y: 0,
          z: (tz - angVel.z * damp) * this.physics.fixedTimestep,
        },
        true
      );
    }

    // Subtle aerodynamic downforce at highway speeds for planted handling
    if (this.speedKmh > 40) {
      const downforce = -Math.min(this.config.physics.mass * 2.5, this.speedKmh * 16);
      this.chassisBody.applyImpulse({ x: 0, y: downforce * this.physics.fixedTimestep, z: 0 }, true);
    }
  }

  public capturePostStep(): void {
    const t = this.chassisBody.translation();
    const r = this.chassisBody.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);

    // Collision detection from sudden velocity changes the tyres/brakes cannot produce
    const v = this.chassisBody.linvel();
    const dvx = v.x - this.preStepVel.x;
    const dvy = v.y - this.preStepVel.y;
    const dvz = v.z - this.preStepVel.z;
    const dt = this.physics.fixedTimestep;
    if (this.spawnImmunitySteps > 0) {
      this.spawnImmunitySteps--;
      this.suppressImpact = false;
    } else if (this.suppressImpact) {
      this.suppressImpact = false;
    } else {
      // Weight vertical delta gently so hard roof/bottom slams register while normal suspension bumps do not
      const effDvy = Math.abs(dvy) > 4.2 ? dvy * 0.6 : 0;
      const dv = Math.hypot(dvx, effDvy, dvz);
      if (dv > 0.55 && dv > this.impact) {
        this.impact = dv;
        this.impactDeltaWorld.set(dvx, effDvy, dvz);
      }
    }

    // Smoothed acceleration in the car frame (for the cockpit head lean)
    const ax = dvx / dt;
    const az = dvz / dt;
    const k = Math.min(1, 6 * dt);
    const long = THREE.MathUtils.clamp(ax * this.tempForward.x + az * this.tempForward.z, -25, 25);
    const lat = THREE.MathUtils.clamp(ax * this.tempRight.x + az * this.tempRight.z, -25, 25);
    this.smoothedAccel.long += (long - this.smoothedAccel.long) * k;
    this.smoothedAccel.lat += (lat - this.smoothedAccel.lat) * k;
  }

  /** Strongest collision (velocity change in m/s) since the last call */
  public consumeImpact(): number {
    const i = this.impact;
    this.impact = 0;
    this.impactDeltaWorld.set(0, 0, 0);
    return i;
  }

  /** Strongest collision magnitude + 3D world velocity delta (`v_post - v_pre`) since last call */
  public consumeImpactVector(out: THREE.Vector3): number {
    const i = this.impact;
    out.copy(this.impactDeltaWorld);
    this.impact = 0;
    this.impactDeltaWorld.set(0, 0, 0);
    return i;
  }

  /** Launches the vehicle dramatically into the air when exploding (classic GTA blast physics!) */
  public applyExplosionLaunch(): void {
    this.chassisBody.wakeUp();
    const mass = this.config.physics.mass;
    this.chassisBody.applyImpulse(
      {
        x: (Math.random() - 0.5) * mass * 2.2,
        y: mass * (5.6 + Math.random() * 2.2),
        z: (Math.random() - 0.5) * mass * 2.2,
      },
      true
    );
    this.chassisBody.applyTorqueImpulse(
      {
        x: (Math.random() - 0.5) * mass * 1.9,
        y: (Math.random() - 0.5) * mass * 1.4,
        z: (Math.random() - 0.5) * mass * 2.1,
      },
      true
    );
    this.suppressImpact = true;
    this.rpm = 0;
  }

  /** Apply an external shockwave impulse from a nearby exploding vehicle */
  public applyBlastImpulse(blastOrigin: THREE.Vector3, strength: number): void {
    this.chassisBody.wakeUp();
    const pos = this.getPosition(this.tempVel);
    const dir = pos.sub(blastOrigin);
    if (dir.lengthSq() < 0.01) dir.set(0, 1, 0);
    else dir.normalize();
    const mass = this.config.physics.mass;
    this.chassisBody.applyImpulse(
      {
        x: dir.x * mass * strength * 4.2,
        y: mass * strength * 3.1,
        z: dir.z * mass * strength * 4.2,
      },
      true
    );
    this.settleStepsRemaining = 60;
  }

  /** Full SIXT Roadside Assistance repair — restores mesh, materials, wheels, and upright pose if tipped */
  public repair(): void {
    this.damage.repair();
    if (this.getUpY() < 0.85) {
      this.resetUpright();
    }
    if (this.isDriven) {
      this.rpm = this.isElectric ? 0 : IDLE_RPM;
    }
  }

  public getSmoothedAcceleration(): { long: number; lat: number } {
    return this.smoothedAccel;
  }

  public getTireSlip(): number {
    return this.tireSlip;
  }

  public getSpeedMs(): number {
    return this.speedKmh / 3.6;
  }

  public getThrottle(): number {
    return this.isDriven ? this.currentThrottle : 0;
  }

  public getRpm(): number {
    return this.rpm;
  }

  /** Vertical component of the car's up vector (1 = upright, < 0 = on the roof) */
  public getUpY(): number {
    return this.tempUp.y;
  }

  public getLinearVelocity(out = new THREE.Vector3()): THREE.Vector3 {
    const v = this.chassisBody.linvel();
    return out.set(v.x, v.y, v.z);
  }

  public countGroundedWheels(): number {
    let n = 0;
    for (let i = 0; i < 4; i++) if (this.vehicleController.wheelIsInContact(i)) n++;
    return n;
  }

  public getWheelContactPoint(index: number, out: THREE.Vector3): boolean {
    if (!this.vehicleController.wheelIsInContact(index)) return false;
    const p = this.vehicleController.wheelContactPoint(index);
    if (!p) return false;
    out.set(p.x, p.y, p.z);
    return true;
  }

  /** Place the car upright at a world position (roadside rescue) */
  public teleportTo(x: number, y: number, z: number, yaw: number): void {
    const half = yaw * 0.5;
    this.chassisBody.setTranslation({ x, y, z }, true);
    this.chassisBody.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.currentSteer = 0;
    this.suppressImpact = true;
    this.syncFromBodyImmediate();
  }

  public updateVisuals(alpha: number): void {
    // Smooth fixed-timestep render interpolation
    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.interpQuat.slerpQuaternions(this.prevQuat, this.currQuat, alpha);

    this.visuals.root.position.copy(this.interpPos);
    this.visuals.root.quaternion.copy(this.interpQuat);

    // Sync wheels: suspension compression, front steering, and spin rotation
    if (!this.visuals.isExternalModel) {
      for (let i = 0; i < 4; i++) {
        const wheelPivot = this.visuals.wheelNodes[i];
        const wp = this.config.wheelPositions[i];
        const suspLen =
          this.vehicleController.wheelSuspensionLength(i) ?? this.config.physics.suspensionRestLength;
        const steerAngle = this.vehicleController.wheelSteering(i) ?? 0;
        const spinAngle = this.vehicleController.wheelRotation(i) ?? 0;

        wheelPivot.position.set(wp[0], wp[1] - suspLen, wp[2]);
        wheelPivot.rotation.set(0, steerAngle, this.damage.getWheelBend(i));

        const spinChild = wheelPivot.getObjectByName(`WheelSpin_${i}`);
        if (spinChild) {
          spinChild.rotation.x = spinAngle;
        }
      }

      // Dynamic brake & reverse light illumination (off when wrecked)
      const wrecked = this.damage.isWrecked();
      this.visuals.brakeLightMat.emissiveIntensity = wrecked ? 0 : this.isBrakingVisual ? 2.8 : this.isDriven ? 0.7 : 0.25;
      this.visuals.reverseLightMat.emissiveIntensity = wrecked ? 0 : this.isReversingVisual ? 2.2 : 0.05;
    } else {
      // External GLB wheel animations when wheelMeshNames were bound
      for (let i = 0; i < 4; i++) {
        const node = this.visuals.wheelNodes[i];
        if (!node || node.name.startsWith('VirtualWheel_')) continue;
        const steerAngle = this.vehicleController.wheelSteering(i) ?? 0;
        const spinAngle = this.vehicleController.wheelRotation(i) ?? 0;
        node.rotation.order = 'YXZ';
        node.rotation.y = i < 2 ? steerAngle : 0;
        node.rotation.x = spinAngle;
        node.rotation.z = this.damage.getWheelBend(i);
      }
    }

    // Smoothly rotate the real GLB steering wheel in-plane (+/- 42 deg) with realistic power-steering feel
    if (this.visuals.steeringWheelNode) {
      const targetAngle = -this.getSteerNormalized() * 0.74;
      this.visualSteeringWheelAngle = THREE.MathUtils.lerp(
        this.visualSteeringWheelAngle,
        targetAngle,
        0.22
      );
      this.visuals.steeringWheelNode.rotation.z = this.visualSteeringWheelAngle;
    }
  }

  public resetUpright(): void {
    const pos = this.chassisBody.translation();
    const yaw = this.getYaw();
    const half = yaw * 0.5;
    // Put the car back on the ground below it instead of lifting it relative to where it is now,
    // otherwise tapping X repeatedly stacks the lift and the car climbs into the sky.
    const p = this.config.physics;
    const rideHeight = p.suspensionRestLength + p.wheelRadius - this.config.wheelPositions[0][1];
    const hit = this.physics.raycastWorld(
      this.resetRayOrigin.set(pos.x, pos.y + 0.6, pos.z),
      DOWN,
      60
    );
    const y = hit ? hit.point.y + rideHeight + 0.25 : Math.max(pos.y + 0.9, 1.0);
    this.chassisBody.setTranslation({ x: pos.x, y, z: pos.z }, true);
    this.chassisBody.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.currentSteer = 0;
    this.suppressImpact = true;
    this.syncFromBodyImmediate();
  }

  private syncFromBodyImmediate(): void {
    const t = this.chassisBody.translation();
    const r = this.chassisBody.rotation();
    this.prevPos.set(t.x, t.y, t.z);
    this.currPos.set(t.x, t.y, t.z);
    this.interpPos.copy(this.currPos);
    this.prevQuat.set(r.x, r.y, r.z, r.w);
    this.currQuat.set(r.x, r.y, r.z, r.w);
    this.interpQuat.copy(this.currQuat);
    this.visuals.root.position.copy(this.currPos);
    this.visuals.root.quaternion.copy(this.currQuat);
  }

  private tempQuatFromRapier(r: RAPIER.Rotation, out: THREE.Quaternion): void {
    out.set(r.x, r.y, r.z, r.w);
  }

  public getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.interpPos);
  }

  public getQuaternion(out = new THREE.Quaternion()): THREE.Quaternion {
    return out.copy(this.interpQuat);
  }

  public getForwardDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, 0, 1).applyQuaternion(this.interpQuat).normalize();
  }

  public getYaw(): number {
    this.tempEuler.setFromQuaternion(this.currQuat, 'YXZ');
    return this.tempEuler.y;
  }

  public getTelemetry(): VehicleTelemetry {
    let gearLabel: string;
    if (this.damage.isWrecked()) {
      gearLabel = 'X';
    } else if (!this.isDriven) {
      gearLabel = 'P';
    } else if (this.isReversingVisual || this.forwardSpeedMs < -0.8) {
      gearLabel = 'R';
    } else if (this.isElectric) {
      gearLabel = 'D';
    } else if (this.speedKmh < 1 && this.currentThrottle < 0.05) {
      gearLabel = 'N';
    } else {
      gearLabel = String(this.gear + 1);
    }

    const rpmRatio = this.isElectric
      ? Math.min(1, this.speedKmh / this.config.physics.maxSpeedKmh)
      : Math.min(1, this.rpm / this.redlineRpm);

    return {
      speedKmh: Math.round(this.speedKmh),
      forwardSpeedMs: this.forwardSpeedMs,
      gearLabel,
      rpm: Math.round(this.rpm),
      rpmRatio,
      isDrifting: this.isDrifting,
      isHandbraking: this.isHandbraking,
    };
  }

  /**
   * Removes this car's physics (body, collider, wheel controller) but keeps the visuals, so the
   * model can be handed back to an AI driver (police patrol leaving the kerb).
   */
  /**
   * The chassis box is only ~0.8 m tall, the visible body reaches up to the roof. Without extra
   * colliders the player standing on a car lands on the low box and sinks into hood, roof or
   * tailgate. So the body is cut into thin slices along its length and every slice gets a box as
   * high as the bodywork there (hood, windscreen, roof, rear window, boot). These boxes only collide
   * with the player, so driving physics, mass and car-to-car crashes stay unchanged.
   */
  private addCabinCollider(physics: PhysicsWorld): void {
    const root = this.visuals.root;
    const pos = root.position.clone();
    const quat = root.quaternion.clone();
    root.position.set(0, 0, 0);
    root.quaternion.identity();
    root.updateMatrixWorld(true);

    const [cw, ch, cl] = this.config.chassisDimensions;
    const chassisTop = this.config.physics.centerOfMassYOffset + ch * 0.5;
    const pts: number[] = [];
    let minZ = Infinity;
    let maxZ = -Infinity;
    const v = new THREE.Vector3();
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || !o.visible) return;
      for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) {
        if (p.userData.interior || /^(WheelPivot_|WheelSpin_|ShadowProxy)/.test(p.name)) return;
      }
      const attr = (o.geometry as THREE.BufferGeometry).getAttribute('position');
      if (!attr) return;
      const step = Math.max(1, Math.floor(attr.count / 6000));
      for (let i = 0; i < attr.count; i += step) {
        v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
        if (v.y <= chassisTop + 0.02 || Math.abs(v.x) > cw * 0.6) continue;
        pts.push(v.x, v.y, v.z);
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }
    });
    root.position.copy(pos);
    root.quaternion.copy(quat);
    root.updateMatrixWorld(true);
    if (pts.length === 0) return;

    const len = maxZ - minZ;
    // ~12 cm slices: small enough that steps on the windscreen stay a few centimetres
    const SLICES = Math.max(8, Math.ceil(len / 0.12));
    const top = new Array<number>(SLICES).fill(-Infinity);
    const xMin = new Array<number>(SLICES).fill(Infinity);
    const xMax = new Array<number>(SLICES).fill(-Infinity);
    for (let i = 0; i < pts.length; i += 3) {
      const k = Math.min(SLICES - 1, Math.floor(((pts[i + 2] - minZ) / len) * SLICES));
      if (pts[i + 1] > top[k]) top[k] = pts[i + 1];
      if (pts[i] < xMin[k]) xMin[k] = pts[i];
      if (pts[i] > xMax[k]) xMax[k] = pts[i];
    }
    const sliceLen = len / SLICES;
    const groups = makeCollisionGroups(COLLISION_GROUP_VEHICLE, COLLISION_GROUP_PLAYER);
    for (let k = 0; k < SLICES; k++) {
      // as high as the highest point of the bodywork in this slice, 1 cm under the paint
      const h = top[k] - 0.01;
      if (!Number.isFinite(h) || h < chassisTop + 0.04) continue;
      const halfH = (h - chassisTop) * 0.5;
      const width = Math.max(0.3, (xMax[k] - xMin[k]) * 0.92);
      const desc = RAPIER.ColliderDesc.cuboid(width * 0.5, halfH, sliceLen * 0.5)
        .setTranslation((xMin[k] + xMax[k]) * 0.5, chassisTop + halfH, minZ + sliceLen * (k + 0.5))
        .setDensity(0)
        .setFriction(0.6)
        .setCollisionGroups(groups)
        .setSolverGroups(makeCollisionGroups(COLLISION_GROUP_VEHICLE, 0));
      physics.world.createCollider(desc, this.chassisBody);
    }
  }

  public detachPhysics(): void {
    if (this.physicsDetached) return;
    this.physicsDetached = true;
    this.upgrades.dispose();
    this.physics.world.removeVehicleController(this.vehicleController);
    this.physics.world.removeRigidBody(this.chassisBody);
  }

  public dispose(): void {
    this.upgrades.dispose();
    if (!this.physicsDetached) {
      this.physicsDetached = true;
      this.vehicleController.free();
    }
    this.visuals.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!obj.userData.sharedGeometry) {
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}
