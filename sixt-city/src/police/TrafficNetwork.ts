import { PATROL_SPEED_MAIN_KMH, PATROL_SPEED_SIDE_KMH } from './policeConfig';

/** A drivable road as the map hands it to the traffic system */
export interface TrafficRoad {
  /** centre line, flat [x0, z0, x1, z1, ...] */
  p: number[];
  /** carriageway width (m) */
  w: number;
  /** lanes in total (both directions); undefined = guess from the width */
  l?: number;
  /** one-way in polyline direction */
  o?: boolean;
  /** 2 main road, 1 residential */
  c: number;
}

/** One direction of travel along a link between two junctions, already shifted onto its lane */
export interface Lane {
  id: number;
  from: number;
  to: number;
  /** lane centre line in travel direction, flat [x, z, ...] */
  pts: number[];
  length: number;
  /** cruising speed (m/s) */
  speed: number;
  /** distance from the road centre line to this lane's centre (m, to the right) */
  offset: number;
  /** distance from the road centre line to the kerb on the right (m) */
  kerb: number;
  /** id of the opposite direction (-1 on one-way streets) */
  reverse: number;
  roadClass: number;
}

/**
 * Lane graph for right-hand traffic built from road centre lines:
 * junctions are road vertices shared by more than two segments (OpenStreetMap junction nodes),
 * every link between two junctions gets one lane per allowed direction, shifted to the right.
 * Only lanes that are part of a driving circuit are kept so cars can always find a way on.
 *
 * Maps are cut out of a larger city, so many one-way loops close outside the map. One-way
 * streets that would be lost for that reason are opened to both directions (see
 * openStrandedOneWays), real one-way traffic is kept wherever the map itself can carry it.
 */
export class TrafficNetwork {
  public readonly nodeX: number[] = [];
  public readonly nodeZ: number[] = [];
  public readonly lanes: Lane[] = [];
  /** outgoing lane ids per node */
  public readonly out: number[][] = [];

