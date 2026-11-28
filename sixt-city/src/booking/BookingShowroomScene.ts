import * as THREE from 'three';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { VehicleController } from '../vehicles/VehicleController';

export type BookingCameraAngle = 'hero' | 'profile' | 'cabin' | 'wide';

interface AngleSpec {
  /** Base azimuth angle around the car in car-local space (0 = dead ahead, PI = behind) */
  azimuth: number;
  /** Gentle sinusoidal orbit sweep amplitude in radians */
  orbitAmp: number;
  /** Orbit speed in rad/s */
  orbitSpeed: number;
  /** Multiplier on vehicle length (or absolute minimum distance in metres) */
  distFactor: number;
  minDist: number;
  height: number;
  fov: number;
  /** Screen-right look offset (metres) so the car sits cleanly left of the right-hand console */
  rightOffset: number;
  lookY: number;
  /** Look inside cabin near cockpit eye */
  cabinFocus?: boolean;
}

const ANGLE_SPECS: Record<BookingCameraAngle, AngleSpec> = {
  hero: {
    azimuth: 0.62,
    orbitAmp: 0.24,
    orbitSpeed: 0.22,
    distFactor: 1.18,
    minDist: 5.3,
    height: 1.32,
    fov: 40,
    rightOffset: 1.15,
    lookY: 0.62,
  },
  profile: {
    azimuth: 1.48,
    orbitAmp: 0.22,
    orbitSpeed: 0.2,
    distFactor: 1.24,
    minDist: 5.7,
    height: 1.18,
    fov: 38,
    rightOffset: 1.25,
    lookY: 0.56,
  },
  cabin: {
    azimuth: 1.12,
    orbitAmp: 0.12,
    orbitSpeed: 0.26,
    distFactor: 0.58,
    minDist: 2.65,
    height: 1.28,
    fov: 36,
    rightOffset: 0.58,
    lookY: 0.92,
    cabinFocus: true,
  },
  wide: {
    azimuth: -0.78,
    orbitAmp: 0.3,
    orbitSpeed: 0.16,
    distFactor: 1.48,
    minDist: 6.8,
    height: 2.05,
    fov: 44,
    rightOffset: 1.45,
    lookY: 0.68,
  },
};

/**
 * Live 3D showroom camera staged around the selected vehicle inside the open world.
 * Frames the car slightly left of center so the right-hand GTA booking console never blocks it,
 * smoothly glides between camera angles as the player moves through booking stages,
 * and avoids clipping into Munich facades via Rapier raycasts.
 */
export class BookingShowroomScene {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly vehicle: VehicleController;
  private readonly physics: PhysicsWorld;
  private readonly setShadowFocus: (x: number, z: number) => void;
  private readonly glowLight: THREE.PointLight | null;

  private readonly savedFov: number;
  private readonly savedNear: number;
  private readonly savedLightColor = new THREE.Color();

  private angle: BookingCameraAngle = 'hero';
  private time = 0;
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private currentFov: number;

  // Scratch vectors
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly localOffset = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly eyePos = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(opts: {
    camera: THREE.PerspectiveCamera;
    vehicle: VehicleController;
    physics: PhysicsWorld;
    glowLight?: THREE.PointLight;
    setShadowFocus: (x: number, z: number) => void;
  }) {
    this.camera = opts.camera;
    this.vehicle = opts.vehicle;
    this.physics = opts.physics;
    this.glowLight = opts.glowLight ?? null;
    this.setShadowFocus = opts.setShadowFocus;

    this.savedFov = this.camera.fov;
    this.savedNear = this.camera.near;
    this.currentFov = this.camera.fov;
    if (this.glowLight) this.savedLightColor.copy(this.glowLight.color);

    // Start smoothly from the current live camera position so opening booking feels seamless
    this.currentPos.copy(this.camera.position);
    this.vehicle.getPosition(this.currentLook);
    this.currentLook.y += 0.65;

    this.camera.near = 0.12;
    this.camera.updateProjectionMatrix();
  }

  public setAngle(angle: BookingCameraAngle): void {
    this.angle = angle;
  }

  public getVehicle(): VehicleController {
    return this.vehicle;
  }

  public update(dt: number): void {
    this.time += dt;
    const spec = ANGLE_SPECS[this.angle];

    this.vehicle.getPosition(this.carPos);
    this.vehicle.getQuaternion(this.carQuat);

    const carLen = this.vehicle.config.chassisDimensions[2];
    const dist = Math.max(spec.minDist, carLen * spec.distFactor);
    const theta = spec.azimuth + Math.sin(this.time * spec.orbitSpeed) * spec.orbitAmp;

    // Position in car-local space (+Z forward, +X left/right)
    this.localOffset
      .set(Math.sin(theta) * dist, spec.height, Math.cos(theta) * dist)
      .applyQuaternion(this.carQuat);
    this.targetPos.copy(this.carPos).add(this.localOffset);

    if (spec.cabinFocus) {
      this.vehicle.getCockpitEyeWorldPosition(this.eyePos);
      this.targetLook.copy(this.eyePos);
      this.targetLook.y -= 0.08;
    } else {
      this.targetLook.copy(this.carPos);
      this.targetLook.y += spec.lookY;
    }

    // Offset look target slightly to camera-right so the car sits in the left/center hero frame
    this.camRight
      .subVectors(this.targetLook, this.targetPos)
      .setY(0)
      .normalize()
      .cross(this.upVec)
      .normalize();
    this.targetLook.addScaledVector(this.camRight, spec.rightOffset);

    // Avoid clipping into Munich building walls
    this.rayDir.subVectors(this.targetPos, this.carPos);
    const rayDist = this.rayDir.length();
    if (rayDist > 0.3) {
      this.rayDir.divideScalar(rayDist);
      const origin = this.carPos.clone().add(new THREE.Vector3(0, 0.85, 0));
      const hit = this.physics.raycastWorld(origin, this.rayDir, rayDist);
      if (hit) {
        const safe = Math.max(2.1, hit.distance - 0.5);
        this.targetPos.copy(origin).addScaledVector(this.rayDir, safe);
      }
    }
    if (this.targetPos.y < 0.72) this.targetPos.y = 0.72;

    const k = 1 - Math.exp(-3.4 * dt);
    this.currentPos.lerp(this.targetPos, k);
    this.currentLook.lerp(this.targetLook, k);
    this.currentFov += (spec.fov - this.currentFov) * k;

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Warm subtle cabin fill during the Driver ID cabin close-up
    if (this.glowLight) {
      const targetGlow = spec.cabinFocus ? 0.65 : 0;
      this.glowLight.intensity += (targetGlow - this.glowLight.intensity) * Math.min(1, 5 * dt);
      if (this.glowLight.intensity > 0.01) {
        this.vehicle.getCockpitEyeWorldPosition(this.eyePos);
        this.glowLight.position.copy(this.eyePos).add(new THREE.Vector3(0, 0.14, 0));
        this.glowLight.color.set('#ffd6b0');
      }
    }

    this.setShadowFocus(this.carPos.x, this.carPos.z);
  }

  public dispose(): void {
    if (this.glowLight) {
      this.glowLight.intensity = 0;
      this.glowLight.color.copy(this.savedLightColor);
    }
    this.camera.fov = this.savedFov;
    this.camera.near = this.savedNear;
    this.camera.updateProjectionMatrix();
  }
}
