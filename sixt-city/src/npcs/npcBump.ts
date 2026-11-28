import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';

/** 5 distinct GTA-style English reactions when the player bumps into an NPC or foot police officer */
export const NPC_BUMP_LINES = [
  "Hey! Watch where you're going, pal!",
  'Whoa — easy there, buddy!',
  "Seriously?! You've got a whole sidewalk here!",
  'Back off! You tryna start something?',
  'Eyes forward, tourist! Nearly knocked me over!',
] as const;

export type NpcSpeakerRole = 'POLIZEI' | 'PEDESTRIAN';

export interface NpcBumpEvent {
  speaker: NpcSpeakerRole;
  line: string;
  strength: number;
}

export interface PlayerMotionSnapshot {
  x: number;
  y: number;
  z: number;
  /** Intended horizontal velocity (m/s) from WASD/Shift so bumps register even against a solid capsule */
  vx: number;
  vz: number;
  onFoot: boolean;
}

/** Solid NPC capsule dimensions (player capsule is radius 0.32m + 0.05m controller skin) */
export const NPC_COLLIDER_RADIUS = 0.3;
export const NPC_COLLIDER_HALF_HEIGHT = 0.56;
/** Contact distance (m) at which walking/running into the solid NPC triggers a shove & step-back */
export const BUMP_CONTACT_DIST = 0.88;
const BUMP_COOLDOWN_SEC = 1.15;
const MAX_STUMBLE_OFFSET_M = 1.55;

let lastLineIndex = -1;

/** Picks one of the 5 English bump lines without repeating the exact previous line back-to-back */
export function pickBumpLine(rng: () => number = Math.random): string {
  const n = NPC_BUMP_LINES.length;
  let idx = Math.floor(rng() * n) % n;
  if (idx === lastLineIndex) idx = (idx + 1 + Math.floor(rng() * (n - 1))) % n;
  lastLineIndex = idx;
  return NPC_BUMP_LINES[idx];
}

/** Returns the 0..4 clip index matching a line from NPC_BUMP_LINES */
export function getBumpLineIndex(line: string): number {
  const idx = (NPC_BUMP_LINES as readonly string[]).indexOf(line);
  return idx >= 0 ? idx : 0;
}

