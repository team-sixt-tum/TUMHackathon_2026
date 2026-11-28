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

/** Extra time for sliding across the cabin from the passenger seat to the driver's seat */
const SLIDE_ACROSS_DURATION = 0.55;
/** Clearance kept from the car body while walking around it (corner waypoints) */
const WALK_AROUND_MARGIN = 0.55;
/** A straight walking segment may not come closer to the car body than this */
const WALK_BODY_CLEARANCE = 0.3;
/** Radius of the swept ball that checks a walking segment for walls and other cars */
const WALK_PROBE_RADIUS = 0.25;
const WALK_SPEED = 3.4;
const RUN_SPEED = 5.2;

interface LocalPoint {
  x: number;
  z: number;
}

/** True if the segment a-b passes through the inside of the axis-aligned rectangle |x| < hx, |z| < hz */
function segmentCrossesRect(a: LocalPoint, b: LocalPoint, hx: number, hz: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q > 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dx, a.x + hx) || !clip(dx, hx - a.x) || !clip(-dz, a.z + hz) || !clip(dz, hz - a.z)) return false;
  return t1 - t0 > 1e-4;
}

/**
 * Choreographs a GTA-style vehicle entry sequence for EVERY car (SIXT fleet, police, and ambient traffic):
 *   1. `approach`: Gavin walks to the driver's door handle. Standing on the far side he walks AROUND the
 *      car (shortest free way past the hood or the trunk) instead of passing through it. If both ways
 *      around are blocked (cars parked bumper to bumper, a wall), he uses the passenger door instead.
 *   2. `openDoor`: Gavin reaches out, grips the handle, and pulls the real 3D door open (0° -> 62°)
 *   3. `grab` & `yank` (when a Trachten NPC driver is inside): Gavin leans in through the open doorway,
 *      pulls the driver cleanly out onto the street (from the passenger side: shoves them out of their own
 *      door), and hands them off to NpcSystem's angry -> calm behavior
 *   4. `climb`: Gavin ducks through the open doorway into the seat and swings the 3D door shut (62° -> 0°);
 *      coming in through the passenger door he then slides across to the driver's seat
 */
export class CarjackSequence {
  private elapsed = 0;
  private doorOpened = false;
  private grabTriggered = false;
  private landThudPlayed = false;
  private ejectedHandedOff = false;
  private doorSlammed = false;
  private driverDoorShoved = false;
  private driverDoorSlammed = false;
  private finished = false;
  private camShake = 0;

  private readonly hasDriver: boolean;
  /** 1 = entering through the driver's door (+X), -1 = through the passenger door (-X) and sliding across */
  private readonly side: 1 | -1;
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
  /** lateral distance of the spot beside the door used for entry (on the entry side) */
  private readonly doorStandDist: number;
  private readonly ejectLandDist: number;
  private readonly handleZLocal: number;
  private readonly doorwayZLocal: number;

  /** Walking route to the door in car-local (left, forward) coordinates; [0] is where Gavin stood */
  private readonly path: LocalPoint[] = [];
  private readonly pathCum: number[] = [];
  private readonly pathLength: number;
  private readonly approachRuns: boolean;
  private walkYaw: number;
  private walkY: number;

  // Scratch vectors (zero per-frame heap allocations)
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly leftDir = new THREE.Vector3();
  private readonly fwdDir = new THREE.Vector3();
  /** leftDir on the driver's side, -leftDir when entering through the passenger door */
  private readonly sideDir = new THREE.Vector3();
  private readonly handleStandPos = new THREE.Vector3();
  private readonly openClearPos = new THREE.Vector3();
  private readonly doorwayStepPos = new THREE.Vector3();
  private readonly doorThresholdPos = new THREE.Vector3();
  private readonly ejectLandPos = new THREE.Vector3();
  private readonly climbSeatPos = new THREE.Vector3();
  private readonly passengerSeatPos = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpPos2 = new THREE.Vector3();
  private readonly playerPos = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();

