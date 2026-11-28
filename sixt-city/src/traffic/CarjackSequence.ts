import * as THREE from 'three';
import { GameAudio } from '../audio/GameAudio';
import { CharacterController } from '../character/CharacterController';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import {
  applyPlayerCarjackPose,
  applySeatedDriverPose,
  applyYankedOutPose,
} from '../npcs/carNpcBehavior';
import { NpcAvatar, NpcFactory } from '../npcs/npcFactory';
import { VehicleController } from '../vehicles/VehicleController';
import { TRAFFIC_DRIVER_SEATED_SCALE } from './TrafficSystem';

export interface EjectedDriverHandoff {
  avatar: NpcAvatar;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pushVelX: number;
  pushVelZ: number;
  targetVehicle: VehicleController;
}

export interface CarjackSequenceParams {
  vehicle: VehicleController;
  /** Seated Trachten NPC driver inside the car, or null when entering an unoccupied car */
  driverNpc: NpcAvatar | null;
  character: CharacterController;
  camera: THREE.PerspectiveCamera;
  physics: PhysicsWorld;
  audio: GameAudio;
  onTriggerAngryVoice?: () => void;
  onEjectComplete?: (handoff: EjectedDriverHandoff) => void;
  onFinished: () => void;
}

export type EntrySequencePhase = 'approach' | 'openDoor' | 'grab' | 'yank' | 'climb' | 'stepOut' | 'done';

/** Maximum swing angle of the 3D driver's door (~62 deg, wide enough for crisp visual clarity & NPC exit) */
const MAX_DOOR_OPEN_RAD = 1.08;
const OPEN_DOOR_DURATION = 0.40;
const GRAB_DURATION = 0.22;
const YANK_DURATION = 0.52;
const CLIMB_EMPTY_DURATION = 0.66;
const CLIMB_AFTER_YANK_DURATION = 0.72;
const EXIT_OPEN_DURATION = 0.26;
const EXIT_TOTAL_DURATION = 0.58;
const EXIT_CLOSE_SWING_DURATION = 0.36;

const DOWN = new THREE.Vector3(0, -1, 0);