function wrapAngle(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export interface BumpBonePose {
  /** Subtle additive spine bend along NPC local front/back axis (rad, total across spine) */
  spinePitch: number;
  /** Subtle additive spine lean along NPC local left/right axis (rad, total across spine) */
  spineRoll: number;
  /** 0..1 reflexive arm-brace intensity while catching balance */
  armBrace: number;
  /** Additive head turn toward the player who bumped them (rad) */
  headYaw: number;
}

export interface BumpStepResult {
  x: number;
  z: number;
  /** Effective display yaw (smoothly turns to face the player while stepping back, then returns) */
  yaw: number;
  /**
   * Signed stepping speed (m/s) for the walk animation while stumbling:
   * - Negative => real backward footsteps (walk clip played in reverse)
   * - Positive => real forward stumble footsteps
   * - 0 => settled / standing upright
   */
  gaitSpeed: number;
  /** Subtle vertical footstep bounce (m) for non-rigged standing officers */
  stepBobY: number;
  /** Bone-level upper-body recoil + balance arms + head glare (keeps root upright, never tips like a bottle!) */
  bonePose: BumpBonePose;
  /** True while the NPC is stepping back / reacting and should pause normal route walking */
  staggered: boolean;
  /** True on the exact frame a fresh bump occurred */
  bumped: boolean;
  /** 0..1 bump intensity */
  strength: number;
  /** World-space unit push direction away from the player */
  pushDirX: number;
  pushDirZ: number;
}

/**
 * 360° human bump & footstep-stagger solver.
 * Instead of tilting the whole character rigidly like a bottle, it:
 * 1. Pushes the NPC cleanly away from the player (in all 360° directions)
 * 2. Drives real Mixamo footsteps (reverse walk for backsteps, forward walk for front stumble)
 * 3. Smoothly pivots the NPC toward the player who bumped them
 * 4. Computes subtle, natural upper-body spine recoil, balance arms, and head look-at
 */
export class NpcBumpState {
  public offsetX = 0;
  public offsetZ = 0;
  public velX = 0;
  public velZ = 0;
  public staggerTimer = 0;
  public cooldown = 0;
  public pushDirX = 0;
  public pushDirZ = 0;
  public recoilPeak = 0;
  public recoilTimer = 0;
  public recoilDuration = 0.72;
  /** Smoothly interpolated yaw offset relative to base patrol yaw */
  public yawOffset = 0;
  private targetFaceYaw = 0;
  private stepPhase = 0;

  public get isStaggered(): boolean {
    return this.staggerTimer > 0;
  }

  public step(
    dt: number,
    baseX: number,
    baseZ: number,
    groundY: number,
    baseYaw: number,
    player: PlayerMotionSnapshot | null,
    isWalkable?: (x: number, z: number) => boolean
  ): BumpStepResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - clampedDt);
    if (this.staggerTimer > 0) this.staggerTimer = Math.max(0, this.staggerTimer - clampedDt);
    if (this.recoilTimer > 0) this.recoilTimer = Math.max(0, this.recoilTimer - clampedDt);

    let cx = baseX + this.offsetX;
    let cz = baseZ + this.offsetZ;

    let bumped = false;
    let strength = 0;

    // 1. Detect 360° solid contact / shove from the on-foot player
    if (player && player.onFoot) {
      const dy = Math.abs(player.y - (groundY + 0.84));
      if (dy < 1.35) {
        const dx = cx - player.x;
        const dz = cz - player.z;
        const dist = Math.hypot(dx, dz);

        if (dist < BUMP_CONTACT_DIST) {
          let nx: number;
          let nz: number;
          if (dist > 1e-4) {
            nx = dx / dist;
            nz = dz / dist;
          } else {
            const vLen = Math.hypot(player.vx, player.vz);
            nx = vLen > 1e-4 ? player.vx / vLen : Math.sin(baseYaw);
            nz = vLen > 1e-4 ? player.vz / vLen : Math.cos(baseYaw);
          }

          const approach = player.vx * nx + player.vz * nz;
          const overlapping = dist < 0.65;

          if (this.cooldown <= 0 && (approach > 0.35 || overlapping)) {
            strength = Math.min(1, Math.max(0.42, Math.max(approach, 2.8) / 8.4));
            // Real 2-to-3 human step knockback velocity (~0.75m walk bump to ~1.25m sprint shove)
            const pushSpeed = 2.25 + strength * 1.15;
            this.velX = nx * pushSpeed;
            this.velZ = nz * pushSpeed;
            this.pushDirX = nx;
            this.pushDirZ = nz;
            this.recoilPeak = 0.22 + strength * 0.14; // natural ~13°–20° total flexible spine curve (NOT rigid bottle tilt)
            this.recoilDuration = 0.68 + strength * 0.14;
            this.recoilTimer = this.recoilDuration;
            this.staggerTimer = 1.15 + strength * 0.25;
            this.cooldown = BUMP_COOLDOWN_SEC;
            // Face toward the player who bumped us while stepping back and reacting
            this.targetFaceYaw = Math.atan2(-nx, -nz);
            bumped = true;
          }

          // Hard non-penetration safety cushion if the player ever gets slightly inside 0.64m
          if (dist < 0.64 && dist > 1e-4) {
            const pushOut = 0.64 - dist;
            const candX = this.offsetX + nx * pushOut;
            const candZ = this.offsetZ + nz * pushOut;
            if (!isWalkable || isWalkable(baseX + candX, baseZ + candZ)) {
              this.offsetX = candX;
              this.offsetZ = candZ;
            }
          }
        }
      }
    }

    // 2. Integrate stumble step-back movement with human-paced deceleration
    let actualMoveSpeed = 0;
    let moveDirX = this.pushDirX;
    let moveDirZ = this.pushDirZ;

    const prevOffX = this.offsetX;
    const prevOffZ = this.offsetZ;

    if (Math.hypot(this.velX, this.velZ) > 0.02) {
      const nextOffX = this.offsetX + this.velX * clampedDt;
      const nextOffZ = this.offsetZ + this.velZ * clampedDt;
      const mag = Math.hypot(nextOffX, nextOffZ);
      const scale = mag > MAX_STUMBLE_OFFSET_M ? MAX_STUMBLE_OFFSET_M / mag : 1;
      const clampedX = nextOffX * scale;
      const clampedZ = nextOffZ * scale;

      if (!isWalkable || isWalkable(baseX + clampedX, baseZ + clampedZ)) {
        this.offsetX = clampedX;
        this.offsetZ = clampedZ;
      } else {
        // Blocked by wall/kerb edge: stop sliding further
        this.velX *= 0.15;
        this.velZ *= 0.15;
      }

      // Exponential footstep friction so the person catches themselves in ~2-3 crisp steps (~0.65s)
      const drag = Math.exp(-3.4 * clampedDt);
      this.velX *= drag;
      this.velZ *= drag;
      if (Math.hypot(this.velX, this.velZ) < 0.08) {
        this.velX = 0;
        this.velZ = 0;
      }
    } else if (this.staggerTimer <= 0 && (Math.abs(this.offsetX) > 0.002 || Math.abs(this.offsetZ) > 0.002)) {
      // Gently return toward patrol line once recovered, without walking back into the player
      const decay = Math.exp(-1.25 * clampedDt);
      const candX = this.offsetX * decay;
      const candZ = this.offsetZ * decay;
      const tooCloseToPlayer =
        player && player.onFoot && Math.hypot(baseX + candX - player.x, baseZ + candZ - player.z) < 0.8;
      if (!tooCloseToPlayer) {
        this.offsetX = candX;
        this.offsetZ = candZ;
      }
    }

    if (clampedDt > 1e-5) {
      const stepDx = this.offsetX - prevOffX;
      const stepDz = this.offsetZ - prevOffZ;
      const stepDist = Math.hypot(stepDx, stepDz);
      actualMoveSpeed = stepDist / clampedDt;
      if (stepDist > 1e-5) {
        moveDirX = stepDx / stepDist;
        moveDirZ = stepDz / stepDist;
      }
    }

    cx = baseX + this.offsetX;
    cz = baseZ + this.offsetZ;

    // 3. Smooth human pivot: turn toward the player while reacting, then turn back to patrol heading
    const desiredYawOffset = this.staggerTimer > 0 ? wrapAngle(this.targetFaceYaw - baseYaw) : 0;
    const turnRate = this.staggerTimer > 0 ? 7.5 : 3.6;
    const yawDiff = wrapAngle(desiredYawOffset - this.yawOffset);
    this.yawOffset = wrapAngle(this.yawOffset + yawDiff * Math.min(1, turnRate * clampedDt));
    const displayYaw = wrapAngle(baseYaw + this.yawOffset);

    // 4. Signed stepping speed for Mixamo walk clip:
    //    Project actual displacement onto the NPC's current facing direction:
    //    - Stepping backward (away while facing player) => negative gaitSpeed => real reverse footsteps!
    //    - Stepping forward (bumped from behind before turning) => positive gaitSpeed => forward stumble steps!
    //    - Even pure lateral/pivot catch-steps drive quick stepping feet so they never skate!
    const fx = Math.sin(displayYaw);
    const fz = Math.cos(displayYaw);
    const lx = Math.cos(displayYaw);
    const lz = -Math.sin(displayYaw);

    let gaitSpeed = 0;
    if (this.staggerTimer > 0) {
      const forwardAlign = moveDirX * fx + moveDirZ * fz;
      const turningInPlace = Math.abs(yawDiff) > 0.22;
      if (actualMoveSpeed > 0.16) {
        // Negative when moving backward or diagonally backward, positive when stumbling forward
        const sign = forwardAlign >= 0.25 ? 1 : -1;
        gaitSpeed = sign * Math.min(2.6, Math.max(0.85, actualMoveSpeed * 1.15));
      } else if (turningInPlace) {
        // Quick little footstep shuffle while pivoting to glare at the player
        gaitSpeed = -0.85;
      }
    }

    if (Math.abs(gaitSpeed) > 0.1) {
      this.stepPhase += clampedDt * Math.abs(gaitSpeed) * 6.8;
    } else {
      this.stepPhase = 0;
    }
    const stepBobY = Math.abs(gaitSpeed) > 0.1 ? Math.abs(Math.sin(this.stepPhase)) * 0.032 : 0;

    // 5. Subtle, realistic upper-body spine recoil + reflexive balance arms + head look-at
    let recoilEnvelope = 0;
    let armBrace = 0;
    if (this.recoilTimer > 0 && this.recoilDuration > 0) {
      const elapsed = this.recoilDuration - this.recoilTimer;
      const attackSec = 0.11;
      if (elapsed < attackSec) {
        const u = elapsed / attackSec;
        recoilEnvelope = 1 - (1 - u) * (1 - u);
        armBrace = recoilEnvelope;
      } else {
        const u = Math.min(1, (elapsed - attackSec) / Math.max(0.05, this.recoilDuration - attackSec));
        recoilEnvelope = Math.pow(1 - u, 1.85);
        armBrace = Math.pow(1 - u, 1.4);
      }
    }

    const pushFwd = this.pushDirX * fx + this.pushDirZ * fz;
    const pushLeft = this.pushDirX * lx + this.pushDirZ * lz;
    const spineMag = this.recoilPeak * recoilEnvelope;

    // Head looks directly toward the player during the reaction
    const headYaw =
      this.staggerTimer > 0
        ? THREE.MathUtils.clamp(wrapAngle(this.targetFaceYaw - displayYaw), -0.58, 0.58) *
          Math.min(1, this.staggerTimer * 2.5)
        : 0;

    return {
      x: cx,
      z: cz,
      yaw: displayYaw,
      gaitSpeed,
      stepBobY,
      bonePose: {
        // Positive spinePitch bends torso backward/away along pushFwd; spineRoll leans away laterally
        spinePitch: pushFwd * spineMag,
        spineRoll: -pushLeft * spineMag * 0.75,
        armBrace,
        headYaw,
      },
      staggered: this.staggerTimer > 0,
      bumped,
      strength,
      pushDirX: this.pushDirX,
      pushDirZ: this.pushDirZ,
    };
  }
}

