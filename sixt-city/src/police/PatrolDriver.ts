import { StaticObstacleGrid } from '../engine/StaticObstacleGrid';
import {
  PATROL_ACCEL,
  PATROL_COMFORT_DECEL,
  PATROL_HARD_DECEL,
  PATROL_LATERAL_ACCEL,
  PATROL_SAFETY_GAP,
} from './policeConfig';
import { ACUTE_TURN_DOT, Lane, TrafficNetwork } from './TrafficNetwork';

export interface Obstacle {
  /** Optional unique id so self-skip never mistakes an overlapping vehicle for self */
  id?: number;
  x: number;
  z: number;
  /** half length along the obstacle's forward axis (m) */
  r: number;
  /** half width perpendicular to the obstacle's forward axis (m) */
  hw: number;
  /** optional unit forward direction (sin(yaw), cos(yaw)) for oriented vehicles */
  fx?: number;
  fz?: number;
  /** optional current forward speed (m/s) along (fx, fz) */
  speed?: number;
  /** true for solid vehicles, false/omitted for pedestrians */
  isVehicle?: boolean;
}

export interface DriverPose {
  x: number;
  z: number;
  /** heading; forward = (sin(yaw), cos(yaw)) */
  yaw: number;
  /** front wheel angle (rad, + = left) */
  steer: number;
  speed: number;
  /** m/s² along the heading (+ accelerating) */
  accel: number;
  /** m/s² sideways (+ = to the left) */
  lateral: number;
}

export type DriverState = 'driving' | 'pullingOver' | 'parked' | 'merging';

export interface DriverOptions {
  /** Optional unique id matching the car's Obstacle.id for exact self-skip */
  id?: number;
  /** Vehicle half-length along forward axis (m); defaults to BMW 3 series (2.36 m) */
  halfLength?: number;
  /** Vehicle half-width (m); defaults to 0.95 m */
  halfWidth?: number;
  /** Speed multiplier relative to lane speed (1 = police patrol, ~0.6 = slow civilian traffic) */
  speedScale?: number;
  /** Start already rolling at ~85 % of lane speed instead of 0 km/h */
  startMoving?: boolean;
  /** Strongly prefer wide main boulevards over tight side streets */
  preferMainRoads?: boolean;
  /** Seconds waiting at < 0.45 m/s before safely overtaking a clear stationary blocker (0 = off) */
  bypassWaitSeconds?: number;
  /** solid street props (lamp posts, masts, bollards, pylons): brake for / steer around them */
  staticObstacles?: StaticObstacleGrid;
}

/** How far before a junction the lane is left for the turning curve (m) */
const CUT_BACK = 9;
/** Keep this much planned path ahead (m) */
const PLAN_AHEAD = 170;
/** Car geometry (default BMW 3 series) */
export const WHEELBASE = 2.85;
const DEFAULT_HALF_LENGTH = 2.36;
const DEFAULT_HALF_WIDTH = 0.95;
/** half the car's width plus a little air, for the static prop look-ahead (m) */
const PROP_HALF_WIDTH = 1.15;
/** how far the path is scanned for static props (m) */
const PROP_LOOK = 30;

/**
 * One AI car's brain: plans a route lane by lane over the network (no U-turns unless a road
 * really ends, avoids dead ends and recently driven junctions), joins lanes with smooth curves,
 * respects oriented vehicle footprints & intersections, and supports physical ram/bump separation
 * without ever clipping through other vehicles.
 */
export class PatrolDriver {
  public state: DriverState = 'driving';
  private readonly staticObstacles: StaticObstacleGrid | null;
  public readonly id: number | undefined;
  public readonly halfLength: number;
  public readonly halfWidth: number;
  /** distance travelled along the path (m), counted from the first kept point */
  private s = 0;
  private v = 0;
  private lastV = 0;
  private accel = 0;
  // planned path (flat x, z), cumulative distance and per-point speed limit
  private px: number[] = [];
  private cum: number[] = [];
  private vlim: number[] = [];
  /** lane id each path point belongs to (curve points: the lane they lead into) */
  private lid: number[] = [];
  /** last lane appended to the path and where it ends (distance along that lane) */
  private tailLane: Lane;
  private readonly recentNodes: number[] = [];
  private hint = 0;
  // pulling over / merging: sideways shift from the lane towards the kerb
  private shiftFrom = 0;
  private shiftTo = 0;
  private shiftS0 = 0;
  private shiftS1 = 0;
  private stopS = Infinity;
  private kerbShift = 0;
  // anti-deadlock / verified-clear overtake around genuinely stopped vehicles
  private readonly speedScale: number;
  private readonly preferMainRoads: boolean;
  private readonly bypassWaitSeconds: number;
  private waitTime = 0;
  private bypassTimer = 0;
  private bypassShift = 0;
  private bypassTarget = 0;
  private holdForPlayer = false;
  // physical ram / bump displacement & damped recoil (world XZ)
  private pushX = 0;
  private pushZ = 0;
  private pushVx = 0;
  private pushVz = 0;
  private impactPauseTimer = 0;
  private recentImpactTimer = 0;

