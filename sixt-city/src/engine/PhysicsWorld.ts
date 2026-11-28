import RAPIER from '@dimforge/rapier3d-compat';
import { StaticObstacleGrid } from './StaticObstacleGrid';
import * as THREE from 'three';


export const COLLISION_GROUP_WORLD = 0x0001;
export const COLLISION_GROUP_VEHICLE = 0x0002;
export const COLLISION_GROUP_PLAYER = 0x0004;
export const COLLISION_GROUP_PROP = 0x0008;

export function makeCollisionGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface DynamicPropRecord {
  body: RAPIER.RigidBody;
  mesh: THREE.Object3D;
  prevPos: THREE.Vector3;
  currPos: THREE.Vector3;
  prevQuat: THREE.Quaternion;
  currQuat: THREE.Quaternion;
}

let rapierInitPromise: Promise<void> | null = null;

export class PhysicsWorld {
  public readonly rapier = RAPIER;
  public world!: RAPIER.World;
  public readonly fixedTimestep = 1 / 60;
  private disposed = false;
  private readonly dynamicProps: DynamicPropRecord[] = [];
  private readonly tempVec = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();

  public async init(): Promise<void> {
    if (!rapierInitPromise) {
      rapierInitPromise = RAPIER.init();
    }
    await rapierInitPromise;
    if (this.disposed) return;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.fixedTimestep;
    this.staticBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  }

  /**
   * Every static collider hangs off this one fixed body (at the origin, so collider poses stay
   * world poses). Rapier never pairs colliders of the same body: without it, each of the ~4000
   * parentless posts/tiles formed fixed-vs-fixed pairs (post vs ground tile, post vs the
   * city-wide building trimesh) that the narrow phase walked on every step (~2.5 ms/step).
   */
  public staticBody!: RAPIER.RigidBody;
  /** ground-standing small props, for the kinematic AI drivers to brake for / steer around */
  public readonly obstacleGrid = new StaticObstacleGrid();

  /** small solid props reaching down to the street (not overhead parts, walls or ground tiles) */
  private registerObstacle(cx: number, cz: number, bottomY: number, radius: number): void {
    if (radius <= PhysicsWorld.STREAM_MAX_EXTENT && bottomY < 1.0) this.obstacleGrid.add(cx, cz, radius);
  }

