/**
 * Clean pedestrian walkway graph for Munich (sidewalks, pedestrian zones, park paths, and
 * perpendicular crosswalks). Pure geometry/math with zero Three.js or DOM imports so it can
 * be executed identically in the browser and in Node.js heatmap verification scripts.
 */

export interface PedestrianRoad {
  /** centre line, flat [x0, z0, x1, z1, ...] */
  p: number[];
  /** width in metres */
  w: number;
  /** 1 residential, 2 main road, 3 pedestrian street, 4 park footway */
  c: number;
  o?: boolean;
  n?: string;
}

export interface PedestrianBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface KeepClearDisc {
  x: number;
  z: number;
  r: number;
}

export interface PedestrianMapInput {
  roads: PedestrianRoad[];
  bounds: PedestrianBounds;
  /** True if circle (x, z, r) is clear of all building walls and footprints */
  isClearOfBuildings: (x: number, z: number, r: number) => boolean;
  /** True if (x, z) is in water (Isar, fountains, ponds) */
  isInWater: (x: number, z: number) => boolean;
  /** True if (x, z) lies on a car carriageway (c <= 2 asphalt within w/2 + pad) */
  isOnCarriageway: (x: number, z: number, pad?: number) => boolean;
  /** Nearest car carriageway direction at (x, z), if within maxDist */
  carriagewayDirAt?: (x: number, z: number, maxDist?: number) => { dx: number; dz: number; w: number } | null;
  /** Keep-clear discs (SIXT popup stand, fountains, monuments, parked fleet cars) */
  keepClear: KeepClearDisc[];
}

export type WalkEdgeKind = 'sidewalk' | 'pedestrian' | 'park' | 'crosswalk' | 'connector';

export interface WalkEdge {
  id: number;
  from: number;
  to: number;
  length: number;
  dx: number;
  dz: number;
  kind: WalkEdgeKind;
  reverse: number;
}

/** Clearance kept between walkway centre and every building wall (m) */
export const BUILDING_CLEARANCE = 0.58;
/** Clearance kept between sidewalk centre and car asphalt edge (m) */
export const CARRIAGEWAY_CLEARANCE = 0.35;

export class PedestrianNetwork {
  public readonly nodeX: number[] = [];
  public readonly nodeZ: number[] = [];
  public readonly edges: WalkEdge[] = [];
  /** Outgoing edge IDs per node */
  public readonly out: number[][] = [];
  public readonly input: PedestrianMapInput;

  constructor(input: PedestrianMapInput) {
    this.input = input;
    this.build();
  }

  /** True if (x, z) is strictly walkable (off buildings, water, keep-clear, and optionally asphalt) */
  public isWalkablePoint(x: number, z: number, allowCarriageway = false): boolean {
    const b = this.input.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
    if (!this.input.isClearOfBuildings(x, z, BUILDING_CLEARANCE)) return false;
    if (this.input.isInWater(x, z)) return false;
    for (const kc of this.input.keepClear) {
      const dx = x - kc.x;
      const dz = z - kc.z;
      if (dx * dx + dz * dz < kc.r * kc.r) return false;
    }
    if (!allowCarriageway && this.input.isOnCarriageway(x, z, CARRIAGEWAY_CLEARANCE)) return false;
    return true;
  }