/**
 * Applies realistic upper-body human recoil, balance arms, and head look-at directly onto
 * Mixamo skeleton bones AFTER mixer.update(dt) — keeping the character's feet planted and
 * stepping instead of tipping the entire body like a stiff bottle.
 */
export function applyBumpBonePose(bones: Map<string, THREE.Bone>, pose: BumpBonePose): void {
  const active =
    Math.abs(pose.spinePitch) > 0.002 ||
    Math.abs(pose.spineRoll) > 0.002 ||
    pose.armBrace > 0.005 ||
    Math.abs(pose.headYaw) > 0.005;
  if (!active) return;

  const addRot = (name: string, rx: number, ry: number, rz: number) => {
    const b = bones.get(name);
    if (!b) return;
    b.rotation.x += rx;
    b.rotation.y += ry;
    b.rotation.z += rz;
  };

  // Distribute gentle natural flex across lower, mid, and upper spine (never rigid!)
  addRot('Spine', pose.spinePitch * 0.35, 0, pose.spineRoll * 0.35);
  addRot('Spine1', pose.spinePitch * 0.35, 0, pose.spineRoll * 0.35);
  addRot('Spine2', pose.spinePitch * 0.3, 0, pose.spineRoll * 0.3);

  // Reflexive "whoa!" balance arm raise & slight outward flare while stepping back
  if (pose.armBrace > 0.005) {
    const a = pose.armBrace;
    addRot('LeftArm', -0.28 * a, 0, -0.34 * a);
    addRot('RightArm', -0.28 * a, 0, 0.34 * a);
    addRot('LeftForeArm', 0, -0.32 * a, 0.22 * a);
    addRot('RightForeArm', 0, 0.32 * a, -0.22 * a);
  }

  // Head & neck look toward the player who bumped them
  if (Math.abs(pose.headYaw) > 0.005) {
    addRot('Neck', 0, pose.headYaw * 0.4, 0);
    addRot('Head', 0, pose.headYaw * 0.6, 0);
  }
}