function smoothstep(e0: number, e1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function easeInCubic(x: number): number {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Choreographs a GTA-style vehicle entry sequence for EVERY car (SIXT fleet, police, and ambient traffic):
 *   1. `approach`: Gavin walks smoothly to the driver's door handle
 *   2. `openDoor`: Gavin reaches out, grips the handle, and pulls the real 3D driver's door open (0° -> 62°)
 *   3. `grab` & `yank` (when a Trachten NPC driver is inside): Gavin leans in through the open doorway,
 *      pulls the driver cleanly out onto the street, and hands them off to NpcSystem's angry -> calm behavior
 *   4. `climb`: Gavin ducks through the open doorway into the driver's seat and swings the 3D door shut (62° -> 0°)
 */
export class CarjackSequence {
  private elapsed = 0;
  private doorOpened = false;
  private grabTriggered = false;
  private landThudPlayed = false;
  private ejectedHandedOff = false;
  private doorSlammed = false;
  private finished = false;
  private camShake = 0;

  private readonly hasDriver: boolean;
  private readonly tApproachEnd: number;
  private readonly tOpenDoorEnd: number;
  private readonly tGrabEnd: number;
  private readonly tYankEnd: number;
  private readonly tTotal: number;

  private readonly playerStartPos = new THREE.Vector3();
  private readonly playerStartYaw: number;
  private readonly seatStartPos = new THREE.Vector3();
  private readonly camStartPos = new THREE.Vector3();
  private readonly camStartLook = new THREE.Vector3();

  private readonly groundY: number;
  private readonly initialDoorAngle: number;
  private readonly doorStandDist: number;
  private readonly ejectLandDist: number;
  private readonly handleZLocal: number;
  private readonly doorwayZLocal: number;

  // Scratch vectors (zero per-frame heap allocations)
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly leftDir = new THREE.Vector3();
  private readonly fwdDir = new THREE.Vector3();
  private readonly handleStandPos = new THREE.Vector3();
  private readonly openClearPos = new THREE.Vector3();
  private readonly doorwayStepPos = new THREE.Vector3();
  private readonly doorThresholdPos = new THREE.Vector3();
  private readonly ejectLandPos = new THREE.Vector3();
  private readonly climbSeatPos = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();

  constructor(private readonly p: CarjackSequenceParams) {
    this.hasDriver = p.driverNpc !== null;

    // Snapshot initial player, NPC, and camera transforms for seamless zero-pop entry
    this.playerStartPos.copy(p.character.root.position);
    this.playerStartYaw = p.character.getYaw();
    if (p.driverNpc) {
      this.seatStartPos.copy(p.driverNpc.root.position);
    }
    this.camStartPos.copy(p.camera.position);
    p.camera.getWorldDirection(this.camStartLook).multiplyScalar(4.0).add(p.camera.position);

    // Measure ground height, door handle anchor, and left-side wall clearance beside the driver's door
    p.vehicle.getPosition(this.carPos);
    p.vehicle.getQuaternion(this.carQuat);
    this.leftDir.set(1, 0, 0).applyQuaternion(this.carQuat);
    this.leftDir.y = 0;
    if (this.leftDir.lengthSq() < 1e-4) this.leftDir.set(1, 0, 0);
    else this.leftDir.normalize();
    this.fwdDir.set(0, 0, 1).applyQuaternion(this.carQuat);
    this.fwdDir.y = 0;
    if (this.fwdDir.lengthSq() < 1e-4) this.fwdDir.set(0, 0, 1);
    else this.fwdDir.normalize();

    const halfW = p.vehicle.config.chassisDimensions[0] * 0.5;
    const ez = p.vehicle.config.cockpitEyeOffset[2];
    const bounds = p.vehicle.getDriverDoorBounds();
    // Stand right beside the rear handle edge so the front-hinged door swings completely clear of Gavin's knee & shoulder
    this.handleZLocal = bounds ? bounds.minZ + Math.min(0.16, (bounds.maxZ - bounds.minZ) * 0.14) : ez - 0.22;
    this.doorwayZLocal = bounds ? THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, 0.30) : ez - 0.08;

    const probeOrigin = this.tmpPos.set(
      this.carPos.x + this.leftDir.x * (halfW + 0.9),
      this.carPos.y + 1.4,
      this.carPos.z + this.leftDir.z * (halfW + 0.9)
    );
    const groundHit = p.physics.raycastWorld(probeOrigin, DOWN, 4.5);
    this.groundY = groundHit && groundHit.point.y < 1.5 ? groundHit.point.y : 0;

    // Wall clearance raycast along leftDir so neither player, open door, nor ejected NPC clips into a building
    const wallOrigin = this.tmpPos.set(this.carPos.x, this.groundY + 0.95, this.carPos.z);
    const wallHit = p.physics.raycastWorld(wallOrigin, this.leftDir, halfW + 2.5);
    const maxClear = wallHit ? Math.max(halfW + 0.85, wallHit.distance - 0.35) : halfW + 2.5;
    this.doorStandDist = Math.min(halfW + 0.62, maxClear - 0.25);
    this.ejectLandDist = Math.min(halfW + 1.62, maxClear);

    // Dynamic approach duration (snappy when already next to the door, unhurried when walking from hood/rear)
    this.computeAnchors();
    const startDist = Math.hypot(
      this.playerStartPos.x - this.handleStandPos.x,
      this.playerStartPos.z - this.handleStandPos.z
    );
    this.tApproachEnd = THREE.MathUtils.clamp(0.16 + startDist * 0.09, 0.18, 0.36);
    this.tOpenDoorEnd = this.tApproachEnd + OPEN_DOOR_DURATION;
    if (this.hasDriver) {
      this.tGrabEnd = this.tOpenDoorEnd + GRAB_DURATION;
      this.tYankEnd = this.tGrabEnd + YANK_DURATION;
      this.tTotal = this.tYankEnd + CLIMB_AFTER_YANK_DURATION;
    } else {
      this.tGrabEnd = this.tOpenDoorEnd;
      this.tYankEnd = this.tOpenDoorEnd;
      this.tTotal = this.tOpenDoorEnd + CLIMB_EMPTY_DURATION;
    }

    // Preserve any partially-open door angle (e.g. re-entering right after exiting) for zero visual pop
    this.initialDoorAngle = p.vehicle.getDriverDoorAngle();
    p.vehicle.setDriverDoorAngle(this.initialDoorAngle);
    p.character.beginScriptedPose();
    if (p.driverNpc) {
      NpcFactory.setLod(p.driverNpc, 0);
      p.driverNpc.root.visible = true;
      for (const acc of p.driverNpc.accessories) acc.visible = true;
    }
  }

  public getPhase(): EntrySequencePhase {
    if (this.finished) return 'done';
    if (this.elapsed < this.tApproachEnd) return 'approach';
    if (this.elapsed < this.tOpenDoorEnd) return 'openDoor';
    if (this.hasDriver) {
      if (this.elapsed < this.tGrabEnd) return 'grab';
      if (this.elapsed < this.tYankEnd) return 'yank';
    }
    return 'climb';
  }

  public isFinished(): boolean {
    return this.finished;
  }

  /** Recomputes driver-door & eject anchor points against the car's live transform */
  private computeAnchors(): { carYaw: number; faceIntoCarYaw: number; ejectFaceCarYaw: number } {
    const { vehicle } = this.p;
    vehicle.getPosition(this.carPos);
    vehicle.getQuaternion(this.carQuat);

    this.leftDir.set(1, 0, 0).applyQuaternion(this.carQuat);
    this.leftDir.y = 0;
    if (this.leftDir.lengthSq() < 1e-4) this.leftDir.set(1, 0, 0);
    else this.leftDir.normalize();

    this.fwdDir.set(0, 0, 1).applyQuaternion(this.carQuat);
    this.fwdDir.y = 0;
    if (this.fwdDir.lengthSq() < 1e-4) this.fwdDir.set(0, 0, 1);
    else this.fwdDir.normalize();

    const [ex, ey, ez] = vehicle.config.cockpitEyeOffset;
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const carYaw = vehicle.getYaw();

    // Spot right outside the closed door handle where Gavin reaches out to grab the handle
    this.handleStandPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, this.doorStandDist)
      .addScaledVector(this.fwdDir, this.handleZLocal);
    this.handleStandPos.y = this.groundY;

    // Natural outward/rearward step as the 3D door swings open past Gavin (zero knee/shoulder clipping!)
    this.openClearPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, this.doorStandDist + 0.34)
      .addScaledVector(this.fwdDir, this.handleZLocal - 0.26);
    this.openClearPos.y = this.groundY;

    // Spot right inside the open doorway threshold as Gavin steps in
    this.doorwayStepPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, halfW + 0.14)
      .addScaledVector(this.fwdDir, this.doorwayZLocal);
    this.doorwayStepPos.y = this.groundY;

    // Mid-air arc threshold right outside the door sill when pulling the NPC out (clear behind open door)
    this.doorThresholdPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, halfW + 0.58)
      .addScaledVector(this.fwdDir, ez - 0.44);
    this.doorThresholdPos.y = this.groundY + 0.14;

    // Street landing spot where the Trachten NPC catches their balance & starts raging
    this.ejectLandPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, this.ejectLandDist)
      .addScaledVector(this.fwdDir, ez - 0.88);
    this.ejectLandPos.y = this.groundY;

    // Final crouched position inside the driver's seat as Gavin finishes climbing in
    this.climbSeatPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, ex)
      .addScaledVector(this.fwdDir, ez - 0.10);
    this.climbSeatPos.y = this.carPos.y + ey - 1.48;

    const faceIntoCarYaw = Math.atan2(-this.leftDir.x, -this.leftDir.z);
    const ejectFaceCarYaw = Math.atan2(
      this.carPos.x - this.ejectLandPos.x,
      this.carPos.z - this.ejectLandPos.z
    );

    return { carYaw, faceIntoCarYaw, ejectFaceCarYaw };
  }

  public update(dt: number): void {
    if (this.finished) return;
    const stepDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsed += stepDt;

    const { carYaw, faceIntoCarYaw, ejectFaceCarYaw } = this.computeAnchors();
    const t = this.elapsed;
    const driver = this.p.driverNpc;

    // ---- 1. Approach driver's door handle ----
    if (t < this.tApproachEnd) {
      const u = smoothstep(0, this.tApproachEnd, t);
      this.tmpPos.lerpVectors(this.playerStartPos, this.handleStandPos, u);
      const distRemaining = this.tmpPos.distanceTo(this.handleStandPos);
      const moveYaw =
        distRemaining > 0.22
          ? Math.atan2(this.handleStandPos.x - this.playerStartPos.x, this.handleStandPos.z - this.playerStartPos.z)
          : faceIntoCarYaw + 0.14;
      const targetYaw = faceIntoCarYaw + 0.14;
      const yaw = lerpAngle(
        lerpAngle(this.playerStartYaw, moveYaw, Math.min(1, u * 2.0)),
        targetYaw,
        smoothstep(0.42, 1.0, u)
      );
      const speed = distRemaining > 0.08 ? 3.2 : 0;
      this.p.character.updateScriptedPose(this.tmpPos, yaw, speed > 0.2 ? 'walk' : 'idle', speed, stepDt);
      this.p.vehicle.setDriverDoorAngle(THREE.MathUtils.lerp(this.initialDoorAngle, this.initialDoorAngle * 0.5, u));

      if (driver) {
        this.updateSeatedDriver(driver, carYaw, smoothstep(0.55, 1.0, u) * 0.25, stepDt);
      }
    }
    // ---- 2. Open the real 3D car door (Gavin grips handle & pulls door open 0° -> 62°) ----
    else if (t < this.tOpenDoorEnd) {
      const u = (t - this.tApproachEnd) / OPEN_DOOR_DURATION;

      // Latch click SFX right as Gavin's left hand grips the handle
      if (!this.doorOpened && u >= 0.22) {
        this.doorOpened = true;
        this.p.audio.playCarDoorOpen();
      }

      // Smoothly swing the 3D driver's door open from its start angle -> 62° starting right after handle grip
      const swingU = THREE.MathUtils.clamp((u - 0.22) / 0.78, 0, 1);
      const startAng = this.initialDoorAngle * 0.5;
      const doorAngle = THREE.MathUtils.lerp(startAng, MAX_DOOR_OPEN_RAD, easeOutCubic(swingU));
      this.p.vehicle.setDriverDoorAngle(doorAngle);

      // Gavin steps slightly outward & back with the swinging handle so the door clears his body cleanly
      const stepBack = smoothstep(0.24, 0.94, u);
      this.tmpPos.lerpVectors(this.handleStandPos, this.openClearPos, stepBack);
      const yaw = lerpAngle(faceIntoCarYaw + 0.14, faceIntoCarYaw - 0.06, stepBack);
      this.p.character.updateScriptedPose(
        this.tmpPos,
        yaw,
        'idle',
        0,
        stepDt,
        (root, bones) => applyPlayerCarjackPose(root, bones, 'openDoor', u)
      );

      // Seated Trachten NPC sees the door swing open and whips their head left in shock!
      if (driver) {
        const alarm = THREE.MathUtils.lerp(0.25, 1.0, smoothstep(0.15, 0.9, u));
        this.updateSeatedDriver(driver, carYaw, alarm, stepDt);
      }
    }
    // ---- 3. (If NPC inside) Lean in through open doorway & grab the Trachten driver ----
    else if (driver && t < this.tGrabEnd) {
      const u = (t - this.tOpenDoorEnd) / GRAB_DURATION;
      this.p.vehicle.setDriverDoorAngle(MAX_DOOR_OPEN_RAD);

      // Step smoothly forward from openClearPos into the wide-open doorway to grab the driver
      const k = smoothstep(0, 1, u);
      this.tmpPos.lerpVectors(this.openClearPos, this.handleStandPos, k);
      this.tmpPos.addScaledVector(this.leftDir, -0.10 * k);
      this.p.character.updateScriptedPose(
        this.tmpPos,
        faceIntoCarYaw,
        'idle',
        0,
        stepDt,
        (root, bones) => applyPlayerCarjackPose(root, bones, 'reach', u)
      );

      if (!this.grabTriggered && u >= 0.55) {
        this.grabTriggered = true;
        this.camShake = 0.22;
        this.p.audio.thud(2.1);
        this.p.onTriggerAngryVoice?.();
      }

      // Driver flinches back inside the seat as Gavin grabs their collar/jacket
      driver.root.position
        .copy(this.seatStartPos)
        .addScaledVector(this.leftDir, 0.08 * smoothstep(0.35, 1.0, u));
      driver.root.rotation.set(0, carYaw + 0.18 * u, 0);
      driver.root.scale.setScalar(TRAFFIC_DRIVER_SEATED_SCALE);
      NpcFactory.setGait(driver, 0);
      driver.mixer.update(stepDt);
      applySeatedDriverPose(driver, 0, 0, 1, 1);
    }
    // ---- 4. (If NPC inside) Yank Trachten NPC cleanly out through the open doorway! ----
    else if (driver && t < this.tYankEnd) {
      const u = (t - this.tGrabEnd) / YANK_DURATION;
      const easeU = smoothstep(0, 1, u);
      this.p.vehicle.setDriverDoorAngle(MAX_DOOR_OPEN_RAD);

      // Gavin hauls back with athletic bent elbows & clears slightly forward toward the open door
      this.tmpPos
        .copy(this.handleStandPos)
        .addScaledVector(this.leftDir, Math.sin(u * Math.PI) * 0.24)
        .addScaledVector(this.fwdDir, easeU * 0.18);
      const playerYaw = lerpAngle(faceIntoCarYaw, faceIntoCarYaw - 0.38, Math.sin(u * Math.PI));
      this.p.character.updateScriptedPose(
        this.tmpPos,
        playerYaw,
        'idle',
        0,
        stepDt,
        (root, bones) => applyPlayerCarjackPose(root, bones, 'yank', u)
      );

      // Quadratic Bezier pull-out arc: seat -> open door sill -> street landing
      const inv = 1 - easeU;
      const npcPos = driver.root.position;
      npcPos.set(
        inv * inv * this.seatStartPos.x + 2 * inv * easeU * this.doorThresholdPos.x + easeU * easeU * this.ejectLandPos.x,
        inv * inv * this.seatStartPos.y + 2 * inv * easeU * this.doorThresholdPos.y + easeU * easeU * this.ejectLandPos.y,
        inv * inv * this.seatStartPos.z + 2 * inv * easeU * this.doorThresholdPos.z + easeU * easeU * this.ejectLandPos.z
      );

      // Restore full standing scale as they exit the cabin
      const scale = THREE.MathUtils.lerp(TRAFFIC_DRIVER_SEATED_SCALE, 1.0, easeU);
      driver.root.scale.setScalar(scale);

      // Spin sideways out of the seat, then turn to face back at the car
      const midYaw = carYaw + 1.35;
      const npcYaw =
        easeU < 0.5
          ? lerpAngle(carYaw, midYaw, easeU * 2)
          : lerpAngle(midYaw, ejectFaceCarYaw, (easeU - 0.5) * 2);
      driver.root.rotation.order = 'YXZ';
      driver.root.rotation.set(0, npcYaw, 0);

      // Feet start reverse-stepping as they hit the asphalt
      const gait = easeU > 0.58 ? -1.45 * ((easeU - 0.58) / 0.42) : 0;
      NpcFactory.setGait(driver, gait);
      driver.mixer.update(stepDt);
      applyYankedOutPose(driver, easeU);

      if (!this.landThudPlayed && easeU >= 0.84) {
        this.landThudPlayed = true;
        this.p.audio.thud(1.35);
      }
    }
    // ---- 5. Climb through the open doorway into the driver's seat & swing the 3D door shut! ----
    else {
      if (driver) {
        this.handoffEjectedDriverIfNeeded(ejectFaceCarYaw);
      }

      const climbStart = this.hasDriver ? this.tYankEnd : this.tOpenDoorEnd;
      const climbDur = Math.max(0.1, this.tTotal - climbStart);
      const u = THREE.MathUtils.clamp((t - climbStart) / climbDur, 0, 1);

      const climbFrom = this.hasDriver ? this.handleStandPos : this.openClearPos;
      if (u < 0.42) {
        const k = smoothstep(0, 0.42, u);
        this.tmpPos.lerpVectors(climbFrom, this.doorwayStepPos, k);
        const yaw = lerpAngle(faceIntoCarYaw, carYaw, k * 0.65);
        this.p.character.updateScriptedPose(
          this.tmpPos,
          yaw,
          'walk',
          2.2,
          stepDt,
          (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', k * 0.35)
        );
      } else {
        const k = smoothstep(0.42, 1.0, u);
        this.tmpPos.lerpVectors(this.doorwayStepPos, this.climbSeatPos, k);
        const yaw = lerpAngle(lerpAngle(faceIntoCarYaw, carYaw, 0.65), carYaw, k);
        this.p.character.updateScriptedPose(
          this.tmpPos,
          yaw,
          'idle',
          0,
          stepDt,
          (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', 0.35 + k * 0.65)
        );
      }

      // 3D door stays wide open while Gavin steps in, then accelerates smoothly shut (62° -> 0°)
      const closeU = THREE.MathUtils.clamp((u - 0.48) / 0.44, 0, 1);
      const doorAngle = MAX_DOOR_OPEN_RAD * (1 - easeInCubic(closeU));
      this.p.vehicle.setDriverDoorAngle(doorAngle);

      if (!this.doorSlammed && closeU >= 0.96) {
        this.doorSlammed = true;
        this.p.vehicle.setDriverDoorAngle(0);
        this.p.audio.playCarDoorSlam();
      }
    }

    // ---- Exterior GTA entry camera (frames the swinging 3D door + Gavin + any pulled-out NPC) ----
    this.updateCamera(stepDt);

    if (t >= this.tTotal) {
      if (driver) {
        this.handoffEjectedDriverIfNeeded(ejectFaceCarYaw);
      }
      this.p.vehicle.setDriverDoorAngle(0);
      this.finished = true;
      this.p.character.endScriptedPose();
      this.p.onFinished();
    }
  }

  private updateSeatedDriver(driver: NpcAvatar, carYaw: number, alarmWeight: number, dt: number): void {
    driver.root.position.copy(this.seatStartPos);
    driver.root.rotation.set(0, carYaw, 0);
    driver.root.scale.setScalar(TRAFFIC_DRIVER_SEATED_SCALE);
    NpcFactory.setGait(driver, 0);
    driver.mixer.update(dt);
    applySeatedDriverPose(driver, 0, 0, alarmWeight, 1);
  }

  private handoffEjectedDriverIfNeeded(ejectFaceCarYaw: number): void {
    if (this.ejectedHandedOff || !this.p.driverNpc) return;
    this.ejectedHandedOff = true;
    const driver = this.p.driverNpc;
    driver.root.scale.setScalar(1);
    driver.root.position.copy(this.ejectLandPos);
    driver.root.rotation.order = 'YXZ';
    driver.root.rotation.set(0, ejectFaceCarYaw, 0);
    this.p.onEjectComplete?.({
      avatar: driver,
      x: this.ejectLandPos.x,
      y: this.groundY,
      z: this.ejectLandPos.z,
      yaw: ejectFaceCarYaw,
      pushVelX: this.leftDir.x * 2.0 - this.fwdDir.x * 0.65,
      pushVelZ: this.leftDir.z * 2.0 - this.fwdDir.z * 0.65,
      targetVehicle: this.p.vehicle,
    });
  }

  private updateCamera(dt: number): void {
    const halfW = this.p.vehicle.config.chassisDimensions[0] * 0.5;
    // Ideal GTA exterior driver-side three-quarter angle showing the swinging door clearly
    const desiredPos = this.camPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, halfW + (this.hasDriver ? 3.55 : 3.25))
      .addScaledVector(this.fwdDir, this.hasDriver ? -2.15 : -1.95);
    desiredPos.y = this.groundY + (this.hasDriver ? 1.98 : 1.88);

    // Look directly at the driver's door (shifting slightly toward the ejected NPC during yank)
    const npcFocusWeight = this.hasDriver
      ? smoothstep(this.tGrabEnd, this.tYankEnd, this.elapsed) *
        (1 - smoothstep(this.tYankEnd + 0.3, this.tTotal, this.elapsed) * 0.45)
      : 0;
    const desiredLook = this.camLook.lerpVectors(
      this.handleStandPos,
      this.hasDriver ? this.ejectLandPos : this.doorwayStepPos,
      this.hasDriver ? 0.22 + npcFocusWeight * 0.35 : 0.38
    );
    desiredLook.y = this.groundY + 1.15;

    // Collision avoidance so buildings never block the entry camera
    this.rayDir.subVectors(desiredPos, desiredLook);
    const rayDist = this.rayDir.length();
    if (rayDist > 0.2) {
      this.rayDir.divideScalar(rayDist);
      const hit = this.p.physics.raycastWorld(desiredLook, this.rayDir, rayDist);
      if (hit) {
        const safeDist = Math.max(1.25, hit.distance - 0.38);
        desiredPos.copy(desiredLook).addScaledVector(this.rayDir, safeDist);
      }
    }
    if (desiredPos.y < this.groundY + 0.85) desiredPos.y = this.groundY + 0.85;

    // Smooth blend from the player's pre-entry camera pose into the cinematic framing
    const blend = smoothstep(0.0, 0.38, this.elapsed);
    this.p.camera.position.lerpVectors(this.camStartPos, desiredPos, blend);
    this.tmpPos.lerpVectors(this.camStartLook, desiredLook, blend);

    // Punchy GTA micro-shake on grab/yank
    if (this.camShake > 0.005) {
      this.p.camera.position.x += (Math.random() - 0.5) * this.camShake * 0.26;
      this.p.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.22;
      this.camShake *= Math.exp(-8.5 * dt);
    }

    this.p.camera.lookAt(this.tmpPos);
  }

  /** Clean abort (e.g. engine dispose mid-sequence) */
  public dispose(): void {
    if (!this.finished) {
      this.finished = true;
      this.p.vehicle.setDriverDoorAngle(0);
      this.p.character.endScriptedPose();
    }
  }
}

