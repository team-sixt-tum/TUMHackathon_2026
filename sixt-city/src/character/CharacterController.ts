import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SIXT_LAYOUT } from '../config/worldLayout';
import { InputManager } from '../engine/InputManager';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';

/**
 * Playable third-person character controller backed by Rapier's KinematicCharacterController
 * with capsule collision, curb autostepping, gravity, jumping, sprinting, and procedural
 * animated resort-style character visuals.
 */
export class CharacterController {
  public readonly root = new THREE.Group();

  private readonly physics: PhysicsWorld;
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;

  // Articulated procedural limbs for smooth walk/run/idle animation
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();

  private active = true;
  private verticalVelocity = 0;
  private grounded = false;
  private facingYaw = SIXT_LAYOUT.playerSpawn.yaw;
  private animPhase = 0;
  private horizontalSpeed = 0;
  private isSprinting = false;

  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();

  private readonly moveFilterGroups = makeCollisionGroups(
    COLLISION_GROUP_PLAYER,
    COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PROP
  );

  // Capsule half-height = 0.52, radius = 0.32 -> total height = 1.68m, feet at center.y - 0.84
  private readonly feetOffset = 0.84;

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.physics = physics;
    this.root.name = 'PlayerCharacter';

    this.buildProceduralCharacterMesh();
    scene.add(this.root);

    const sp = SIXT_LAYOUT.playerSpawn;
    const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(sp.x, sp.y, sp.z);
    this.body = physics.world.createRigidBody(rbDesc);

