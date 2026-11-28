import { NPC_WALK_SPEED_MAX, NPC_WALK_SPEED_MIN } from './npcConfig';
import { PedestrianNetwork, WalkEdge } from './PedestrianNetwork';

export interface DynamicObstacle {
  x: number;
  z: number;
  /** obstacle radius (m) */
  r: number;
  /** true for vehicles / player (yield politely); false for other pedestrians (sidestep) */
  isVehicle?: boolean;
}

export interface WalkerPose {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  onCrosswalk: boolean;
  edgeKind: WalkEdge['kind'];
}

/**
 * Pure-math pedestrian movement controller on a PedestrianNetwork:
 * - Plans ahead seamlessly across sidewalk / pedestrian / park / crosswalk edges
 * - Smoothly rounds corners and interpolates heading (no sudden flips or snapping)
 * - Yields to player & vehicles, briskly clears crosswalks, gently sidesteps oncoming walkers
 *   while strictly clamping every lateral offset inside valid walkable space (never into walls!)
 * - Takes occasional brief pauses on plazas/sidewalks (never in crosswalks)
 */
export class PedestrianWalker {
  private edge: WalkEdge;
  private nextEdge: WalkEdge;
  private dist = 0;
  private x = 0;
  private z = 0;
  private yaw = 0;
  private speed = 0;
  private readonly cruise: number;
  private sideOffset = 0;
  private pauseTimer = 0;
  private nextPauseIn: number;
  private blockedTime = 0;
  private readonly recentNodes: number[] = [];
  private readonly recentSet = new Set<number>();
  private static readonly RECENT_MEMORY = 70;

  constructor(
    private readonly net: PedestrianNetwork,
    private readonly rng: () => number,
    startEdge: WalkEdge,
    startFraction = 0.5
  ) {
    this.edge = startEdge;
    this.cruise = NPC_WALK_SPEED_MIN + rng() * (NPC_WALK_SPEED_MAX - NPC_WALK_SPEED_MIN);
    this.dist = Math.max(0, Math.min(startEdge.length, startEdge.length * startFraction));
    this.recentNodes.push(startEdge.from);
    this.recentSet.add(startEdge.from);
    this.nextEdge = this.chooseNext(startEdge);
    this.nextPauseIn = 22 + rng() * 48;

    const [px, pz] = this.edgePoint(this.edge, this.dist);
    this.x = px;
    this.z = pz;
    this.yaw = Math.atan2(this.edge.dx, this.edge.dz);
    this.speed = this.cruise;
  }

  public getPose(): WalkerPose {
    return {
      x: this.x,
      z: this.z,
      yaw: this.yaw,
      speed: this.speed,
      onCrosswalk: this.edge.kind === 'crosswalk',
      edgeKind: this.edge.kind,
    };
  }

  private edgePoint(e: WalkEdge, d: number): [number, number] {
    const t = e.length > 1e-6 ? Math.max(0, Math.min(1, d / e.length)) : 0;
    const ax = this.net.nodeX[e.from];
    const az = this.net.nodeZ[e.from];
    const bx = this.net.nodeX[e.to];
    const bz = this.net.nodeZ[e.to];
    return [ax + (bx - ax) * t, az + (bz - az) * t];
  }

  /** Point `ahead` metres forward along current edge -> nextEdge */
  private lookAheadPoint(ahead: number): [number, number] {
    const rem = this.edge.length - this.dist;
    if (ahead <= rem) return this.edgePoint(this.edge, this.dist + ahead);
    return this.edgePoint(this.nextEdge, Math.min(this.nextEdge.length, ahead - rem));
  }

  private chooseNext(cur: WalkEdge): WalkEdge {
    const outgoing = this.net.out[cur.to];
    if (!outgoing || outgoing.length === 0) return cur;
    const nonRev = outgoing.filter((id) => id !== cur.reverse).map((id) => this.net.edges[id]);
    const list = nonRev.length > 0 ? nonRev : outgoing.map((id) => this.net.edges[id]);

    let total = 0;
    const weights = list.map((cand) => {
      const dot = cur.dx * cand.dx + cur.dz * cand.dz;
      // Strongly prefer walking straight or making natural turns over sharp doubling back
      let w = dot > 0.72 ? 5.5 : dot > 0.15 ? 2.4 : dot > -0.35 ? 1.0 : 0.12;
      if (cand.kind === 'crosswalk') {
        // Crossing a side street STRAIGHT AHEAD is natural boulevard strolling!
        // Turning 90 deg onto a crosswalk across the current street happens occasionally, not constantly.
        if (cur.kind === 'crosswalk') w *= 0.08;
        else if (dot > 0.65) w *= 0.92;
        else w *= 0.42;
      } else if (cand.kind === 'pedestrian') {
        w *= 1.3; // Munich pedestrians love the Fußgängerzone!
      }
      // Strong memory of recent ~250 m prevents orbiting the same single city block
      if (this.recentSet.has(cand.to)) w *= 0.12;
      total += w;
      return w;
    });

    let r = this.rng() * total;
    for (let i = 0; i < list.length; i++) {
      r -= weights[i];
      if (r <= 0) return list[i];
    }
    return list[list.length - 1];
  }