  constructor(
    private readonly net: TrafficNetwork,
    private readonly rng: () => number,
    startLane: Lane,
    startFraction: number,
    opts: DriverOptions = {}
  ) {
    this.id = opts.id;
    this.halfLength = opts.halfLength ?? DEFAULT_HALF_LENGTH;
    this.halfWidth = opts.halfWidth ?? DEFAULT_HALF_WIDTH;
    this.speedScale = opts.speedScale ?? 1;
    this.preferMainRoads = !!opts.preferMainRoads;
    this.bypassWaitSeconds = opts.bypassWaitSeconds ?? 0;
    this.staticObstacles = opts.staticObstacles ?? null;
    this.tailLane = startLane;
    // start a little into the lane, then plan ahead
    const startDist = Math.max(
      this.halfLength + 1,
      Math.min(startLane.length - CUT_BACK - 1, startLane.length * startFraction)
    );
    this.appendLanePart(startLane, startDist, startLane.length - this.cutBack(startLane));
    this.s = WHEELBASE;
    this.extendPlan();
    if (opts.startMoving) {
      this.v = startLane.speed * this.speedScale * 0.85;
      this.lastV = this.v;
    }
  }

  /* ------------------------------------------------------------------ planning */

  private cutBack(lane: Lane): number {
    return Math.min(CUT_BACK, lane.length * 0.4);
  }