  constructor(roads: TrafficRoad[]) {
    // road ends that meet in the map data can be a few decimetres apart: vertices closer than
    // NODE_SNAP are one node (looked up through a 1 m grid)
    const cells = new Map<string, number[]>();
    const node = (x: number, z: number) => {
      const cx = Math.round(x), cz = Math.round(z);
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          for (const id of cells.get(`${ix},${iz}`) ?? []) {
            if (Math.hypot(this.nodeX[id] - x, this.nodeZ[id] - z) < NODE_SNAP) return id;
          }
        }
      }
      const id = this.nodeX.length;
      this.nodeX.push(x);
      this.nodeZ.push(z);
      const k = `${cx},${cz}`;
      const cell = cells.get(k);
      if (cell) cell.push(id);
      else cells.set(k, [id]);
      return id;
    };
    // undirected segments with the attributes of the road they come from
    interface Seg { a: number; b: number; road: TrafficRoad; forward: boolean }
    const adj: Seg[][] = [];
    const addAdj = (id: number, s: Seg) => {
      while (adj.length <= id) adj.push([]);
      adj[id].push(s);
    };
    for (const r of roads) {
      let prev = node(r.p[0], r.p[1]);
      for (let i = 2; i < r.p.length; i += 2) {
        const cur = node(r.p[i], r.p[i + 1]);
        if (cur === prev) continue;
        addAdj(prev, { a: prev, b: cur, road: r, forward: true });
        addAdj(cur, { a: cur, b: prev, road: r, forward: false });
        prev = cur;
      }
    }
    while (adj.length < this.nodeX.length) adj.push([]);
    const neighbours = (id: number) => new Set(adj[id].map((s) => s.b)).size;
    const isJunction = (id: number) => neighbours(id) !== 2;

    // walk chains between junctions into links
    const usedSeg = new Set<string>();
    const segKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    for (let start = 0; start < this.nodeX.length; start++) {
      if (!isJunction(start)) continue;
      for (const first of adj[start]) {
        if (usedSeg.has(segKey(first.a, first.b))) continue;
        const chain = [start];
        let seg = first;
        let prevNode = start;
        for (;;) {
          usedSeg.add(segKey(seg.a, seg.b));
          chain.push(seg.b);
          if (isJunction(seg.b) || chain.length > 4000) break;
          const next = adj[seg.b].find((s) => s.b !== prevNode && !usedSeg.has(segKey(s.a, s.b)));
          if (!next) break;
          prevNode = seg.b;
          seg = next;
        }
        if (chain.length < 2) continue;
        this.addLink(chain, first.road, first.forward);
      }
    }
    this.joinCutCarriageways();
    this.openStrandedOneWays();
    this.keepLanes(this.drivableLanes());
  }

  /**
   * A dual carriageway cut off at the map edge leaves one half ending in nothing and the other
   * starting from nothing. Such a pair gets a short turning link from the end of one half to the
   * start of the other (on its left, heading back), so traffic keeps flowing on both halves.
   */
  private joinCutCarriageways(): void {
    while (this.out.length < this.nodeX.length) this.out.push([]);
    const incoming = new Int32Array(this.nodeX.length);
    for (const l of this.lanes) incoming[l.to]++;
    const ends = this.lanes.filter((l) => l.reverse < 0 && this.out[l.to].length === 0);
    const starts = this.lanes.filter((l) => l.reverse < 0 && incoming[l.from] === 0);
    const taken = new Set<Lane>();
    for (const end of ends) {
      const e = end.pts;
      const ex = e[e.length - 2], ez = e[e.length - 1];
      const el = Math.hypot(ex - e[e.length - 4], ez - e[e.length - 3]) || 1;
      const edx = (ex - e[e.length - 4]) / el, edz = (ez - e[e.length - 3]) / el;
      let best: Lane | null = null;
      let bestDist = CARRIAGEWAY_GAP_MAX;
      for (const start of starts) {
        if (taken.has(start)) continue;
        const p = start.pts;
        const vx = p[0] - ex, vz = p[1] - ez;
        const dist = Math.hypot(vx, vz);
        if (dist < 4 || dist >= bestDist) continue;
        const sl = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1;
        const heading = (edx * (p[2] - p[0]) + edz * (p[3] - p[1])) / sl;
        const toLeft = (vx * edz - vz * edx) / dist;
        if (heading > -0.5 || toLeft < 0.6) continue;
        best = start;
        bestDist = dist;
      }
      if (!best) continue;
      taken.add(best);
      this.pushLane({
        id: this.lanes.length,
        from: end.to,
        to: best.from,
        pts: [ex, ez, best.pts[0], best.pts[1]],
        length: bestDist,
        speed: PATROL_SPEED_SIDE_KMH / 3.6,
        offset: 0,
        kerb: MIN_ROAD_WIDTH / 2,
        reverse: -1,
        roadClass: TURNING_LINK_CLASS,
      });
    }
  }

  /** one-way links that still carry traffic in their mapped direction only */
  private oneWayLinks: OneWayLink[] = [];

  /**
   * Grows the circuits outwards ring by ring: one-way links next to a circuit that are not part
   * of it (their loop closes beyond the map edge, or through a street the map has no lanes for)
   * get an oncoming lane, then the circuits are worked out again. One-way streets inside a
   * working loop are never touched. Every island of connected roads grows from its own longest
   * circuit, however small that is to begin with.
   */
  private openStrandedOneWays(): void {
    const island = this.islands();
    const reached = new Set<number>();
    for (let round = 0; round < 64 && this.oneWayLinks.length; round++) {
      const { of, metres } = this.circuits();
      const seed = new Map<number, number>();
      for (const l of this.lanes) {
        const best = seed.get(island[l.from]);
        if (best === undefined || metres[of[l.id]] > metres[best]) seed.set(island[l.from], of[l.id]);
      }
      const core = this.lanes.map((l) => of[l.id] === seed.get(island[l.from]));
      for (const l of this.lanes) {
        if (core[l.id]) reached.add(l.from).add(l.to);
      }
      // two-way streets hanging off the core lead on to further stranded one-ways
      for (let grown = true; grown; ) {
        grown = false;
        for (const l of this.lanes) {
          if (l.reverse >= 0 && reached.has(l.from) && !reached.has(l.to)) {
            reached.add(l.to);
            grown = true;
          }
        }
      }
      const stranded = this.oneWayLinks.filter((k) => !core[k.lane.id] && (reached.has(k.lane.from) || reached.has(k.lane.to)));
      if (!stranded.length) break;
      for (const k of stranded) {
        reached.add(k.lane.from).add(k.lane.to);
        this.openOncoming(k);
      }
      this.oneWayLinks = this.oneWayLinks.filter((k) => k.lane.reverse < 0);
    }
    this.oneWayLinks = [];
  }

  /** turns a one-way link into an ordinary two-way street: both lanes keep right of the centre line */
  private openOncoming(link: OneWayLink): void {
    const lane = link.lane;
    const offset = laneOffset(link.road, false);
    const travel = link.alongRoad ? link.centre : reversePolyline(link.centre);
    if (hasHairpin(laneLine(travel, offset)) || hasHairpin(laneLine(reversePolyline(travel), offset))) return;
    lane.offset = offset;
    lane.pts = laneLine(travel, offset);
    const back: Lane = { ...lane, from: lane.to, to: lane.from, pts: laneLine(reversePolyline(travel), offset), reverse: lane.id };
    this.pushLane(back);
    lane.reverse = back.id;
  }

  /** Islands of roads that hang together at all, whatever the driving directions: island id per node */
  private islands(): Int32Array {
    const island = Int32Array.from(this.nodeX, (_, i) => i);
    const find = (i: number): number => {
      while (island[i] !== i) i = island[i] = island[island[i]];
      return i;
    };
    for (const l of this.lanes) island[find(l.from)] = find(l.to);
    return island.map((_, i) => find(i));
  }

  /**
   * The lanes worth keeping: those of every circuit with at least MIN_CIRCUIT_LENGTH of lanes, and
   * always the longest circuit. A cut-out map holds road islands that only connect beyond its
   * edge; cars never need to get from one to another, so each may carry traffic of its own.
   */
  private drivableLanes(): Uint8Array {
    const { of, metres } = this.circuits();
    let longest = 0;
    for (let c = 1; c < metres.length; c++) if (metres[c] > metres[longest]) longest = c;
    return Uint8Array.from(this.lanes, (l) => (of[l.id] === longest || metres[of[l.id]] >= MIN_CIRCUIT_LENGTH ? 1 : 0));
  }

  /**
   * Circuits a car can drive round for ever without turning around: the strongly connected parts
   * of "lane -> next lane, no U-turn". Residential dead ends and one-way traps end up as lanes on
   * their own: a patrol only ever turns where a main road is cut.
   * Returns the circuit id of every lane and the lane metres of every circuit.
   */
  private circuits(): { of: Int32Array; metres: Float64Array } {
    const lanes = this.lanes;
    const n = lanes.length;
    // unit directions a lane starts and ends with: [startX, startZ, endX, endZ]
    const dirs = lanes.map((l) => {
      const p = l.pts;
      const e = p.length;
      const sl = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1;
      const el = Math.hypot(p[e - 2] - p[e - 4], p[e - 1] - p[e - 3]) || 1;
      return [(p[2] - p[0]) / sl, (p[3] - p[1]) / sl, (p[e - 2] - p[e - 4]) / el, (p[e - 1] - p[e - 3]) / el];
    });
    const succ = (i: number) => {
      const lane = lanes[i];
      const onward = this.out[lane.to].filter((j) => j !== lane.reverse);
      // a main road never just ends: where one does, the map was cut there and cars turn around
      if (onward.length === 0) return lane.reverse >= 0 && lane.roadClass >= 2 ? [lane.reverse] : onward;
      // doubling back into a neighbouring lane is no way on (drivers avoid it, see PatrolDriver)
      return onward.filter((j) => dirs[i][2] * dirs[j][0] + dirs[i][3] * dirs[j][1] >= ACUTE_TURN_DOT);
    };
    // iterative Tarjan
    const index = new Int32Array(n).fill(-1);
    const low = new Int32Array(n);
    const onStack = new Uint8Array(n);
    const comp = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    let idx = 0;
    let compCount = 0;
    for (let root = 0; root < n; root++) {
      if (index[root] >= 0) continue;
      const work: Array<[number, number[], number]> = [[root, succ(root), 0]];
      index[root] = low[root] = idx++;
      stack.push(root);
      onStack[root] = 1;
      while (work.length) {
        const top = work[work.length - 1];
        const [v, next] = top;
        if (top[2] < next.length) {
          const w = next[top[2]++];
          if (index[w] < 0) {
            index[w] = low[w] = idx++;
            stack.push(w);
            onStack[w] = 1;
            work.push([w, succ(w), 0]);
          } else if (onStack[w]) {
            low[v] = Math.min(low[v], index[w]);
          }
        } else {
          work.pop();
          if (work.length) {
            const parent = work[work.length - 1][0];
            low[parent] = Math.min(low[parent], low[v]);
          }
          if (low[v] === index[v]) {
            for (;;) {
              const w = stack.pop()!;
              onStack[w] = 0;
              comp[w] = compCount;
              if (w === v) break;
            }
            compCount++;
          }
        }
      }
    }
    const metres = new Float64Array(compCount);
    for (let i = 0; i < n; i++) metres[comp[i]] += lanes[i].length;
    return { of: comp, metres };
  }

  /** drops every lane not marked in `mask` (indexed by lane id) and renumbers the rest */
  private keepLanes(mask: Uint8Array): void {
    const keep = this.lanes.filter((l) => mask[l.id]);
    const remap = new Map<number, number>();
    keep.forEach((l, i) => remap.set(l.id, i));
    this.lanes.length = 0;
    for (const l of keep) {
      l.id = remap.get(l.id)!;
      l.reverse = l.reverse >= 0 && remap.has(l.reverse) ? remap.get(l.reverse)! : -1;
      this.lanes.push(l);
    }
    while (this.out.length < this.nodeX.length) this.out.push([]);
    for (const list of this.out) list.length = 0;
    for (const l of this.lanes) this.out[l.from].push(l.id);
    this.degrees = null;
  }

  private addLink(chain: number[], road: TrafficRoad, alongRoad: boolean): void {
    const centre: number[] = [];
    for (const id of chain) centre.push(this.nodeX[id], this.nodeZ[id]);
    let length = 0;
    for (let i = 2; i < centre.length; i += 2) length += Math.hypot(centre[i] - centre[i - 2], centre[i + 1] - centre[i - 1]);
    if (length < 4) return;

    const oneWay = !!road.o;
    const offset = laneOffset(road, oneWay);
    const kerb = Math.max(MIN_ROAD_WIDTH, road.w) / 2;
    const speed = ((road.c >= 2 ? PATROL_SPEED_MAIN_KMH : PATROL_SPEED_SIDE_KMH) / 3.6);

    const a = chain[0];
    const b = chain[chain.length - 1];
    const make = (from: number, to: number, pts: number[]): Lane => ({
      id: this.lanes.length,
      from,
      to,
      pts: laneLine(pts, offset),
      length,
      speed,
      offset,
      kerb,
      reverse: -1,
      roadClass: road.c,
    });
    // sharp hairpins (offset artefacts at very pointed map corners) make cars spin: skip such links
    if (hasHairpin(laneLine(centre, offset))) return;
    const forwardAllowed = !oneWay || alongRoad;
    const backwardAllowed = !oneWay || !alongRoad;
    let fwd: Lane | null = null;
    let bwd: Lane | null = null;
    if (forwardAllowed) {
      fwd = make(a, b, centre);
      this.pushLane(fwd);
    }
    if (backwardAllowed) {
      bwd = make(b, a, reversePolyline(centre));
      this.pushLane(bwd);
    }
    if (fwd && bwd) {
      fwd.reverse = bwd.id;
      bwd.reverse = fwd.id;
    } else if (fwd || bwd) {
      this.oneWayLinks.push({ lane: (fwd ?? bwd)!, centre, road, alongRoad: !!fwd });
    }
  }

  private pushLane(lane: Lane): void {
    lane.id = this.lanes.length;
    this.lanes.push(lane);
    while (this.out.length < this.nodeX.length) this.out.push([]);
    this.out[lane.from].push(lane.id);
  }

  private degrees: Int32Array | null = null;

  /** number of distinct neighbouring junctions (1 = dead end) */
  public degree(node: number): number {
    if (!this.degrees) {
      const sets = this.nodeX.map(() => new Set<number>());
      for (const l of this.lanes) {
        sets[l.from].add(l.to);
        sets[l.to].add(l.from);
      }
      this.degrees = Int32Array.from(sets.map((s) => s.size));
    }
    return this.degrees[node];
  }
}