  public update(dt: number, obstacles: DynamicObstacle[]): WalkerPose {
    if (dt <= 0) return this.getPose();

    const onCrosswalk = this.edge.kind === 'crosswalk';

    // 1. Natural occasional brief pause on sidewalks / plazas (never inside a crosswalk!)
    let targetSpeed = onCrosswalk ? this.cruise * 1.18 : this.cruise;
    if (this.pauseTimer > 0) {
      this.pauseTimer -= dt;
      targetSpeed = 0;
    } else if (!onCrosswalk && this.edge.kind !== 'connector') {
      this.nextPauseIn -= dt;
      if (this.nextPauseIn <= 0) {
        this.pauseTimer = 2.0 + this.rng() * 3.5;
        this.nextPauseIn = 35 + this.rng() * 65;
        targetSpeed = 0;
      }
    }

    // 2. Dynamic obstacle awareness (player, vehicles, other walkers)
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    let desiredSide = 0;
    let blocked = false;

    for (const o of obstacles) {
      const rx = o.x - this.x;
      const rz = o.z - this.z;
      const d2 = rx * rx + rz * rz;
      if (d2 < 0.04 || d2 > 28) continue; // skip self & distant obstacles
      const along = rx * fx + rz * fz;
      if (along <= -0.2 || along > 4.6) continue;
      // Signed lateral distance (+ = to walker's right (-fz, fx))
      const side = rx * -fz + rz * fx;
      const clearance = o.r + 0.55;

      if (o.isVehicle) {
        if (Math.abs(side) < clearance + 0.35 && along < o.r + 2.4) {
          if (onCrosswalk) {
            // Already on the road: finish crossing briskly rather than freezing in traffic
            targetSpeed = Math.max(targetSpeed, this.cruise * 1.35);
          } else {
            targetSpeed = 0;
            blocked = true;
          }
        }
      } else {
        // Another pedestrian or player on foot: gently pass to the right, stop only if very close
        if (Math.abs(side) < clearance + 0.3 && along < 2.8) {
          desiredSide = side <= 0 ? 0.32 : -0.32;
          if (along < 1.25 && Math.abs(side) < 0.55) {
            targetSpeed = Math.min(targetSpeed, this.cruise * 0.25);
            if (along < 0.85) {
              targetSpeed = 0;
              blocked = true;
            }
          }
        }
      }
    }

    // Unstick safeguard: if blocked for > 2.2 s on a sidewalk, politely turn onto an open path
    if (blocked && this.speed < 0.15) {
      this.blockedTime += dt;
      if (this.blockedTime > 2.2 && !onCrosswalk) {
        this.blockedTime = 0;
        const rev = this.net.edges[this.edge.reverse];
        if (rev) {
          this.dist = Math.max(0, this.edge.length - this.dist);
          this.edge = rev;
          this.nextEdge = this.chooseNext(this.edge);
        }
      }
    } else {
      this.blockedTime = 0;
    }

    // 3. Smooth speed integration
    const accel = targetSpeed > this.speed ? 1.8 : 3.2;
    const dv = targetSpeed - this.speed;
    this.speed += Math.max(-accel * dt, Math.min(accel * dt, dv));
    if (Math.abs(this.speed) < 0.01 && targetSpeed === 0) this.speed = 0;

    // 4. Advance along graph edges
    this.dist += this.speed * dt;
    let hops = 0;
    while (this.dist >= this.edge.length && hops++ < 6) {
      this.dist -= this.edge.length;
      this.recentNodes.push(this.edge.to);
      this.recentSet.add(this.edge.to);
      if (this.recentNodes.length > PedestrianWalker.RECENT_MEMORY) {
        const old = this.recentNodes.shift()!;
        if (!this.recentNodes.includes(old)) this.recentSet.delete(old);
      }
      this.edge = this.nextEdge;
      this.nextEdge = this.chooseNext(this.edge);
    }

    // 5. Smooth lateral sidestep (strictly clamped to walkable ground — NEVER enters a building/road!)
    const targetSide = onCrosswalk ? 0 : desiredSide;
    const nextSide = this.sideOffset + Math.max(-0.9 * dt, Math.min(0.9 * dt, targetSide - this.sideOffset));
    const [bx, bz] = this.edgePoint(this.edge, this.dist);
    // Right normal of current edge
    const rnx = -this.edge.dz;
    const rnz = this.edge.dx;
    const candX = bx + rnx * nextSide;
    const candZ = bz + rnz * nextSide;

    if (Math.abs(nextSide) > 0.01 && this.net.isWalkablePoint(candX, candZ, onCrosswalk)) {
      this.sideOffset = nextSide;
      this.x = candX;
      this.z = candZ;
    } else {
      this.sideOffset *= Math.max(0, 1 - 5 * dt);
      this.x = bx;
      this.z = bz;
    }

    // 6. Smooth look-ahead heading (human turn rate, zero sudden snaps)
    const [ax, az] = this.lookAheadPoint(1.8);
    const ldx = ax - this.x;
    const ldz = az - this.z;
    if (ldx * ldx + ldz * ldz > 1e-4) {
      const wantYaw = Math.atan2(ldx, ldz);
      let dYaw = wantYaw - this.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const maxTurn = 3.4 * dt;
      this.yaw += Math.max(-maxTurn, Math.min(maxTurn, dYaw));
    }

    return this.getPose();
  }
}