  public addStaticBox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    friction = 0.85,
    restitution = 0.05,
    rotationY = 0
  ): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(cx, cy, cz)
      .setFriction(friction)
      .setRestitution(restitution)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_WORLD,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
        )
      );

    if (rotationY !== 0) {
      const half = rotationY * 0.5;
      desc.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
    this.registerObstacle(cx, cz, cy - hy, Math.hypot(hx, hz));
    return this.createStatic(desc, cx, cz, Math.hypot(hx, hz));
  }

  public addStaticCylinder(
    cx: number,
    cy: number,
    cz: number,
    halfHeight: number,
    radius: number,
    friction = 0.7
  ): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(cx, cy, cz)
      .setFriction(friction)
      .setRestitution(0.05)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_WORLD,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
        )
      );
    this.registerObstacle(cx, cz, cy - halfHeight, radius);
    return this.createStatic(desc, cx, cz, radius);
  }

  /* ------------------------------------------------------------------ static collider streaming */

  /**
   * Rapier's per-step cost grows with every collider in the broad phase and the scene-query tree
   * (~0.6 us per lamp post, ~4 ms per step for the ~3600 posts, bollards and trees of the city),
   * even while none of them is touched. Small static colliders are therefore only enabled within
   * STREAM_RADIUS of something that can touch or ray-cast them: every dynamic body (driven or
   * parked car, props) and the walking character. Police patrols are kinematic and never interact
   * with fixed geometry, so they do not count. Big shapes (ground tiles, walls, the building
   * trimesh, fountains) stay enabled all the time.
   */
  private static readonly STREAM_CELL = 32;
  private static readonly STREAM_RADIUS = 48;
  private static readonly STREAM_KEEP = 64; // hysteresis: disable only beyond this distance
  private static readonly STREAM_MAX_EXTENT = 6;
  /** debug switch for A/B measurements: false keeps every static collider enabled */
  public streamStatics = true;
  private readonly streamCells = new Map<number, RAPIER.Collider[]>();
  private readonly activeCells = new Set<number>();
  private streamSignature = '';
  private readonly streamPoints: number[] = [];

  private static cellKey(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  private createStatic(desc: RAPIER.ColliderDesc, cx: number, cz: number, extent: number): RAPIER.Collider {
    if (extent > PhysicsWorld.STREAM_MAX_EXTENT) return this.world.createCollider(desc, this.staticBody);
    const C = PhysicsWorld.STREAM_CELL;
    const key = PhysicsWorld.cellKey(Math.floor(cx / C), Math.floor(cz / C));
    if (this.streamStatics && !this.activeCells.has(key)) desc.setEnabled(false);
    const collider = this.world.createCollider(desc, this.staticBody);
    let list = this.streamCells.get(key);
    if (!list) this.streamCells.set(key, (list = []));
    list.push(collider);
    return collider;
  }

  /**
   * Enable the static colliders around every body that can touch them. Cheap unless one of those
   * bodies entered a new cell. Returns true if the enabled set changed (the scene-query tree is
   * rebuilt right away so ray casts and the character controller see the new colliders).
   */
  public updateStreaming(): boolean {
    const C = PhysicsWorld.STREAM_CELL;
    const pts = this.streamPoints;
    pts.length = 0;
    let sig = '';
    this.world.bodies.forEach((b) => {
      if (!(b.isDynamic() || (b.isKinematic() && this.streamBodies.has(b.handle)))) return;
      const t = b.translation();
      pts.push(t.x, t.z);
      sig += `${Math.floor(t.x / 16)},${Math.floor(t.z / 16)};`;
    });
    if (!this.streamStatics) sig = 'all';
    if (sig === this.streamSignature) return false;
    this.streamSignature = sig;

    const want = new Set<number>();
    const keep = new Set<number>();
    if (!this.streamStatics) {
      for (const key of this.streamCells.keys()) want.add(key);
    } else {
      const R = PhysicsWorld.STREAM_RADIUS + PhysicsWorld.STREAM_MAX_EXTENT;
      const K = PhysicsWorld.STREAM_KEEP + PhysicsWorld.STREAM_MAX_EXTENT;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i];
        const z = pts[i + 1];
        for (let ix = Math.floor((x - K) / C); ix <= Math.floor((x + K) / C); ix++) {
          for (let iz = Math.floor((z - K) / C); iz <= Math.floor((z + K) / C); iz++) {
            const key = PhysicsWorld.cellKey(ix, iz);
            if (!this.streamCells.has(key)) continue;
            keep.add(key);
            // distance from the point to the cell rectangle
            const dx = Math.max(ix * C - x, 0, x - (ix + 1) * C);
            const dz = Math.max(iz * C - z, 0, z - (iz + 1) * C);
            if (dx * dx + dz * dz <= R * R) want.add(key);
          }
        }
      }
    }
    let changed = false;
    for (const key of this.activeCells) {
      if (keep.has(key) || want.has(key)) continue;
      for (const c of this.streamCells.get(key)!) c.setEnabled(false);
      this.activeCells.delete(key);
      changed = true;
    }
    for (const key of want) {
      if (this.activeCells.has(key)) continue;
      for (const c of this.streamCells.get(key)!) c.setEnabled(true);
      this.activeCells.add(key);
      changed = true;
    }
    if (changed) this.world.queryPipeline.update(this.world.colliders);
    return changed;
  }

  /** debug: streamed static colliders currently enabled / registered */
  public getStreamStats(): { enabled: number; streamed: number; cells: number } {
    let enabled = 0;
    let streamed = 0;
    for (const [key, list] of this.streamCells) {
      streamed += list.length;
      if (this.activeCells.has(key)) enabled += list.length;
    }
    return { enabled, streamed, cells: this.activeCells.size };
  }

  public addStaticTrimesh(vertices: Float32Array, indices: Uint32Array, friction = 0.9): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setFriction(friction)
      .setRestitution(0.02)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_WORLD,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PLAYER | COLLISION_GROUP_PROP
        )
      );
    return this.world.createCollider(desc, this.staticBody);
  }

  public registerDynamicProp(body: RAPIER.RigidBody, mesh: THREE.Object3D): void {
    const t = body.translation();
    const r = body.rotation();
    this.dynamicProps.push({
      body,
      mesh,
      prevPos: new THREE.Vector3(t.x, t.y, t.z),
      currPos: new THREE.Vector3(t.x, t.y, t.z),
      prevQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      currQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
    });
  }

  public capturePreStepTransforms(): void {
    for (let i = 0; i < this.dynamicProps.length; i++) {
      const p = this.dynamicProps[i];
      p.prevPos.copy(p.currPos);
      p.prevQuat.copy(p.currQuat);
    }
  }

  /** debug: time spent in world.step (ms, accumulated), steps run and steps skipped */
  public stepMs = 0;
  public stepCount = 0;
  public skippedSteps = 0;

  /**
   * One fixed step. While every dynamic body sleeps (all cars parked, nothing hit) the world does
   * not change: the solver step and the scene-query refresh over thousands of static colliders
   * are skipped. Only kinematic bodies (the walking character) are moved to their next pose.
   * Anything that wakes a body (getting in, a crash, an impulse) brings the full step back.
   */
  /** skip the world step while everything sleeps (debug switch for A/B measurements) */
  public restSkip = true;
  /** kinematic bodies that never push anything (the player character, solid NPCs): they may move during a skip */
  private readonly restIgnore = new Set<number>();
  /** subset of restIgnore bodies that should stream nearby static colliders (only the player) */
  private readonly streamBodies = new Set<number>();
  /** set when a collider is added, toggled, or moved outside a full world.step() so queryPipeline refreshes */
  private queryDirty = true;

  public ignoreForRest(body: RAPIER.RigidBody, streamNearbyStatics = true): void {
    this.restIgnore.add(body.handle);
    if (streamNearbyStatics) this.streamBodies.add(body.handle);
  }

  public markQueryDirty(): void {
    this.queryDirty = true;
  }

  public step(): void {
    const streamed = this.updateStreaming();
    if (this.restSkip && !streamed && this.isAtRest()) {
      const moved = this.moveKinematicBodies();
      if (moved || this.queryDirty) {
        this.world.queryPipeline.update(this.world.colliders);
        this.queryDirty = false;
      }
      this.skippedSteps++;
      return;
    }
    const t0 = performance.now();
    this.world.step();
    this.queryDirty = false;
    this.stepMs += performance.now() - t0;
    this.stepCount++;
    for (let i = 0; i < this.dynamicProps.length; i++) {
      const p = this.dynamicProps[i];
      const t = p.body.translation();
      const r = p.body.rotation();
      p.currPos.set(t.x, t.y, t.z);
      p.currQuat.set(r.x, r.y, r.z, r.w);
    }
  }

  public interpolateDynamicProps(alpha: number): void {
    for (let i = 0; i < this.dynamicProps.length; i++) {
      const p = this.dynamicProps[i];
      this.tempVec.lerpVectors(p.prevPos, p.currPos, alpha);
      this.tempQuat.slerpQuaternions(p.prevQuat, p.currQuat, alpha);
      p.mesh.position.copy(this.tempVec);
      p.mesh.quaternion.copy(this.tempQuat);
    }
  }

  /**
   * Nothing to simulate: every dynamic body sleeps and no kinematic body that can push things
   * (e.g. an AI police car) is moving. Only the player character may walk around meanwhile.
   */
  private isAtRest(): boolean {
    let rest = true;
    this.world.bodies.forEach((b) => {
      if (!rest) return;
      if (b.isDynamic()) {
        if (!b.isSleeping()) rest = false;
      } else if (b.isKinematic() && !this.restIgnore.has(b.handle)) {
        const n = b.nextTranslation();
        const t = b.translation();
        const nr = b.nextRotation();
        const r = b.rotation();
        if (n.x !== t.x || n.y !== t.y || n.z !== t.z || nr.x !== r.x || nr.y !== r.y || nr.z !== r.z || nr.w !== r.w) rest = false;
      }
    });
    return rest;
  }

  /** What world.step does for kinematic bodies: jump to the pose set via setNextKinematic* */
  private moveKinematicBodies(): boolean {
    let moved = false;
    this.world.bodies.forEach((b) => {
      if (!b.isKinematic()) return;
      const n = b.nextTranslation();
      const t = b.translation();
      if (n.x !== t.x || n.y !== t.y || n.z !== t.z) {
        b.setTranslation(n, false);
        moved = true;
      }
      const nr = b.nextRotation();
      const r = b.rotation();
      if (nr.x !== r.x || nr.y !== r.y || nr.z !== r.z || nr.w !== r.w) {
        b.setRotation(nr, false);
        moved = true;
      }
    });
    // the character controller reads its collider pose: keep colliders in sync with the bodies
    if (moved) this.world.propagateModifiedBodyPositionsToColliders();
    return moved;
  }

  /** Cast a ray solely against static world geometry (buildings, walls, ground) */
  public raycastWorld(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number
  ): { distance: number; point: THREE.Vector3 } | null {
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: direction.x, y: direction.y, z: direction.z }
    );
    const filterGroups = makeCollisionGroups(0xffff, COLLISION_GROUP_WORLD);
    const hit = this.world.castRay(ray, maxDistance, true, undefined, filterGroups);
    if (!hit) return null;
    const hitPoint = ray.pointAt(hit.timeOfImpact);
    return {
      distance: hit.timeOfImpact,
      point: new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z),
    };
  }

  /**
   * Sweeps a ball (a walking person's torso) along the straight line from -> to. True when a wall,
   * prop collider or vehicle is in the way; `excludeBody` (the car being walked around) is ignored.
   */
  public isWalkBlocked(
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    excludeBody?: RAPIER.RigidBody
  ): boolean {
    const vel = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    if (Math.hypot(vel.x, vel.y, vel.z) < 1e-3) return false;
    const hit = this.world.castShape(
      { x: from.x, y: from.y, z: from.z },
      { x: 0, y: 0, z: 0, w: 1 },
      vel,
      new RAPIER.Ball(radius),
      0,
      1,
      true,
      undefined,
      makeCollisionGroups(COLLISION_GROUP_PLAYER, COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE),
      undefined,
      excludeBody
    );
    return hit !== null;
  }

  public dispose(): void {
    this.disposed = true;
    this.dynamicProps.length = 0;
    if (this.world) {
      this.world.free();
      this.world = undefined as unknown as RAPIER.World;
    }
  }
}