/**
 * Lightweight solid Rapier kinematic capsule for an NPC/police officer.
 * Collides ONLY with COLLISION_GROUP_PLAYER so the player cannot walk through NPCs,
 * without waking dynamic cars or blocking traffic/world raycasts.
 */
export class NpcSolidCollider {
  private body: RAPIER.RigidBody | null = null;
  private collider: RAPIER.Collider | null = null;
  private enabled = true;

  constructor(private readonly physics: PhysicsWorld, x: number, y: number, z: number) {
    if (!physics.world) return;
    const rb = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + 0.86, z)
    );
    physics.ignoreForRest(rb, false);
    const col = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(NPC_COLLIDER_HALF_HEIGHT, NPC_COLLIDER_RADIUS)
        .setCollisionGroups(makeCollisionGroups(COLLISION_GROUP_PROP, COLLISION_GROUP_PLAYER))
        .setSolverGroups(makeCollisionGroups(COLLISION_GROUP_PROP, COLLISION_GROUP_PLAYER)),
      rb
    );
    physics.markQueryDirty();
    this.body = rb;
    this.collider = col;
  }

  public sync(x: number, groundY: number, z: number, active = true): void {
    if (!this.body || !this.collider) return;
    if (this.enabled !== active) {
      this.enabled = active;
      this.collider.setEnabled(active);
      this.physics.markQueryDirty();
    }
    if (!active) return;
    this.body.setNextKinematicTranslation({ x, y: groundY + 0.86, z });
  }

  public dispose(): void {
    if (this.body && this.physics.world) {
      try {
        this.physics.world.removeRigidBody(this.body);
        this.physics.markQueryDirty();
      } catch {
        // world already freed
      }
    }
    this.body = null;
    this.collider = null;
  }
}
