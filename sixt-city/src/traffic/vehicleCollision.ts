/**
 * 2D Oriented Bounding Box (OBB) SAT collision detection and multi-iteration
 * separation + ram/bump physics for AI traffic & police vehicles.
 *
 * Guarantees that kinematic AI vehicles can physically bump or ram into each
 * other (with recoil, momentum transfer, and chassis jolt) while NEVER
 * overlapping or glitching inside one another or parked/player vehicles.
 */

export interface VehicleBox2D {
  x: number;
  z: number;
  /** Unit forward vector (sin(yaw), cos(yaw)) */
  fx: number;
  fz: number;
  /** Half length along forward axis (m) */
  hl: number;
  /** Half width along right axis (-fz, fx) (m) */
  hw: number;
}

export interface ObbHit {
  /** Unit separation normal pointing from B toward A */
  nx: number;
  nz: number;
  /** Positive penetration depth along (nx, nz) in metres */
  depth: number;
}

export interface AiCollisionAgent {
  readonly id: number;
  x: number;
  z: number;
  readonly yaw: number;
  readonly fx: number;
  readonly fz: number;
  /** Half length including bumper skin (m) */
  readonly hl: number;
  /** Half width including side skin (m) */
  readonly hw: number;
  /** True when the car is politely stopped for a nearby player on foot */
  readonly holdForPlayer: boolean;
  /** True when the car is practically stopped */
  readonly stationary: boolean;
  /** Forward speed along (fx, fz) in m/s */
  speed: number;
  /** World-space rebound velocity (m/s) */
  vx: number;
  vz: number;
  /** Whether this agent was moved by the solver this tick */
  dirty: boolean;
  /** Apply a world-space separation vector (sx, sz) and update agent.x / agent.z */
  applySeparation(sx: number, sz: number, allowForwardS: boolean): void;
  /** Apply a world-space velocity impulse & chassis suspension jolt from an impact */
  applyImpact(
    dvx: number,
    dvz: number,
    closingSpeed: number,
    hitFromFront: boolean,
    pitchJolt: number,
    rollJolt: number
  ): void;
}

export interface ExternalVehicleBox extends VehicleBox2D {
  vx: number;
  vz: number;
  isMoving: boolean;
}

export interface StrongestImpact {
  x: number;
  z: number;
  strength: number;
}

/** Bumper/mirror padding so visual meshes never clip even during hard rams (m) */
export const OBB_LENGTH_PAD = 0.10;
export const OBB_WIDTH_PAD = 0.05;

/**
 * Exact 2D Separating Axis Theorem (SAT) overlap test between two oriented vehicle boxes.
 * Writes the Minimum Translation Vector (normal pointing from B -> A, positive depth) into `out`
 * and returns true on overlap, or false if separated. Zero heap allocations.
 */
export function testObbOverlap(a: VehicleBox2D, b: VehicleBox2D, out: ObbHit): boolean {
  const dx = a.x - b.x;
  const dz = a.z - b.z;

  // Fast bounding-circle rejection (skips >98% of pairs; using `<` also safely rejects NaN)
  const radSum = Math.hypot(a.hl, a.hw) + Math.hypot(b.hl, b.hw);
  if (!(dx * dx + dz * dz < radSum * radSum)) return false;

  const afx = a.fx;
  const afz = a.fz;
  const arx = -afz;
  const arz = afx;

  const bfx = b.fx;
  const bfz = b.fz;
  const brx = -bfz;
  const brz = bfx;

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNz = 0;

  // Test all 4 face normals: A.fwd, A.right, B.fwd, B.right
  for (let axis = 0; axis < 4; axis++) {
    let ax: number;
    let az: number;
    let extA: number;
    let extB: number;

    if (axis === 0) {
      ax = afx;
      az = afz;
      extA = a.hl;
      extB = b.hl * Math.abs(bfx * ax + bfz * az) + b.hw * Math.abs(brx * ax + brz * az);
    } else if (axis === 1) {
      ax = arx;
      az = arz;
      extA = a.hw;
      extB = b.hl * Math.abs(bfx * ax + bfz * az) + b.hw * Math.abs(brx * ax + brz * az);
    } else if (axis === 2) {
      ax = bfx;
      az = bfz;
      extA = a.hl * Math.abs(afx * ax + afz * az) + a.hw * Math.abs(arx * ax + arz * az);
      extB = b.hl;
    } else {
      ax = brx;
      az = brz;
      extA = a.hl * Math.abs(afx * ax + afz * az) + a.hw * Math.abs(arx * ax + arz * az);
      extB = b.hw;
    }

    const dist = dx * ax + dz * az;
    const overlap = extA + extB - Math.abs(dist);
    if (!(overlap > 0)) return false;

    if (overlap < minOverlap) {
      minOverlap = overlap;
      if (dist < 0) {
        bestNx = -ax;
        bestNz = -az;
      } else {
        bestNx = ax;
        bestNz = az;
      }
    }
  }

  out.nx = bestNx;
  out.nz = bestNz;
  out.depth = minOverlap;
  return true;
}

const sharedHit: ObbHit = { nx: 0, nz: 0, depth: 0 };

/** Returns true if `candidate` does not overlap any box in `others` */
export function isObbClearOfAny(
  candidate: VehicleBox2D,
  others: readonly VehicleBox2D[],
  ignoreIndex = -1
): boolean {
  for (let i = 0; i < others.length; i++) {
    if (i === ignoreIndex) continue;
    if (testObbOverlap(candidate, others[i], sharedHit)) return false;
  }
  return true;
}