export interface VehicleExitSequenceParams {
  vehicle: VehicleController;
  character: CharacterController;
  camera: THREE.PerspectiveCamera;
  physics: PhysicsWorld;
  audio: GameAudio;
  onFinished: (exitFeetPos: THREE.Vector3) => void;
}

/**
 * Choreographs a snappy ~0.58 s GTA-style vehicle exit animation for EVERY car:
 *   1. `openDoor` (0.00–0.26s): Plays latch SFX and swings the real 3D driver's door smoothly open
 *      (0° -> 62°) as Gavin rises out of the driver's seat through the open doorway.
 *   2. `stepOut`  (0.26–0.58s): Gavin steps cleanly onto the street clear of the open door and pushes
 *      it shut; at 0.44s the 3D door begins smoothly swinging closed (62° -> 0°), finishing with
 *      `playCarDoorSlam()` on `VehicleController` even after the player regains on-foot control!
 */
export class VehicleExitSequence {
  private elapsed = 0;
  private closeTriggered = false;
  private finished = false;

  private readonly camStartPos = new THREE.Vector3();
  private readonly camStartLook = new THREE.Vector3();
  private readonly groundY: number;
  private readonly exitStandDist: number;
  private readonly handleZLocal: number;
  private readonly doorwayZLocal: number;