    const colDesc = RAPIER.ColliderDesc.capsule(0.52, 0.32)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_PLAYER,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PROP
        )
      );
    this.collider = physics.world.createCollider(colDesc, this.body);

    this.controller = physics.world.createCharacterController(0.05);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setSlideEnabled(true);
    this.controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((35 * Math.PI) / 180);
    this.controller.enableAutostep(0.32, 0.24, true);
    this.controller.enableSnapToGround(0.28);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(75);

    this.prevPos.set(sp.x, sp.y, sp.z);
    this.currPos.set(sp.x, sp.y, sp.z);
    this.interpPos.set(sp.x, sp.y, sp.z);
    this.syncVisualImmediate();
  }

  private buildProceduralCharacterMesh(): void {
    // Stylish Miami resort outfit: warm cream linen shirt, charcoal shorts, SIXT orange sneakers, aviator shades
    const skinMat = new THREE.MeshStandardMaterial({ color: '#d89b72', roughness: 0.72 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#261d18', roughness: 0.85 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: '#f4ece1', roughness: 0.78 });
    const accentTrimMat = new THREE.MeshStandardMaterial({ color: '#ff5f00', roughness: 0.45 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#252a34', roughness: 0.82 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 });
    const shadesMat = new THREE.MeshStandardMaterial({ color: '#11141a', roughness: 0.12, metalness: 0.8 });

    // Torso group sits at hip height (y = 0.92 above feet)
    this.torsoGroup.position.set(0, 0.92, 0);
    this.root.add(this.torsoGroup);

    // Torso / linen shirt
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.26), shirtMat);
    torso.position.y = 0.28;
    torso.castShadow = true;
    this.torsoGroup.add(torso);

    // Subtle SIXT orange collar/chest pocket accent
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.09, 0.02), accentTrimMat);
    pocket.position.set(0.11, 0.36, 0.135);
    this.torsoGroup.add(pocket);

    // Pelvis / belt
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.25), pantsMat);
    belt.position.y = -0.02;
    this.torsoGroup.add(belt);

    // Neck & Head
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.12, 8), skinMat);
    neck.position.y = 0.61;
    this.torsoGroup.add(neck);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.24), skinMat);
    head.position.y = 0.78;
    head.castShadow = true;
    this.torsoGroup.add(head);

    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.11, 0.26), hairMat);
    hair.position.set(0, 0.89, -0.01);
    hair.castShadow = true;
    this.torsoGroup.add(hair);

    // Sunglasses facing +Z
    const shades = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.065, 0.04), shadesMat);
    shades.position.set(0, 0.80, 0.12);
    this.torsoGroup.add(shades);

    // Left & Right Arms
    const buildArm = (pivot: THREE.Group, x: number) => {
      pivot.position.set(x, 0.50, 0);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.15), shirtMat);
      sleeve.position.y = -0.09;
      sleeve.castShadow = true;
      pivot.add(sleeve);

      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.11), skinMat);
      forearm.position.y = -0.36;
      forearm.castShadow = true;
      pivot.add(forearm);
      this.torsoGroup.add(pivot);
    };
    buildArm(this.leftArmPivot, -0.31);
    buildArm(this.rightArmPivot, 0.31);

    // Left & Right Legs
    const buildLeg = (pivot: THREE.Group, x: number) => {
      pivot.position.set(x, 0.88, 0);
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.42, 0.18), pantsMat);
      thigh.position.y = -0.21;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.38, 0.14), skinMat);
      shin.position.y = -0.58;
      shin.castShadow = true;
      pivot.add(shin);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.26), shoeMat);
      shoe.position.set(0, -0.82, 0.04);
      shoe.castShadow = true;
      pivot.add(shoe);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.035, 0.27), accentTrimMat);
      sole.position.set(0, -0.86, 0.04);
      pivot.add(sole);

      this.root.add(pivot);
    };
    buildLeg(this.leftLegPivot, -0.12);
    buildLeg(this.rightLegPivot, 0.12);
  }

  public setActive(active: boolean, teleportPos?: THREE.Vector3): void {
    this.active = active;
    this.root.visible = active;
    this.collider.setEnabled(active);

    if (active && teleportPos) {
      this.verticalVelocity = 0;
      this.body.setNextKinematicTranslation({
        x: teleportPos.x,
        y: teleportPos.y,
        z: teleportPos.z,
      });
      this.body.setTranslation({ x: teleportPos.x, y: teleportPos.y, z: teleportPos.z }, true);
      this.prevPos.copy(teleportPos);
      this.currPos.copy(teleportPos);
      this.interpPos.copy(teleportPos);
      this.syncVisualImmediate();
    } else if (!active) {
      this.horizontalSpeed = 0;
      this.isSprinting = false;
    }
  }

  public isActive(): boolean {
    return this.active;
  }

  public capturePreStep(): void {
    this.prevPos.copy(this.currPos);
  }

  public stepPhysics(dt: number, input: InputManager, cameraYaw: number): void {
    if (!this.active) return;

    // Camera-relative horizontal movement vector
    const forwardInput =
      (input.isAnyDown(['KeyW', 'ArrowUp']) ? 1 : 0) -
      (input.isAnyDown(['KeyS', 'ArrowDown']) ? 1 : 0);
    const rightInput =
      (input.isAnyDown(['KeyD', 'ArrowRight']) ? 1 : 0) -
      (input.isAnyDown(['KeyA', 'ArrowLeft']) ? 1 : 0);

    const hasMove = forwardInput !== 0 || rightInput !== 0;
    this.isSprinting = hasMove && (input.isDown('ShiftLeft') || input.isDown('ShiftRight'));
    const targetSpeed = hasMove ? (this.isSprinting ? 8.4 : 4.7) : 0;

    // Camera looks in (-sin(yaw), -cos(yaw)); right is (cos(yaw), -sin(yaw))
    const camFwdX = -Math.sin(cameraYaw);
    const camFwdZ = -Math.cos(cameraYaw);
    const camRightX = Math.cos(cameraYaw);
    const camRightZ = -Math.sin(cameraYaw);

    let dirX = camFwdX * forwardInput + camRightX * rightInput;
    let dirZ = camFwdZ * forwardInput + camRightZ * rightInput;
    const len = Math.hypot(dirX, dirZ);
    if (len > 0.001) {
      dirX /= len;
      dirZ /= len;
      // Smoothly rotate character toward movement direction
      const targetYaw = Math.atan2(dirX, dirZ);
      let deltaYaw = targetYaw - this.facingYaw;
      while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
      while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      this.facingYaw += deltaYaw * Math.min(1, 12 * dt);
    }

    // Jump & gravity
    if (this.grounded && input.consumePress('Space')) {
      this.verticalVelocity = 6.4;
      this.grounded = false;
    }
    this.verticalVelocity = Math.max(-24, this.verticalVelocity - 18.5 * dt);

    const desiredDx = dirX * targetSpeed * dt;
    const desiredDy = this.verticalVelocity * dt;
    const desiredDz = dirZ * targetSpeed * dt;

    this.controller.computeColliderMovement(
      this.collider,
      { x: desiredDx, y: desiredDy, z: desiredDz },
      undefined,
      this.moveFilterGroups
    );

    const moved = this.controller.computedMovement();
    const cur = this.body.translation();
    const nextX = cur.x + moved.x;
    const nextY = cur.y + moved.y;
    const nextZ = cur.z + moved.z;

    this.body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.verticalVelocity < 0) {
      this.verticalVelocity = -0.6;
    }

    this.horizontalSpeed = Math.hypot(moved.x, moved.z) / Math.max(dt, 0.001);
  }

  public capturePostStep(): void {
    if (!this.active) return;
    const t = this.body.translation();
    this.currPos.set(t.x, t.y, t.z);
  }

  public updateVisuals(alpha: number, dt: number): void {
    if (!this.active) return;

    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.root.position.set(this.interpPos.x, this.interpPos.y - this.feetOffset, this.interpPos.z);
    this.root.rotation.y = this.facingYaw;

    // Procedural walk / sprint / jump / idle limb animation
    if (!this.grounded) {
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0.35, 10 * dt);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, -0.35, 10 * dt);
      this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, -0.6, 10 * dt);
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, -0.6, 10 * dt);
    } else if (this.horizontalSpeed > 0.35) {
      const freq = this.isSprinting ? 12.5 : 8.5;
      const amp = this.isSprinting ? 0.78 : 0.48;
      this.animPhase += dt * freq;
      const swing = Math.sin(this.animPhase) * amp;
      const bob = Math.abs(Math.cos(this.animPhase)) * (this.isSprinting ? 0.07 : 0.035);

      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.85;
      this.rightArmPivot.rotation.x = swing * 0.85;
      this.torsoGroup.position.y = 0.92 + bob;
      this.torsoGroup.rotation.x = this.isSprinting ? 0.14 : 0.05;
    } else {
      // Gentle idle breathing
      this.animPhase += dt * 2.2;
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0, 10 * dt);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, 0, 10 * dt);
      this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, 0, 10 * dt);
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, 0, 10 * dt);
      this.torsoGroup.position.y = 0.92 + Math.sin(this.animPhase) * 0.012;
      this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, 0, 8 * dt);
    }
  }

  private syncVisualImmediate(): void {
    this.root.position.set(this.currPos.x, this.currPos.y - this.feetOffset, this.currPos.z);
    this.root.rotation.y = this.facingYaw;
  }

  public getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.interpPos);
  }

  public getYaw(): number {
    return this.facingYaw;
  }

  public getIsSprinting(): boolean {
    return this.isSprinting;
  }

  public dispose(): void {
    this.controller.free();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}