/**
 * The parts of a road centre line (flat [x, z, ...]) that lie inside the area `inside` describes,
 * cut exactly where the line crosses its border, so a long straight boulevard is not shortened
 * to its last vertex inside.
 */
export function clipRoadLine(p: number[], inside: (x: number, z: number) => boolean): number[][] {
  // point on a -> b where `inside` flips (a and b lie on different sides)
  const crossing = (ax: number, az: number, bx: number, bz: number, aInside: boolean): [number, number] => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      if (inside(ax + (bx - ax) * mid, az + (bz - az) * mid) === aInside) lo = mid;
      else hi = mid;
    }
    const t = aInside ? lo : hi;
    return [ax + (bx - ax) * t, az + (bz - az) * t];
  };
  const parts: number[][] = [];
  let cur: number[] = [];
  let prevInside = false;
  for (let i = 0; i < p.length; i += 2) {
    const nowInside = inside(p[i], p[i + 1]);
    if (i > 0 && nowInside !== prevInside) cur.push(...crossing(p[i - 2], p[i - 1], p[i], p[i + 1], prevInside));
    if (nowInside) {
      cur.push(p[i], p[i + 1]);
    } else if (cur.length) {
      if (cur.length >= 4) parts.push(cur);
      cur = [];
    }
    prevInside = nowInside;
  }
  if (cur.length >= 4) parts.push(cur);
  return parts;
}

