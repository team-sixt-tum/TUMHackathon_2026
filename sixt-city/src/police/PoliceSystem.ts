import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { loadSharedGltf, prefetchSharedGltf } from '../engine/gltfLoader';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';
import { VehicleConfig } from '../types/game';
import { GameMap, SpawnPose } from '../world/GameMap';
import { loadVehicleVisualsShared } from '../vehicles/VehicleAssetLoader';
import { VehicleController } from '../vehicles/VehicleController';
import { VehicleManager } from '../vehicles/VehicleManager';
import { BuiltVehicleVisuals } from '../vehicles/ProceduralVehicleBuilder';
import { FootPatrol } from './FootPatrol';
import {
  NpcBumpEvent,
  NpcBumpState,
  NpcSolidCollider,
  pickBumpLine,
  PlayerMotionSnapshot,
} from '../npcs/npcBump';
import { OFFICER_MODELS, Officer, OfficerFactory } from './officers';
import { Obstacle, PatrolDriver, WHEELBASE } from './PatrolDriver';
import { applyPoliceLook } from './policeLivery';
import { ParkedCarBatch, ParkedCarBuilder } from '../vehicles/ParkedCarBatch';
import {
  makeRng,
  patrolCarCount,
  PARKED_DURATION,
  PATROL_EDGE_MARGIN,
  POLICE_CAR_MODEL,
  POLICE_OFFICER_STANDING_MODEL,
  policeSettings,
  PULL_OVER_INTERVAL,
  START_PARKED_SHARE,
} from './policeConfig';
import { sampleLaneAtDistance, TrafficNetwork } from './TrafficNetwork';
import {
  AiCollisionAgent,
  OBB_LENGTH_PAD,
  OBB_WIDTH_PAD,
} from '../traffic/vehicleCollision';
import { restingRideHeight, staticSuspensionLength } from '../vehicles/rideHeight';

/** Patrol cars only leave the kerb / officers only appear while the player is this far away */
const UNSEEN_DISTANCE = 38;

/** BMW 320i patrol car; physics like the M340i of the fleet, a little tamer */
export const POLICE_CAR_CONFIG: VehicleConfig = {
  id: 'police-bmw-320i',
  displayName: 'Polizei BMW 320i xDrive',
  brand: 'BMW',
  category: 'Sedan',
  dailyPrice: 0,
  tagline: 'Streifenwagen der Polizei München',
  specs: { horsepower: 184, zeroToHundred: '7.4 s', seats: 5, transmission: '8-Speed Auto', fuel: 'Petrol' },
  modelPath: POLICE_CAR_MODEL,
  scale: [1, 1, 1],
  rotation: [0, 0, 0],
  positionOffset: [0, 0, 0],
  cockpitEyeOffset: [0.37, 0.36, -0.22],
  steeringWheelZone: { center: [0.37, 0.09, 0.36], radius: 0.21, maxZ: 0.46, splitByVolume: true },
  chassisDimensions: [1.86, 0.8, 4.71],
  wheelPositions: [[-0.85, -0.14, 1.42], [0.85, -0.14, 1.42], [-0.85, -0.14, -1.42], [0.85, -0.14, -1.42]],
  bodyStyle: 'coupe',
  primaryColor: '#1f4fa8',
  accentColor: '#e8ecf2',
  interiorColor: '#1c1c1e',
  spawnPosition: [0, 0.82, 0],
  spawnYaw: 0,
  physics: {
    mass: 1620, engineForce: 6200, reverseForce: 3300, maxBrakeForce: 160, handbrakeForce: 200,
    maxSpeedKmh: 150, maxSteerAngle: 0.52, highSpeedSteerAngle: 0.19, steerSpeed: 6.0,
    suspensionStiffness: 45, suspensionDamping: 5.1, suspensionCompression: 4.3,
    suspensionRestLength: 0.35, maxSuspensionTravel: 0.23, wheelRadius: 0.34, wheelWidth: 0.25,
    frictionSlip: 3.0, driftFrictionSlip: 1.15, centerOfMassYOffset: -0.27, antiRollStrength: 1800,
  },
  isPolice: true,
};

/** Car body height above the road while an AI drives it (same as a settled physics car) */
const ROOT_Y = restingRideHeight(POLICE_CAR_CONFIG);
const POLICE_HALF_LENGTH = POLICE_CAR_CONFIG.chassisDimensions[2] * 0.5;
const POLICE_HALF_WIDTH = POLICE_CAR_CONFIG.chassisDimensions[0] * 0.5;

interface Patrol {
  id: number;
  driver: PatrolDriver;
  visuals: BuiltVehicleVisuals;
  /** kinematic body while the AI drives */
  body: RAPIER.RigidBody | null;
  /** real drivable car while it stands at the kerb */
  controller: VehicleController | null;
  parkPose: { x: number; z: number; yaw: number } | null;
  /** seconds until the next pull-over (driving) or until it may leave (parked) */
  timer: number;
  /** the player took this car: it is an ordinary car from now on */
  stolen: boolean;
  crew: THREE.Group;
  /** rigged seated officers inside the car (empty when the simple stand-ins are used) */
  crewOfficers: Officer[];
  standing: THREE.Object3D[];
  standingMeta: Array<{
    baseX: number;
    baseZ: number;
    yaw: number;
    bump: NpcBumpState;
    collider: NpcSolidCollider;
  }>;
  prev: { x: number; z: number; yaw: number };
  curr: { x: number; z: number; yaw: number };
  pitch: number;
  roll: number;
  spin: number;
  steer: number;
  /** while the AI drives: the static body baked into one mesh per material (see ParkedCarBatch) */
  batch: ParkedCarBatch | null;
  baking: ParkedCarBuilder | null;
  collisionDirty: boolean;
}

