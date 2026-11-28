import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { VehicleAudioState } from '../audio/GameAudio';
import { VehicleController } from '../vehicles/VehicleController';

export interface DriveOffWaypoint {
  x: number;
  z: number;
}

interface SampledRoutePoint {
  x: number;
  z: number;
  dx: number;
  dz: number;
  yaw: number;
}

/**
 * GTA-style success story finale staged inside the live 3D city:
 * Seats the player inside their newly booked SIXT car on a clear grand boulevard
 * (Ludwigstraße heading north toward Siegestor in Munich, or Ocean Drive in Miami),
 * fires up the engine, launches off the line, and cuts through cinematic shots as
 * the driver cruises off into the distance while the Final Booking Overview is displayed.
 */
export class DriveOffCutsceneScene {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly vehicle: VehicleController;
  private readonly allVehicles: VehicleController[];
  private readonly getCharacterModel: () => THREE.Object3D | null;
  private readonly setShadowFocus: (x: number, z: number) => void;
  private readonly route: DriveOffWaypoint[];
  private readonly cumLen: number[];
  private readonly totalLen: number;
  /** carry on from where the car was left: a short roll that comes to a stop, no boulevard cruise */
  private readonly shortRoll: boolean;
  private braking = false;

  private readonly savedFov: number;
  private readonly savedNear: number;
  private readonly savedCarPos = new THREE.Vector3();
  private readonly savedCarQuat = new THREE.Quaternion();
  private readonly rideHeight: number;
  private readonly hiddenVehicles: VehicleController[] = [];

  private seated: THREE.Object3D | null = null;
  private headBone: THREE.Object3D | null = null;
  private headRest = new THREE.Quaternion();
  private spineBone: THREE.Object3D | null = null;
  private spineRest = new THREE.Quaternion();

  private time = 0;
  private distTraveled = 0;
  private speedMs = 0;
  private wheelSpinAngle = 0;
  private prevShot = -1;
  private craneAnchor = new THREE.Vector3();
  private craneReady = false;

  // Simulated audio state
  private simRpm = 900;
  private simThrottle = 0;
  private simSlip = 0;

  // Scratch vectors/quats
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly pitchQuat = new THREE.Quaternion();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();

  constructor(opts: {
    camera: THREE.PerspectiveCamera;
    vehicle: VehicleController;
    allVehicles: VehicleController[];
    route: DriveOffWaypoint[];
    /** the route starts at the car's own position and is only a short roll to a stop */
    continueFromCar?: boolean;
    getCharacterModel: () => THREE.Object3D | null;
    setShadowFocus: (x: number, z: number) => void;
  }) {
    this.camera = opts.camera;
    this.vehicle = opts.vehicle;
    this.allVehicles = opts.allVehicles;
    this.getCharacterModel = opts.getCharacterModel;
    this.setShadowFocus = opts.setShadowFocus;
    this.shortRoll = opts.continueFromCar === true;

    this.savedFov = this.camera.fov;
    this.savedNear = this.camera.near;
    this.savedCarPos.copy(this.vehicle.visuals.root.position);
    this.savedCarQuat.copy(this.vehicle.visuals.root.quaternion);

    // Use the car's settled ride height (or spawn fallback) so wheels sit cleanly on asphalt
    const rawY = this.savedCarPos.y;
    this.rideHeight = rawY > 0.35 && rawY < 1.5 ? rawY : this.vehicle.config.spawnPosition[1];

    // Build fallback route ahead of the car if none provided
    if (opts.route.length >= 2) {
      this.route = opts.route;
    } else {
      const fwd = this.vehicle.getForwardDirection(new THREE.Vector3());
      const start = this.savedCarPos;
      this.route = [
        { x: start.x, z: start.z },
        { x: start.x + fwd.x * 240, z: start.z + fwd.z * 240 },
      ];
    }

    this.cumLen = [0];
    for (let i = 1; i < this.route.length; i++) {
      const d = Math.hypot(
        this.route[i].x - this.route[i - 1].x,
        this.route[i].z - this.route[i - 1].z
      );
      this.cumLen.push(this.cumLen[i - 1] + Math.max(0.01, d));
    }
    this.totalLen = this.cumLen[this.cumLen.length - 1];

    // Hide any other parked car that might sit directly on our launch lane
    const startPt = this.sampleRoute(0);
    for (const other of this.allVehicles) {
      if (other === this.vehicle) continue;
      const op = other.visuals.root.position;
      if (Math.hypot(op.x - startPt.x, op.z - startPt.z) < 4.5) {
        if (other.visuals.root.visible) {
          other.visuals.root.visible = false;
          this.hiddenVehicles.push(other);
        }
      }
    }

    this.vehicle.visuals.root.visible = true;
    this.camera.near = 0.08;
    this.placeVehicleAtDistance(0, 0);
    this.trySeatDriver();
    this.update(0.001);
  }