  // Scratch vectors (zero per-frame heap allocations)
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly leftDir = new THREE.Vector3();
  private readonly fwdDir = new THREE.Vector3();
  private readonly climbSeatPos = new THREE.Vector3();
  private readonly doorwayStepPos = new THREE.Vector3();
  private readonly exitStandPos = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();

  constructor(private readonly p: VehicleExitSequenceParams) {
    this.camStartPos.copy(p.camera.position);
    p.camera.getWorldDirection(this.camStartLook).multiplyScalar(4.0).add(p.camera.position);

    p.vehicle.getPosition(this.carPos);
    p.vehicle.getQuaternion(this.carQuat);
    this.leftDir.set(1, 0, 0).applyQuaternion(this.carQuat);
    this.leftDir.y = 0;
    if (this.leftDir.lengthSq() < 1e-4) this.leftDir.set(1, 0, 0);
    else this.leftDir.normalize();
    this.fwdDir.set(0, 0, 1).applyQuaternion(this.carQuat);
    this.fwdDir.y = 0;
    if (this.fwdDir.lengthSq() < 1e-4) this.fwdDir.set(0, 0, 1);
    else this.fwdDir.normalize();

    const halfW = p.vehicle.config.chassisDimensions[0] * 0.5;
    const ez = p.vehicle.config.cockpitEyeOffset[2];
    const bounds = p.vehicle.getDriverDoorBounds();
    this.handleZLocal = bounds ? bounds.minZ + Math.min(0.16, (bounds.maxZ - bounds.minZ) * 0.14) : ez - 0.22;
    this.doorwayZLocal = bounds ? THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, 0.30) : ez - 0.08;