  constructor(private readonly p: CarjackSequenceParams) {
    this.hasDriver = p.driverNpc !== null;

    // Snapshot initial player, NPC, and camera transforms for seamless zero-pop entry
    this.playerStartPos.copy(p.character.root.position);
    this.playerStartYaw = p.character.getYaw();
    this.walkYaw = this.playerStartYaw;
    this.walkY = this.playerStartPos.y;
    if (p.driverNpc) {
      this.seatStartPos.copy(p.driverNpc.root.position);
    }
    this.camStartPos.copy(p.camera.position);
    p.camera.getWorldDirection(this.camStartLook).multiplyScalar(4.0).add(p.camera.position);

    this.readCarFrame();
    const halfW = p.vehicle.config.chassisDimensions[0] * 0.5;
    const halfL = p.vehicle.config.chassisDimensions[2] * 0.5;
    const ez = p.vehicle.config.cockpitEyeOffset[2];

    const roughGroundY = this.probeGround(1, halfW, 0);

    // Wall clearance beside each front door so neither player, open door, nor ejected NPC clips into a building
    const clearance = (side: 1 | -1): number => {
      const dir = this.tmpPos2.copy(this.leftDir).multiplyScalar(side);
      const wallOrigin = this.tmpPos.set(this.carPos.x, roughGroundY + 0.95, this.carPos.z);
      const wallHit = p.physics.raycastWorld(wallOrigin, dir, halfW + 2.5);
      return wallHit ? Math.max(halfW + 0.85, wallHit.distance - 0.35) : halfW + 2.5;
    };
    const driverClear = clearance(1);
    const passengerClear = clearance(-1);
    const driverStandDist = Math.min(halfW + 0.62, driverClear - 0.25);
    const passengerStandDist = Math.min(halfW + 0.62, passengerClear - 0.25);
    this.ejectLandDist = Math.min(halfW + 1.62, driverClear);

    // Stand right beside the rear handle edge so the front-hinged door swings completely clear of Gavin's knee & shoulder
    const doorAnchors = (bounds: { minZ: number; maxZ: number } | null): { handleZ: number; doorwayZ: number } => ({
      handleZ: bounds ? bounds.minZ + Math.min(0.16, (bounds.maxZ - bounds.minZ) * 0.14) : ez - 0.22,
      doorwayZ: bounds ? THREE.MathUtils.lerp(bounds.minZ, bounds.maxZ, 0.30) : ez - 0.08,
    });
    const driverDoor = doorAnchors(p.vehicle.getDriverDoorBounds());
    const passengerDoor = doorAnchors(p.vehicle.getPassengerDoorBounds() ?? p.vehicle.getDriverDoorBounds());

    // ---- Route planning: walk around the car, never through it ----
    const start = this.toLocal(this.playerStartPos);
    const route = this.planRoute(
      start,
      { x: driverStandDist, z: driverDoor.handleZ },
      { x: -passengerStandDist, z: passengerDoor.handleZ },
      halfW,
      halfL,
      roughGroundY
    );
    this.side = route.side;
    this.path.push(...route.path);
    let len = 0;
    this.pathCum.push(0);
    for (let i = 1; i < this.path.length; i++) {
      len += Math.hypot(this.path[i].x - this.path[i - 1].x, this.path[i].z - this.path[i - 1].z);
      this.pathCum.push(len);
    }
    this.pathLength = len;
    this.approachRuns = len > 3.2;

    this.doorStandDist = this.side === 1 ? driverStandDist : passengerStandDist;
    this.handleZLocal = this.side === 1 ? driverDoor.handleZ : passengerDoor.handleZ;
    this.doorwayZLocal = this.side === 1 ? driverDoor.doorwayZ : passengerDoor.doorwayZ;
    this.groundY = this.side === 1 ? roughGroundY : this.probeGround(-1, halfW, roughGroundY);

    // Approach duration: snappy when already next to the door, a real walk/jog when going around the car
    this.computeAnchors();
    this.tApproachEnd = Math.max(
      THREE.MathUtils.clamp(0.16 + len * 0.09, 0.18, 0.36),
      len / (this.approachRuns ? RUN_SPEED : WALK_SPEED)
    );
    this.tOpenDoorEnd = this.tApproachEnd + OPEN_DOOR_DURATION;
    const slide = this.side === -1 ? SLIDE_ACROSS_DURATION : 0;
    if (this.hasDriver) {
      this.tGrabEnd = this.tOpenDoorEnd + GRAB_DURATION;
      this.tYankEnd = this.tGrabEnd + YANK_DURATION;
      this.tTotal = this.tYankEnd + CLIMB_AFTER_YANK_DURATION + slide;
    } else {
      this.tGrabEnd = this.tOpenDoorEnd;
      this.tYankEnd = this.tOpenDoorEnd;
      this.tTotal = this.tOpenDoorEnd + CLIMB_EMPTY_DURATION + slide;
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

  /** True when Gavin gets in through the passenger door and slides across (way to the driver's door blocked) */
  public usesPassengerDoor(): boolean {
    return this.side === -1;
  }

  /** Length of the walking route to the door in meters (debug / tests) */
  public getApproachPathLength(): number {
    return this.pathLength;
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

  private readCarFrame(): void {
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
  }

  private toLocal(world: THREE.Vector3): LocalPoint {
    const dx = world.x - this.carPos.x;
    const dz = world.z - this.carPos.z;
    return {
      x: dx * this.leftDir.x + dz * this.leftDir.z,
      z: dx * this.fwdDir.x + dz * this.fwdDir.z,
    };
  }

  private toWorld(local: LocalPoint, y: number, out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.carPos).addScaledVector(this.leftDir, local.x).addScaledVector(this.fwdDir, local.z);
    out.y = y;
    return out;
  }

  private probeGround(side: 1 | -1, halfW: number, fallback: number): number {
    const probeOrigin = this.tmpPos.set(
      this.carPos.x + this.leftDir.x * side * (halfW + 0.9),
      this.carPos.y + 1.4,
      this.carPos.z + this.leftDir.z * side * (halfW + 0.9)
    );
    const groundHit = this.p.physics.raycastWorld(probeOrigin, DOWN, 4.5);
    return groundHit && groundHit.point.y < 1.5 ? groundHit.point.y : fallback;
  }

  /**
   * Shortest walkable route from where Gavin stands to the driver's door: straight if nothing is in
   * between, else around the hood or the trunk (whichever is shorter and free of walls / other cars).
   * If the driver's door cannot be reached on foot at all, the same search runs to the passenger door.
   */
  private planRoute(
    start: LocalPoint,
    driverTarget: LocalPoint,
    passengerTarget: LocalPoint,
    halfW: number,
    halfL: number,
    groundY: number
  ): { side: 1 | -1; path: LocalPoint[] } {
    const hx = halfW + WALK_BODY_CLEARANCE;
    const hz = halfL + WALK_BODY_CLEARANCE;
    const cx = halfW + WALK_AROUND_MARGIN;
    const cz = halfL + WALK_AROUND_MARGIN;

    // Standing right against the body: step straight out of the clearance zone first
    const lead: LocalPoint[] = [start];
    let from = start;
    if (Math.abs(start.x) < hx && Math.abs(start.z) < hz) {
      const outX = hx + 0.02 - Math.abs(start.x);
      const outZ = hz + 0.02 - Math.abs(start.z);
      from =
        outX < outZ
          ? { x: Math.sign(start.x || 1) * (hx + 0.02), z: start.z }
          : { x: start.x, z: Math.sign(start.z || 1) * (hz + 0.02) };
      lead.push(from);
    }

    // 0 = start, 1..4 = corners (front-left, front-right, rear-right, rear-left), 5 = driver door, 6 = passenger door
    const nodes: LocalPoint[] = [
      from,
      { x: cx, z: cz },
      { x: -cx, z: cz },
      { x: -cx, z: -cz },
      { x: cx, z: -cz },
      driverTarget,
      passengerTarget,
    ];
    const n = nodes.length;
    const probeY = groundY + 0.8;
    const exclude = this.p.vehicle.chassisBody;
    const edgeCache = new Map<number, number>();
    const edge = (a: number, b: number): number => {
      const key = a < b ? a * n + b : b * n + a;
      let w = edgeCache.get(key);
      if (w === undefined) {
        const pa = nodes[a];
        const pb = nodes[b];
        w = Math.hypot(pb.x - pa.x, pb.z - pa.z);
        if (
          segmentCrossesRect(pa, pb, hx, hz) ||
          this.p.physics.isWalkBlocked(
            this.toWorld(pa, probeY, this.tmpPos),
            this.toWorld(pb, probeY, this.tmpPos2),
            WALK_PROBE_RADIUS,
            exclude
          )
        ) {
          w = Infinity;
        }
        edgeCache.set(key, w);
      }
      return w;
    };

    const shortest = (target: number): LocalPoint[] | null => {
      const dist = new Array<number>(n).fill(Infinity);
      const prev = new Array<number>(n).fill(-1);
      const done = new Array<boolean>(n).fill(false);
      dist[0] = 0;
      for (;;) {
        let u = -1;
        for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
        if (u < 0) return null;
        if (u === target) break;
        done[u] = true;
        for (let v = 1; v < n; v++) {
          // the other door is never a stop on the way
          if (done[v] || (v >= 5 && v !== target)) continue;
          const w = edge(u, v);
          if (dist[u] + w < dist[v]) {
            dist[v] = dist[u] + w;
            prev[v] = u;
          }
        }
      }
      const out: LocalPoint[] = [];
      for (let i = target; i > 0; i = prev[i]) out.unshift(nodes[i]);
      return out;
    };

    const toDriver = shortest(5);
    if (toDriver) return { side: 1, path: [...lead, ...toDriver] };
    const toPassenger = shortest(6);
    if (toPassenger) return { side: -1, path: [...lead, ...toPassenger] };
    // Boxed in on every side: keep the old behaviour (straight to the driver's door)
    return { side: 1, path: [start, driverTarget] };
  }

  /** Point at walked distance `s` along the route (world space, y left untouched) + heading of that leg */
  private samplePath(s: number, out: THREE.Vector3): number {
    const last = this.path.length - 1;
    let i = 1;
    while (i < last && this.pathCum[i] < s) i++;
    const a = this.path[i - 1];
    const b = this.path[i];
    const segLen = this.pathCum[i] - this.pathCum[i - 1];
    const k = segLen > 1e-5 ? THREE.MathUtils.clamp((s - this.pathCum[i - 1]) / segLen, 0, 1) : 1;
    const lx = a.x + (b.x - a.x) * k;
    const lz = a.z + (b.z - a.z) * k;
    out.copy(this.carPos).addScaledVector(this.leftDir, lx).addScaledVector(this.fwdDir, lz);
    const wx = this.leftDir.x * (b.x - a.x) + this.fwdDir.x * (b.z - a.z);
    const wz = this.leftDir.z * (b.x - a.x) + this.fwdDir.z * (b.z - a.z);
    return segLen > 1e-5 ? Math.atan2(wx, wz) : this.walkYaw;
  }

  private setEntryDoorAngle(angle: number): void {
    if (this.side === 1) this.p.vehicle.setDriverDoorAngle(angle);
    else this.p.vehicle.setPassengerDoorAngle(angle);
  }

  /** Recomputes door & eject anchor points against the car's live transform */
  private computeAnchors(): { carYaw: number; faceIntoCarYaw: number; ejectFaceCarYaw: number } {
    const { vehicle } = this.p;
    this.readCarFrame();
    this.sideDir.copy(this.leftDir).multiplyScalar(this.side);

    const [ex, ey, ez] = vehicle.config.cockpitEyeOffset;
    const halfW = vehicle.config.chassisDimensions[0] * 0.5;
    const carYaw = vehicle.getYaw();

    // Spot right outside the closed door handle where Gavin reaches out to grab the handle
    this.handleStandPos
      .copy(this.carPos)
      .addScaledVector(this.sideDir, this.doorStandDist)
      .addScaledVector(this.fwdDir, this.handleZLocal);
    this.handleStandPos.y = this.groundY;

    // Natural outward/rearward step as the 3D door swings open past Gavin (zero knee/shoulder clipping!)
    this.openClearPos
      .copy(this.carPos)
      .addScaledVector(this.sideDir, this.doorStandDist + 0.34)
      .addScaledVector(this.fwdDir, this.handleZLocal - 0.26);
    this.openClearPos.y = this.groundY;

    // Spot right inside the open doorway threshold as Gavin steps in
    this.doorwayStepPos
      .copy(this.carPos)
      .addScaledVector(this.sideDir, halfW + 0.14)
      .addScaledVector(this.fwdDir, this.doorwayZLocal);
    this.doorwayStepPos.y = this.groundY;

    // Mid-air arc threshold right outside the driver's door sill when pulling the NPC out (clear behind open door)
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

    // Same spot mirrored onto the passenger seat (first stop when getting in from the passenger side)
    this.passengerSeatPos
      .copy(this.carPos)
      .addScaledVector(this.leftDir, -ex)
      .addScaledVector(this.fwdDir, ez - 0.10);
    this.passengerSeatPos.y = this.climbSeatPos.y;

    const faceIntoCarYaw = Math.atan2(-this.sideDir.x, -this.sideDir.z);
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
    const side = this.side;
    const viaPassenger = side === -1;

    // ---- 1. Walk (around the car if needed) to the door handle ----
    if (t < this.tApproachEnd) {
      const u = THREE.MathUtils.clamp(t / this.tApproachEnd, 0, 1);
      // mostly constant pace with a soft start and stop
      const walked = this.pathLength * THREE.MathUtils.lerp(u, smoothstep(0, 1, u), 0.5);
      const legYaw = this.samplePath(walked, this.tmpPos);
      const distRemaining = this.pathLength - walked;

      // Feet follow the ground (curb -> street) and settle on the door-side ground height at the end
      const groundHit = this.p.physics.raycastWorld(
        this.tmpPos2.set(this.tmpPos.x, this.walkY + 1.2, this.tmpPos.z),
        DOWN,
        3
      );
      const targetY = groundHit ? groundHit.point.y : this.groundY;
      this.walkY += (targetY - this.walkY) * (1 - Math.exp(-14 * stepDt));
      this.tmpPos.y = THREE.MathUtils.lerp(this.walkY, this.groundY, smoothstep(0.8, 1, u));

      const targetYaw = faceIntoCarYaw + side * 0.14;
      const wantYaw = distRemaining > 0.3 ? legYaw : targetYaw;
      this.walkYaw = lerpAngle(this.walkYaw, wantYaw, 1 - Math.exp(-13 * stepDt));
      const yaw = lerpAngle(this.walkYaw, targetYaw, smoothstep(0.86, 1.0, u));

      const moving = distRemaining > 0.08;
      const speed = moving ? (this.approachRuns ? RUN_SPEED : 3.2) : 0;
      this.p.character.updateScriptedPose(
        this.tmpPos,
        yaw,
        moving ? (this.approachRuns && distRemaining > 0.7 ? 'run' : 'walk') : 'idle',
        speed,
        stepDt
      );
      this.p.vehicle.setDriverDoorAngle(
        THREE.MathUtils.lerp(this.initialDoorAngle, viaPassenger ? 0 : this.initialDoorAngle * 0.5, u)
      );

      if (driver) {
        this.updateSeatedDriver(driver, carYaw, smoothstep(0.55, 1.0, u) * 0.25, stepDt);
      }
    }
    // ---- 2. Open the real 3D car door (Gavin grips handle & pulls door open 0° -> 62°) ----
    else if (t < this.tOpenDoorEnd) {
      const u = (t - this.tApproachEnd) / OPEN_DOOR_DURATION;

      // Latch click SFX right as Gavin's hand grips the handle
      if (!this.doorOpened && u >= 0.22) {
        this.doorOpened = true;
        this.p.audio.playCarDoorOpen();
      }

      // Smoothly swing the 3D door open from its start angle -> 62° starting right after handle grip
      const swingU = THREE.MathUtils.clamp((u - 0.22) / 0.78, 0, 1);
      const startAng = viaPassenger ? 0 : this.initialDoorAngle * 0.5;
      const doorAngle = THREE.MathUtils.lerp(startAng, MAX_DOOR_OPEN_RAD, easeOutCubic(swingU));
      this.setEntryDoorAngle(doorAngle);

      // Gavin steps slightly outward & back with the swinging handle so the door clears his body cleanly
      const stepBack = smoothstep(0.24, 0.94, u);
      this.tmpPos.lerpVectors(this.handleStandPos, this.openClearPos, stepBack);
      const yaw = lerpAngle(faceIntoCarYaw + side * 0.14, faceIntoCarYaw - side * 0.06, stepBack);
      this.p.character.updateScriptedPose(
        this.tmpPos,
        yaw,
        'idle',
        0,
        stepDt,
        (root, bones) => applyPlayerCarjackPose(root, bones, 'openDoor', u)
      );

      // Seated Trachten NPC sees the door swing open and whips their head around in shock!
      if (driver) {
        const alarm = THREE.MathUtils.lerp(0.25, 1.0, smoothstep(0.15, 0.9, u));
        this.updateSeatedDriver(driver, carYaw, alarm, stepDt);
      }
    }
    // ---- 3. (If NPC inside) Lean in through open doorway & grab the Trachten driver ----
    else if (driver && t < this.tGrabEnd) {
      const u = (t - this.tOpenDoorEnd) / GRAB_DURATION;
      this.setEntryDoorAngle(MAX_DOOR_OPEN_RAD);

      // Step smoothly forward from openClearPos into the wide-open doorway to grab the driver
      const k = smoothstep(0, 1, u);
      this.tmpPos.lerpVectors(this.openClearPos, this.handleStandPos, k);
      this.tmpPos.addScaledVector(this.sideDir, -0.10 * k);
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

      // Driver flinches away inside the seat as Gavin grabs their collar/jacket
      driver.root.position
        .copy(this.seatStartPos)
        .addScaledVector(this.leftDir, 0.08 * smoothstep(0.35, 1.0, u));
      driver.root.rotation.set(0, carYaw + side * 0.18 * u, 0);
      driver.root.scale.setScalar(TRAFFIC_DRIVER_SEATED_SCALE);
      NpcFactory.setGait(driver, 0);
      driver.mixer.update(stepDt);
      applySeatedDriverPose(driver, 0, 0, 1, 1);
    }
    // ---- 4. (If NPC inside) Yank Trachten NPC cleanly out through the open driver's doorway! ----
    else if (driver && t < this.tYankEnd) {
      const u = (t - this.tGrabEnd) / YANK_DURATION;
      const easeU = smoothstep(0, 1, u);
      this.setEntryDoorAngle(MAX_DOOR_OPEN_RAD);

      if (viaPassenger) {
        // From the passenger side Gavin shoves the driver out of their own door, which flies open
        if (!this.driverDoorShoved) {
          this.driverDoorShoved = true;
          this.p.audio.playCarDoorOpen();
        }
        this.p.vehicle.setDriverDoorAngle(MAX_DOOR_OPEN_RAD * easeOutCubic(u / 0.35));
        this.tmpPos.copy(this.handleStandPos).addScaledVector(this.sideDir, -0.10 - Math.sin(u * Math.PI) * 0.16);
        this.p.character.updateScriptedPose(
          this.tmpPos,
          faceIntoCarYaw,
          'idle',
          0,
          stepDt,
          (root, bones) => applyPlayerCarjackPose(root, bones, 'reach', 1)
        );
      } else {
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
      }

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
    // ---- 5. Climb through the open doorway into the seat & swing the 3D door shut! ----
    else {
      if (driver) {
        this.handoffEjectedDriverIfNeeded(ejectFaceCarYaw);
      }

      const climbStart = this.hasDriver ? this.tYankEnd : this.tOpenDoorEnd;
      const climbDur = Math.max(0.1, this.tTotal - climbStart);
      const u = THREE.MathUtils.clamp((t - climbStart) / climbDur, 0, 1);
      // Via the passenger door the climb is followed by the slide across the cabin
      const slideStart = viaPassenger ? 1 - SLIDE_ACROSS_DURATION / climbDur : 1;
      const cu = THREE.MathUtils.clamp(u / slideStart, 0, 1);
      const seatPos = viaPassenger ? this.passengerSeatPos : this.climbSeatPos;

      const climbFrom = this.hasDriver ? this.handleStandPos : this.openClearPos;
      if (cu < 0.42) {
        const k = smoothstep(0, 0.42, cu);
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
      } else if (u < slideStart) {
        const k = smoothstep(0.42, 1.0, cu);
        this.tmpPos.lerpVectors(this.doorwayStepPos, seatPos, k);
        const yaw = lerpAngle(lerpAngle(faceIntoCarYaw, carYaw, 0.65), carYaw, k);
        this.p.character.updateScriptedPose(
          this.tmpPos,
          yaw,
          'idle',
          0,
          stepDt,
          (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', 0.35 + k * 0.65)
        );
      } else {
        // Push through from the passenger seat over the centre console into the driver's seat
        const k = smoothstep(slideStart, 1.0, u);
        this.tmpPos.lerpVectors(this.passengerSeatPos, this.climbSeatPos, k);
        this.tmpPos.y += Math.sin(k * Math.PI) * 0.07;
        const yaw = carYaw + Math.sin(k * Math.PI) * 0.32;
        this.p.character.updateScriptedPose(
          this.tmpPos,
          yaw,
          'idle',
          0,
          stepDt,
          (root, bones) => applyPlayerCarjackPose(root, bones, 'climb', 1 - Math.sin(k * Math.PI) * 0.25)
        );
      }

      // 3D door stays wide open while Gavin steps in, then accelerates smoothly shut (62° -> 0°)
      const closeU = THREE.MathUtils.clamp((cu - 0.48) / 0.44, 0, 1);
      const doorAngle = MAX_DOOR_OPEN_RAD * (1 - easeInCubic(closeU));
      this.setEntryDoorAngle(doorAngle);

      if (!this.doorSlammed && closeU >= 0.96) {
        this.doorSlammed = true;
        this.setEntryDoorAngle(0);
        this.p.audio.playCarDoorSlam();
      }

      // The driver's door the NPC was shoved out of stays open until Gavin reaches over and pulls it shut
      if (viaPassenger && this.driverDoorShoved) {
        const shutU = THREE.MathUtils.clamp((u - slideStart - (1 - slideStart) * 0.45) / ((1 - slideStart) * 0.5), 0, 1);
        this.p.vehicle.setDriverDoorAngle(MAX_DOOR_OPEN_RAD * (1 - easeInCubic(shutU)));
        if (!this.driverDoorSlammed && shutU >= 0.96) {
          this.driverDoorSlammed = true;
          this.p.vehicle.setDriverDoorAngle(0);
          this.p.audio.playCarDoorSlam();
        }
      }
    }

    // ---- Exterior GTA entry camera (frames the swinging 3D door + Gavin + any pulled-out NPC) ----
    this.updateCamera(stepDt);

    if (t >= this.tTotal) {
      if (driver) {
        this.handoffEjectedDriverIfNeeded(ejectFaceCarYaw);
      }
      this.p.vehicle.setDriverDoorAngle(0);
      this.p.vehicle.setPassengerDoorAngle(0);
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
    // The NPC is only pulled out on the camera's side when Gavin uses the driver's door
    const framesNpc = this.hasDriver && this.side === 1;
    // Ideal GTA exterior entry-side three-quarter angle showing the swinging door clearly
    const desiredPos = this.camPos
      .copy(this.carPos)
      .addScaledVector(this.sideDir, halfW + (framesNpc ? 3.55 : 3.25))
      .addScaledVector(this.fwdDir, framesNpc ? -2.15 : -1.95);
    desiredPos.y = this.groundY + (framesNpc ? 1.98 : 1.88);

    // Look directly at the door (shifting slightly toward the ejected NPC during yank)
    const npcFocusWeight = framesNpc
      ? smoothstep(this.tGrabEnd, this.tYankEnd, this.elapsed) *
        (1 - smoothstep(this.tYankEnd + 0.3, this.tTotal, this.elapsed) * 0.45)
      : 0;
    const desiredLook = this.camLook.lerpVectors(
      this.handleStandPos,
      framesNpc ? this.ejectLandPos : this.doorwayStepPos,
      framesNpc ? 0.22 + npcFocusWeight * 0.35 : 0.38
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

    // While Gavin walks around the car the camera keeps following him as before, then blends from
    // that pose into the cinematic door framing as he arrives (short approaches blend right away)
    const walkDelta = this.playerPos.copy(this.p.character.root.position).sub(this.playerStartPos);
    const blendEnd = Math.max(0.38, this.tApproachEnd);
    const blend = smoothstep(Math.max(0, blendEnd - 0.6), blendEnd, this.elapsed);
    this.tmpPos2.copy(this.camStartPos).add(walkDelta);
    this.p.camera.position.lerpVectors(this.tmpPos2, desiredPos, blend);
    this.tmpPos2.copy(this.camStartLook).add(walkDelta);
    this.tmpPos.lerpVectors(this.tmpPos2, desiredLook, blend);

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
      this.p.vehicle.setPassengerDoorAngle(0);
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
