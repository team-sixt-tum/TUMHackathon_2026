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
/** Contact distance (m) at which walking/running into the solid NPC triggers a shove & stagger */
export const BUMP_CONTACT_DIST = 0.88;
const BUMP_COOLDOWN_SEC = 1.15;
const MAX_STUMBLE_OFFSET_M = 1.45;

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

export interface BumpStepResult {
  x: number;
  z: number;
  /** Local Euler X pitch (rad, YXZ order) — leans away from player along NPC front/back axis */
  pitch: number;
  /** Local Euler Z roll (rad, YXZ order) — leans away from player along NPC left/right axis */
  roll: number;
  /** Slight downward dip of root while falling back so the stagger looks weighty */
  dipY: number;
  /** True while the NPC is stumbling/recovering and should pause normal forward walking */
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
 * Pure, 360°-accurate NPC bump & stagger solver.
 * Works identically whether the player bumps from the front, back, left, right, or any diagonal.
 */
export class NpcBumpState {
  public offsetX = 0;
  public offsetZ = 0;
  public velX = 0;
  public velZ = 0;
  public staggerTimer = 0;
  public cooldown = 0;
  public leanDirX = 0;
  public leanDirZ = 0;
  public leanPeak = 0;
  public leanTimer = 0;
  public leanDuration = 0.95;

  public get isStaggered(): boolean {
    return this.staggerTimer > 0;
  }

  public step(
    dt: number,
    baseX: number,
    baseZ: number,
    groundY: number,
    yaw: number,
    player: PlayerMotionSnapshot | null,
    isWalkable?: (x: number, z: number) => boolean
  ): BumpStepResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - clampedDt);
    if (this.staggerTimer > 0) this.staggerTimer = Math.max(0, this.staggerTimer - clampedDt);
    if (this.leanTimer > 0) this.leanTimer = Math.max(0, this.leanTimer - clampedDt);

    let cx = baseX + this.offsetX;
    let cz = baseZ + this.offsetZ;

    let bumped = false;
    let strength = 0;
    let pushDirX = this.leanDirX;
    let pushDirZ = this.leanDirZ;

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
            nx = vLen > 1e-4 ? player.vx / vLen : Math.sin(yaw);
            nz = vLen > 1e-4 ? player.vz / vLen : Math.cos(yaw);
          }

          const approach = player.vx * nx + player.vz * nz;
          const overlapping = dist < 0.65;

          if (this.cooldown <= 0 && (approach > 0.35 || overlapping)) {
            strength = Math.min(1, Math.max(0.4, Math.max(approach, 2.8) / 8.4));
            const pushSpeed = 2.65 + strength * 1.45;
            this.velX = nx * pushSpeed;
            this.velZ = nz * pushSpeed;
            this.leanDirX = nx;
            this.leanDirZ = nz;
            this.leanPeak = 0.44 + strength * 0.22; // ~25° (walk) to ~38° (sprint) lean back
            this.leanDuration = 0.92 + strength * 0.18;
            this.leanTimer = this.leanDuration;
            this.staggerTimer = 1.05 + strength * 0.2;
            this.cooldown = BUMP_COOLDOWN_SEC;
            bumped = true;
            pushDirX = nx;
            pushDirZ = nz;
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

    // 2. Integrate stumble knockback velocity with smooth damping
    if (Math.hypot(this.velX, this.velZ) > 0.01) {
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
        // Hit a wall/kerb edge: stop sliding backward while keeping the lean-back animation
        this.velX *= 0.2;
        this.velZ *= 0.2;
      }

      const drag = Math.exp(-5.2 * clampedDt);
      this.velX *= drag;
      this.velZ *= drag;
      if (Math.hypot(this.velX, this.velZ) < 0.02) {
        this.velX = 0;
        this.velZ = 0;
      }
    } else if (this.staggerTimer <= 0 && (Math.abs(this.offsetX) > 0.002 || Math.abs(this.offsetZ) > 0.002)) {
      // Gently ease offset back toward patrol line once recovered, without sliding back into the player
      const decay = Math.exp(-1.5 * clampedDt);
      const candX = this.offsetX * decay;
      const candZ = this.offsetZ * decay;
      const tooCloseToPlayer =
        player && player.onFoot && Math.hypot(baseX + candX - player.x, baseZ + candZ - player.z) < 0.78;
      if (!tooCloseToPlayer) {
        this.offsetX = candX;
        this.offsetZ = candZ;
      }
    }

    cx = baseX + this.offsetX;
    cz = baseZ + this.offsetZ;

    // 3. Compute 360°-invariant lean-back pitch & roll in the NPC's local YXZ frame:
    //    Fast fall-back (~0.14s), brief catch-balance wobble, then smooth upright recovery.
    let currentLean = 0;
    if (this.leanTimer > 0 && this.leanDuration > 0) {
      const elapsed = this.leanDuration - this.leanTimer;
      const attackSec = 0.14;
      if (elapsed < attackSec) {
        const u = elapsed / attackSec;
        // Fast ease-out impact snap
        currentLean = this.leanPeak * (1 - (1 - u) * (1 - u));
      } else {
        const u = Math.min(1, (elapsed - attackSec) / Math.max(0.05, this.leanDuration - attackSec));
        // Smooth damped recovery with subtle balance wobble
        const decay = Math.pow(1 - u, 1.75);
        const wobble = 1 + 0.14 * Math.sin(u * Math.PI * 2.2) * (1 - u);
        currentLean = this.leanPeak * decay * wobble;
      }
    }

    // Project world push direction (leanDirX, leanDirZ) onto NPC local forward (+Z) & local left (+X)
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    const pushFwd = this.leanDirX * fx + this.leanDirZ * fz;
    const pushLeft = this.leanDirX * lx + this.leanDirZ * lz;

    // In Three.js YXZ Euler: +pitch tilts head toward +Z (local fwd), +roll tilts head toward -X (local right)
    const pitch = pushFwd * currentLean;
    const roll = -pushLeft * currentLean;
    const dipY = -Math.sin(Math.abs(currentLean)) * 0.12;

    return {
      x: cx,
      z: cz,
      pitch,
      roll,
      dipY,
      staggered: this.staggerTimer > 0,
      bumped,
      strength,
      pushDirX,
      pushDirZ,
    };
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