    const probeOrigin = this.tmpPos.set(
      this.carPos.x + this.leftDir.x * (halfW + 0.9),
      this.carPos.y + 1.4,
      this.carPos.z + this.leftDir.z * (halfW + 0.9)
    );
    const groundHit = p.physics.raycastWorld(probeOrigin, DOWN, 4.5);
    this.groundY = groundHit && groundHit.point.y < 1.5 ? groundHit.point.y : 0;

    const wallOrigin = this.tmpPos.set(this.carPos.x, this.groundY + 0.95, this.carPos.z);
    const wallHit = p.physics.raycastWorld(wallOrigin, this.leftDir, halfW + 2.2);
    const maxClear = wallHit ? Math.max(halfW + 0.85, wallHit.distance - 0.38) : halfW + 2.2;
    this.exitStandDist = Math.min(halfW + 1.05, maxClear);

    // Immediately pop the latch & start scripted exit pose
    p.character.beginScriptedPose();
    p.audio.playCarDoorOpen();
    this.computeAnchors();
    // Place Gavin at the seat immediately on frame 0 so there is zero pop when switching from cockpit
    p.character.updateScriptedPose(
      this.climbSeatPos,
      p.vehicle.getYaw(),
      'idle',
      0,
      0.001,
      (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', 0.9)
    );
  }

