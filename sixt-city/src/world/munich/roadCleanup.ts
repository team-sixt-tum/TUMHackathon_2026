import { inPoly, Ring } from './geometry';
import { MunichPoly, MunichRoad } from './types';

const nodeKey = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

function polyLen(p: Ring): number {
  let s = 0;
  for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return s;
}

function reverseRing(p: Ring): Ring {
  const n = p.length / 2;
  const out: Ring = new Array(p.length);
  for (let i = 0; i < n; i++) {
    out[i * 2] = p[(n - 1 - i) * 2];
    out[i * 2 + 1] = p[(n - 1 - i) * 2 + 1];
  }
  return out;
}

function cleanPolyline(p: Ring, locked: Set<string>): Ring {
  const n = p.length / 2;
  if (n <= 2) return p.slice();
  const out: Ring = [p[0], p[1]];
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 2];
    const z = p[i * 2 + 1];
    if (!locked.has(nodeKey(x, z))) {
      const px = out[out.length - 2];
      const pz = out[out.length - 1];
      const d1 = Math.hypot(x - px, z - pz);
      if (d1 < 0.75) continue;
      const d2 = Math.hypot(p[i * 2 + 2] - x, p[i * 2 + 3] - z);
      if (d1 > 0.01 && d2 > 0.01) {
        const dot = ((x - px) * (p[i * 2 + 2] - x) + (z - pz) * (p[i * 2 + 3] - z)) / (d1 * d2);
        if (dot > 0.995) continue;
      }
    }
    out.push(x, z);
  }
  out.push(p[(n - 1) * 2], p[(n - 1) * 2 + 1]);
  return out;
}

/**
 * Normalizes raw OSM Munich roads into a clean, continuous street network:
 * - Drops noisy city-sidewalk footpaths (keeps park walkways only)
 * - Standardizes widths & lane counts per street tier (no jagged width breaks)
 * - Stitches consecutive same-street segments across degree-2 nodes
 */
export function normalizeMunichRoads(roads: MunichRoad[], greenPolys: MunichPoly[]): MunichRoad[] {
  const parkBoxes = greenPolys.map((g) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < g.o.length; i += 2) {
      minX = Math.min(minX, g.o[i]); maxX = Math.max(maxX, g.o[i]);
      minZ = Math.min(minZ, g.o[i + 1]); maxZ = Math.max(maxZ, g.o[i + 1]);
    }
    return { o: g.o, minX, maxX, minZ, maxZ };
  });
  const inPark = (x: number, z: number) =>
    parkBoxes.some((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && inPoly(x, z, b.o));

  const boulevardMaxW = new Map<string, number>();
  for (const r of roads) {
    if (r.c === 2 && !r.o && r.n) boulevardMaxW.set(r.n, Math.max(boulevardMaxW.get(r.n) ?? 0, r.w));
  }

  const drivable: MunichRoad[] = [];
  const other: MunichRoad[] = [];
  for (const r of roads) {
    if (r.p.length < 4 || polyLen(r.p) < 0.8) continue;
    if (r.c === 4) {
      const m = Math.floor(r.p.length / 4) * 2;
      if (inPark(r.p[m], r.p[m + 1])) other.push({ ...r, w: 2.2 });
    } else if (r.c === 3) {
      other.push({ ...r, w: 8.0 });
    } else if (r.c === 0) {
      // Skip messy narrow service/driveway stubs cutting across sidewalks
      continue;
    } else if (r.c === 1) {
      drivable.push(r.o ? { ...r, w: 6.0, l: 1 } : { ...r, w: 7.6, l: 2 });
    } else if (r.o) {
      drivable.push(r.w <= 5.6 && (!r.l || r.l <= 1) ? { ...r, w: 5.0, l: 1 } : { ...r, w: 7.4, l: 2 });
    } else {
      const refW = (r.n ? boulevardMaxW.get(r.n) : undefined) ?? r.w;
      const wideBoulevard = refW >= 14.5 || (r.n === 'Odeonsplatz' && r.w >= 13);
      drivable.push(wideBoulevard ? { ...r, w: 15.6, l: 4 } : { ...r, w: 9.6, l: 2 });
    }
  }

  const deg = new Map<string, number>();
  const bump = (k: string, d: number) => deg.set(k, (deg.get(k) ?? 0) + d);
  const epIdx = new Map<string, Array<{ idx: number; isStart: boolean }>>();
  const addEp = (k: string, idx: number, isStart: boolean) => {
    let list = epIdx.get(k);
    if (!list) epIdx.set(k, (list = []));
    list.push({ idx, isStart });
  };

  for (let i = 0; i < drivable.length; i++) {
    const p = drivable[i].p;
    const n = p.length / 2;
    const sk = nodeKey(p[0], p[1]);
    const ek = nodeKey(p[(n - 1) * 2], p[(n - 1) * 2 + 1]);
    bump(sk, 1); bump(ek, 1);
    addEp(sk, i, true); addEp(ek, i, false);
    for (let j = 1; j < n - 1; j++) bump(nodeKey(p[j * 2], p[j * 2 + 1]), 2);
  }

  const sameStyle = (a: MunichRoad, b: MunichRoad) =>
    a.c === b.c && Boolean(a.o) === Boolean(b.o) && a.w === b.w && (a.n ?? '') === (b.n ?? '');
  const endDir = (p: Ring, tail: boolean): [number, number] => {
    const dx = tail ? p[p.length - 2] - p[p.length - 4] : p[0] - p[2];
    const dz = tail ? p[p.length - 1] - p[p.length - 3] : p[1] - p[3];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };

  const used = new Uint8Array(drivable.length);
  const stitched: MunichRoad[] = [];
  for (let i = 0; i < drivable.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const base = drivable[i];
    let pts = base.p.slice();

    for (const tail of [true, false]) {
      while (true) {
        const k = tail ? nodeKey(pts[pts.length - 2], pts[pts.length - 1]) : nodeKey(pts[0], pts[1]);
        if ((deg.get(k) ?? 0) !== 2) break;
        const [dx, dz] = endDir(pts, tail);
        let merged = false;
        for (const h of epIdx.get(k) ?? []) {
          if (used[h.idx]) continue;
          const cand = drivable[h.idx];
          if (!sameStyle(base, cand)) continue;
          if (base.o && h.isStart !== tail) continue;
          const cp = h.isStart === tail ? cand.p : reverseRing(cand.p);
          const [cdx, cdz] = endDir(cp, !tail);
          if (dx * -cdx + dz * -cdz < 0.65) continue;
          used[h.idx] = 1;
          pts = tail ? pts.concat(cp.slice(2)) : cp.slice(0, cp.length - 2).concat(pts);
          merged = true;
          break;
        }
        if (!merged) break;
      }
    }
    stitched.push({ ...base, p: pts });
  }

  const locked = new Set<string>();
  for (const [k, d] of deg) if (d >= 3) locked.add(k);

  const finalDrivable = stitched
    .map((r) => ({ ...r, p: cleanPolyline(r.p, locked) }))
    .filter((r) => {
      const p = r.p;
      const d0 = deg.get(nodeKey(p[0], p[1])) ?? 1;
      const d1 = deg.get(nodeKey(p[p.length - 2], p[p.length - 1])) ?? 1;
      return polyLen(p) >= 4.0 || (d0 > 1 && d1 > 1);
    });

  return [...finalDrivable, ...other];
}