/** A one-way link between two junctions, as long as it has no oncoming lane */
interface OneWayLink {
  lane: Lane;
  /** road centre line in the order the link was walked */
  centre: number[];
  road: TrafficRoad;
  /** the lane runs along `centre` (false: against it) */
  alongRoad: boolean;
}

/** cosine between two lane directions below which a turn counts as turning back on oneself */
export const ACUTE_TURN_DOT = -0.3;

const MIN_ROAD_WIDTH = 4.5;
/** lane metres a separate part of the network needs to be worth driving around in */
const MIN_CIRCUIT_LENGTH = 1000;
/** road vertices closer together than this are the same junction (m) */
const NODE_SNAP = 0.75;
/** the two halves of a cut dual carriageway are at most this far apart (m) */
const CARRIAGEWAY_GAP_MAX = 45;
/** Lane.roadClass of a turning link: below residential, so nothing spawns or parks on it */
const TURNING_LINK_CLASS = 0;

/** Distance from the road centre line to the centre of the driving lane (m, to the right) */
function laneOffset(road: TrafficRoad, oneWay: boolean): number {
  const w = Math.max(MIN_ROAD_WIDTH, road.w);
  const lanesTotal = road.l ?? (w >= 14 ? 4 : w >= 6.5 ? 2 : 1);
  let offset: number;
  if (oneWay) {
    // keep right on one-way streets, using an inner lane on wide multi-lane roads to clear kerb parking
    const laneW = w / Math.max(1, lanesTotal);
    offset = lanesTotal >= 3 ? Math.max(0, w / 2 - laneW * 1.5) : lanesTotal >= 2 ? w / 2 - laneW / 2 : 0;
  } else if (lanesTotal <= 1) {
    offset = w / 4;
  } else if (lanesTotal >= 4) {
    // wide multi-lane boulevard (e.g. Odeonsplatz / Ludwigstraße): drive in the inner lane clear of kerb-parked cars
    const laneW = w / lanesTotal;
    offset = Math.max(1.75, w / 2 - laneW * 1.5);
  } else {
    const laneW = w / lanesTotal;
    offset = w / 2 - laneW / 2;
  }
  return Math.max(oneWay ? 0 : 1.3, Math.min(offset, w / 2 - 1.0));
}