  /** Verifies every 0.55 m along segment [A, B] satisfies walkability */
  public isSegmentValid(ax: number, az: number, bx: number, bz: number, allowCarriageway = false): boolean {
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 0.05) return this.isWalkablePoint(ax, az, allowCarriageway);
    const steps = Math.max(2, Math.ceil(dist / 0.55));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.isWalkablePoint(ax + (bx - ax) * t, az + (bz - az) * t, allowCarriageway)) return false;
    }
    return true;
  }

  private build(): void {
    // Temporary graph representation before pruning & compaction
    const rawX: number[] = [];
    const rawZ: number[] = [];
    const rawChain: number[] = []; // which source polyline chain each node belongs to
    const rawAdj: Array<Array<{ to: number; kind: WalkEdgeKind }>> = [];

    const addNode = (x: number, z: number, chainId: number): number => {
      const id = rawX.length;
      rawX.push(x);
      rawZ.push(z);
      rawChain.push(chainId);
      rawAdj.push([]);
      return id;
    };

    const hasEdge = (a: number, b: number): boolean => rawAdj[a].some((e) => e.to === b);
    const addUndirected = (a: number, b: number, kind: WalkEdgeKind) => {
      if (a === b || hasEdge(a, b)) return;
      rawAdj[a].push({ to: b, kind });
      rawAdj[b].push({ to: a, kind });
    };

    const pushChain = (pts: number[], kind: WalkEdgeKind, chainId: number) => {
      if (pts.length < 4) return;
      // Simplify gently while keeping segment lengths <= 5.5 m and strictly valid
      const ids: number[] = [];
      let prevId = -1;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], z = pts[i + 1];
        if (prevId >= 0) {
          const d = Math.hypot(x - rawX[prevId], z - rawZ[prevId]);
          if (d < 1.2 && i < pts.length - 2) continue;
          if (!this.isSegmentValid(rawX[prevId], rawZ[prevId], x, z, false)) {
            // Break the run cleanly if a segment clips a corner
            prevId = -1;
          }
        }
        const id = addNode(x, z, chainId);
        ids.push(id);
        if (prevId >= 0) addUndirected(prevId, id, kind);
        prevId = id;
      }
    };

    let nextChain = 1;
    for (const r of this.input.roads) {
      if (r.p.length < 4) continue;
      if (r.c === 3 || r.c === 4) {
        // Pedestrian street (Fußgängerzone) or park path (Hofgarten)
        const sampled = resamplePolyline(r.p, 4.0);
        const kind: WalkEdgeKind = r.c === 3 ? 'pedestrian' : 'park';
        // Wide pedestrian streets: keep a clean walkable centerline (with slight lateral fallback if obstructed)
        const runs = this.extractValidRuns(sampled, [0, 1.3, -1.3, 2.4, -2.4]);
        for (const run of runs) pushChain(run, kind, nextChain++);
      } else if (r.c === 1 || r.c === 2) {
        // Car road: build sidewalks on BOTH sides (+1 right, -1 left) with adaptive building/asphalt/SIXT inset
        const sampled = resamplePolyline(r.p, 4.0);
        const halfW = r.w / 2;
        const baseOffsets = [halfW + 1.8, halfW + 1.35, halfW + 2.5, halfW + 1.0, halfW + 3.6, halfW + 4.8, halfW + 0.78];
        for (const side of [1, -1] as const) {
          const signedOffsets = baseOffsets.map((o) => o * side);
          const runs = this.extractValidRuns(sampled, signedOffsets);
          for (const run of runs) pushChain(run, 'sidewalk', nextChain++);
        }
      }
    }

    if (rawX.length === 0) return;

    // Spatial hash grid for fast neighbour queries
    const CELL = 12;
    const grid = new Map<number, number[]>();
    const gKey = (gx: number, gz: number) => gx * 100003 + gz;
    const insertNode = (id: number) => {
      const k = gKey(Math.floor(rawX[id] / CELL), Math.floor(rawZ[id] / CELL));
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(id);
    };
    for (let i = 0; i < rawX.length; i++) insertNode(i);

    const nearbyNodes = (x: number, z: number, radius: number): number[] => {
      const out: number[] = [];
      const r2 = radius * radius;
      const rad = Math.ceil(radius / CELL);
      const gx = Math.floor(x / CELL);
      const gz = Math.floor(z / CELL);
      for (let ix = gx - rad; ix <= gx + rad; ix++) {
        for (let iz = gz - rad; iz <= gz + rad; iz++) {
          const list = grid.get(gKey(ix, iz));
          if (!list) continue;
          for (const id of list) {
            const dx = rawX[id] - x;
            const dz = rawZ[id] - z;
            if (dx * dx + dz * dz <= r2) out.push(id);
          }
        }
      }
      return out;
    };

    // Helper: check if two nodes are already connected within `maxHops` hops
    const closeInGraph = (start: number, goal: number, maxHops: number): boolean => {
      if (start === goal) return true;
      const visited = new Set<number>([start]);
      let frontier = [start];
      for (let h = 0; h < maxHops && frontier.length > 0; h++) {
        const next: number[] = [];
        for (const u of frontier) {
          for (const e of rawAdj[u]) {
            if (e.to === goal) return true;
            if (!visited.has(e.to)) {
              visited.add(e.to);
              next.push(e.to);
            }
          }
        }
        frontier = next;
      }
      return false;
    };

    // Phase 1: Connect nearby nodes on the same side of the street / around corners / onto plazas (NO asphalt!)
    const nInitial = rawX.length;
    for (let u = 0; u < nInitial; u++) {
      const degU = rawAdj[u].length;
      const searchR = degU <= 1 ? 8.5 : 4.2;
      const cands = nearbyNodes(rawX[u], rawZ[u], searchR);
      // Sort closest first
      cands.sort(
        (a, b) =>
          Math.hypot(rawX[a] - rawX[u], rawZ[a] - rawZ[u]) -
          Math.hypot(rawX[b] - rawX[u], rawZ[b] - rawZ[u])
      );
      let added = 0;
      for (const v of cands) {
        if (v === u || hasEdge(u, v)) continue;
        if (rawChain[u] === rawChain[v] && closeInGraph(u, v, 5)) continue;
        if (closeInGraph(u, v, 3)) continue;
        const d = Math.hypot(rawX[v] - rawX[u], rawZ[v] - rawZ[u]);
        if (d < 0.2) continue;
        if (this.isSegmentValid(rawX[u], rawZ[u], rawX[v], rawZ[v], false)) {
          addUndirected(u, v, 'connector');
          if (++added >= (degU <= 1 ? 3 : 2)) break;
        }
      }
    }

    // Phase 1b: Corner pivot helper for remaining degree-1 sidewalk endpoints near a 90° building corner
    for (let u = 0; u < nInitial; u++) {
      if (rawAdj[u].length !== 1) continue;
      const prev = rawAdj[u][0].to;
      const ux = rawX[u] - rawX[prev];
      const uz = rawZ[u] - rawZ[prev];
      const ul = Math.hypot(ux, uz) || 1;
      const duX = ux / ul, duZ = uz / ul;

      const cands = nearbyNodes(rawX[u], rawZ[u], 11);
      for (const v of cands) {
        if (v <= u || rawAdj[v].length !== 1 || rawChain[v] === rawChain[u]) continue;
        if (closeInGraph(u, v, 4)) continue;
        const vPrev = rawAdj[v][0].to;
        const vx = rawX[v] - rawX[vPrev];
        const vz = rawZ[v] - rawZ[vPrev];
        const vl = Math.hypot(vx, vz) || 1;
        const dvX = vx / vl, dvZ = vz / vl;
        // Ray intersection of the two sidewalk tangent rays around the corner
        const det = duX * dvZ - duZ * dvX;
        if (Math.abs(det) < 0.25) continue;
        const rx = rawX[v] - rawX[u];
        const rz = rawZ[v] - rawZ[u];
        const t = (rx * dvZ - rz * dvX) / det;
        const s = (rx * duZ - rz * duX) / det;
        if (t < 0.5 || t > 9.5 || s < 0.5 || s > 9.5) continue;
        const px = rawX[u] + duX * t;
        const pz = rawZ[u] + duZ * t;
        if (
          this.isSegmentValid(rawX[u], rawZ[u], px, pz, false) &&
          this.isSegmentValid(px, pz, rawX[v], rawZ[v], false)
        ) {
          const pid = addNode(px, pz, 0);
          insertNode(pid);
          addUndirected(u, pid, 'connector');
          addUndirected(pid, v, 'connector');
          break;
        }
      }
    }

    // Phase 2: Clean perpendicular crosswalks across car carriageways (prioritizing straight sidewalk continuations at junctions!)
    const crosswalkCenters: Array<[number, number]> = [];
    const crosswalkClear = (mx: number, mz: number, minGap: number) =>
      !crosswalkCenters.some(([cx, cz]) => Math.hypot(cx - mx, cz - mz) < minGap);

    // Prioritize degree-1 endpoints first, then junction/corner nodes, then spaced mid-block nodes
    const order = Array.from({ length: rawX.length }, (_, i) => i).sort((a, b) => {
      const score = (id: number) => (rawAdj[id].length === 1 ? 0 : rawAdj[id].length >= 3 ? 1 : 2);
      return score(a) - score(b);
    });

    for (const u of order) {
      if (rawAdj[u].length === 0) continue;
      const isEnd = rawAdj[u].length === 1;
      const isJunc = rawAdj[u].length >= 3;
      const minGap = isEnd ? 11 : isJunc ? 16 : 44;

      const cands = nearbyNodes(rawX[u], rawZ[u], 22.0);
      let bestV = -1;
      let bestDist = Infinity;

      for (const v of cands) {
        if (v === u || rawChain[v] === rawChain[u] || hasEdge(u, v)) continue;
        const dx = rawX[v] - rawX[u];
        const dz = rawZ[v] - rawZ[u];
        const d = Math.hypot(dx, dz);
        if (d < 3.6 || d > 21.5 || d >= bestDist) continue;
        if (closeInGraph(u, v, 6)) continue;

        const mx = (rawX[u] + rawX[v]) * 0.5;
        const mz = (rawZ[u] + rawZ[v]) * 0.5;
        if (!crosswalkClear(mx, mz, minGap)) continue;

        // Midpoint must actually be on a car carriageway (otherwise Phase 1 would handle it)
        if (!this.input.isOnCarriageway(mx, mz, 0.2)) continue;

        // Verify crossing is perpendicular to the carriageway (no diagonal jaywalking!)
        if (this.input.carriagewayDirAt) {
          const rd = this.input.carriagewayDirAt(mx, mz, 14);
          if (rd) {
            const alignment = Math.abs((dx / d) * rd.dx + (dz / d) * rd.dz);
            if (alignment > 0.36) continue; // must be within ~21 deg of perpendicular!
            if (d > rd.w + 7.5) continue;   // don't cross overly wide multi-road zones diagonally
          }
        }

        // Verify entire crossing is clear of buildings, water, and parked cars/keepClear
        if (!this.isSegmentValid(rawX[u], rawZ[u], rawX[v], rawZ[v], true)) continue;

        bestDist = d;
        bestV = v;
      }

      if (bestV >= 0) {
        addUndirected(u, bestV, 'crosswalk');
        crosswalkCenters.push([(rawX[u] + rawX[bestV]) * 0.5, (rawZ[u] + rawZ[bestV]) * 0.5]);
      }
    }

    // Phase 3: Iteratively prune dead-end stubs (degree <= 1) so NPCs never hit a dead end and spin 180°
    const alive = new Uint8Array(rawX.length).fill(1);
    const deg = new Int32Array(rawX.length);
    const queue: number[] = [];
    for (let i = 0; i < rawX.length; i++) {
      deg[i] = rawAdj[i].length;
      if (deg[i] <= 1) queue.push(i);
    }
    while (queue.length > 0) {
      const u = queue.pop()!;
      if (!alive[u]) continue;
      alive[u] = 0;
      for (const e of rawAdj[u]) {
        if (!alive[e.to]) continue;
        deg[e.to]--;
        if (deg[e.to] <= 1) queue.push(e.to);
      }
    }

    // Phase 4: Keep the largest connected component (and any substantial secondary component >= 35 nodes)
    const comp = new Int32Array(rawX.length).fill(-1);
    const compSizes: number[] = [];
    for (let i = 0; i < rawX.length; i++) {
      if (!alive[i] || comp[i] >= 0) continue;
      const cid = compSizes.length;
      let size = 0;
      const stack = [i];
      comp[i] = cid;
      while (stack.length > 0) {
        const u = stack.pop()!;
        size++;
        for (const e of rawAdj[u]) {
          if (alive[e.to] && comp[e.to] < 0) {
            comp[e.to] = cid;
            stack.push(e.to);
          }
        }
      }
      compSizes.push(size);
    }
    if (compSizes.length === 0) return;

    let maxComp = 0;
    for (let c = 1; c < compSizes.length; c++) {
      if (compSizes[c] > compSizes[maxComp]) maxComp = c;
    }

    // Compact surviving nodes & build directed WalkEdges with reverse pointers
    const remap = new Int32Array(rawX.length).fill(-1);
    for (let i = 0; i < rawX.length; i++) {
      if (!alive[i]) continue;
      const cid = comp[i];
      if (cid !== maxComp && compSizes[cid] < 35) continue;
      remap[i] = this.nodeX.length;
      this.nodeX.push(rawX[i]);
      this.nodeZ.push(rawZ[i]);
      this.out.push([]);
    }

    const edgePairMap = new Map<string, number>();
    for (let u = 0; u < rawX.length; u++) {
      const nu = remap[u];
      if (nu < 0) continue;
      for (const e of rawAdj[u]) {
        const nv = remap[e.to];
        if (nv < 0 || nv <= nu) continue;
        const dx = this.nodeX[nv] - this.nodeX[nu];
        const dz = this.nodeZ[nv] - this.nodeZ[nu];
        const length = Math.hypot(dx, dz);
        if (length < 0.1) continue;
        const key = `${nu}|${nv}`;
        if (edgePairMap.has(key)) continue;

        const idFwd = this.edges.length;
        const idBwd = idFwd + 1;
        this.edges.push({
          id: idFwd,
          from: nu,
          to: nv,
          length,
          dx: dx / length,
          dz: dz / length,
          kind: e.kind,
          reverse: idBwd,
        });
        this.edges.push({
          id: idBwd,
          from: nv,
          to: nu,
          length,
          dx: -dx / length,
          dz: -dz / length,
          kind: e.kind,
          reverse: idFwd,
        });
        this.out[nu].push(idFwd);
        this.out[nv].push(idBwd);
        edgePairMap.set(key, idFwd);
      }
    }
  }

  /**
   * Projects a resampled road polyline to candidate lateral offsets, picking the first
   * strictly walkable offset at each sample, smoothing gently, and splitting wherever blocked.
   */
  private extractValidRuns(sampled: number[], candidateOffsets: number[]): number[][] {
    const n = sampled.length / 2;
    if (n < 2) return [];
    const chosen: Array<[number, number] | null> = new Array(n).fill(null);

    for (let i = 0; i < n; i++) {
      const x = sampled[i * 2];
      const z = sampled[i * 2 + 1];
      let dx = 0, dz = 0;
      if (i > 0) {
        const ax = x - sampled[i * 2 - 2], az = z - sampled[i * 2 - 1];
        const l = Math.hypot(ax, az) || 1;
        dx += ax / l; dz += az / l;
      }
      if (i < n - 1) {
        const bx = sampled[i * 2 + 2] - x, bz = sampled[i * 2 + 3] - z;
        const l = Math.hypot(bx, bz) || 1;
        dx += bx / l; dz += bz / l;
      }
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      // Right normal (-dz, dx)
      const nx = -dz;
      const nz = dx;

      for (const off of candidateOffsets) {
        const px = x + nx * off;
        const pz = z + nz * off;
        if (this.isWalkablePoint(px, pz, false)) {
          chosen[i] = [px, pz];
          break;
        }
      }
    }

    // Split into contiguous valid runs
    const runs: number[][] = [];
    let cur: Array<[number, number]> = [];
    const flush = () => {
      if (cur.length >= 2) {
        // Gentle 1-pass Laplacian smooth on interior points (only when still strictly walkable)
        const smoothed = cur.map((p) => [p[0], p[1]] as [number, number]);
        for (let i = 1; i < cur.length - 1; i++) {
          const sx = cur[i - 1][0] * 0.25 + cur[i][0] * 0.5 + cur[i + 1][0] * 0.25;
          const sz = cur[i - 1][1] * 0.25 + cur[i][1] * 0.5 + cur[i + 1][1] * 0.25;
          if (this.isWalkablePoint(sx, sz, false)) smoothed[i] = [sx, sz];
        }
        const flat: number[] = [];
        for (const p of smoothed) flat.push(p[0], p[1]);
        runs.push(flat);
      }
      cur = [];
    };

    for (let i = 0; i < n; i++) {
      const p = chosen[i];
      if (!p) {
        flush();
        continue;
      }
      if (cur.length > 0) {
        const prev = cur[cur.length - 1];
        const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
        if (d > 6.5 || !this.isSegmentValid(prev[0], prev[1], p[0], p[1], false)) {
          flush();
        }
      }
      cur.push(p);
    }
    flush();
    return runs;
  }

  /**
   * Finds the closest point on any non-crosswalk sidewalk / pedestrian / park edge to (x, z).
   * Used by ejected car drivers to walk calmly off the road and seamlessly join normal foot traffic.
   */
  public findNearestWalkableSpot(
    x: number,
    z: number
  ): { edge: WalkEdge; fraction: number; x: number; z: number; dist: number } | null {
    let bestEdge: WalkEdge | null = null;
    let bestFrac = 0.5;
    let bestX = x;
    let bestZ = z;
    let bestD2 = Infinity;

    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      if (e.kind === 'crosswalk' || e.kind === 'connector' || e.length < 1.2) continue;
      // Only inspect one direction per undirected edge first (we pick direction cleanly below)
      if (e.from > e.to) continue;
      const ax = this.nodeX[e.from];
      const az = this.nodeZ[e.from];
      const abx = this.nodeX[e.to] - ax;
      const abz = this.nodeZ[e.to] - az;
      const l2 = abx * abx + abz * abz;
      const t = l2 > 1e-6 ? Math.max(0.1, Math.min(0.9, ((x - ax) * abx + (z - az) * abz) / l2)) : 0.5;
      const px = ax + abx * t;
      const pz = az + abz * t;
      const dx = px - x;
      const dz = pz - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestEdge = e;
        bestFrac = t;
        bestX = px;
        bestZ = pz;
      }
    }

    if (!bestEdge) {
      // Fallback: accept any edge at all
      for (let i = 0; i < this.edges.length; i++) {
        const e = this.edges[i];
        const ax = this.nodeX[e.from];
        const az = this.nodeZ[e.from];
        const dx = ax - x;
        const dz = az - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestEdge = e;
          bestFrac = 0.25;
          bestX = ax;
          bestZ = az;
        }
      }
    }

    if (!bestEdge) return null;
    return { edge: bestEdge, fraction: bestFrac, x: bestX, z: bestZ, dist: Math.sqrt(bestD2) };
  }

  public getStats(): { nodes: number; edges: number; crosswalks: number; pedestrianEdges: number; sidewalkEdges: number } {
    let crosswalks = 0, pedestrianEdges = 0, sidewalkEdges = 0;
    for (const e of this.edges) {
      if (e.kind === 'crosswalk') crosswalks++;
      else if (e.kind === 'pedestrian' || e.kind === 'park') pedestrianEdges++;
      else if (e.kind === 'sidewalk') sidewalkEdges++;
    }
    return {
      nodes: this.nodeX.length,
      edges: this.edges.length / 2,
      crosswalks: crosswalks / 2,
      pedestrianEdges: pedestrianEdges / 2,
      sidewalkEdges: sidewalkEdges / 2,
    };
  }
}

function resamplePolyline(pts: number[], step: number): number[] {
  const out: number[] = [pts[0], pts[1]];
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
    const seg = Math.hypot(bx - ax, bz - az);
    if (seg < 1e-4) continue;
    const count = Math.max(1, Math.round(seg / step));
    for (let k = 1; k <= count; k++) {
      const t = k / count;
      out.push(ax + (bx - ax) * t, az + (bz - az) * t);
    }
  }
  return out;
}
