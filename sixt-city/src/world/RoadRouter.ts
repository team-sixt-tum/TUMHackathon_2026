/**
 * Shortest drivable route over a street network (A* on the road polylines).
 * Roads that share a vertex are connected (OpenStreetMap junction nodes); bridges over other
 * roads therefore stay separate. One-way streets are ignored: the city has no traffic.
 */
export class RoadRouter {
  private readonly nx: number[] = [];
  private readonly nz: number[] = [];
  private readonly adj: Array<Array<[number, number]>> = [];
  /** segments a, b (node ids) for nearest-segment lookups, bucketed in a grid */
  private readonly segA: number[] = [];
  private readonly segB: number[] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly CELL = 50;

  constructor(polylines: number[][]) {
    const ids = new Map<string, number>();
    const node = (x: number, z: number) => {
      const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = this.nx.length;
        ids.set(key, id);
        this.nx.push(x);
        this.nz.push(z);
        this.adj.push([]);
      }
      return id;
    };
    for (const p of polylines) {
      let prev = node(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) {
        const cur = node(p[i], p[i + 1]);
        if (cur === prev) continue;
        const w = Math.hypot(this.nx[cur] - this.nx[prev], this.nz[cur] - this.nz[prev]);
        this.adj[prev].push([cur, w]);
        this.adj[cur].push([prev, w]);
        this.addSegment(prev, cur);
        prev = cur;
      }
    }
  }

  private addSegment(a: number, b: number): void {
    const id = this.segA.length;
    this.segA.push(a);
    this.segB.push(b);
    const c = this.CELL;
    const x0 = Math.floor(Math.min(this.nx[a], this.nx[b]) / c);
    const x1 = Math.floor(Math.max(this.nx[a], this.nx[b]) / c);
    const z0 = Math.floor(Math.min(this.nz[a], this.nz[b]) / c);
    const z1 = Math.floor(Math.max(this.nz[a], this.nz[b]) / c);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 100003 + gz;
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        list.push(id);
      }
    }
  }

  /** closest point on the network: segment, projected point and its offset along the segment */
  private snap(x: number, z: number): { a: number; b: number; px: number; pz: number; t: number; d: number } | null {
    const c = this.CELL;
    const gx = Math.floor(x / c);
    const gz = Math.floor(z / c);
    let best: { a: number; b: number; px: number; pz: number; t: number; d: number } | null = null;
    for (let r = 1; r <= 6 && !best; r += 2) {
      for (let ix = gx - r; ix <= gx + r; ix++) {
        for (let iz = gz - r; iz <= gz + r; iz++) {
          const list = this.grid.get(ix * 100003 + iz);
          if (!list) continue;
          for (const s of list) {
            const a = this.segA[s];
            const b = this.segB[s];
            const ax = this.nx[a];
            const az = this.nz[a];
            const dx = this.nx[b] - ax;
            const dz = this.nz[b] - az;
            const l2 = dx * dx + dz * dz;
            let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const px = ax + dx * t;
            const pz = az + dz * t;
            const d = Math.hypot(x - px, z - pz);
            if (!best || d < best.d) best = { a, b, px, pz, t, d };
          }
        }
      }
    }
    return best;
  }

  /**
   * Point `dist` metres further down the road the car is on, in its drive direction (hx, hz),
   * keeping the car's own lane offset. At junctions it takes the straightest way on.
   */
  public pointAhead(
    x: number,
    z: number,
    hx: number,
    hz: number,
    dist: number,
    maxSnap = 40
  ): { x: number; z: number; dx: number; dz: number } | null {
    const sn = this.snap(x, z);
    if (!sn || sn.d > maxSnap) return null;
    const ax = this.nx[sn.a];
    const az = this.nz[sn.a];
    const sl = Math.hypot(this.nx[sn.b] - ax, this.nz[sn.b] - az) || 1;
    const sdx = (this.nx[sn.b] - ax) / sl;
    const sdz = (this.nz[sn.b] - az) / sl;
    const fwd = sdx * hx + sdz * hz >= 0;
    let prev = fwd ? sn.a : sn.b;
    let next = fwd ? sn.b : sn.a;
    let dx = fwd ? sdx : -sdx;
    let dz = fwd ? sdz : -sdz;
    // signed offset of the car right of the road's centre line (in drive direction)
    // (off the street, e.g. on a square: the token goes on the centre line)
    const lateral = sn.d > 6 ? 0 : Math.max(-3.2, Math.min(3.2, (x - sn.px) * -dz + (z - sn.pz) * dx));
    let px = sn.px;
    let pz = sn.pz;
    let left = dist;
    for (let guard = 0; guard < 400; guard++) {
      const nx = this.nx[next];
      const nz = this.nz[next];
      const l = Math.hypot(nx - px, nz - pz);
      if (l > 1e-6) {
        dx = (nx - px) / l;
        dz = (nz - pz) / l;
      }
      if (l >= left) {
        px += dx * left;
        pz += dz * left;
        left = 0;
        break;
      }
      left -= l;
      px = nx;
      pz = nz;
      let best = -1;
      let bestDot = -0.35;
      for (const [nb] of this.adj[next]) {
        if (nb === prev) continue;
        const bl = Math.hypot(this.nx[nb] - nx, this.nz[nb] - nz) || 1;
        const dot = ((this.nx[nb] - nx) * dx + (this.nz[nb] - nz) * dz) / bl;
        if (dot > bestDot) {
          bestDot = dot;
          best = nb;
        }
      }
      if (best < 0) break; // dead end: stop where the road ends
      prev = next;
      next = best;
    }
    return { x: px + -dz * lateral, z: pz + dx * lateral, dx, dz };
  }

  /** Flat [x0, z0, x1, z1, ...] route from (fx, fz) to (tx, tz), or null when unreachable */
  public findRoute(fx: number, fz: number, tx: number, tz: number): number[] | null {
    const from = this.snap(fx, fz);
    const to = this.snap(tx, tz);
    if (!from || !to) return null;
    if ((from.a === to.a && from.b === to.b) || (from.a === to.b && from.b === to.a)) {
      return [from.px, from.pz, to.px, to.pz];
    }
    const n = this.nx.length;
    const g = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = new MinHeap();
    const h = (i: number) => Math.hypot(this.nx[i] - to.px, this.nz[i] - to.pz);
    const segLen = (a: number, b: number) => Math.hypot(this.nx[b] - this.nx[a], this.nz[b] - this.nz[a]);
    const L = segLen(from.a, from.b);
    for (const [id, cost] of [
      [from.a, L * from.t],
      [from.b, L * (1 - from.t)],
    ] as Array<[number, number]>) {
      if (cost < g[id]) {
        g[id] = cost;
        heap.push(id, cost + h(id));
      }
    }
    // the goal is reached through either end of the target segment
    const Lt = segLen(to.a, to.b);
    const goalCost = new Map<number, number>([
      [to.a, Lt * to.t],
      [to.b, Lt * (1 - to.t)],
    ]);
    let bestEnd = -1;
    let bestTotal = Infinity;
    let expanded = 0;
    while (heap.size > 0 && expanded < 60000) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      if (g[cur] + h(cur) >= bestTotal) break;
      closed[cur] = 1;
      expanded++;
      const gc = goalCost.get(cur);
      if (gc !== undefined && g[cur] + gc < bestTotal) {
        bestTotal = g[cur] + gc;
        bestEnd = cur;
      }
      for (const [nb, w] of this.adj[cur]) {
        const ng = g[cur] + w;
        if (ng < g[nb]) {
          g[nb] = ng;
          prev[nb] = cur;
          heap.push(nb, ng + h(nb));
        }
      }
    }
    if (bestEnd < 0) return null;
    const chain: number[] = [];
    for (let i = bestEnd; i >= 0; i = prev[i]) chain.push(i);
    chain.reverse();
    const out = [from.px, from.pz];
    for (const i of chain) out.push(this.nx[i], this.nz[i]);
    out.push(to.px, to.pz);
    return out;
  }
}

class MinHeap {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];

  public get size(): number {
    return this.ids.length;
  }

  public push(id: number, key: number): void {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }

  public pop(): number {
    const ids = this.ids;
    const keys = this.keys;
    const top = ids[0];
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r] < keys[l] ? r : l;
        if (keys[c] >= lastKey) break;
        ids[i] = ids[c];
        keys[i] = keys[c];
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}