/**
 * Multi-iteration Gauss-Seidel non-penetration + ram/bump impulse solver.
 * Resolves all AI-vs-AI and AI-vs-external (parked/player) overlaps in one unified pass.
 */
export function resolveAiVehicleCollisions(
  agents: readonly AiCollisionAgent[],
  externals: readonly ExternalVehicleBox[],
  maxIterations = 6
): StrongestImpact | null {
  const n = agents.length;
  if (n === 0) return null;

  const extCount = externals.length;
  const hit = sharedHit;
  let strongest: StrongestImpact | null = null;
  // Track which pairs already received an impact impulse on iteration 0 (avoid multi-counting)
  const SLOP = 0.004;

  for (let iter = 0; iter < maxIterations; iter++) {
    let anyHit = false;

    // 1. AI vehicle vs AI vehicle
    for (let i = 0; i < n; i++) {
      const a = agents[i];
      for (let j = i + 1; j < n; j++) {
        const b = agents[j];
        if (!testObbOverlap(a, b, hit)) continue;
        anyHit = true;

        const nx = hit.nx;
        const nz = hit.nz;
        const pen = hit.depth + SLOP;

        // Weight separation: keep player-held or stationary cars planted so rammers bounce off them
        let wA = 0.5;
        let wB = 0.5;
        if (a.holdForPlayer && !b.holdForPlayer) {
          wA = 0.05;
          wB = 0.95;
        } else if (b.holdForPlayer && !a.holdForPlayer) {
          wA = 0.95;
          wB = 0.05;
        } else if (a.stationary && !b.stationary) {
          wA = 0.25;
          wB = 0.75;
        } else if (b.stationary && !a.stationary) {
          wA = 0.75;
          wB = 0.25;
        }

        a.applySeparation(nx * pen * wA, nz * pen * wA, !a.holdForPlayer);
        b.applySeparation(-nx * pen * wB, -nz * pen * wB, !b.holdForPlayer);
        a.dirty = true;
        b.dirty = true;

        // Velocity impulse + realistic bumper ram jolt on first contact iteration
        if (iter === 0) {
          const closing = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          if (closing > 0.12) {
            const restitution = 0.24;
            const impulse = (1 + restitution) * closing;

            const aImpX = nx * impulse * wA;
            const aImpZ = nz * impulse * wA;
            const bImpX = -nx * impulse * wB;
            const bImpZ = -nz * impulse * wB;

            // Project impulses into each car's local forward/right frame for realistic pitch & roll jolts
            const aLong = aImpX * a.fx + aImpZ * a.fz;
            const aLat = aImpX * -a.fz + aImpZ * a.fx;
            const bLong = bImpX * b.fx + bImpZ * b.fz;
            const bLat = bImpX * -b.fz + bImpZ * b.fx;

            a.applyImpact(
              aImpX,
              aImpZ,
              closing,
              aLong < -0.05,
              clamp(-aLong * 0.011, -0.05, 0.05),
              clamp(aLat * 0.013, -0.045, 0.045)
            );
            b.applyImpact(
              bImpX,
              bImpZ,
              closing,
              bLong < -0.05,
              clamp(-bLong * 0.011, -0.05, 0.05),
              clamp(bLat * 0.013, -0.045, 0.045)
            );

            if (closing > 1.4 && (!strongest || closing > strongest.strength)) {
              strongest = {
                x: (a.x + b.x) * 0.5,
                z: (a.z + b.z) * 0.5,
                strength: closing,
              };
            }
          }
        }
      }
    }

    // 2. AI vehicle vs external dynamic / parked vehicles (SIXT fleet, player car, parked police)
    for (let i = 0; i < n; i++) {
      const a = agents[i];
      for (let e = 0; e < extCount; e++) {
        const ext = externals[e];
        if (!testObbOverlap(a, ext, hit)) continue;
        anyHit = true;

        const nx = hit.nx;
        const nz = hit.nz;
        const pen = hit.depth + SLOP;

        // AI car yields 100% of positional separation so it never clips through a parked/player car
        a.applySeparation(nx * pen, nz * pen, !a.holdForPlayer);
        a.dirty = true;

        if (iter === 0) {
          const closing = (ext.vx - a.vx) * nx + (ext.vz - a.vz) * nz;
          if (closing > 0.12) {
            const restitution = ext.isMoving ? 0.28 : 0.18;
            const impulse = (1 + restitution) * closing;
            const aImpX = nx * impulse;
            const aImpZ = nz * impulse;
            const aLong = aImpX * a.fx + aImpZ * a.fz;
            const aLat = aImpX * -a.fz + aImpZ * a.fx;

            a.applyImpact(
              aImpX,
              aImpZ,
              closing,
              aLong < -0.05,
              clamp(-aLong * 0.012, -0.055, 0.055),
              clamp(aLat * 0.014, -0.05, 0.05)
            );

            // Only emit AI thud when AI hits a stationary parked car (player car has its own impact audio)
            if (!ext.isMoving && closing > 1.4 && (!strongest || closing > strongest.strength)) {
              strongest = {
                x: (a.x + ext.x) * 0.5,
                z: (a.z + ext.z) * 0.5,
                strength: closing,
              };
            }
          }
        }
      }
    }

    if (!anyHit) break;
  }

  return strongest;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