  public getPhase(): EntrySequencePhase {
    if (this.finished) return 'done';
    return this.elapsed < EXIT_OPEN_DURATION ? 'openDoor' : 'stepOut';
  }

  public isFinished(): boolean {
    return this.finished;
  }

  private computeAnchors(): { carYaw: number; faceOutYaw: number; faceIntoCarYaw: number } {
    const { vehicle } = this.p;
    vehicle.getPosition(this.carPos);
    vehicle.getQuaternion(this.carQuat);

    this.leftDir.set(1, 0, 0).applyQuaternion(this.carQuat);
    this.leftDir.y = 0;
    if (this.leftDir.lengthSq() < 1e-4) this.leftDir.set(1, 0, 0);
    else this.leftDir.normalize();

    this.fwdDir.set(0, 0, 1).applyQuaternion(this.carQuat);
    this.fwdDir.y = 0;
    if (this.fwdDir.lengthSq() < 1e-4) this.fwdDir.set(0, 0, 1);
    else this.fwdDir.normalize();

    const [ex, ey, ez] = vehicle.config.cockpitEyeOffset;
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const carYaw = vehicle.getYaw();

    this.climbSeatPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, ex)
      .addScaledVector(this.fwdDir, ez - 0.10);
    this.climbSeatPos.y = this.carPos.y + ey - 1.48;