/** Lane centre line for a road centre line given in travel direction */
function laneLine(centre: number[], offset: number): number[] {
  return smoothPolyline(offsetPolyline(centre, offset), 2);
}

/** Polyline shifted to the right of its travel direction (right-hand traffic), with mitred joints */
export function offsetPolyline(pts: number[], d: number): number[] {
  if (d === 0) return pts.slice();
  const n = pts.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const z = pts[i * 2 + 1];
    // direction of the segment before and after this vertex
    let dx0 = 0, dz0 = 0, dx1 = 0, dz1 = 0;
    if (i > 0) {
      dx0 = x - pts[i * 2 - 2];
      dz0 = z - pts[i * 2 - 1];
      const l = Math.hypot(dx0, dz0) || 1;
      dx0 /= l; dz0 /= l;
    }
    if (i < n - 1) {
      dx1 = pts[i * 2 + 2] - x;
      dz1 = pts[i * 2 + 3] - z;
      const l = Math.hypot(dx1, dz1) || 1;
      dx1 /= l; dz1 /= l;
    }
    if (i === 0) { dx0 = dx1; dz0 = dz1; }
    if (i === n - 1) { dx1 = dx0; dz1 = dz0; }
    // right normals (-dz, dx)
    let nx = -(dz0 + dz1);
    let nz = dx0 + dx1;
    const nl = Math.hypot(nx, nz);
    if (nl < 1e-6) {
      nx = -dz1;
      nz = dx1;
    } else {
      nx /= nl;
      nz /= nl;
    }
    // mitre length, limited so sharp bends do not shoot out
    const cos = nx * -dz1 + nz * dx1;
    const m = d / Math.max(0.5, cos);
    out.push(x + nx * m, z + nz * m);
  }
  return out;
}