/**
 * OSM draws a dual carriageway that splits off a wide two-way street from one shared centre node:
 * both one-way halves start in the middle of the wide street, so their ribbons overlap there and
 * leave the wide street's outer edges uncovered (jagged kerbs, odd asphalt wedges). For drawing
 * only, each half's first point is moved sideways onto its own half of the wide street, so the
 * outer edges continue flush. Routing keeps the original, connected nodes.
 */
export function blendCarriagewaySplits(roads: MunichRoad[]): MunichRoad[] {
  const ends = new Map<string, Array<{ idx: number; isStart: boolean }>>();
  roads.forEach((r, idx) => {
    if (r.c !== 1 && r.c !== 2) return;
    const n = r.p.length / 2;
    for (const [isStart, i] of [[true, 0], [false, n - 1]] as Array<[boolean, number]>) {
      const k = nodeKey(r.p[i * 2], r.p[i * 2 + 1]);
      let list = ends.get(k);
      if (!list) ends.set(k, (list = []));
      list.push({ idx, isStart });
    }
  });
  const out = roads.slice();
  for (const list of ends.values()) {
    if (list.length !== 3) continue;
    const mains = list.filter((e) => !roads[e.idx].o);
    const halves = list.filter((e) => roads[e.idx].o);
    if (mains.length !== 1 || halves.length !== 2) continue;
    const main = roads[mains[0].idx];
    if (halves.some((h) => (roads[h.idx].n ?? '') !== (main.n ?? ''))) continue;
    const mp = main.p;
    const atStart = mains[0].isStart;
    const nx0 = atStart ? mp[0] : mp[mp.length - 2];
    const nz0 = atStart ? mp[1] : mp[mp.length - 1];
    // direction from the node out along the wide street, and the way the halves continue
    const ix = atStart ? mp[2] : mp[mp.length - 4];
    const iz = atStart ? mp[3] : mp[mp.length - 3];
    const ml = Math.hypot(ix - nx0, iz - nz0) || 1;
    const fx = -(ix - nx0) / ml;
    const fz = -(iz - nz0) / ml;
    const px = -fz;
    const pz = fx;
    const sides = halves.map((h) => {
      const p = roads[h.idx].p;
      const j = h.isStart ? 2 : p.length - 4;
      const ax = p[j] - nx0;
      const az = p[j + 1] - nz0;
      const al = Math.hypot(ax, az) || 1;
      return { h, along: (ax * fx + az * fz) / al, side: (ax * px + az * pz) / al };
    });
    // both halves must really continue the wide street (not a slip road turning off)
    if (sides.some((s) => s.along < 0.5)) continue;
    const [a, b] = sides;
    const sa = a.side >= b.side ? 1 : -1;
    for (const [s, sign] of [[a, sa], [b, -sa]] as Array<[typeof a, number]>) {
      const r = roads[s.h.idx];
      const off = Math.max(0, (main.w - r.w) / 2);
      if (off < 0.3) continue;
      const p = r.p.slice();
      const i = s.h.isStart ? 0 : p.length - 2;
      p[i] = nx0 + px * off * sign;
      p[i + 1] = nz0 + pz * off * sign;
      out[s.h.idx] = { ...r, p };
    }
  }
  return out;
}