    this.doorwayStepPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, halfW + 0.24)
      .addScaledVector(this.fwdDir, this.doorwayZLocal);
    this.doorwayStepPos.y = this.groundY;

    this.exitStandPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, this.exitStandDist)
      .addScaledVector(this.fwdDir, this.handleZLocal - 0.26);
    this.exitStandPos.y = this.groundY;

    const faceOutYaw = Math.atan2(this.leftDir.x, this.leftDir.z);
    const faceIntoCarYaw = Math.atan2(-this.leftDir.x, -this.leftDir.z);
    return { carYaw, faceOutYaw, faceIntoCarYaw };
  }

  public update(dt: number): void {
    if (this.finished) return;
    const stepDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsed += stepDt;

    const { carYaw, faceOutYaw, faceIntoCarYaw } = this.computeAnchors();
    const t = this.elapsed;

    // 1. Open the 3D driver door (0° -> 62°) as Gavin rises out of the seat into the open doorway
    if (t < EXIT_OPEN_DURATION) {
      const u = THREE.MathUtils.clamp(t / EXIT_OPEN_DURATION, 0, 1);
      const doorAngle = MAX_DOOR_OPEN_RAD * easeOutCubic(u);
      this.p.vehicle.setDriverDoorAngle(doorAngle);

      const k = smoothstep(0.10, 1.0, u);
      this.tmpPos.lerpVectors(this.climbSeatPos, this.doorwayStepPos, k);
      const yaw = lerpAngle(carYaw, faceOutYaw, k * 0.85);
      this.p.character.updateScriptedPose(
        this.tmpPos,
        yaw,
        'idle',
        0,
        stepDt,
        (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', 0.9 * (1 - k * 0.72))
      );
    }
    // 2. Step cleanly out onto the street & push the 3D door smoothly shut
    else {
      const u = THREE.MathUtils.clamp(
        (t - EXIT_OPEN_DURATION) / Math.max(0.05, EXIT_TOTAL_DURATION - EXIT_OPEN_DURATION),
        0,
        1
      );
      const k = smoothstep(0, 1, u);
      this.tmpPos.lerpVectors(this.doorwayStepPos, this.exitStandPos, k);
      const yaw = lerpAngle(lerpAngle(carYaw, faceOutYaw, 0.85), lerpAngle(faceOutYaw, faceIntoCarYaw, 0.25), k);

      if (!this.closeTriggered && u >= 0.45) {
        this.closeTriggered = true;
        this.p.vehicle.animateDriverDoor(0, EXIT_CLOSE_SWING_DURATION, 'close', () => {
          this.p.audio.playCarDoorSlam();
        });
      } else if (!this.closeTriggered) {
        this.p.vehicle.setDriverDoorAngle(MAX_DOOR_OPEN_RAD);
      }

      // Brief push-shut arm follow-through as Gavin clears the door
      this.p.character.updateScriptedPose(
        this.tmpPos,
        yaw,
        k < 0.78 ? 'walk' : 'idle',
        k < 0.78 ? 2.4 : 0,
        stepDt,
        u >= 0.35
          ? (root, bones) => applyPlayerCarjackPose(root, bones, 'openDoor', Math.max(0, 1 - (u - 0.35) * 1.4))
          : undefined
      );
    }

    this.updateCamera();

    if (t >= EXIT_TOTAL_DURATION) {
      if (!this.closeTriggered) {
        this.closeTriggered = true;
        this.p.vehicle.animateDriverDoor(0, EXIT_CLOSE_SWING_DURATION, 'close', () => {
          this.p.audio.playCarDoorSlam();
        });
      }
      this.finished = true;
      this.p.character.endScriptedPose();
      this.p.onFinished(this.exitStandPos.clone());
    }
  }

  private updateCamera(): void {
    const halfW = this.p.vehicle.config.chassisDimensions[0] * 0.5;
    const desiredPos = this.camPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, halfW + 3.25)
      .addScaledVector(this.fwdDir, -2.05);
    desiredPos.y = this.groundY + 1.92;

    const desiredLook = this.camLook.lerpVectors(this.doorwayStepPos, this.exitStandPos, 0.5);
    desiredLook.y = this.groundY + 1.15;

    this.rayDir.subVectors(desiredPos, desiredLook);
    const rayDist = this.rayDir.length();
    if (rayDist > 0.2) {
      this.rayDir.divideScalar(rayDist);
      const hit = this.p.physics.raycastWorld(desiredLook, this.rayDir, rayDist);
      if (hit) {
        const safeDist = Math.max(1.25, hit.distance - 0.38);
        desiredPos.copy(desiredLook).addScaledVector(this.rayDir, safeDist);
      }
    }
    if (desiredPos.y < this.groundY + 0.85) desiredPos.y = this.groundY + 0.85;

    const blend = smoothstep(0.0, 0.35, this.elapsed);
    this.p.camera.position.lerpVectors(this.camStartPos, desiredPos, blend);
    this.tmpPos.lerpVectors(this.camStartLook, desiredLook, blend);
    this.p.camera.lookAt(this.tmpPos);
  }

  public dispose(): void {
    if (!this.finished) {
      this.finished = true;
      this.p.vehicle.setDriverDoorAngle(0);
      this.p.character.endScriptedPose();
    }
  }
}
