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
 * Only the largest connected part is kept so cars can always find a way on.
 */
export class TrafficNetwork {
  public readonly nodeX: number[] = [];
  public readonly nodeZ: number[] = [];
  public readonly lanes: Lane[] = [];
  /** outgoing lane ids per node */
  public readonly out: number[][] = [];

  constructor(roads: TrafficRoad[]) {
    const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
    const ids = new Map<string, number>();
    const node = (x: number, z: number) => {
      const k = key(x, z);
      let id = ids.get(k);
      if (id === undefined) {
        id = this.nodeX.length;
        ids.set(k, id);
        this.nodeX.push(x);
        this.nodeZ.push(z);
      }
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
    this.keepLargestComponent();
    this.keepStronglyConnected();
  }

  /**
   * Keeps only lanes from which every other kept lane can be reached without turning around
   * (largest strongly connected component of "lane -> next lane, no U-turn"). This removes dead
   * ends, stubs left by cutting the map at its edge and one-way traps: a patrol never has to turn.
   */
  private keepStronglyConnected(): void {
    const lanes = this.lanes;
    const n = lanes.length;
    const succ = (i: number) => this.out[lanes[i].to].filter((j) => j !== lanes[i].reverse);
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
    const sizes = new Int32Array(compCount);
    for (let i = 0; i < n; i++) sizes[comp[i]]++;
    let best = 0;
    for (let c = 1; c < compCount; c++) if (sizes[c] > sizes[best]) best = c;
    const keep = lanes.filter((_, i) => comp[i] === best);
    const remap = new Map<number, number>();
    keep.forEach((l, i) => remap.set(l.id, i));
    this.lanes.length = 0;
    for (const l of keep) {
      l.id = remap.get(l.id)!;
      l.reverse = l.reverse >= 0 && remap.has(l.reverse) ? remap.get(l.reverse)! : -1;
      this.lanes.push(l);
    }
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

    const w = Math.max(4.5, road.w);
    const oneWay = !!road.o;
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
    offset = Math.max(oneWay ? 0 : 1.3, Math.min(offset, w / 2 - 1.0));
    const kerb = w / 2;
    const speed = ((road.c >= 2 ? PATROL_SPEED_MAIN_KMH : PATROL_SPEED_SIDE_KMH) / 3.6);

    const a = chain[0];
    const b = chain[chain.length - 1];
    const make = (from: number, to: number, pts: number[]): Lane => ({
      id: this.lanes.length,
      from,
      to,
      pts: smoothPolyline(offsetPolyline(pts, offset), 2),
      length,
      speed,
      offset,
      kerb,
      reverse: -1,
      roadClass: road.c,
    });
    // sharp hairpins (offset artefacts at very pointed map corners) make cars spin: skip such links
    if (hasHairpin(smoothPolyline(offsetPolyline(centre, offset), 2))) return;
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
    }
  }

  private pushLane(lane: Lane): void {
    lane.id = this.lanes.length;
    this.lanes.push(lane);
    while (this.out.length < this.nodeX.length) this.out.push([]);
    this.out[lane.from].push(lane.id);
  }

  /** drop lanes that cannot reach the main network (islands left over from clipping the map) */
  private keepLargestComponent(): void {
    while (this.out.length < this.nodeX.length) this.out.push([]);
    const comp = new Int32Array(this.nodeX.length).fill(-1);
    // undirected reachability over lanes
    const und: number[][] = this.nodeX.map(() => []);
    for (const l of this.lanes) {
      und[l.from].push(l.to);
      und[l.to].push(l.from);
    }
    let best = -1;
    let bestSize = 0;
    let c = 0;
    for (let s = 0; s < this.nodeX.length; s++) {
      if (comp[s] >= 0 || und[s].length === 0) continue;
      let size = 0;
      const stack = [s];
      comp[s] = c;
      while (stack.length) {
        const n = stack.pop()!;
        size++;
        for (const m of und[n]) {
          if (comp[m] < 0) {
            comp[m] = c;
            stack.push(m);
          }
        }
      }
      if (size > bestSize) {
        bestSize = size;
        best = c;
      }
      c++;
    }
    const keep = this.lanes.filter((l) => comp[l.from] === best);
    const remap = new Map<number, number>();
    keep.forEach((l, i) => remap.set(l.id, i));
    this.lanes.length = 0;
    for (const l of keep) {
      l.id = remap.get(l.id)!;
      l.reverse = l.reverse >= 0 && remap.has(l.reverse) ? remap.get(l.reverse)! : -1;
      this.lanes.push(l);
    }
    for (const list of this.out) list.length = 0;
    for (const l of this.lanes) this.out[l.from].push(l.id);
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
