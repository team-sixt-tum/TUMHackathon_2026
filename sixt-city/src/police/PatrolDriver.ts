import {
  PATROL_ACCEL,
  PATROL_COMFORT_DECEL,
  PATROL_HARD_DECEL,
  PATROL_LATERAL_ACCEL,
  PATROL_SAFETY_GAP,
} from './policeConfig';
import { Lane, TrafficNetwork } from './TrafficNetwork';

export interface Obstacle {
  x: number;
  z: number;
  /** half length along the road (m), used for the gap */
  r: number;
  /** half width (m), used to decide whether it is in our lane */
  hw: number;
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

/** How far before a junction the lane is left for the turning curve (m) */
const CUT_BACK = 9;
/** Keep this much planned path ahead (m) */
const PLAN_AHEAD = 170;
/** Car geometry (BMW 3 series) */
export const WHEELBASE = 2.85;
const HALF_LENGTH = 2.36;

/**
 * One patrol car's brain: plans a route lane by lane over the network (no U-turns unless a road
 * really ends, avoids dead ends and recently driven junctions), joins lanes with smooth curves,
 * and drives along that path with a speed profile that slows for bends and obstacles ahead.
 * Pure maths: PoliceSystem turns the pose into a car on screen.
 */
export class PatrolDriver {
  public state: DriverState = 'driving';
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

  constructor(
    private readonly net: TrafficNetwork,
    private readonly rng: () => number,
    startLane: Lane,
    startFraction: number
  ) {
    this.tailLane = startLane;
    // start a little into the lane, then plan ahead
    const startDist = Math.max(HALF_LENGTH + 1, Math.min(startLane.length - CUT_BACK - 1, startLane.length * startFraction));
    this.appendLanePart(startLane, startDist, startLane.length - this.cutBack(startLane));
    this.s = WHEELBASE;
    this.extendPlan();
  }

  /* ------------------------------------------------------------------ planning */

  private cutBack(lane: Lane): number {
    return Math.min(CUT_BACK, lane.length * 0.4);
  }

  /** appends lane points between two distances along the lane */
  private appendLanePart(lane: Lane, from: number, to: number): void {
    const pts = lane.pts;
    let acc = 0;
    let started = false;
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const seg = Math.hypot(bx - ax, bz - az);
      if (seg < 1e-6) continue;
      const segEnd = acc + seg;
      if (!started && segEnd >= from) {
        const t = (from - acc) / seg;
        this.pushPoint(ax + (bx - ax) * t, az + (bz - az) * t, lane.speed, lane.id);
        started = true;
      }
      if (started) {
        if (segEnd >= to) {
          const t = (to - acc) / seg;
          this.pushPoint(ax + (bx - ax) * t, az + (bz - az) * t, lane.speed, lane.id);
          return;
        }
        this.pushPoint(bx, bz, lane.speed, lane.id);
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
    let total = 0;
    const weights = options.map((l) => {
      const [, , sx, sz] = this.lanePoint(l, 0.5);
      const dot = ex * sx + ez * sz;
      const cross = ex * sz - ez * sx;
      let w = dot > 0.9 ? 4 : cross < 0 ? 1.6 : 1.1; // straight on, right, left
      if (dot < -0.3) w *= 0.02; // acute turn back: only when nothing else is left
      if (this.net.degree(l.to) <= 1) w *= 0.04; // dead end ahead
      if (this.recentNodes.includes(l.to)) w *= 0.3; // keep exploring
      if (l.length < 6) w *= 0.6;
      total += w;
      return w;
    });
    let r = this.rng() * total;
    for (let i = 0; i < options.length; i++) {
      r -= weights[i];
      if (r <= 0) return options[i];
    }
    return options[options.length - 1];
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
      const curveSpeed = Math.min(cur.speed, next.speed);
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

  /** sideways shift (m, to the right) at a path distance during pull-over / merge */
  private shiftAt(s: number): number {
    if (this.state === 'driving') return 0;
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

  /* ------------------------------------------------------------------ driving */

  public update(dt: number, obstacles: Obstacle[]): void {
    if (dt <= 0) return;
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

    // 3 – obstacles in the lane ahead (player, other cars, people)
    const pose = this.getPose();
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    for (const o of obstacles) {
      const rx = o.x - pose.x;
      const rz = o.z - pose.z;
      const along = rx * fx + rz * fz;
      if (along <= 0 || along > 45) continue;
      const side = Math.abs(rx * fz - rz * fx);
      // our half width + theirs + a little margin; a bit wider further ahead (bends)
      if (side > o.hw + 0.95 + 0.35 + along * 0.025) continue;
      const gap = along - HALF_LENGTH - o.r - PATROL_SAFETY_GAP * 0.5;
      const vObs = gap <= 0 ? 0 : Math.sqrt(2 * PATROL_COMFORT_DECEL * gap);
      target = Math.min(target, vObs);
    }

    // 4 – accelerate / brake towards the target
    if (target > this.v) {
      this.v = Math.min(target, this.v + PATROL_ACCEL * dt);
    } else {
      const decel = this.v - target > 2.5 ? PATROL_HARD_DECEL : PATROL_COMFORT_DECEL;
      this.v = Math.max(target, this.v - decel * dt);
    }
    this.accel = this.accel * 0.85 + ((this.v - this.lastV) / dt) * 0.15;
    this.lastV = this.v;
    this.s += this.v * dt;
    this.hint = this.indexAt(this.s);
  }

  /** Car centre, heading and wheel angle: rear axle and front axle both follow the path */
  public getPose(): DriverPose {
    const rear = this.sample(this.s - WHEELBASE / 2);
    const front = this.sample(this.s + WHEELBASE / 2);
    const shR = this.shiftAt(this.s - WHEELBASE / 2);
    const shF = this.shiftAt(this.s + WHEELBASE / 2);
    // shift to the right: right normal = (-dz, dx)
    const rx = rear.x - rear.dz * shR, rz = rear.z + rear.dx * shR;
    const fx = front.x - front.dz * shF, fz = front.z + front.dx * shF;
    const yaw = Math.atan2(fx - rx, fz - rz);
    const k = this.sample(this.s + WHEELBASE / 2).k;
    const steer = Math.max(-0.6, Math.min(0.6, Math.atan(WHEELBASE * k)));
    return {
      x: (rx + fx) / 2,
      z: (rz + fz) / 2,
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