/** Time per frame spent baking a driving patrol car */
const PATROL_BAKE_BUDGET_MS = 3;

/**
 * Police patrols: BMW patrol cars with two officers each drive the Munich streets on the right
 * lane, turn cleanly at junctions and now and then pull over to the kerb. While a car stands
 * there it is a normal drivable car (the player can take it); otherwise it drives on.
 * POLICE_NPC_COUNT / POLICE_SEED in policeConfig.ts control how many and where.
 */
export class PoliceSystem {
  private readonly patrols: Patrol[] = [];
  private net: TrafficNetwork | null = null;
  private rng: () => number = Math.random;
  private officerTemplate: THREE.Object3D | null = null;
  private readonly officers = new OfficerFactory();
  private readonly footPatrols: FootPatrol[] = [];
  private readonly obstacles: Obstacle[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  /** officer models and patrol-car visuals, built ahead by prepare() */

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager
  ) {}

  /** Shared Munich lane graph (reused by civilian TrafficSystem so the graph is built only once) */
  public getNetwork(): TrafficNetwork | null {
    return this.net;
  }

  /** Number of officers and cars actually placed */
  public getInfo(): { cars: number; parked: number; stolen: number; officers: number; footPatrols: number; lanes: number; baked: number } {
    return {
      baked: this.patrols.filter((p) => p.batch).length,
      cars: this.patrols.length,
      parked: this.patrols.filter((p) => p.controller && !p.stolen).length,
      stolen: this.patrols.filter((p) => p.stolen).length,
      officers: this.patrols.length * 2 + this.footPatrols.length * 2,
      footPatrols: this.footPatrols.length,
      lanes: this.net?.lanes.length ?? 0,
    };
  }

  /** Debug: positions, states and speeds of all patrol cars */
  public getPatrols(): Array<{ x: number; z: number; state: string; kmh: number }> {
    return this.patrols.map((p) => {
      const pose = p.driver.getPose();
      return { x: Math.round(pose.x), z: Math.round(pose.z), state: p.stolen ? 'stolen' : p.driver.state, kmh: Math.round(pose.speed * 3.6) };
    });
  }

