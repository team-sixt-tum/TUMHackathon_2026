import RAPIER from '@dimforge/rapier3d-compat';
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
    return this.world.createCollider(desc);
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
    return this.world.createCollider(desc);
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
    return this.world.createCollider(desc);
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

  public step(): void {
    if (this.restSkip && this.isAtRest()) {
      this.moveKinematicBodies();
      this.skippedSteps++;
      return;
    }
    const t0 = performance.now();
    this.world.step();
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

  private isAtRest(): boolean {
    let rest = true;
    this.world.bodies.forEach((b) => {
      if (rest && b.isDynamic() && !b.isSleeping()) rest = false;
    });
    return rest;
  }

  /** What world.step does for kinematic bodies: jump to the pose set via setNextKinematic* */
  private moveKinematicBodies(): void {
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

  public dispose(): void {
    this.disposed = true;
    this.dynamicProps.length = 0;
    if (this.world) {
      this.world.free();
      this.world = undefined as unknown as RAPIER.World;
    }
  }
}