/**
 * Chaikin corner cutting (keeps both end points): turns the sharp vertices of map polylines
 * into short arcs so a car following the line never has to steer abruptly.
 */
export function smoothPolyline(pts: number[], iterations: number): number[] {
  let cur = pts;
  for (let it = 0; it < iterations; it++) {
    const n = cur.length / 2;
    if (n < 3) return cur;
    const out: number[] = [cur[0], cur[1]];
    for (let i = 0; i < n - 1; i++) {
      const ax = cur[i * 2], az = cur[i * 2 + 1], bx = cur[i * 2 + 2], bz = cur[i * 2 + 3];
      // keep long straight segments straight: only cut 25 % or at most 6 m off each end
      const len = Math.hypot(bx - ax, bz - az);
      const f = len > 0 ? Math.min(0.25, 6 / len) : 0.25;
      if (i > 0) out.push(ax + (bx - ax) * f, az + (bz - az) * f);
      if (i < n - 2) out.push(bx - (bx - ax) * f, bz - (bz - az) * f);
    }
    out.push(cur[cur.length - 2], cur[cur.length - 1]);
    cur = out;
  }
  return cur;
}

/** true when the line turns by more than ~115 degrees within 6 m somewhere */
export function hasHairpin(pts: number[]): boolean {
  const n = pts.length / 2;
  for (let i = 1; i < n - 1; i++) {
    let turn = 0;
    let dist = 0;
    for (let j = i; j < n - 1 && dist < 6; j++) {
      const ax = pts[j * 2 - 2], az = pts[j * 2 - 1], bx = pts[j * 2], bz = pts[j * 2 + 1], cx = pts[j * 2 + 2], cz = pts[j * 2 + 3];
      turn += Math.atan2((bx - ax) * (cz - bz) - (bz - az) * (cx - bx), (bx - ax) * (cx - bx) + (bz - az) * (cz - bz));
      dist += Math.hypot(cx - bx, cz - bz);
      if (Math.abs(turn) > 2.0) return true;
    }
  }
  return false;
}

export function reversePolyline(pts: number[]): number[] {
  const out: number[] = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i], pts[i + 1]);
  return out;
}

/**
 * Samples a lane by true arc-length distance (m) rather than vertex index,
 * matching PatrolDriver's spawn placement so spawn/recycle clearance checks
 * test the exact spot where the vehicle will appear.
 */
export function sampleLaneAtDistance(
  lane: Lane,
  dist: number
): { x: number; z: number; dx: number; dz: number } {
  const pts = lane.pts;
  let acc = 0;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i];
    const az = pts[i + 1];
    const bx = pts[i + 2];
    const bz = pts[i + 3];
    const seg = Math.hypot(bx - ax, bz - az);
    if (seg < 1e-6) continue;
    if (acc + seg >= dist || i >= pts.length - 4) {
      const t = Math.min(1, Math.max(0, (dist - acc) / seg));
      return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        dx: (bx - ax) / seg,
        dz: (bz - az) / seg,
      };
    }
    acc += seg;
  }
  return { x: pts[0] ?? 0, z: pts[1] ?? 0, dx: 0, dz: 1 };
}