  /**
   * Debug / tests: drives `cars` extra AI drivers for `seconds` of game time on the same network
   * (no physics, no visuals) and reports how cleanly they drove.
   */
  public simulate(seconds = 300, cars = 6, seed = 99): Record<string, number> {
    const net = this.net;
    if (!net) return {};
    const rng = makeRng(seed);
    // lane centre lines in a coarse grid for distance checks
    const cell = 25;
    const grid = new Map<number, number[]>();
    for (const l of net.lanes) {
      for (let i = 0; i < l.pts.length - 2; i += 2) {
        // register the segment in every cell it passes (sampled every 5 m)
        const ax = l.pts[i], az = l.pts[i + 1], bx = l.pts[i + 2], bz = l.pts[i + 3];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 5));
        const keys = new Set<number>();
        for (let j = 0; j <= n; j++) {
          keys.add(Math.floor((ax + ((bx - ax) * j) / n) / cell) * 100003 + Math.floor((az + ((bz - az) * j) / n) / cell));
        }
        for (const k of keys) {
          let list = grid.get(k);
          if (!list) grid.set(k, (list = []));
          list.push(ax, az, bx, bz);
        }
      }
    }
    const distToLanes = (x: number, z: number) => {
      let best = Infinity;
      const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
      for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
        const list = grid.get(ix * 100003 + iz);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 4) {
          const ax = list[i], az = list[i + 1], dx = list[i + 2] - ax, dz = list[i + 3] - az;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
          best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
        }
      }
      return best;
    };
    const good = net.lanes.filter((l) => l.length > 45);
    const drivers = Array.from({ length: cars }, (_, i) =>
      new PatrolDriver(net, makeRng(seed + i * 31), good[Math.floor(rng() * good.length)], 0.4)
    );
    const dt = 1 / 30;
    let dist = 0, maxDev = 0, devSum = 0, devN = 0, maxYawRate = 0, maxLat = 0, maxDecel = 0, stuckTime = 0, uTurns = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    // where the sharpest turn of the run happened
    let sharpestX = 0, sharpestZ = 0;
    const prev = drivers.map((d) => d.getPose());
    for (let t = 0; t < seconds; t += dt) {
      drivers.forEach((d, i) => {
        d.update(dt, []);
        const p = d.getPose();
        const step = Math.hypot(p.x - prev[i].x, p.z - prev[i].z);
        dist += step;
        let dy = p.yaw - prev[i].yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        if (Math.abs(dy) / dt > maxYawRate) {
          maxYawRate = Math.abs(dy) / dt;
          sharpestX = p.x;
          sharpestZ = p.z;
        }
        if (Math.abs(dy) > 2.5) uTurns++;
        maxLat = Math.max(maxLat, Math.abs(p.lateral));
        maxDecel = Math.max(maxDecel, -p.accel);
        if (p.speed < 0.3) stuckTime += dt;
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
        if (Math.round(t * 30) % 15 === 0 && d.state === 'driving') {
          const dev = distToLanes(p.x, p.z);
          maxDev = Math.max(maxDev, dev);
          devSum += dev;
          devN++;
        }
        prev[i] = p;
      });
    }
    return {
      seconds, cars, km: +(dist / 1000).toFixed(2), avgKmh: +((dist / seconds / cars) * 3.6).toFixed(1),
      maxLaneDeviation: +maxDev.toFixed(2), avgLaneDeviation: +(devSum / Math.max(1, devN)).toFixed(3),
      maxYawRateDegS: +((maxYawRate * 180) / Math.PI).toFixed(1), maxLateralAccel: +maxLat.toFixed(2),
      maxDecel: +maxDecel.toFixed(2), stoppedSecondsPerCar: +(stuckTime / cars).toFixed(1), suddenFlips: uTurns,
      minX: Math.round(minX), maxX: Math.round(maxX), minZ: Math.round(minZ), maxZ: Math.round(maxZ),
      sharpestTurnX: Math.round(sharpestX), sharpestTurnZ: Math.round(sharpestZ),
    };
  }

  /** Debug: where the foot patrols are (leader position, heading) */
  public getFootPatrols(): Array<{ x: number; z: number; yaw: number }> {
    return this.footPatrols.map((f) => {
      const r = f.roots[0];
      return { x: +r.position.x.toFixed(1), z: +r.position.z.toFixed(1), yaw: +r.rotation.y.toFixed(2) };
    });
  }

  public getRoots(): THREE.Object3D[] {
    return [...this.patrols.map((p) => p.visuals.root), ...this.footPatrols.flatMap((f) => f.roots)];
  }

  /** Representative roots (1 patrol car + up to 2 distinct foot-patrol officers) for fast GPU prewarm */
  public getPrewarmRoots(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    if (this.patrols.length > 0) {
      out.push(this.patrols[0].visuals.root);
      if (this.patrols[0].standing[0]) out.push(this.patrols[0].standing[0]);
    }
    if (this.footPatrols.length > 0) {
      out.push(...this.footPatrols[0].roots.slice(0, 2));
    }
    return out;
  }

  /** Kick off network downloads for all police assets so they are ready when init() runs */
  public static prefetchAssets(): void {
    prefetchSharedGltf(POLICE_CAR_MODEL);
    prefetchSharedGltf(POLICE_OFFICER_STANDING_MODEL);
    for (const url of OFFICER_MODELS) prefetchSharedGltf(url);
  }

  public async init(map: GameMap, playerSpawn: SpawnPose, onProgress?: (done: number, total: number) => void): Promise<void> {
    if (!map.getTrafficRoads) return;
    const { count, seed } = policeSettings();
    const pairs = Math.floor(count / 2);
    const cars = patrolCarCount(count);
    if (cars === 0) return;
    this.rng = makeRng(seed);
    this.net = new TrafficNetwork(map.getTrafficRoads(PATROL_EDGE_MARGIN));
    if (this.net.lanes.length === 0) return;

    const starts = this.pickStarts(cars, playerSpawn);
    // Load standing officer, rigged officers, and the single prepared police-car template in parallel
    const [, , firstCarVisuals] = await Promise.all([
      this.loadOfficer(),
      this.officers.load(),
      starts.length > 0 ? loadVehicleVisualsShared(POLICE_CAR_CONFIG, applyPoliceLook) : Promise.resolve(null),
    ]);

    let done = 0;
    for (let idx = 0; idx < starts.length; idx++) {
      const s = starts[idx];
      const visuals =
        idx === 0 && firstCarVisuals
          ? firstCarVisuals
          : await loadVehicleVisualsShared(POLICE_CAR_CONFIG, applyPoliceLook);
      // like the rental fleet: the car's shadow comes from its one-mesh shadow proxy only
      visuals.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o !== visuals.shadowProxy) o.castShadow = false;
      });
      // hidden cabin triangles (shared geometry: culled once, cached per model)
      await this.vehicles.processVisuals(visuals, POLICE_CAR_CONFIG);
      this.scene.add(visuals.root);
      const patrolId = 1 + idx;
      const driver = new PatrolDriver(this.net, makeRng(seed * 7919 + done + 1), s.lane, s.fraction, {
        id: patrolId,
        halfLength: POLICE_HALF_LENGTH,
        halfWidth: POLICE_HALF_WIDTH,
        bypassWaitSeconds: 4.5,
        staticObstacles: this.physics.obstacleGrid,
      });
      const pose = driver.getPose();
      const { group: crew, officers: crewOfficers } = this.buildCrew(done);
      visuals.root.add(crew);
      const p: Patrol = {
        id: patrolId,
        driver,
        visuals,
        body: null,
        controller: null,
        parkPose: null,
        timer: this.randomIn(PULL_OVER_INTERVAL) * (0.3 + this.rng() * 0.7),
        stolen: false,
        crew,
        crewOfficers,
        standing: [this.cloneOfficer(), this.cloneOfficer()],
        standingMeta: [
          { baseX: 0, baseZ: 0, yaw: 0, bump: new NpcBumpState(), collider: new NpcSolidCollider(this.physics, 0, -50, 0) },
          { baseX: 0, baseZ: 0, yaw: 0, bump: new NpcBumpState(), collider: new NpcSolidCollider(this.physics, 0, -50, 0) },
        ],
        prev: { x: pose.x, z: pose.z, yaw: pose.yaw },
        curr: { x: pose.x, z: pose.z, yaw: pose.yaw },
        pitch: 0,
        roll: 0,
        spin: 0,
        steer: 0,
        batch: null,
        baking: null,
        collisionDirty: false,
      };
      for (let si = 0; si < p.standing.length; si++) {
        p.standing[si].visible = false;
        p.standing[si].rotation.order = 'YXZ';
        p.standingMeta[si].collider.sync(0, -50, 0, false);
        this.scene.add(p.standing[si]);
      }
      this.patrols.push(p);
      if (this.rng() < START_PARKED_SHARE) {
        driver.parkNow();
        this.park(p, true);
      } else {
        this.createKinematicBody(p);
      }
      this.placeVisuals(p, 1);
      onProgress?.(++done, starts.length);
    }
    this.spawnFootPatrols(pairs - this.patrols.length, playerSpawn, seed);
  }

  /** officer pairs without a car walk the pavements (needs the rigged officer models) */
  private spawnFootPatrols(n: number, spawn: SpawnPose, seed: number): void {
    if (n <= 0 || !this.officers.ready || !this.net) return;
    const net = this.net;
    const rng = makeRng(seed * 104729 + 17);
    const eligible = net.lanes.filter((l) => l.length >= 30 && l.roadClass >= 1);
    const nearPool = eligible.filter((l) => {
      const d = Math.hypot(l.pts[0] - spawn.x, l.pts[1] - spawn.z);
      return d >= 18 && d <= 105;
    });
    const cityPool = eligible.filter((l) => {
      const d = Math.hypot(l.pts[0] - spawn.x, l.pts[1] - spawn.z);
      return d >= 40 && d <= 290;
    });
    const fallbackPool = eligible.length > 0 ? eligible : net.lanes;
    const used: Array<[number, number]> = [];
    // Place the first two foot patrols right near the player / SIXT station so walking officers are clearly visible
    const nearTarget = Math.min(2, n);
    for (let i = 0, attempt = 0; i < n && attempt < 400; attempt++) {
      // small road networks run out of free spots around the station: then anywhere on the map will do
      const crowded = attempt >= 200;
      const pool = crowded ? fallbackPool : i < nearTarget && nearPool.length > 0 ? nearPool : cityPool.length > 0 ? cityPool : fallbackPool;
      const minGap = i < nearTarget ? 36 : 68;
      const lane = pool[Math.floor(rng() * pool.length)];
      const x = lane.pts[0], z = lane.pts[1];
      if (used.some(([ux, uz]) => Math.hypot(ux - x, uz - z) < minGap)) continue;
      const a = this.officers.create(i * 2);
      const b = this.officers.create(i * 2 + 1);
      if (!a || !b) return;
      const fp = new FootPatrol(net, makeRng(seed + 7 * i + 3), lane, [a, b], this.physics);
      for (const r of fp.roots) this.scene.add(r);
      this.footPatrols.push(fp);
      used.push([x, z]);
      i++;
    }
  }

  /** per rendered frame: walking officers, distant police culling, and crews' seated pose */
  public update(dt: number): void {
    this.updateBaking();
    const player = this.playerPos();
    const motion = this.playerMotion();
    for (const f of this.footPatrols) {
      const r0 = f.roots[0];
      const dist = player ? Math.hypot(r0.position.x - player.x, r0.position.z - player.z) : 0;
      const visible = dist < 210;
      for (const r of f.roots) r.visible = visible;
      if (dist < 190) f.update(dt, player, motion, this.onBumpCallback ?? undefined);
    }
    for (const p of this.patrols) {
      for (let si = 0; si < p.standing.length; si++) {
        const o = p.standing[si];
        const meta = p.standingMeta[si];
        if (!o.visible) {
          meta.collider.sync(0, -50, 0, false);
          continue;
        }
        const res = meta.bump.step(dt, meta.baseX, meta.baseZ, 0, meta.yaw, motion);
        o.position.set(res.x, res.stepBobY, res.z);
        o.rotation.set(res.bonePose.spinePitch * 0.25, res.yaw, res.bonePose.spineRoll * 0.25);
        meta.collider.sync(res.x, 0, res.z, true);
        if (res.bumped && this.onBumpCallback) {
          this.onBumpCallback({
            speaker: 'POLIZEI',
            line: pickBumpLine(this.rng),
            strength: res.strength,
          });
        }
      }
      if (!p.controller && !p.stolen && player) {
        const dist = Math.hypot(p.curr.x - player.x, p.curr.z - player.z);
        p.visuals.root.visible = dist < 260;
        p.crew.visible = dist < 55;
        if (dist > 55 || p.crewOfficers.length === 0) continue;
      } else if (!p.crew.visible || p.crewOfficers.length === 0) {
        continue;
      } else if (player && Math.hypot(p.curr.x - player.x, p.curr.z - player.z) > 55) {
        continue;
      }
      for (const o of p.crewOfficers) {
        o.mixer.update(dt);
        OfficerFactory.applySeated(o);
      }
    }
  }

  private randomIn([a, b]: [number, number]): number {
    return a + (b - a) * this.rng();
  }

  /** start lanes: long enough, far from the player spawn and from each other */
  private pickStarts(n: number, spawn: SpawnPose): Array<{ lane: TrafficNetwork['lanes'][number]; fraction: number }> {
    const net = this.net!;
    const good = net.lanes.filter((l) => l.length > 45 && l.roadClass >= 1);
    const pool = good.length > 0 ? good : net.lanes;
    const out: Array<{ lane: TrafficNetwork['lanes'][number]; fraction: number; x: number; z: number }> = [];
    for (let attempt = 0; attempt < 600 && out.length < n; attempt++) {
      const lane = pool[Math.floor(this.rng() * pool.length)];
      const fraction = 0.3 + this.rng() * 0.3;
      const startDist = Math.max(POLICE_HALF_LENGTH + 1, Math.min(lane.length - 10, lane.length * fraction)) + WHEELBASE;
      const sample = sampleLaneAtDistance(lane, Math.min(lane.length - 1, startDist));
      const x = sample.x;
      const z = sample.z;
      const minSpread = attempt < 400 ? 160 : 60;
      if (Math.hypot(x - spawn.x, z - spawn.z) < 110) continue;
      if (out.some((o) => Math.hypot(o.x - x, o.z - z) < minSpread)) continue;
      out.push({ lane, fraction, x, z });
    }
    return out;
  }

  /* ------------------------------------------------------------------ officers */

  private async loadOfficer(): Promise<void> {
    try {
      const gltf = await loadSharedGltf(POLICE_OFFICER_STANDING_MODEL);
      const model = gltf.scene.clone(true);
      const box = new THREE.Box3().setFromObject(model);
      // stand on the ground, 1.82 m tall
      const s = 1.82 / Math.max(0.1, box.max.y - box.min.y);
      model.scale.setScalar(s);
      model.position.y = -box.min.y * s;
      model.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      const holder = new THREE.Group();
      holder.add(model);
      this.officerTemplate = holder;
    } catch (err) {
      console.info('[police] standing officer model missing, parked cars stay without officers outside', err);
      this.officerTemplate = null;
    }
  }

  private cloneOfficer(): THREE.Object3D {
    return this.officerTemplate ? this.officerTemplate.clone(true) : new THREE.Group();
  }

  /**
   * The two officers in the car: rigged models in a seated pose (driver on the left, co-driver on
   * the right). Falls back to simple figures when the rigged models are missing.
   */
  private buildCrew(index: number): { group: THREE.Group; officers: Officer[] } {
    const group = new THREE.Group();
    group.name = 'PoliceCrew';
    const officers: Officer[] = [];
    if (this.officers.ready) {
      for (const [i, side] of [[0, 0.37], [1, -0.37]] as const) {
        const o = this.officers.create(index + i);
        if (!o) continue;
        // hips on the seat: about 0.45 m above the road, root sits at the chassis centre (ROOT_Y)
        o.root.position.set(side, 0.45 - ROOT_Y - 0.92, -0.32);
        o.root.scale.setScalar(0.96);
        OfficerFactory.setGait(o, 0);
        o.mixer.update(0);
        OfficerFactory.applySeated(o);
        group.add(o.root);
        officers.push(o);
      }
      if (officers.length === 2) return { group, officers };
    }
    const uniform = new THREE.MeshStandardMaterial({ color: '#1b2233', roughness: 0.8 });
    const skin = new THREE.MeshStandardMaterial({ color: '#d7a98a', roughness: 0.7 });
    const torsoGeo = new THREE.CapsuleGeometry(0.19, 0.28, 4, 10);
    const headGeo = new THREE.SphereGeometry(0.105, 14, 10);
    const capGeo = new THREE.CylinderGeometry(0.125, 0.115, 0.07, 14);
    for (const side of [0.37, -0.37]) {
      const torso = new THREE.Mesh(torsoGeo, uniform);
      torso.position.set(side, 0.0, -0.2);
      torso.rotation.x = -0.18;
      const head = new THREE.Mesh(headGeo, skin);
      head.position.set(side, 0.33, -0.15);
      const cap = new THREE.Mesh(capGeo, uniform);
      cap.position.set(side, 0.43, -0.15);
      group.add(torso, head, cap);
    }
    return { group, officers: [] };
  }

  /** the two officers stand on the pavement next to the parked car, facing the road */
  private placeStandingOfficers(p: Patrol): void {
    const pose = p.parkPose!;
    const fx = Math.sin(pose.yaw), fz = Math.cos(pose.yaw);
    // right of the car = towards the kerb: (-fz, fx)
    const rx = -fz, rz = fx;
    const spots: Array<[number, number]> = [[1.6, 1.85], [-0.9, 2.05]];
    p.standing.forEach((o, i) => {
      const [along, side] = spots[i];
      const bx = pose.x + fx * along + rx * side;
      const bz = pose.z + fz * along + rz * side;
      const byaw = Math.atan2(-rx, -rz) + (i === 0 ? 0.5 : -0.4);
      const meta = p.standingMeta[i];
      meta.baseX = bx;
      meta.baseZ = bz;
      meta.yaw = byaw;
      meta.bump.offsetX = 0;
      meta.bump.offsetZ = 0;
      meta.bump.velX = 0;
      meta.bump.velZ = 0;
      meta.bump.staggerTimer = 0;
      meta.bump.recoilTimer = 0;
      meta.bump.yawOffset = 0;
      o.rotation.order = 'YXZ';
      o.position.set(bx, 0, bz);
      // face the car / the street
      o.rotation.set(0, byaw, 0);
      o.visible = true;
      meta.collider.sync(bx, 0, bz, true);
    });
  }

  /* ------------------------------------------------------------------ physics */

  private createKinematicBody(p: Patrol): void {
    const pose = p.driver.getPose();
    const half = pose.yaw / 2;
    const body = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(pose.x, ROOT_Y, pose.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
    );
    const [w, h, l] = POLICE_CAR_CONFIG.chassisDimensions;
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, l / 2)
        .setTranslation(0, POLICE_CAR_CONFIG.physics.centerOfMassYOffset, 0)
        .setCollisionGroups(
          makeCollisionGroups(
            COLLISION_GROUP_VEHICLE,
            COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
          )
        ),
      body
    );
    p.body = body;
  }

  /**
   * A patrol driven by the AI never changes shape: its body is baked (one mesh per material, a few
   * ms per frame). Wheels and crew stay live. Parked or taken it is a real car again (dents!).
   */
  private updateBaking(): void {
    for (const p of this.patrols) {
      const driving = !p.controller && !p.stolen && p.body !== null;
      if (!driving) this.unbake(p);
    }
    // one car at a time: continue the running bake, or start the next one
    let job = this.patrols.find((p) => p.baking);
    if (!job) {
      job = this.patrols.find((p) => !p.batch && !p.controller && !p.stolen && p.body !== null);
      if (!job) return;
      const v = job.visuals;
      const exclude = new Set<THREE.Object3D>([job.crew, ...v.wheelNodes]);
      if (v.shadowProxy) exclude.add(v.shadowProxy);
      if (v.steeringWheelNode) exclude.add(v.steeringWheelNode);
      if (v.driverDoorPivot) exclude.add(v.driverDoorPivot);
      if (v.passengerDoorPivot) exclude.add(v.passengerDoorPivot);
      job.baking = ParkedCarBatch.start(v.root, exclude, 'patrol');
    }
    const res = job.baking!.step(PATROL_BAKE_BUDGET_MS);
    if (res === 'pending') return;
    job.baking = null;
    job.batch = res;
  }

  private unbake(p: Patrol): void {
    p.baking?.abort();
    p.baking = null;
    p.batch?.dispose();
    p.batch = null;
  }

  /** the AI stops at the kerb: hand the car to physics so the player can drive it */
  private park(p: Patrol, atStart = false): void {
    this.unbake(p);
    const pose = p.driver.getPose();
    if (p.body) {
      this.physics.world.removeRigidBody(p.body);
      p.body = null;
    }
    p.parkPose = { x: pose.x, z: pose.z, yaw: pose.yaw };
    const cfg: VehicleConfig = { ...POLICE_CAR_CONFIG, spawnPosition: [pose.x, 0.82, pose.z], spawnYaw: pose.yaw };
    p.controller = new VehicleController(cfg, p.visuals, this.physics);
    this.vehicles.addVehicle(p.controller);
    p.timer = this.randomIn(PARKED_DURATION);
    // officers get out only where nobody sees them appear
    if (atStart || this.playerDistance(pose.x, pose.z) > UNSEEN_DISTANCE) {
      p.crew.visible = false;
      this.placeStandingOfficers(p);
    }
  }

  /** leave the kerb again if nobody touched the car */
  private tryResume(p: Patrol): void {
    const c = p.controller!;
    const pos = c.getPosition(this.tmp);
    const pose = p.parkPose!;
    if (this.playerDistance(pos.x, pos.z) < UNSEEN_DISTANCE) {
      p.timer = 4;
      return;
    }
    const moved = Math.hypot(pos.x - pose.x, pos.z - pose.z) > 1.2 || Math.abs(angleDiff(c.getYaw(), pose.yaw)) > 0.25;
    if (moved || !this.vehicles.removeVehicle(c)) {
      // pushed or driven away: it is just a car now
      this.markStolen(p);
      return;
    }
    c.detachPhysics();
    p.controller = null;
    p.parkPose = null;
    p.crew.visible = true;
    for (let si = 0; si < p.standing.length; si++) {
      p.standing[si].visible = false;
      p.standingMeta[si].collider.sync(0, -50, 0, false);
    }
    p.driver.resume();
    this.createKinematicBody(p);
    p.timer = this.randomIn(PULL_OVER_INTERVAL);
  }

  private markStolen(p: Patrol): void {
    this.unbake(p);
    p.stolen = true;
    p.crew.visible = false;
  }

  private playerPos: () => THREE.Vector3 | null = () => null;
  private playerMotion: () => PlayerMotionSnapshot | null = () => null;
  private onBumpCallback: ((ev: NpcBumpEvent) => void) | null = null;
  private extraPedestrians: () => Array<{ x: number; z: number }> = () => [];
  private extraVehicles: () => Obstacle[] = () => [];

  public setPlayerSource(fn: () => THREE.Vector3 | null): void {
    this.playerPos = fn;
  }

  public setPlayerMotionSource(fn: () => PlayerMotionSnapshot | null): void {
    this.playerMotion = fn;
  }

  public setOnBump(fn: (ev: NpcBumpEvent) => void): void {
    this.onBumpCallback = fn;
  }

  public setExtraPedestriansSource(fn: () => Array<{ x: number; z: number }>): void {
    this.extraPedestrians = fn;
  }

  public setExtraVehiclesSource(fn: () => Obstacle[]): void {
    this.extraVehicles = fn;
  }

  /** Live driving patrol cars with heading for civilian traffic obstacle avoidance */
  public getVehicleObstacles(): Obstacle[] {
    const out: Obstacle[] = [];
    for (const p of this.patrols) {
      if (p.body && !p.controller && !p.stolen) {
        const pose = p.driver.getPose();
        out.push({
          id: p.id,
          x: pose.x,
          z: pose.z,
          r: POLICE_HALF_LENGTH,
          hw: POLICE_HALF_WIDTH,
          fx: Math.sin(pose.yaw),
          fz: Math.cos(pose.yaw),
          speed: p.driver.getSpeed(),
          isVehicle: true,
        });
      }
    }
    return out;
  }

  /** Appends all active driving patrol cars into the shared AI OBB collision solver list */
  public collectCollisionAgents(out: AiCollisionAgent[]): void {
    for (let i = 0; i < this.patrols.length; i++) {
      const p = this.patrols[i];
      p.collisionDirty = false;
      if (!p.body || p.controller || p.stolen) continue;
      const fx = Math.sin(p.curr.yaw);
      const fz = Math.cos(p.curr.yaw);
      const vel = p.driver.getWorldVelocityXZ();
      const speed = p.driver.getSpeed();
      const agent: AiCollisionAgent = {
        id: p.id,
        x: p.curr.x,
        z: p.curr.z,
        yaw: p.curr.yaw,
        fx,
        fz,
        hl: POLICE_HALF_LENGTH + OBB_LENGTH_PAD,
        hw: POLICE_HALF_WIDTH + OBB_WIDTH_PAD,
        holdForPlayer: false,
        stationary: speed < 0.35,
        speed,
        vx: vel.vx,
        vz: vel.vz,
        dirty: false,
        applySeparation(sx: number, sz: number, allowForwardS: boolean) {
          p.driver.applySeparation(sx, sz, allowForwardS);
          const pose = p.driver.getPose();
          agent.x = pose.x;
          agent.z = pose.z;
          p.collisionDirty = true;
        },
        applyImpact(
          dvx: number,
          dvz: number,
          closingSpeed: number,
          hitFromFront: boolean,
          pitchJolt: number,
          rollJolt: number
        ) {
          p.driver.applyImpact(dvx, dvz, closingSpeed, hitFromFront);
          const vNow = p.driver.getWorldVelocityXZ();
          agent.speed = p.driver.getSpeed();
          agent.vx = vNow.vx;
          agent.vz = vNow.vz;
          p.pitch = THREE.MathUtils.clamp(p.pitch + pitchJolt, -0.075, 0.075);
          p.roll = THREE.MathUtils.clamp(p.roll + rollJolt, -0.07, 0.07);
          p.collisionDirty = true;
        },
      };
      out.push(agent);
    }
  }

  /** Syncs any driving patrol car adjusted by the OBB collision solver back into curr & Rapier */
  public syncAfterCollision(): void {
    for (let i = 0; i < this.patrols.length; i++) {
      const p = this.patrols[i];
      if (!p.collisionDirty || !p.body || p.controller || p.stolen) continue;
      p.collisionDirty = false;
      const pose = p.driver.getPose();
      p.curr = { x: pose.x, z: pose.z, yaw: pose.yaw };
      const half = pose.yaw / 2;
      p.body.setNextKinematicTranslation({ x: pose.x, y: ROOT_Y, z: pose.z });
      p.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
  }

  /** Live patrol car & foot patrol positions for civilian NPC collision avoidance */
  public getObstacleList(): Array<{ x: number; z: number; r: number; isVehicle: boolean }> {
    const out: Array<{ x: number; z: number; r: number; isVehicle: boolean }> = [];
    for (const p of this.patrols) {
      if (p.body) {
        const pose = p.driver.getPose();
        out.push({ x: pose.x, z: pose.z, r: 2.3, isVehicle: true });
      }
    }
    for (const f of this.footPatrols) {
      for (const r of f.roots) out.push({ x: r.position.x, z: r.position.z, r: 0.48, isVehicle: false });
    }
    return out;
  }

  private playerDistance(x: number, z: number): number {
    const p = this.playerPos();
    return p ? Math.hypot(p.x - x, p.z - z) : Infinity;
  }

  /** one fixed physics step (before world.step) */
  public stepPhysics(dt: number): void {
    if (this.patrols.length === 0) return;
    // obstacles: every physics car (incl. the player's) and the player on foot
    const obstacles = this.obstacles;
    obstacles.length = 0;
    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      const yaw = v.getYaw();
      obstacles.push({
        x: pos.x,
        z: pos.z,
        r: v.config.chassisDimensions[2] * 0.5,
        hw: v.config.chassisDimensions[0] * 0.5,
        fx: Math.sin(yaw),
        fz: Math.cos(yaw),
        speed: Math.abs(v.getSpeedMs()),
        isVehicle: true,
      });
    }
    const player = this.playerPos();
    if (player) obstacles.push({ x: player.x, z: player.z, r: 0.5, hw: 0.5, isVehicle: false });
    for (const f of this.footPatrols) {
      for (const r of f.roots) obstacles.push({ x: r.position.x, z: r.position.z, r: 0.5, hw: 0.5, isVehicle: false });
    }
    for (const ped of this.extraPedestrians()) {
      obstacles.push({ x: ped.x, z: ped.z, r: 0.5, hw: 0.5, isVehicle: false });
    }
    for (const veh of this.extraVehicles()) {
      obstacles.push(veh);
    }
    for (const p of this.patrols) {
      if (p.body && !p.controller && !p.stolen) {
        const pose = p.driver.getPose();
        obstacles.push({
          id: p.id,
          x: pose.x,
          z: pose.z,
          r: POLICE_HALF_LENGTH,
          hw: POLICE_HALF_WIDTH,
          fx: Math.sin(pose.yaw),
          fz: Math.cos(pose.yaw),
          speed: p.driver.getSpeed(),
          isVehicle: true,
        });
      }
    }

    for (const p of this.patrols) {
      if (p.stolen) continue;
      if (p.controller) {
        if (this.vehicles.getActiveVehicle() === p.controller) {
          this.markStolen(p);
          continue;
        }
        p.timer -= dt;
        if (p.timer <= 0) this.tryResume(p);
        continue;
      }
      // PatrolDriver skips self cleanly via exact numeric id (never blind-skipping overlapping neighbors)
      p.driver.update(dt, obstacles);
      if (p.driver.state === 'parked') {
        this.park(p);
        continue;
      }
      p.timer -= dt;
      if (p.timer <= 0) {
        const ok = p.driver.requestPullOver((x, z) => this.isKerbFree(x, z, p));
        p.timer = ok ? this.randomIn(PULL_OVER_INTERVAL) : 6;
      }
      const pose = p.driver.getPose();
      p.prev = p.curr;
      p.curr = { x: pose.x, z: pose.z, yaw: pose.yaw };
      const half = pose.yaw / 2;
      p.body!.setNextKinematicTranslation({ x: pose.x, y: ROOT_Y, z: pose.z });
      p.body!.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
      // body pitch / roll from acceleration (smoothed), wheel spin and steering
      p.pitch += (THREE.MathUtils.clamp(-pose.accel * 0.007, -0.03, 0.03) - p.pitch) * 0.08;
      p.roll += (THREE.MathUtils.clamp(pose.lateral * 0.006, -0.025, 0.025) - p.roll) * 0.08;
      p.spin += (pose.speed * dt) / POLICE_CAR_CONFIG.physics.wheelRadius;
      p.steer = pose.steer;
    }
  }

  private isKerbFree(x: number, z: number, self: Patrol): boolean {
    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      if (Math.hypot(pos.x - x, pos.z - z) < 10) return false;
    }
    for (const p of this.patrols) {
      if (p === self) continue;
      const pose = p.driver.getPose();
      if (Math.hypot(pose.x - x, pose.z - z) < 12) return false;
    }
    return true;
  }

  /** render-rate update: interpolated pose, wheels and body motion of the AI-driven cars */
  public updateVisuals(alpha: number): void {
    for (const p of this.patrols) {
      if (p.controller || p.stolen) continue;
      this.placeVisuals(p, alpha);
    }
  }

  private placeVisuals(p: Patrol, alpha: number): void {
    if (p.controller) return;
    const x = p.prev.x + (p.curr.x - p.prev.x) * alpha;
    const z = p.prev.z + (p.curr.z - p.prev.z) * alpha;
    const yaw = p.prev.yaw + angleDiff(p.curr.yaw, p.prev.yaw) * alpha;
    const root = p.visuals.root;
    root.position.set(x, ROOT_Y, z);
    this.euler.set(p.pitch, yaw, p.roll);
    root.quaternion.setFromEuler(this.euler);
    const wp = POLICE_CAR_CONFIG.wheelPositions;
    p.visuals.wheelNodes.forEach((node, i) => {
      if (node.name.startsWith('VirtualWheel_')) return;
      const spinChild = node.getObjectByName(`WheelSpin_${i}`);
      if (spinChild) {
        node.position.set(wp[i][0], wp[i][1] - staticSuspensionLength(POLICE_CAR_CONFIG), wp[i][2]);
        node.rotation.set(0, i < 2 ? p.steer : 0, 0);
        spinChild.rotation.x = p.spin;
      } else {
        node.rotation.order = 'YXZ';
        node.rotation.y = i < 2 ? p.steer : 0;
        node.rotation.x = p.spin;
      }
    });
    root.getWorldQuaternion(this.tmpQ);
  }

  public dispose(): void {
    for (const p of this.patrols) {
      this.unbake(p);
      if (p.body) {
        this.physics.world.removeRigidBody(p.body);
        p.body = null;
      }
      if (p.controller && !p.stolen) {
        this.vehicles.removeVehicle(p.controller);
        p.controller.detachPhysics();
        p.controller = null;
      }
      for (const o of p.crewOfficers) {
        o.mixer.stopAllAction();
        o.root.traverse((obj) => {
          if (obj instanceof THREE.SkinnedMesh) obj.skeleton.dispose();
        });
      }
      this.scene.remove(p.visuals.root);
      for (const o of p.standing) this.scene.remove(o);
      for (const m of p.standingMeta) m.collider.dispose();
    }
    this.patrols.length = 0;
    for (const f of this.footPatrols) {
      f.dispose();
      for (const r of f.roots) this.scene.remove(r);
    }
    this.footPatrols.length = 0;
  }
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