  /** appends lane points between two distances along the lane */
  private appendLanePart(lane: Lane, from: number, to: number): void {
    const pts = lane.pts;
    const laneSpeed = lane.speed * this.speedScale;
    let acc = 0;
    let started = false;
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const seg = Math.hypot(bx - ax, bz - az);
      if (seg < 1e-6) continue;
      const segEnd = acc + seg;
      if (!started && segEnd >= from) {
        const t = (from - acc) / seg;
        this.pushPoint(ax + (bx - ax) * t, az + (bz - az) * t, laneSpeed, lane.id);
        started = true;
      }
      if (started) {
        if (segEnd >= to) {
          const t = (to - acc) / seg;
          this.pushPoint(ax + (bx - ax) * t, az + (bz - az) * t, laneSpeed, lane.id);
          return;
        }
        this.pushPoint(bx, bz, laneSpeed, lane.id);
      }
      acc = segEnd;
    }
  }

  private pushPoint(x: number, z: number, speed: number, laneId: number): void {
    const n = this.px.length;
    if (n >= 2) {
      const d = Math.hypot(x - this.px[n - 2], z - this.px[n - 1]);
      // at least 1 m apart: shorter steps turn tiny jitter into huge curvature estimates
      if (d < 1.0) return;
      this.cum.push(this.cum[this.cum.length - 1] + d);
    } else {
      this.cum.push(0);
    }
    this.px.push(x, z);
    this.vlim.push(speed);
    this.lid.push(laneId);
  }

  /** point and unit direction at a distance along a lane */
  private lanePoint(lane: Lane, dist: number): [number, number, number, number] {
    const pts = lane.pts;
    let acc = 0;
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const seg = Math.hypot(bx - ax, bz - az);
      if (seg < 1e-6) continue;
      if (acc + seg >= dist || i >= pts.length - 4) {
        const t = Math.min(1, Math.max(0, (dist - acc) / seg));
        return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / seg, (bz - az) / seg];
      }
      acc += seg;
    }
    return [pts[0], pts[1], 0, 1];
  }

  private chooseNext(cur: Lane): Lane {
    const options = this.net.out[cur.to].map((id) => this.net.lanes[id]).filter((l) => l.id !== cur.reverse);
    if (options.length === 0) {
      // the road really ends here: turn around
      return cur.reverse >= 0 ? this.net.lanes[cur.reverse] : this.net.lanes[this.net.out[cur.to][0] ?? cur.id];
    }
    const [, , ex, ez] = this.lanePoint(cur, cur.length - 0.5);
    const turns = options.map((l) => {
      const [, , sx, sz] = this.lanePoint(l, 0.5);
      return { dot: ex * sx + ez * sz, cross: ex * sz - ez * sx };
    });
    // acute turn back (e.g. off a slip road into the oncoming lane): only when nothing else is left
    const onlyAcute = turns.every((t) => t.dot < ACUTE_TURN_DOT);
    let total = 0;
    const weights = options.map((l, i) => {
      const { dot, cross } = turns[i];
      if (dot < ACUTE_TURN_DOT && !onlyAcute) return 0;
      let w = dot > 0.9 ? 4 : cross < 0 ? 1.6 : 1.1; // straight on, right, left
      if (this.net.degree(l.to) <= 1) w *= 0.04; // dead end ahead
      if (this.recentNodes.includes(l.to)) w *= 0.3; // keep exploring
      if (l.length < 6) w *= 0.6;
      if (this.preferMainRoads) {
        if (l.roadClass >= 2) w *= 3.5;
        if (l.kerb < 3.6) w *= 0.3;
      }
      total += w;
      return w;
    });
    let r = this.rng() * total;
    for (let i = 0; i < options.length; i++) {
      r -= weights[i];
      if (weights[i] > 0 && r <= 0) return options[i];
    }
    return options[weights.indexOf(Math.max(...weights))];
  }

  /** extends the path with junction curves and new lanes until PLAN_AHEAD metres are ready */
  private extendPlan(): void {
    let guard = 0;
    while (this.cum[this.cum.length - 1] - this.s < PLAN_AHEAD && guard++ < 20) {
      const cur = this.tailLane;
      const next = this.chooseNext(cur);
      this.recentNodes.push(cur.to);
      if (this.recentNodes.length > 10) this.recentNodes.shift();
      const cOut = this.cutBack(next);
      const [x0, z0, dx0, dz0] = this.lanePoint(cur, cur.length - this.cutBack(cur));
      const [x3, z3, dx3, dz3] = this.lanePoint(next, cOut);
      const uTurn = next.id === cur.reverse;
      // Hermite-style control points along both lane directions: the curve always leaves forward
      // and arrives forward (a tangent-line crossing behind the car made loops)
      const gap = Math.hypot(x3 - x0, z3 - z0);
      const k = uTurn ? 7 : Math.max(1.5, gap * 0.45);
      const c1x = x0 + dx0 * k, c1z = z0 + dz0 * k;
      const c2x = x3 - dx3 * k, c2z = z3 - dz3 * k;
      const curveSpeed = Math.min(cur.speed, next.speed) * this.speedScale;
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        const x = u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x3;
        const z = u * u * u * z0 + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * z3;
        this.pushPoint(x, z, curveSpeed, -1);
      }
      this.appendLanePart(next, cOut, next.length - this.cutBack(next));
      this.tailLane = next;
    }
    // forget the path far behind
    const keepFrom = this.s - 40;
    let drop = 0;
    while (drop + 1 < this.cum.length && this.cum[drop + 1] < keepFrom) drop++;
    if (drop > 50) {
      const base = this.cum[drop];
      this.px.splice(0, drop * 2);
      this.vlim.splice(0, drop);
      this.lid.splice(0, drop);
      this.cum.splice(0, drop);
      for (let i = 0; i < this.cum.length; i++) this.cum[i] -= base;
      this.s -= base;
      this.shiftS0 -= base;
      this.shiftS1 -= base;
      this.stopS -= base;
      this.hint = 0;
    }
  }

  /* ------------------------------------------------------------------ sampling */

  private indexAt(s: number): number {
    const cum = this.cum;
    let i = Math.min(this.hint, cum.length - 2);
    while (i > 0 && cum[i] > s) i--;
    while (i < cum.length - 2 && cum[i + 1] < s) i++;
    return Math.max(0, i);
  }

  /** point, direction and signed curvature (+ = turning left) at a path distance */
  private sample(s: number): { x: number; z: number; dx: number; dz: number; k: number; i: number } {
    const i = this.indexAt(s);
    const ax = this.px[i * 2], az = this.px[i * 2 + 1];
    const bx = this.px[i * 2 + 2] ?? ax, bz = this.px[i * 2 + 3] ?? az;
    const seg = Math.max(1e-6, this.cum[i + 1] - this.cum[i]);
    const t = Math.min(1, Math.max(0, (s - this.cum[i]) / seg));
    const dx = (bx - ax) / seg, dz = (bz - az) / seg;
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx, dz, k: this.curvatureAtS(s), i };
  }

  /** signed turn angle at path vertex j (+ = left) */
  private turnAt(j: number): number {
    if (j < 1 || j > this.cum.length - 2) return 0;
    const ax = this.px[j * 2 - 2], az = this.px[j * 2 - 1];
    const bx = this.px[j * 2], bz = this.px[j * 2 + 1];
    const cx = this.px[j * 2 + 2], cz = this.px[j * 2 + 3];
    const cross = (bx - ax) * (cz - bz) - (bz - az) * (cx - bx);
    const dot = (bx - ax) * (cx - bx) + (bz - az) * (cz - bz);
    // atan2 sign: + = clockwise seen from above in (x, z) = right turn; flip so + = left
    return -Math.atan2(cross, dot);
  }

  /**
   * Signed curvature (+ = left) at a path distance: the turn angles of all vertices within
   * +/- 2 m, spread over those 4 m. Long straight segments therefore read as straight even
   * right after a bend.
   */
  private curvatureAtS(s: number): number {
    const W = 2;
    const i = this.indexAt(s);
    let sum = 0;
    for (let j = i; j >= 1 && this.cum[j] >= s - W; j--) sum += this.turnAt(j);
    for (let j = i + 1; j <= this.cum.length - 2 && this.cum[j] <= s + W; j++) sum += this.turnAt(j);
    return sum / (2 * W);
  }

  /** sideways shift (m, to the right; negative = left) during pull-over, merge, or overtake */
  private shiftAt(s: number): number {
    if (this.state === 'driving') return this.bypassShift;
    if (s <= this.shiftS0) return this.shiftFrom;
    if (s >= this.shiftS1) return this.shiftTo;
    const t = (s - this.shiftS0) / (this.shiftS1 - this.shiftS0);
    const e = t * t * (3 - 2 * t);
    return this.shiftFrom + (this.shiftTo - this.shiftFrom) * e;
  }

  /* ------------------------------------------------------------------ pulling over */

  /** Try to start pulling over to the kerb; false when this stretch is unsuitable */
  public requestPullOver(isSpotFree: (x: number, z: number) => boolean): boolean {
    if (this.state !== 'driving' || this.v < 3) return false;
    const lane = this.currentLane();
    if (!lane || lane.roadClass < 1) return false;
    const stopS = this.s + Math.max(24, (this.v * this.v) / (2 * PATROL_COMFORT_DECEL) + 8);
    // the whole manoeuvre must stay on a straight stretch of this lane
    for (let d = this.s; d <= stopS + 8; d += 3) {
      const p = this.sample(d);
      if (Math.abs(p.k) > 0.012 || this.lid[p.i] !== lane.id) return false;
    }
    if (this.cum[this.cum.length - 1] - stopS < 20) return false;
    const target = Math.max(0.6, lane.kerb - lane.offset - 1.2);
    const stop = this.sample(stopS);
    const sx = stop.x - stop.dz * target;
    const sz = stop.z + stop.dx * target;
    if (!isSpotFree(sx, sz)) return false;
    this.state = 'pullingOver';
    this.kerbShift = target;
    this.shiftFrom = 0;
    this.shiftTo = target;
    this.shiftS0 = this.s + 3;
    this.shiftS1 = stopS - 2;
    this.stopS = stopS;
    return true;
  }

  /**
   * Demo mode: brake smoothly and stop in the lane (no kerb shift) where the planned path passes
   * closest to (x, z). False when the planned route does not come within `maxDist` of that point.
   */
  public pullUpAt(x: number, z: number, maxDist = 5): boolean {
    const end = this.cum[this.cum.length - 1];
    let bestS = -1;
    let bestD = maxDist;
    for (let d = this.s + 4; d <= end - 2; d += 0.5) {
      const p = this.sample(d);
      const dist = Math.hypot(p.x - x, p.z - z);
      if (dist < bestD) {
        bestD = dist;
        bestS = d;
      }
    }
    if (bestS < 0) return false;
    this.state = 'pullingOver';
    this.kerbShift = 0;
    this.shiftFrom = 0;
    this.shiftTo = 0;
    this.shiftS0 = this.s;
    this.shiftS1 = this.s + 1;
    this.stopS = bestS;
    return true;
  }

  /** Start again from the kerb (the path ahead is still there) */
  public resume(): void {
    if (this.state !== 'parked') return;
    this.state = 'merging';
    this.shiftFrom = this.kerbShift;
    this.shiftTo = 0;
    this.shiftS0 = this.s + 1;
    this.shiftS1 = this.s + 22;
    this.stopS = Infinity;
  }

  /** Place a car that already stands at the kerb (game start) */
  public parkNow(): void {
    const lane = this.currentLane();
    const target = lane ? Math.max(0.6, lane.kerb - lane.offset - 1.2) : 1.5;
    this.state = 'parked';
    this.kerbShift = target;
    this.shiftFrom = target;
    this.shiftTo = target;
    this.shiftS0 = this.s - 1;
    this.shiftS1 = this.s;
    this.v = 0;
  }

  private currentLane(): Lane | null {
    const id = this.lid[this.indexAt(this.s)];
    return id >= 0 ? this.net.lanes[id] : null;
  }

  /* ------------------------------------------------------------------ physical collision response */

  public isHeldForPlayer(): boolean {
    return this.holdForPlayer;
  }

  /** Current world XZ velocity including spline travel + damped collision recoil */
  public getWorldVelocityXZ(): { vx: number; vz: number } {
    const pose = this.getPose();
    return {
      vx: Math.sin(pose.yaw) * this.v + this.pushVx,
      vz: Math.cos(pose.yaw) * this.v + this.pushVz,
    };
  }

  /**
   * Applies a world-space non-penetration separation vector (sx, sz) from the OBB solver.
   * Pulls back along spline `s` for backward/longitudinal contacts so a blocked car can never
   * force through another car, and stores lateral separation smoothly in (pushX, pushZ).
   */
  public applySeparation(sx: number, sz: number, allowForwardS: boolean): void {
    const pose = this.getPose();
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const longSep = sx * fx + sz * fz;
    const latX = sx - fx * longSep;
    const latZ = sz - fz * longSep;

    let remLong = longSep;
    if (longSep < 0) {
      const minS = WHEELBASE + 0.15;
      const applied = Math.max(longSep, minS - this.s);
      this.s += applied;
      remLong = longSep - applied;
    } else if (longSep > 0 && allowForwardS && this.state !== 'parked') {
      const maxS = Math.max(this.s, (this.cum[this.cum.length - 1] ?? this.s) - WHEELBASE - 1);
      const applied = Math.min(longSep, maxS - this.s);
      this.s += applied;
      remLong = longSep - applied;
    }

    this.pushX += latX + fx * remLong;
    this.pushZ += latZ + fz * remLong;
    this.hint = this.indexAt(this.s);
    this.recentImpactTimer = Math.max(this.recentImpactTimer, 0.35);
  }

  /**
   * Applies a ram/bump velocity impulse from the OBB collision solver:
   * slows/rebounds the ramming car, nudges the struck car, aborts unsafe overtakes,
   * and triggers a brief realistic driver reaction pause.
   */
  public applyImpact(
    dvx: number,
    dvz: number,
    closingSpeed: number,
    hitFromFront: boolean
  ): void {
    const pose = this.getPose();
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const dvLong = dvx * fx + dvz * fz;
    const dvLatX = dvx - fx * dvLong;
    const dvLatZ = dvz - fz * dvLong;

    if (hitFromFront) {
      this.v = Math.max(0, this.v + dvLong);
      if (closingSpeed > 1.0) {
        // Noticeable bumper bounce back on a real ram
        const bounce = Math.max(-2.4, dvLong * 0.45);
        this.pushVx += fx * bounce;
        this.pushVz += fz * bounce;
      }
      // Abort any unsafe bypass attempt immediately on contact
      if (this.bypassTimer > 0) {
        this.bypassTimer = 0;
        this.bypassTarget = 0;
      }
      this.waitTime = 0;
      this.impactPauseTimer = Math.max(
        this.impactPauseTimer,
        Math.min(0.95, 0.25 + closingSpeed * 0.12)
      );
    } else if (dvLong > 0 && !this.holdForPlayer && this.state !== 'parked') {
      // Rear-ended: realistic slight forward lurch
      this.v = Math.min(9.5, this.v + dvLong * 0.55);
      this.pushVx += fx * Math.min(1.6, dvLong * 0.25);
      this.pushVz += fz * Math.min(1.6, dvLong * 0.25);
    }

    this.pushVx += dvLatX * 0.75;
    this.pushVz += dvLatZ * 0.75;
    const pushSpd = Math.hypot(this.pushVx, this.pushVz);
    if (pushSpd > 3.2) {
      const sc = 3.2 / pushSpd;
      this.pushVx *= sc;
      this.pushVz *= sc;
    }
    this.recentImpactTimer = Math.max(this.recentImpactTimer, 0.45);
  }

  /* ------------------------------------------------------------------ driving */

  /** Politely brake & hold still while the player on foot approaches the car to board it */
  public setHoldForPlayer(hold: boolean): void {
    this.holdForPlayer = hold;
  }

  /**
   * Checks whether a proposed lateral overtake shift is genuinely clear of all vehicles and
   * pedestrians so a car never swerves into oncoming traffic, a parked car, or the player.
   */
  private isBypassCorridorClear(
    poseX: number,
    poseZ: number,
    fx: number,
    fz: number,
    shiftDelta: number,
    obstacles: Obstacle[],
    mergingBack = false
  ): boolean {
    // Check corridor in the shifted lane from behind to ahead
    for (let oi = 0; oi < obstacles.length; oi++) {
      const o = obstacles[oi];
      if (this.id !== undefined && o.id !== undefined && o.id === this.id) continue;
      const rx = o.x - poseX;
      const rz = o.z - poseZ;
      if (rx > 34 || rx < -34 || rz > 34 || rz < -34) continue;
      if (this.id === undefined && rx * rx + rz * rz <= 1e-4) continue;

      const isPed = o.isVehicle !== undefined ? !o.isVehicle : o.hw <= 0.6;
      const along = rx * fx + rz * fz;
      const signedSide = rx * -fz + rz * fx;

      if (isPed) {
        // Never attempt an overtake when a pedestrian / player is close to the manoeuvre
        if (along > -4 && along < 18 && Math.abs(signedSide - shiftDelta) < this.halfWidth + 1.8) {
          return false;
        }
        continue;
      }

      let obsHalfAlong = o.r;
      let obsHalfSide = o.hw;
      let headingDot = 0;
      if (o.fx !== undefined && o.fz !== undefined) {
        headingDot = fx * o.fx + fz * o.fz;
        const cosA = Math.abs(headingDot);
        const sinA = Math.abs(fx * -o.fz + fz * o.fx);
        obsHalfAlong = o.r * cosA + o.hw * sinA;
        obsHalfSide = o.hw * cosA + o.r * sinA;
      }

      const lookAhead = mergingBack
        ? this.halfLength + obsHalfAlong + 3.0
        : headingDot < -0.4
          ? 32
          : 20;
      const lookBehind = -(this.halfLength + obsHalfAlong + (mergingBack ? 1.8 : 2.5));
      if (along < lookBehind || along > lookAhead) continue;

      const distToShifted = Math.abs(signedSide - shiftDelta);
      if (distToShifted < this.halfWidth + obsHalfSide + 0.25) {
        return false;
      }
    }
    return true;
  }

  public update(dt: number, obstacles: Obstacle[]): void {
    if (dt <= 0) return;

    // Integrate damped collision rebound velocity & gently return to lane once rolling clear
    if (this.impactPauseTimer > 0) {
      this.impactPauseTimer = Math.max(0, this.impactPauseTimer - dt);
    }
    if (this.recentImpactTimer > 0) {
      this.recentImpactTimer = Math.max(0, this.recentImpactTimer - dt);
    }
    if (this.pushVx !== 0 || this.pushVz !== 0) {
      this.pushX += this.pushVx * dt;
      this.pushZ += this.pushVz * dt;
      const damp = Math.exp(-8.5 * dt);
      this.pushVx *= damp;
      this.pushVz *= damp;
      if (Math.abs(this.pushVx) < 1e-3) this.pushVx = 0;
      if (Math.abs(this.pushVz) < 1e-3) this.pushVz = 0;
    }
    const pushDist = Math.hypot(this.pushX, this.pushZ);
    if (pushDist > 3.2) {
      const sc = 3.2 / pushDist;
      this.pushX *= sc;
      this.pushZ *= sc;
    } else if (pushDist > 1e-4 && this.v > 0.5 && this.recentImpactTimer <= 0) {
      const relax = Math.exp(-1.5 * Math.min(1, this.v / 4.0) * dt);
      this.pushX *= relax;
      this.pushZ *= relax;
      if (Math.hypot(this.pushX, this.pushZ) < 1e-3) {
        this.pushX = 0;
        this.pushZ = 0;
      }
    }

    if (this.state === 'parked') {
      this.v = 0;
      this.accel = 0;
      return;
    }
    this.extendPlan();

    // 1 – speed limit from the road and the bends ahead
    let target = this.vlim[this.indexAt(this.s)];
    const look = (this.v * this.v) / (2 * PATROL_COMFORT_DECEL) + 35;
    for (let d = 1.5; d <= look; d += 1.5) {
      const p = this.sample(this.s + d);
      const vCurve = Math.sqrt(PATROL_LATERAL_ACCEL / Math.max(Math.abs(p.k), 1e-4));
      const vHere = Math.min(vCurve, this.vlim[p.i]);
      target = Math.min(target, Math.sqrt(vHere * vHere + 2 * PATROL_COMFORT_DECEL * d));
    }
    // 2 – stop exactly at the kerb spot when pulling over
    if (this.state === 'pullingOver') {
      const left = this.stopS - this.s;
      target = Math.min(target, Math.sqrt(Math.max(0, 2 * PATROL_COMFORT_DECEL * 0.8 * left)));
      if (left < 0.4 || (left < 2 && this.v < 0.4)) {
        this.state = 'parked';
        this.v = 0;
        this.accel = 0;
        return;
      }
    }
    if (this.state === 'merging' && this.s > this.shiftS1) this.state = 'driving';

    // 3 – oriented obstacle respect (straight lanes, bends, and intersections)
    const pose = this.getPose();
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const aheadSample = this.sample(this.s + 7.5);
    const aheadShift = this.shiftAt(this.s + 7.5);
    const curveLookX = aheadSample.x - aheadSample.dz * aheadShift + this.pushX;
    const curveLookZ = aheadSample.z + aheadSample.dx * aheadShift + this.pushZ;
    const isTurning = Math.abs(this.curvatureAtS(this.s + 3)) > 0.025;

    let obsTarget = target;
    let closestBlockerSignedSide = 0;
    let closestBlockerAlong = Infinity;
    let closestBlockerHalfAlong = 2.4;
    let closestBlockerIsPed = false;
    let closestBlockerIsProp = false;
    let closestBlockerSpeed = 0;
    let closestBlockerX = 0;
    let closestBlockerZ = 0;

    for (let oi = 0; oi < obstacles.length; oi++) {
      const o = obstacles[oi];
      if (this.id !== undefined && o.id !== undefined) {
        if (o.id === this.id) continue;
      }
      const rx = o.x - pose.x;
      const rz = o.z - pose.z;
      // fast AABB reject before dot products
      if (rx > 48 || rx < -48 || rz > 48 || rz < -48) continue;
      if (this.id === undefined && rx * rx + rz * rz <= 1e-4) continue;

      const isPedestrian = o.isVehicle !== undefined ? !o.isVehicle : o.hw <= 0.6;
      const along = rx * fx + rz * fz;
      const maxAhead = isPedestrian ? 22 : 44;
      if (along > maxAhead) continue;

      // signed side: + = to the right of our heading (-fz, fx), - = to the left
      const signedSide = rx * -fz + rz * fx;
      const side = Math.abs(signedSide);

      let obsHalfAlong = o.r;
      let obsHalfSide = o.hw;
      let headingDot = 0;
      if (!isPedestrian && o.fx !== undefined && o.fz !== undefined) {
        headingDot = fx * o.fx + fz * o.fz;
        const cosA = Math.abs(headingDot);
        const sinA = Math.abs(fx * -o.fz + fz * o.fx);
        obsHalfAlong = o.r * cosA + o.hw * sinA;
        obsHalfSide = o.hw * cosA + o.r * sinA;
      }

      const oSpeed = o.speed ?? 0;

      // A) Direct corridor check (including front-corner merges slightly beside our center)
      const inForwardSpan =
        along > 0 ||
        (!isPedestrian &&
          along > -this.halfLength * 0.45 &&
          along + obsHalfAlong > this.halfLength * 0.25 &&
          headingDot > -0.35);

      if (inForwardSpan) {
        const sideLimit = isPedestrian
          ? o.hw + this.halfWidth - 0.05
          : headingDot < -0.55
            ? this.halfWidth + obsHalfSide - 0.02
            : this.halfWidth + obsHalfSide + 0.24 + Math.min(0.18, Math.max(0, along) * 0.005);

        if (side <= sideLimit) {
          const safetyGap = isPedestrian ? PATROL_SAFETY_GAP * 0.35 : Math.max(2.2, PATROL_SAFETY_GAP * 0.48);
          const gap = along - this.halfLength - obsHalfAlong - safetyGap;
          let vObs = gap <= 0 ? 0 : Math.sqrt(2 * PATROL_COMFORT_DECEL * gap);
          // Match slower lead vehicle smoothly before closing all the way into its bumper
          if (!isPedestrian && headingDot > 0.65 && gap < 3.5 && oSpeed > 0.3) {
            vObs = Math.min(vObs, oSpeed + Math.max(0, gap) * 0.55);
          }
          if (vObs < obsTarget) {
            obsTarget = vObs;
            if (along < closestBlockerAlong) {
              closestBlockerAlong = along;
              closestBlockerHalfAlong = obsHalfAlong;
              closestBlockerSignedSide = signedSide;
              closestBlockerIsPed = isPedestrian;
              closestBlockerSpeed = oSpeed;
              closestBlockerX = o.x;
              closestBlockerZ = o.z;
            }
          }
          continue;
        }
      }

      // B) Curved path lookahead: spot cars stopped right around a junction turn
      if (isTurning && !isPedestrian && along > -2 && along < 20) {
        const cdx = o.x - curveLookX;
        const cdz = o.z - curveLookZ;
        const cDist = Math.hypot(cdx, cdz);
        if (cDist < this.halfWidth + Math.max(o.r, o.hw) + 0.45) {
          const gap = Math.max(0, 7.5 - this.halfLength - Math.max(o.r, o.hw) - 1.4);
          const vCurveObs = Math.sqrt(2 * PATROL_COMFORT_DECEL * gap);
          if (vCurveObs < obsTarget) {
            obsTarget = vCurveObs;
            if (7.5 < closestBlockerAlong) {
              closestBlockerAlong = 7.5;
              closestBlockerSignedSide = signedSide;
              closestBlockerIsPed = false;
              closestBlockerSpeed = oSpeed;
              closestBlockerX = o.x;
              closestBlockerZ = o.z;
            }
          }
          continue;
        }
      }

      // C) Predictive intersection crossing respect (German "Rechts vor Links")
      if (
        !isPedestrian &&
        along > 1.0 &&
        along < 26 &&
        Math.abs(headingDot) < 0.65 &&
        o.fx !== undefined &&
        o.fz !== undefined &&
        oSpeed > 0.6
      ) {
        // Lateral velocity of obstacle relative to our heading: negative = moving left, positive = moving right
        const obsLatVel = (o.fx * -fz + o.fz * fx) * oSpeed;
        const movingTowardOurLane = signedSide * obsLatVel < -0.25;
        if (movingTowardOurLane) {
          const timeToLane = Math.max(0, (side - (this.halfWidth + obsHalfSide)) / Math.abs(obsLatVel));
          const myTimeToCross = this.v > 0.8 ? Math.max(0, (along - this.halfLength) / this.v) : 99;
          const comingFromRight = signedSide > 0;
          // Yield if crossing car arrives around the same time, is closer, or has Rechts-vor-Links priority
          if (timeToLane < 2.2 && (comingFromRight || timeToLane <= myTimeToCross + 0.55)) {
            const gap = along - this.halfLength - obsHalfAlong - 2.6;
            const vYield = gap <= 0 ? 0 : Math.sqrt(2 * PATROL_COMFORT_DECEL * gap);
            if (vYield < obsTarget) {
              obsTarget = vYield;
              if (along < closestBlockerAlong) {
                closestBlockerAlong = along;
                closestBlockerSignedSide = signedSide;
                closestBlockerIsPed = false;
                closestBlockerSpeed = oSpeed;
                closestBlockerX = o.x;
                closestBlockerZ = o.z;
              }
            }
          }
        }
      }
    }

    // 3a – solid static props on the path ahead (the body is kinematic: Rapier never stops it).
    const grid = this.staticObstacles;
    const bypassing = this.bypassTimer > 0;
    if (grid && grid.count > 0) {
      const scanTo = Math.min(PROP_LOOK, (this.v * this.v) / (2 * PATROL_COMFORT_DECEL) + 12);
      for (let d = 0.5; d <= scanTo + this.halfLength; d += 1.0) {
        const p = this.sample(this.s + d);
        const sh = bypassing ? this.bypassTarget : this.shiftAt(this.s + d);
        const qx = p.x - p.dz * sh + this.pushX;
        const qz = p.z + p.dx * sh + this.pushZ;
        const propId = grid.firstOverlap(qx, qz, Math.max(PROP_HALF_WIDTH, this.halfWidth + 0.15));
        if (propId < 0) continue;
        const ox = grid.getX(propId) - pose.x;
        const oz = grid.getZ(propId) - pose.z;
        const along = Math.max(0, ox * fx + oz * fz);
        const r = grid.getR(propId);
        const gap = along - this.halfLength - r - (2.2 + 1.6 * r);
        const vObs = gap <= 0 ? 0 : Math.sqrt(2 * PATROL_COMFORT_DECEL * gap);
        if (vObs < obsTarget) {
          obsTarget = vObs;
          closestBlockerAlong = along;
          closestBlockerHalfAlong = r;
          closestBlockerSignedSide = ox * -fz + oz * fx;
          closestBlockerIsPed = false;
          closestBlockerIsProp = true;
          closestBlockerSpeed = 0;
          closestBlockerX = grid.getX(propId);
          closestBlockerZ = grid.getZ(propId);
        }
        break;
      }
    }

    if (this.holdForPlayer || this.impactPauseTimer > 0) {
      obsTarget = 0;
      if (this.holdForPlayer) closestBlockerIsPed = true;
    }
    target = Math.min(target, obsTarget);

    // 3b – verified-clear overtake around genuinely stopped vehicles or props (NEVER ghosting through cars!)
    if (this.state === 'driving' && this.bypassWaitSeconds > 0) {
      if (this.holdForPlayer || closestBlockerIsPed || this.impactPauseTimer > 0) {
        this.waitTime = 0;
        if (this.bypassTimer > 0 && this.v < 0.35) {
          this.bypassTimer = 0;
          this.bypassTarget = 0;
        }
      } else if (this.bypassTimer > 0) {
        this.bypassTimer = Math.max(0, this.bypassTimer - dt);
        // Cautious passing speed; obstacle braking stays 100% ACTIVE so we never clip anything
        target = Math.min(target, 4.2);
        // If we haven't finished shifting out yet and still have >= 0.85 m physical bumper room ahead,
        // allow a slow creep so the car can steer smoothly out of the lane without clipping
        const stillShiftingOut = Math.abs(this.bypassTarget - this.bypassShift) > 0.35;
        if (stillShiftingOut && closestBlockerAlong - this.halfLength - closestBlockerHalfAlong > 0.85) {
          target = Math.max(target, 1.4);
        }
        if (this.bypassTimer <= 0) {
          // Only merge back into the main lane when the main lane beside us is clear of vehicles & props
          const clearVeh = this.isBypassCorridorClear(pose.x, pose.z, fx, fz, -this.bypassShift, obstacles, true);
          const clearProp = !grid || this.pathClearOfProps(grid, 0, 10);
          if (clearVeh && clearProp) {
            this.bypassTarget = 0;
          } else {
            this.bypassTimer = 1.2;
          }
        }
      } else if (obsTarget < 0.8 && this.v < 0.45 && closestBlockerSpeed < 0.35) {
        // Don't try to overtake a queue stopped for the player / pedestrian near the blocker
        let pedNearBlocker = false;
        if (!closestBlockerIsProp) {
          for (let oi = 0; oi < obstacles.length; oi++) {
            const o = obstacles[oi];
            const isPed = o.isVehicle !== undefined ? !o.isVehicle : o.hw <= 0.6;
            if (!isPed) continue;
            const bdx = o.x - closestBlockerX;
            const bdz = o.z - closestBlockerZ;
            if (bdx * bdx + bdz * bdz < 6.5 * 6.5) {
              pedNearBlocker = true;
              break;
            }
          }
        }
        if (pedNearBlocker) {
          this.waitTime = 0;
        } else {
          this.waitTime += dt;
          if (this.waitTime >= this.bypassWaitSeconds) {
            const lane = this.currentLane();
            const canPassRight = closestBlockerSignedSide < -0.4 && lane && lane.kerb - lane.offset > 2.6;
            const maxLeft = lane ? Math.min(2.85, Math.max(2.35, lane.offset + 1.15)) : 2.5;
            const maxRight = lane ? Math.max(0, lane.kerb - lane.offset - 1.0) : 0;
            const preferred = canPassRight ? 2.4 : -maxLeft;
            const candidates = closestBlockerIsProp
              ? [preferred, -maxLeft, maxRight, -(maxLeft + 1.1)]
              : [preferred];
            let chosen: number | undefined;
            for (const cand of candidates) {
              if (cand === 0) continue;
              const shiftDelta = cand - this.bypassShift;
              if (!this.isBypassCorridorClear(pose.x, pose.z, fx, fz, shiftDelta, obstacles)) continue;
              if (grid && !this.pathClearOfProps(grid, cand, closestBlockerAlong + 8)) continue;
              chosen = cand;
              break;
            }
            if (chosen !== undefined) {
              this.waitTime = 0;
              this.bypassTimer = 5.2;
              this.bypassTarget = chosen;
            } else {
              // Corridor busy: keep waiting patiently and re-check in 1.2 s
              this.waitTime = Math.max(0, this.bypassWaitSeconds - 1.2);
            }
          }
        }
      } else {
        this.waitTime = Math.max(0, this.waitTime - dt * 2);
      }
    }

    // 4 – accelerate / brake towards the target
    if (target > this.v) {
      this.v = Math.min(target, this.v + PATROL_ACCEL * dt);
    } else {
      const decel = this.v - target > 2.2 ? PATROL_HARD_DECEL : PATROL_COMFORT_DECEL;
      this.v = Math.max(target, this.v - decel * dt);
    }
    // Glide laterally towards bypassTarget ONLY while rolling forward (never crab sideways while stopped!)
    if (this.bypassShift !== this.bypassTarget && this.v > 0.3) {
      const rate = (this.bypassTarget !== 0 ? 2.1 : 1.5) * Math.min(1, this.v / 2.2);
      const delta = this.bypassTarget - this.bypassShift;
      const step = rate * dt;
      this.bypassShift = Math.abs(delta) <= step ? this.bypassTarget : this.bypassShift + Math.sign(delta) * step;
    }
    this.accel = this.accel * 0.85 + ((this.v - this.lastV) / dt) * 0.15;
    this.lastV = this.v;
    this.s += this.v * dt;
    this.hint = this.indexAt(this.s);
  }

  /** is the path ahead (up to `ahead` m), shifted sideways by `shift`, free of static props? */
  private pathClearOfProps(grid: StaticObstacleGrid, shift: number, ahead: number): boolean {
    const rad = Math.max(PROP_HALF_WIDTH, this.halfWidth + 0.15);
    for (let d = 0.5; d <= ahead; d += 1.0) {
      const p = this.sample(this.s + d);
      if (grid.firstOverlap(p.x - p.dz * shift + this.pushX, p.z + p.dx * shift + this.pushZ, rad) >= 0) {
        return false;
      }
    }
    return true;
  }

  /** Car centre, heading and wheel angle: rear axle and front axle both follow the path + collision push */
  public getPose(): DriverPose {
    const rear = this.sample(this.s - WHEELBASE / 2);
    const front = this.sample(this.s + WHEELBASE / 2);
    const shR = this.shiftAt(this.s - WHEELBASE / 2);
    let shF = this.shiftAt(this.s + WHEELBASE / 2);
    // Lead the front axle slightly into a lane-change shift while rolling so the car steers cleanly instead of crabbing
    let bypassSteer = 0;
    if (this.state === 'driving' && this.v > 0.35 && Math.abs(this.bypassTarget - this.bypassShift) > 0.05) {
      const lead = Math.max(-0.55, Math.min(0.55, (this.bypassTarget - this.bypassShift) * 0.4));
      shF += lead;
      bypassSteer = -lead * 0.45;
    }
    // shift to the right: right normal = (-dz, dx)
    const rx = rear.x - rear.dz * shR, rz = rear.z + rear.dx * shR;
    const fx = front.x - front.dz * shF, fz = front.z + front.dx * shF;
    const yaw = Math.atan2(fx - rx, fz - rz);
    const k = this.sample(this.s + WHEELBASE / 2).k;
    const steer = Math.max(-0.6, Math.min(0.6, Math.atan(WHEELBASE * k) + bypassSteer));
    return {
      x: (rx + fx) / 2 + this.pushX,
      z: (rz + fz) / 2 + this.pushZ,
      yaw,
      steer,
      speed: this.v,
      accel: this.accel,
      lateral: this.v * this.v * k,
    };
  }

  public getSpeed(): number {
    return this.v;
  }
}