  public replay(): void {
    this.time = 0;
    this.distTraveled = 0;
    this.speedMs = 0;
    this.wheelSpinAngle = 0;
    this.prevShot = -1;
    this.craneReady = false;
    this.braking = false;
    this.placeVehicleAtDistance(0, 0);
  }

  public getElapsed(): number {
    return this.time;
  }

  public getVehicle(): VehicleController {
    return this.vehicle;
  }

  /** Safe road pose where the player takes over when clicking "Keep Cruising" */
  public getHandoverPose(): { x: number; y: number; z: number; yaw: number } {
    // a short roll hands the car over exactly where the scene left it
    const safeDist = this.shortRoll
      ? this.distTraveled
      : Math.min(Math.max(18, this.distTraveled), Math.max(18, this.totalLen - 30));
    const pt = this.sampleRoute(safeDist);
    return {
      x: pt.x,
      y: this.rideHeight + 0.15,
      z: pt.z,
      yaw: pt.yaw,
    };
  }

  public getAudioState(): VehicleAudioState {
    // Gently pull back engine & radio during the celebratory stinger so the outro mix stays clean
    const stingerWindow = this.time < 3.2;
    return {
      active: true,
      inside: false,
      electric: this.vehicle.isElectric,
      cylinders: this.vehicle.cylinders,
      rpm: this.simRpm,
      throttle: this.simThrottle,
      speed: this.speedMs,
      slip: this.simSlip,
      engineScale: stingerWindow ? 0.65 : 0.85,
      radioScale: stingerWindow ? 0.2 : 0.65,
    };
  }

  private sampleRoute(s: number): SampledRoutePoint {
    const clamped = Math.max(0, Math.min(this.totalLen - 0.01, s));
    let i = 0;
    while (i < this.cumLen.length - 2 && this.cumLen[i + 1] < clamped) i++;
    const segLen = Math.max(0.001, this.cumLen[i + 1] - this.cumLen[i]);
    const t = Math.max(0, Math.min(1, (clamped - this.cumLen[i]) / segLen));
    const a = this.route[i];
    const b = this.route[i + 1];
    const dx = (b.x - a.x) / segLen;
    const dz = (b.z - a.z) / segLen;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      dx,
      dz,
      yaw: Math.atan2(dx, dz),
    };
  }

  private placeVehicleAtDistance(s: number, pitchRad: number): SampledRoutePoint {
    const pt = this.sampleRoute(s);
    this.carPos.set(pt.x, this.rideHeight, pt.z);
    this.carQuat.setFromAxisAngle(this.upVec, pt.yaw);
    if (Math.abs(pitchRad) > 0.0001) {
      this.pitchQuat.setFromAxisAngle(this.xAxis, pitchRad);
      this.carQuat.multiply(this.pitchQuat);
    }
    this.vehicle.visuals.root.position.copy(this.carPos);
    this.vehicle.visuals.root.quaternion.copy(this.carQuat);
    this.vehicle.visuals.root.updateMatrixWorld(true);

    // Spin wheels proportionally to distance traveled
    if (!this.vehicle.visuals.isExternalModel) {
      for (let i = 0; i < 4; i++) {
        const wheelPivot = this.vehicle.visuals.wheelNodes[i];
        if (!wheelPivot) continue;
        wheelPivot.rotation.set(0, 0, 0);
        const spinChild = wheelPivot.getObjectByName(`WheelSpin_${i}`);
        if (spinChild) spinChild.rotation.x = this.wheelSpinAngle;
      }
      this.vehicle.visuals.brakeLightMat.emissiveIntensity = this.time < 0.55 || this.braking ? 2.4 : 0.65;
      this.vehicle.visuals.reverseLightMat.emissiveIntensity = 0.05;
    } else {
      for (let i = 0; i < 4; i++) {
        const node = this.vehicle.visuals.wheelNodes[i];
        if (!node || node.name.startsWith('VirtualWheel_')) continue;
        node.rotation.order = 'YXZ';
        node.rotation.y = 0;
        node.rotation.x = this.wheelSpinAngle;
      }
    }

    return pt;
  }

  private rotateInRootSpace(
    bone: THREE.Object3D,
    rootQuat: THREE.Quaternion,
    axis: THREE.Vector3,
    angle: number
  ): void {
    const axisWorld = axis.clone().applyQuaternion(rootQuat).normalize();
    const parentQuat = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
    const axisInParent = axisWorld.applyQuaternion(parentQuat.invert()).normalize();
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axisInParent, angle));
    bone.updateMatrixWorld(true);
  }

  /** Seat a cloned player character inside the booked car with both hands on the wheel */
  private trySeatDriver(): void {
    const source = this.getCharacterModel();
    if (!source) return;

    const seated = SkeletonUtils.clone(source);
    seated.name = 'OutroSeatedDriver';
    seated.visible = true;
    const carRoot = this.vehicle.visuals.root;
    carRoot.add(seated);
    seated.position.set(0, 0, 0);
    seated.quaternion.identity();
    seated.updateMatrixWorld(true);

    const bones = new Map<string, THREE.Object3D>();
    seated.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const key = o.name.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');
        if (!bones.has(key)) bones.set(key, o);
      }
      if (o instanceof THREE.Mesh) o.frustumCulled = false;
    });

    const rootQuat = seated.getWorldQuaternion(new THREE.Quaternion());
    const X = new THREE.Vector3(1, 0, 0);
    const bend = (name: string, axis: THREE.Vector3, deg: number) => {
      const bone = bones.get(name);
      if (bone) this.rotateInRootSpace(bone, rootQuat, axis, THREE.MathUtils.degToRad(deg));
    };
    const aim = (name: string, childName: string, dir: [number, number, number]) => {
      const bone = bones.get(name);
      const child = bones.get(childName);
      if (!bone || !child) return;
      bone.updateWorldMatrix(true, true);
      const from = child
        .getWorldPosition(new THREE.Vector3())
        .sub(bone.getWorldPosition(new THREE.Vector3()))
        .normalize();
      const to = new THREE.Vector3(...dir).normalize().applyQuaternion(rootQuat);
      const delta = new THREE.Quaternion().setFromUnitVectors(from, to);
      const world = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
      const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.copy(parentInv.multiply(world));
      bone.updateWorldMatrix(false, true);
    };

    // Seated driving posture: upright back, legs forward to pedals, both hands on the steering wheel
    bend('Spine', X, -10);
    aim('LeftUpLeg', 'LeftLeg', [0.1, -0.1, 1]);
    aim('RightUpLeg', 'RightLeg', [-0.1, -0.1, 1]);
    aim('LeftLeg', 'LeftFoot', [0, -0.8, 0.6]);
    aim('RightLeg', 'RightFoot', [0, -0.8, 0.6]);
    aim('LeftArm', 'LeftForeArm', [0.14, -0.55, 0.8]);
    aim('LeftForeArm', 'LeftHand', [-0.26, 0.14, 1]);
    aim('RightArm', 'RightForeArm', [-0.14, -0.55, 0.8]);
    aim('RightForeArm', 'RightHand', [0.26, 0.14, 1]);
    bend('Neck', X, 4);
    bend('Head', X, 5);

    // Align driver's head to this specific car's measured cockpit eye point
    const head = bones.get('Head');
    const [ex, ey, ez] = this.vehicle.config.cockpitEyeOffset;
    const eyeWorld = new THREE.Vector3(ex, ey, ez)
      .applyQuaternion(carRoot.quaternion)
      .add(carRoot.position);
    if (head) {
      const headWorld = head.getWorldPosition(new THREE.Vector3());
      const delta = eyeWorld.clone().sub(headWorld);
      delta.y -= 0.1;
      const localDelta = carRoot.worldToLocal(
        carRoot.getWorldPosition(new THREE.Vector3()).add(delta)
      );
      seated.position.add(localDelta);
      seated.updateMatrixWorld(true);
      this.headBone = head;
      this.headRest.copy(head.quaternion);
    }

    const spine = bones.get('Spine1') ?? bones.get('Spine');
    if (spine) {
      this.spineBone = spine;
      this.spineRest.copy(spine.quaternion);
    }

    this.seated = seated;
    source.visible = false;
  }

  public update(dt: number): void {
    this.time += dt;
    if (!this.seated) this.trySeatDriver();

    // ---- 1. Drive velocity & gear simulation
    const t = this.time;
    const launchEnd = 0.65;
    let targetSpeed = 0;
    let launchSquat = 0;

    if (t < launchEnd) {
      // Engine rev-up on the line before dropping the clutch
      targetSpeed = 0;
      const revNorm = t / launchEnd;
      this.simThrottle = 0.25 + 0.65 * revNorm;
      this.simRpm = 950 + revNorm * 2800 + Math.sin(t * 28) * 140;
      this.simSlip = 0;
      launchSquat = Math.sin(t * 26) * 0.0025;
    } else if (t < 2.8) {
      // Punchy launch & 1st -> 2nd shift
      const u = (t - launchEnd) / (2.8 - launchEnd);
      const eased = u * u * (3 - 2 * u);
      targetSpeed = 16.5 * eased;
      this.simThrottle = 0.95;
      // Brief tire chirp right at takeoff
      this.simSlip = t < 1.15 ? Math.max(0, 1 - (t - launchEnd) / 0.5) * 0.65 : 0;
      // Simulated 1st -> 2nd upshift dip around t = 1.9s
      const gearProgress = t < 1.85 ? (t - launchEnd) / 1.2 : (t - 1.85) / 1.1;
      this.simRpm = 2400 + Math.min(1, gearProgress) * 3900;
      launchSquat = -0.024 * Math.sin(Math.min(1, u * 1.4) * Math.PI);
    } else {
      // Smooth boulevard cruise down Ludwigstraße
      targetSpeed = 18.2;
      this.simThrottle = 0.55;
      this.simSlip = 0;
      const gear3 = Math.min(1, (t - 2.8) / 3.5);
      this.simRpm = 2600 + gear3 * 1900;
      launchSquat = Math.sin(t * 2.2) * 0.003;
    }

    this.braking = false;
    if (this.shortRoll) {
      // An easy pull-away, then brake smoothly to a stop at the end of the short route
      targetSpeed = Math.min(targetSpeed, 8.5);
      const remaining = Math.max(0, this.totalLen - 1 - this.distTraveled);
      const brakeSpeed = Math.sqrt(2 * 2.4 * remaining);
      if (t >= launchEnd && brakeSpeed < targetSpeed) {
        targetSpeed = brakeSpeed;
        this.braking = true;
        this.simThrottle = 0;
        this.simSlip = 0;
        this.simRpm = 900 + Math.min(1, this.speedMs / 8.5) * 1300;
        launchSquat = 0.012 * Math.min(1, this.speedMs / 4);
      } else if (t >= launchEnd) {
        this.simSlip = 0;
        this.simRpm = Math.min(this.simRpm, 3400);
      }
    }

    this.speedMs += (targetSpeed - this.speedMs) * Math.min(1, 5 * dt);
    if (this.braking && this.speedMs < 0.05) this.speedMs = 0;
    this.distTraveled += this.speedMs * dt;

    if (this.shortRoll) {
      this.distTraveled = Math.min(this.distTraveled, this.totalLen - 0.5);
    } else {
      // Loop gracefully back onto the boulevard if left open for a very long time
      const maxCruise = Math.max(80, this.totalLen - 20);
      if (this.distTraveled > maxCruise) {
        this.distTraveled = 20;
      }
    }

    const wheelR = Math.max(0.28, this.vehicle.config.physics.wheelRadius);
    this.wheelSpinAngle += (this.speedMs * dt) / wheelR;

    const pt = this.placeVehicleAtDistance(this.distTraveled, launchSquat);

    // Subtle driver idle life (head glance + breathing)
    if (this.spineBone) {
      const breathe = Math.sin(t * 2.1) * 0.01;
      this.spineBone.quaternion
        .copy(this.spineRest)
        .multiply(this.tmpQuat.setFromAxisAngle(this.xAxis, breathe));
    }
    if (this.headBone) {
      const glance = Math.sin(t * 0.65) * 0.06;
      const bob = Math.sin(t * 3.8) * 0.012;
      this.tmpEuler.set(bob, glance, 0);
      this.headBone.quaternion
        .copy(this.headRest)
        .multiply(this.tmpQuat.setFromEuler(this.tmpEuler));
    }

    // ---- 2. Multi-shot GTA Finale Camera
    // Shot 0 (0..2.6s): Low rear-quarter launch hero right past the SIXT station
    // Shot 1 (2.6..6.0s): Driver-window / front-quarter tracking shot (framed left of right dossier)
    // Shot 2 (6.0..10.2s): Iconic GTA crane pull-away — camera rises as car drives off toward Siegestor!
    // Shot 3 (10.2s+): Sweeping high aerial chase cruising down Munich indefinitely
    const shot = t < 2.6 ? 0 : t < 6.0 ? 1 : t < 10.2 ? 2 : 3;
    let fov = 42;

    if (shot === 0 && this.shortRoll) {
      // Front-quarter hero: the car pulls away from where it was left, the finish gate behind it
      const u = Math.min(1, t / 2.6);
      this.tmpA
        .set(THREE.MathUtils.lerp(2.5, 3.1, u), THREE.MathUtils.lerp(0.85, 1.1, u), THREE.MathUtils.lerp(5.4, 6.6, u))
        .applyQuaternion(this.carQuat)
        .add(this.carPos);
      this.tmpB.set(0, 0.8, 0.4).applyQuaternion(this.carQuat).add(this.carPos);
      this.rightVec.subVectors(this.tmpB, this.tmpA).setY(0).normalize().cross(this.upVec).normalize();
      this.tmpB.addScaledVector(this.rightVec, 0.95);
      this.camPos.copy(this.tmpA);
      this.camLook.copy(this.tmpB);
      fov = THREE.MathUtils.lerp(40, 44, u);
    } else if (shot === 0) {
      const u = Math.min(1, t / 2.6);
      const localX = THREE.MathUtils.lerp(-2.5, -3.4, u);
      const localY = THREE.MathUtils.lerp(0.88, 1.18, u);
      const localZ = THREE.MathUtils.lerp(-4.2, -5.8, u);
      this.tmpA.set(localX, localY, localZ).applyQuaternion(this.carQuat).add(this.carPos);
      this.tmpB.set(0.15, 0.72, 1.4).applyQuaternion(this.carQuat).add(this.carPos);
      this.camPos.copy(this.tmpA);
      this.camLook.copy(this.tmpB);
      fov = THREE.MathUtils.lerp(39, 46, u);
    } else if (shot === 1) {
      const u = Math.min(1, (t - 2.6) / 3.4);
      // Tracking alongside front-left quarter (framed slightly left so the right-hand dossier stays clear!)
      const localX = THREE.MathUtils.lerp(3.2, 2.75, u);
      const localY = THREE.MathUtils.lerp(1.18, 1.08, u);
      const localZ = THREE.MathUtils.lerp(3.6, 2.1, u);
      this.tmpA.set(localX, localY, localZ).applyQuaternion(this.carQuat).add(this.carPos);
      this.tmpB.set(0.0, 0.86, 0.35).applyQuaternion(this.carQuat).add(this.carPos);
      // Shift look slightly right of camera view so car sits left-of-center
      this.rightVec
        .subVectors(this.tmpB, this.tmpA)
        .setY(0)
        .normalize()
        .cross(this.upVec)
        .normalize();
      this.tmpB.addScaledVector(this.rightVec, 0.95);
      this.camPos.copy(this.tmpA);
      this.camLook.copy(this.tmpB);
      fov = 38;
    } else if (shot === 2) {
      // Iconic GTA ending crane shot: camera anchors on the boulevard and cranes up as car drives away!
      const u = Math.min(1, (t - 6.0) / 4.2);
      const easeOut = 1 - Math.pow(1 - u, 2.4);
      if (this.prevShot !== 2 || !this.craneReady) {
        // Place camera slightly behind-left of where the car is at t = 6.0s
        this.craneAnchor
          .set(-3.2, 1.5, -5.2)
          .applyQuaternion(this.carQuat)
          .add(this.carPos);
        this.craneReady = true;
      }
      this.camPos.copy(this.craneAnchor);
      this.camPos.y = THREE.MathUtils.lerp(1.5, 9.8, easeOut);
      // Drift gently along boulevard at ~25% of car speed so the car visibly pulls away into the distance!
      this.camPos.x += pt.dx * u * 12;
      this.camPos.z += pt.dz * u * 12;

      this.tmpB.copy(this.carPos);
      this.tmpB.y += 1.05;
      this.rightVec
        .subVectors(this.tmpB, this.camPos)
        .setY(0)
        .normalize()
        .cross(this.upVec)
        .normalize();
      this.tmpB.addScaledVector(this.rightVec, 2.2);
      this.camLook.copy(this.tmpB);
      fov = THREE.MathUtils.lerp(42, 48, easeOut);
    } else {
      // Shot 3: Sweeping elevated aerial chase cruising down Munich indefinitely
      const u = t - 10.2;
      const sway = Math.sin(u * 0.25) * 2.8;
      this.tmpA
        .set(-4.2 + sway, 4.4 + Math.sin(u * 0.18) * 0.5, -9.8)
        .applyQuaternion(this.carQuat)
        .add(this.carPos);
      this.tmpB.set(0, 0.9, 3.2).applyQuaternion(this.carQuat).add(this.carPos);
      this.rightVec
        .subVectors(this.tmpB, this.tmpA)
        .setY(0)
        .normalize()
        .cross(this.upVec)
        .normalize();
      this.tmpB.addScaledVector(this.rightVec, 2.4);

      if (this.prevShot !== 3) {
        this.camPos.copy(this.tmpA);
        this.camLook.copy(this.tmpB);
      } else {
        const k = 1 - Math.exp(-3.2 * dt);
        this.camPos.lerp(this.tmpA, k);
        this.camLook.lerp(this.tmpB, k);
      }
      fov = 44;
    }

    this.prevShot = shot;

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - fov) > 0.02) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    this.setShadowFocus(this.carPos.x, this.carPos.z);
  }

  public dispose(restoreCarTransform = false): void {
    if (this.seated) {
      this.seated.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
      });
      this.seated.removeFromParent();
      this.seated = null;
    }
    const source = this.getCharacterModel();
    if (source) source.visible = true;

    for (const v of this.hiddenVehicles) {
      v.visuals.root.visible = true;
    }
    this.hiddenVehicles.length = 0;

    if (restoreCarTransform) {
      this.vehicle.visuals.root.position.copy(this.savedCarPos);
      this.vehicle.visuals.root.quaternion.copy(this.savedCarQuat);
    }

    this.camera.fov = this.savedFov;
    this.camera.near = this.savedNear;
    this.camera.updateProjectionMatrix();
  }
}
