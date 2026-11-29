import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { inBox } from './crop';
import { buildChunkedInstances, withStickerLabel } from './chunkedInstances';
import { Flat, Geo, Ring } from './geometry';
import { Box, MunichRoad } from './types';

/* ================================================================ junctions & polylines */

export interface JunctionArm {
  road: MunichRoad;
  ox: number;
  oz: number;
  incoming: boolean;
  wayLen: number;
  clearance: number;
  /** node index of the junction on the road polyline, and polyline step pointing away (+1 / -1) */
  ni: number;
  step: 1 | -1;
}

export interface Junction {
  key: string;
  x: number;
  z: number;
  r: number;
  arms: JunctionArm[];
}

export interface Piece {
  p: Ring;
  startJ: boolean;
  endJ: boolean;
  startSig: boolean;
  endSig: boolean;
}

const key = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

function cumulative(p: Ring): number[] {
  const s = [0];
  for (let i = 2; i < p.length; i += 2) s.push(s[s.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
  return s;
}

function pointAt(p: Ring, cum: number[], s: number) {
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const len = cum[i + 1] - cum[i] || 1e-6;
  const t = Math.max(0, Math.min(1, (s - cum[i]) / len));
  return {
    x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t,
    z: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t,
    dx: (p[i * 2 + 2] - p[i * 2]) / len,
    dz: (p[i * 2 + 3] - p[i * 2 + 1]) / len,
  };
}

function subPolyline(p: Ring, cum: number[], s0: number, s1: number): Ring {
  const a = pointAt(p, cum, s0);
  const out: Ring = [a.x, a.z];
  for (let i = 1; i < cum.length - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(p[i * 2], p[i * 2 + 1]);
  const b = pointAt(p, cum, s1);
  out.push(b.x, b.z);
  return out;
}

/** Finds real intersections of drivable streets (`c=1,2`) with per-arm crossing clearances */
export function findJunctions(roads: MunichRoad[]): Map<string, Junction> {
  const nodes = new Map<string, Array<{ road: MunichRoad; i: number; cum: number[] }>>();
  for (const road of roads) {
    if (road.c !== 1 && road.c !== 2) continue;
    const cum = cumulative(road.p);
    for (let i = 0; i < cum.length; i++) {
      const k = key(road.p[i * 2], road.p[i * 2 + 1]);
      let list = nodes.get(k);
      if (!list) nodes.set(k, (list = []));
      list.push({ road, i, cum });
    }
  }

  const out = new Map<string, Junction>();
  for (const [k, list] of nodes) {
    if (list.length < 2) continue;
    const arms: JunctionArm[] = [];
    for (const e of list) {
      const p = e.road.p;
      const n = e.cum.length;
      const x = p[e.i * 2], z = p[e.i * 2 + 1];
      const push = (j: number, incoming: boolean, wayLen: number) => {
        const dx = p[j * 2] - x, dz = p[j * 2 + 1] - z, l = Math.hypot(dx, dz);
        if (l > 0.01) arms.push({ road: e.road, ox: dx / l, oz: dz / l, incoming, wayLen, clearance: 4, ni: e.i, step: j > e.i ? 1 : -1 });
      };
      if (e.i > 0) push(e.i - 1, true, e.cum[e.i]);
      if (e.i < n - 1) push(e.i + 1, !e.road.o, e.cum[n - 1] - e.cum[e.i]);
    }
    if (arms.length < 2) continue;
    if (arms.length === 2 && arms[0].ox * arms[1].ox + arms[0].oz * arms[1].oz < -0.8) continue;

    let maxR = 0;
    for (const a of arms) {
      let crossHalf = 0;
      for (const b of arms) {
        if (b === a) continue;
        const sinA = Math.abs(a.ox * b.oz - a.oz * b.ox);
        if (sinA > 0.35) crossHalf = Math.max(crossHalf, (b.road.w * 0.5) / Math.max(0.65, sinA));
      }
      if (!crossHalf) for (const b of arms) if (b !== a) crossHalf = Math.max(crossHalf, b.road.w * 0.5);
      a.clearance = Math.max(3.2, Math.min(14, crossHalf + 1.0));
      maxR = Math.max(maxR, a.clearance);
    }
    out.set(k, { key: k, x: list[0].road.p[list[0].i * 2], z: list[0].road.p[list[0].i * 2 + 1], r: maxR, arms });
  }
  return out;
}

function clearanceAlong(j: Junction, dx: number, dz: number): number {
  let best = j.r, bestDot = -2;
  for (const a of j.arms) {
    const dot = a.ox * dx + a.oz * dz;
    if (dot > bestDot) { bestDot = dot; best = a.clearance; }
  }
  return best;
}

/** Shared selection of major signalized intersections (min 58m spacing) for markings & traffic lights */
function selectSignalized(junctions: Map<string, Junction>, play: Box): { list: Junction[]; keys: Set<string> } {
  const cands: Array<{ j: Junction; score: number }> = [];
  for (const j of junctions.values()) {
    if (!inBox(j.x, j.z, play)) continue;
    const drive = j.arms.filter((a) => a.road.c === 1 || a.road.c === 2);
    const main = drive.filter((a) => a.road.c === 2);
    if (main.length < 2 || drive.length < 3) continue;
    let maxCross = 0;
    for (let i = 0; i < drive.length; i++) {
      for (let m = i + 1; m < drive.length; m++) {
        maxCross = Math.max(maxCross, Math.abs(drive[i].ox * drive[m].oz - drive[i].oz * drive[m].ox));
      }
    }
    if (maxCross < 0.55 || drive.filter((a) => a.incoming && a.wayLen >= 11).length < 2) continue;
    const names = new Set(drive.map((a) => a.road.n).filter(Boolean));
    cands.push({ j, score: main.length * 10 + drive.length * 4 + names.size * 6 + Math.max(...main.map((a) => a.road.w)) });
  }
  cands.sort((a, b) => b.score - a.score);
  const list: Junction[] = [];
  const keys = new Set<string>();
  for (const c of cands) {
    if (list.some((s) => Math.hypot(s.x - c.j.x, s.z - c.j.z) < 58)) continue;
    list.push(c.j);
    keys.add(c.j.key);
  }
  // one real intersection is often several OSM nodes a few metres apart (split carriageways):
  // all nodes of that cluster are signalized, so every arm gets its zebra / stop line (symmetric)
  // (only direct neighbours of the selected node, no chaining across a whole square)
  const seeds = [...list];
  for (const seed of seeds) {
    for (const j of junctions.values()) {
      if (keys.has(j.key) || Math.hypot(j.x - seed.x, j.z - seed.z) > 16) continue;
      if (!j.arms.some((a) => a.road.c === 2)) continue;
      keys.add(j.key);
      list.push(j);
    }
  }
  return { list, keys };
}

export function cutAtJunctions(
  road: MunichRoad,
  junctions: Map<string, Junction>,
  extra = 0,
  sigKeys?: Set<string>
): Piece[] {
  const p = road.p;
  const cum = cumulative(p);
  const n = cum.length, L = cum[n - 1];
  const gaps: Array<{ g0: number; g1: number; sig: boolean }> = [];
  const armClear = (j: Junction, i: number, nb: number) => {
    const dx = p[nb * 2] - p[i * 2], dz = p[nb * 2 + 1] - p[i * 2 + 1], l = Math.hypot(dx, dz) || 1;
    return clearanceAlong(j, dx / l, dz / l);
  };
  for (let i = 0; i < n; i++) {
    const j = junctions.get(key(p[i * 2], p[i * 2 + 1]));
    if (!j) continue;
    const sig = Boolean(sigKeys?.has(j.key));
    const pad = extra + (sig ? 5.3 : 0);
    gaps.push({
      g0: cum[i] - (i > 0 ? armClear(j, i, i - 1) : j.r) - pad,
      g1: cum[i] + (i < n - 1 ? armClear(j, i, i + 1) : j.r) + pad,
      sig,
    });
  }
  gaps.sort((a, b) => a.g0 - b.g0);
  const pieces: Piece[] = [];
  let s = 0, startJ = false, startSig = false;
  for (const g of gaps) {
    if (g.g0 > s + 1.2) pieces.push({ p: subPolyline(p, cum, s, Math.min(g.g0, L)), startJ, endJ: true, startSig, endSig: g.sig });
    if (g.g1 > s) { s = g.g1; startJ = true; startSig = g.sig; }
  }
  if (L > s + 1.2) pieces.push({ p: subPolyline(p, cum, s, L), startJ, endJ: false, startSig, endSig: false });
  return pieces;
}

/* ================================================================ road markings */

export function buildMarkings(
  roads: MunichRoad[],
  rails: Ring[],
  junctions: Map<string, Junction>,
  play: Box,
  /** no lane arrows here (e.g. the SIXT station, where cars park in the kerb lane) */
  noArrows?: { x: number; z: number; r: number },
  /** optional predicate for areas covered by perimeter buildings / border sidewalks */
  exclude?: (x: number, z: number) => boolean,
  /** SIXT fleet parking bays: skip crosswalks & stop lines that would cut through parked bays */
  parkingBays?: ReadonlyArray<{ x: number; z: number }>
): THREE.Mesh {
  const marks = new Flat(1);
  const white = new THREE.Color('#f7f7f2');
  const bright = new THREE.Color('#ffffff');
  // Classic GTA / American-boulevard golden-yellow centerlines
  const yellow = new THREE.Color('#ffbe2e');
  const steel = new THREE.Color('#3a3c40');
  const sig = selectSignalized(junctions, play);
  const markBox: Box = { minX: play.minX - 120, maxX: play.maxX + 120, minZ: play.minZ - 120, maxZ: play.maxZ + 120 };

  // Spatial grid of drivable road segments to clip overlapping markings at slip lanes & parallel carriageways
  interface Seg { ri: number; prio: number; hw: number; ax: number; az: number; dx: number; dz: number; len: number }
  const CELL = 24;
  const grid = new Map<number, Seg[]>();
  const cKey = (cx: number, cz: number) => cx * 100003 + cz;
  const prioOf = new Float64Array(roads.length);
  const roadIdxMap = new Map<MunichRoad, number>();

  for (let ri = 0; ri < roads.length; ri++) {
    const r = roads[ri];
    roadIdxMap.set(r, ri);
    if (r.c !== 1 && r.c !== 2) continue;
    const cum = cumulative(r.p);
    const prio = r.c * 10000 + r.w * 100 + Math.min(cum[cum.length - 1], 900) * 0.1 + ri * 1e-5;
    prioOf[ri] = prio;
    const hw = r.w * 0.5;
    for (let i = 0; i < r.p.length - 2; i += 2) {
      const ax = r.p[i], az = r.p[i + 1], bx = r.p[i + 2], bz = r.p[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.2) continue;
      const seg: Seg = { ri, prio, hw, ax, az, dx: (bx - ax) / len, dz: (bz - az) / len, len };
      const pad = hw + 1.5;
      for (let gx = Math.floor((Math.min(ax, bx) - pad) / CELL); gx <= Math.floor((Math.max(ax, bx) + pad) / CELL); gx++) {
        for (let gz = Math.floor((Math.min(az, bz) - pad) / CELL); gz <= Math.floor((Math.max(az, bz) + pad) / CELL); gz++) {
          const ck = cKey(gx, gz);
          let b = grid.get(ck);
          if (!b) grid.set(ck, (b = []));
          b.push(seg);
        }
      }
    }
  }

  const blocked = (
    x: number,
    z: number,
    ri: number,
    dx: number,
    dz: number,
    anyOther: boolean,
    margin = 0.2,
    ignore?: Set<number>
  ) => {
    const bucket = grid.get(cKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!bucket) return false;
    const myPrio = prioOf[ri];
    for (const s of bucket) {
      if (s.ri === ri || ignore?.has(s.ri)) continue;
      const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.dx + (z - s.az) * s.dz));
      if (Math.hypot(x - (s.ax + s.dx * t), z - (s.az + s.dz * t)) >= s.hw - margin) continue;
      if (anyOther) return true;
      if (Math.abs(dx * s.dx + dz * s.dz) <= 0.72 || s.prio > myPrio) return true;
    }
    return false;
  };

  const quad = (x: number, z: number, dx: number, dz: number, along: number, a0: number, a1: number, col = white) => {
    const nx = -dz, nz = dx, h = along * 0.5;
    const pt = (o: number, s: number) => [x + nx * o + dx * s, z + nz * o + dz * s];
    const A = pt(a0, -h), B = pt(a1, -h), C = pt(a1, h), D = pt(a0, h);
    marks.tri(A[0], A[1], B[0], B[1], C[0], C[1], col);
    marks.tri(A[0], A[1], C[0], C[1], D[0], D[1], col);
  };

  /**
   * Turn arrow ("L", "S", "R", "LS", "SR", "LSR") in a lane. Local frame: along = direction of travel,
   * side = to the right. Shaft 2.6 m, heads 0.9 m; branches bend 45 degrees.
   */
  const turnArrow = (x: number, z: number, dx: number, dz: number, off: number, kinds: string) => {
    const nx = -dz, nz = dx, cx = x + nx * off, cz = z + nz * off;
    const P = (side: number, a: number): [number, number] => [cx + nx * side + dx * a, cz + nz * side + dz * a];
    const tri = (a: [number, number], b: [number, number], c: [number, number]) => marks.tri(a[0], a[1], b[0], b[1], c[0], c[1], bright);
    const bar = (s0: number, a0: number, s1: number, a1: number, w: number) => {
      const ls = s1 - s0, la = a1 - a0, l = Math.hypot(ls, la) || 1;
      const ps = (-la / l) * w * 0.5, pa = (ls / l) * w * 0.5;
      const A = P(s0 + ps, a0 + pa), B = P(s0 - ps, a0 - pa), C = P(s1 - ps, a1 - pa), D = P(s1 + ps, a1 + pa);
      tri(A, B, C);
      tri(A, C, D);
    };
    const head = (s0: number, a0: number, ds: number, da: number) => {
      const l = Math.hypot(ds, da) || 1, us = ds / l, ua = da / l, ps = -ua, pa = us;
      tri(P(s0 + ps * 0.5, a0 + pa * 0.5), P(s0 - ps * 0.5, a0 - pa * 0.5), P(s0 + us * 0.95, a0 + ua * 0.95));
    };
    const hasS = kinds.includes('S'), hasL = kinds.includes('L'), hasR = kinds.includes('R');
    const shaftEnd = hasS ? 0.6 : -0.2;
    bar(0, -2.0, 0, shaftEnd, 0.32);
    if (hasS) head(0, shaftEnd, 0, 1);
    // 45 degree branch from the shaft, head pointing along the branch
    const branch = (sign: number) => {
      // starts low on the shaft so it never runs into the straight-ahead head
      const s0 = 0, a0 = -1.0, s1 = sign * 0.85, a1 = -0.15;
      bar(s0, a0, s1, a1, 0.3);
      head(s1, a1, sign, 1);
    };
    if (hasL) branch(-1);
    if (hasR) branch(1);
  };

  const arrow = (x: number, z: number, dx: number, dz: number, off: number) => {
    const nx = -dz, nz = dx, cx = x + nx * off, cz = z + nz * off;
    const pt = (o: number, s: number) => [cx + nx * o + dx * s, cz + nz * o + dz * s];
    const s0 = pt(-0.17, -2.0), s1 = pt(0.17, -2.0), s2 = pt(0.17, 0.55), s3 = pt(-0.17, 0.55);
    const tip = pt(0, 2.05), lw = pt(-0.58, 0.45), rw = pt(0.58, 0.45);
    marks.tri(s0[0], s0[1], s1[0], s1[1], s2[0], s2[1], bright);
    marks.tri(s0[0], s0[1], s2[0], s2[1], s3[0], s3[1], bright);
    marks.tri(lw[0], lw[1], rw[0], rw[1], tip[0], tip[1], bright);
  };

  // junction cores: no lane lines inside the box of any intersection (also from neighbouring ways)
  const jCell = 32;
  const jGrid = new Map<number, Junction[]>();
  for (const j of junctions.values()) {
    const k = cKey(Math.floor(j.x / jCell), Math.floor(j.z / jCell));
    let b = jGrid.get(k);
    if (!b) jGrid.set(k, (b = []));
    b.push(j);
  }
  // complex intersections consist of several nodes close together: the area between them is core too
  const links: Array<[Junction, Junction]> = [];
  for (const a of junctions.values()) {
    for (let ix = -1; ix <= 1; ix++) {
      for (let iz = -1; iz <= 1; iz++) {
        for (const b of jGrid.get(cKey(Math.floor(a.x / jCell) + ix, Math.floor(a.z / jCell) + iz)) ?? []) {
          if (b.key <= a.key) continue;
          if (Math.hypot(a.x - b.x, a.z - b.z) < 26) links.push([a, b]);
        }
      }
    }
  }
  const linkGrid = new Map<number, Array<[Junction, Junction]>>();
  for (const l of links) {
    const k = cKey(Math.floor((l[0].x + l[1].x) / 2 / jCell), Math.floor((l[0].z + l[1].z) / 2 / jCell));
    let b = linkGrid.get(k);
    if (!b) linkGrid.set(k, (b = []));
    b.push(l);
  }
  const inJunctionCore = (x: number, z: number, ignore?: Junction) => {
    const gx = Math.floor(x / jCell), gz = Math.floor(z / jCell);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        for (const j of jGrid.get(cKey(ix, iz)) ?? []) if (j !== ignore && Math.hypot(x - j.x, z - j.z) < j.r * 0.9) return true;
        for (const [a, b] of linkGrid.get(cKey(ix, iz)) ?? []) {
          if (a === ignore || b === ignore) continue;
          const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
          if (Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)) < Math.min(a.r, b.r) * 0.9) return true;
        }
      }
    }
    return false;
  };

  /** A main road (c=2) belongs to the junction just ahead of this point */
  const meetsMainRoad = (x: number, z: number, self: MunichRoad) => {
    const gx = Math.floor(x / jCell), gz = Math.floor(z / jCell);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        for (const j of jGrid.get(cKey(ix, iz)) ?? []) {
          if (Math.hypot(x - j.x, z - j.z) > j.r + 3) continue;
          if (j.arms.some((a) => a.road !== self && a.road.c === 2)) return true;
        }
      }
    }
    return false;
  };

  /** An arrow (4 m long) only where its whole length is clear of other carriageways and junctions */
  const arrowFits = (x: number, z: number, ri: number, dx: number, dz: number) => {
    for (const t of [-2.2, 0, 2.2]) {
      const px = x + dx * t, pz = z + dz * t;
      if ((exclude && exclude(px, pz)) || blocked(px, pz, ri, dx, dz, true, -0.6) || inJunctionCore(px, pz)) return false;
    }
    // a converging / diverging carriageway close by makes the arrow look skewed: leave it out
    const bucket = grid.get(cKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];
    for (const sg of bucket) {
      if (sg.ri === ri) continue;
      if (Math.abs(dx * sg.dx + dz * sg.dz) > 0.995) continue;
      const t = Math.max(0, Math.min(sg.len, (x - sg.ax) * sg.dx + (z - sg.az) * sg.dz));
      if (Math.hypot(x - (sg.ax + sg.dx * t), z - (sg.az + sg.dz * t)) < sg.hw + 2.5) return false;
    }
    return true;
  };

  /** Broken broad give-way line across [a0, a1]: 0.5 m deep, 0.5 m segments, 0.25 m gaps */
  const giveWay = (x: number, z: number, dx: number, dz: number, a0: number, a1: number) => {
    for (let o = Math.min(a0, a1); o + 0.5 <= Math.max(a0, a1) + 0.01; o += 0.75) quad(x, z, dx, dz, 0.5, o, o + 0.5, bright);
  };

  /**
   * Lane line along a piece at a lateral offset. Built from exact arc lengths:
   *  1. sample every 0.5 m where the line may be drawn (inside the map, not on another carriageway,
   *     not inside a junction core)
   *  2. solid lines: draw only runs of at least 3 m (no stray fragments)
   *     dashed lines: 3 m dash / 6 m gap, centred on the piece, a dash is drawn only if it fits completely
   */
  const DASH = 3.0;
  const GAP = 6.0;
  const line = (
    p: Ring, cum: number[], L: number, ri: number, width: number, off: number,
    col: THREE.Color, anyOther: boolean, dashed: boolean, margin = 0.2
  ) => {
    const STEP = 0.5;
    const n = Math.max(1, Math.ceil(L / STEP));
    const ok = new Uint8Array(n + 1);
    for (let k = 0; k <= n; k++) {
      const s = Math.min(L, k * STEP);
      const pt = pointAt(p, cum, s);
      const cx = pt.x - pt.dz * off, cz = pt.z + pt.dx * off;
      ok[k] =
        inBox(pt.x, pt.z, markBox) &&
        !(exclude && exclude(cx, cz)) &&
        !blocked(cx, cz, ri, pt.dx, pt.dz, anyOther, margin) &&
        !inJunctionCore(cx, cz)
          ? 1
          : 0;
    }
    const allowed = (s0: number, s1: number) => {
      for (let k = Math.floor(s0 / STEP); k <= Math.min(n, Math.ceil(s1 / STEP)); k++) if (!ok[k]) return false;
      return true;
    };
    const emit = (s0: number, s1: number) => {
      const sub = subPolyline(p, cum, s0, s1);
      marks.ribbon(sub, width, col, off, false);
    };
    if (dashed) {
      const period = DASH + GAP;
      const count = Math.floor((L + GAP) / period);
      if (count < 1) return;
      const start = (L - (count * period - GAP)) / 2;
      for (let i = 0; i < count; i++) {
        const s0 = start + i * period;
        if (allowed(s0, s0 + DASH)) emit(s0, s0 + DASH);
      }
      return;
    }
    let runStart = -1;
    for (let k = 0; k <= n + 1; k++) {
      const on = k <= n && ok[k];
      if (on && runStart < 0) runStart = k;
      if (!on && runStart >= 0) {
        const s0 = runStart * STEP, s1 = Math.min(L, (k - 1) * STEP);
        if (s1 - s0 >= 3) emit(s0, s1);
        runStart = -1;
      }
    }
  };

  for (let ri = 0; ri < roads.length; ri++) {
    const r = roads[ri];
    const main = r.c === 2;
    if (!main && !(r.c === 1 && r.w >= 5.5)) continue;
    const edge = r.w / 2 - 0.3;
    const oneWayLanes = r.o ? Math.max(1, r.l ?? (r.w >= 6.8 ? 2 : 1)) : 0;
    const perDir = r.o ? 0 : (r.l ?? 2) >= 4 || r.w >= 11 ? 2 : 1;

    const fwdOffs: number[] = [];
    const bwdOffs: number[] = [];
    if (r.o) {
      const step = (edge * 2) / oneWayLanes;
      for (let k = 0; k < oneWayLanes; k++) fwdOffs.push(-edge + step * (k + 0.5));
    } else {
      const step = (edge - 0.28) / perDir;
      for (let k = 0; k < perDir; k++) {
        const o = 0.28 + step * (k + 0.5);
        fwdOffs.push(o);
        bwdOffs.push(-o);
      }
    }

    for (const piece of cutAtJunctions(r, junctions, 0, sig.keys)) {
      const p = piece.p, cum = cumulative(p), L = cum[cum.length - 1];
      if (L < 2.2) continue;

      if (r.o) {
        for (let k = 1; k < oneWayLanes; k++) line(p, cum, L, ri, 0.16, -edge + (k * edge * 2) / oneWayLanes, white, false, true);
      } else {
        if (main || r.w >= 9.0) {
          line(p, cum, L, ri, 0.18, 0.18, yellow, false, false);
          line(p, cum, L, ri, 0.18, -0.18, yellow, false, false);
        } else {
          const lead = Math.min(8, L * 0.25);
          const sA = piece.startJ && L > 13 ? lead : 0;
          const sB = piece.endJ && L > 13 ? L - lead : L;
          const drawSub = (a: number, b: number, dashed: boolean) => {
            const sub = subPolyline(p, cum, a, b), sc = cumulative(sub);
            line(sub, sc, sc[sc.length - 1], ri, dashed ? 0.15 : 0.17, 0, yellow, false, dashed);
          };
          if (sA > 0.8) drawSub(0, sA, false);
          if (sB < L - 0.8) drawSub(sB, L, false);
          if (sB > sA + 1.5) drawSub(sA, sB, true);
        }
        if (perDir >= 2) {
          const mid = 0.28 + (edge - 0.28) * 0.5;
          line(p, cum, L, ri, 0.15, mid, white, false, true);
          line(p, cum, L, ri, 0.15, -mid, white, false, true);
        }
      }

      // edge lines only on wide roads; narrow side streets have none (and their OSM line often
      // does not follow the kerb, which made funnel-shaped lines)
      if (main && r.w >= 7.0) {
        // -1.2: no edge line where another carriageway lies within 1.2 m (adjacent / merging lanes)
        line(p, cum, L, ri, 0.15, edge, white, true, false, -1.2);
        line(p, cum, L, ri, 0.15, -edge, white, true, false, -1.2);
      }

      if (main || r.w >= 6.8) {
        // arrows only on junction approaches, at fixed distances before the stop line, all lanes
        // of a direction side by side; the arrow kind follows the turns that really exist there
        const approach = (toEnd: boolean) => {
          const jPiece = toEnd ? piece.endJ : piece.startJ;
          if (!jPiece) return;
          // the junction this piece runs into: nearest junction to the piece end
          const endPt = toEnd ? pointAt(p, cum, L) : pointAt(p, cum, 0);
          let jn: Junction | undefined;
          let best = 25;
          for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
            for (const c of jGrid.get(cKey(Math.floor(endPt.x / jCell) + ix, Math.floor(endPt.z / jCell) + iz)) ?? []) {
              if (!c.arms.some((a) => a.road === r)) continue;
              const d = Math.hypot(c.x - endPt.x, c.z - endPt.z);
              if (d < best) { best = d; jn = c; }
            }
          }
          if (!jn) return;
          const offs = toEnd ? fwdOffs : bwdOffs.map((o) => -o);
          const lanes = [...offs].sort((u, v) => u - v); // leftmost lane first (closest to the centre)
          for (const dist of [7.5, 29]) {
            if (L < dist + 6) continue;
            const sMid = toEnd ? L - dist : dist;
            const pa = pointAt(p, cum, sMid - 4), pb = pointAt(p, cum, sMid + 4), pm = pointAt(p, cum, sMid);
            if (pa.dx * pb.dx + pa.dz * pb.dz < 0.996) continue;
            const cl = Math.hypot(pb.x - pa.x, pb.z - pa.z) || 1;
            let hx = (pb.x - pa.x) / cl, hz = (pb.z - pa.z) / cl;
            if (!toEnd) { hx = -hx; hz = -hz; }
            if (!inBox(pm.x, pm.z, play)) continue;
            if (noArrows && Math.hypot(pm.x - noArrows.x, pm.z - noArrows.z) < noArrows.r) continue;
            // turns available from this approach (exits only where traffic may leave the junction)
            let L_ = false, S_ = false, R_ = false;
            for (const arm of jn.arms) {
              if (arm.road === r && Math.abs(arm.ox * -hx + arm.oz * -hz) > 0.85) continue; // where we come from
              if (arm.road.o && arm.incoming) continue;
              if (arm.road.c > 2) continue;
              const fwd = arm.ox * hx + arm.oz * hz;
              const side = arm.ox * -hz + arm.oz * hx; // + = right
              if (fwd < -0.6) continue;
              if (fwd > 0.75) S_ = true;
              else if (side > 0.3) R_ = true;
              else if (side < -0.3) L_ = true;
            }
            if (!L_ && !S_ && !R_) continue;
            const kindsFor = (i: number) => {
              const n = lanes.length;
              if (n === 1) return (L_ ? 'L' : '') + (S_ ? 'S' : '') + (R_ ? 'R' : '');
              if (i === 0) return L_ ? (S_ || !R_ ? (S_ ? 'LS' : 'L') : 'L') : 'S';
              if (i === n - 1) return R_ ? (S_ ? 'SR' : 'R') : 'S';
              return 'S';
            };
            // the whole row or nothing, so arrows always stand side by side
            const nx2 = -hz, nz2 = hx;
            // lane offsets are relative to the right of the travel direction (hx, hz)
            const fits = lanes.every((o) => arrowFits(pm.x + nx2 * o, pm.z + nz2 * o, ri, hx, hz));
            if (!fits) continue;
            lanes.forEach((o, i) => turnArrow(pm.x, pm.z, hx, hz, o, kindsFor(i)));
          }
        };
        approach(true);
        if (!r.o) approach(false);
      }

      // give-way line (Wartelinie) only where a side street meets a main road without lights
      if (piece.endJ && !piece.endSig && L > 8 && r.c === 1) {
        const e = pointAt(p, cum, L - 0.6);
        if (meetsMainRoad(e.x, e.z, r) && inBox(e.x, e.z, play) && !blocked(e.x, e.z, ri, e.dx, e.dz, true, 0.3)) {
          giveWay(e.x, e.z, e.dx, e.dz, r.o ? -edge : 0.28, edge);
        }
      }
      if (piece.startJ && !piece.startSig && !r.o && L > 8 && r.c === 1) {
        const s0 = pointAt(p, cum, 0.6);
        if (meetsMainRoad(s0.x, s0.z, r) && inBox(s0.x, s0.z, play) && !blocked(s0.x, s0.z, ri, -s0.dx, -s0.dz, true, 0.3)) {
          giveWay(s0.x, s0.z, s0.dx, s0.dz, -edge, -0.28);
        }
      }
    }
  }

  // Zebra crossings & stop lines at signalized intersections, placed along the real road shape
  // (curved approaches would otherwise get skewed markings)
  const cumCache = new Map<MunichRoad, number[]>();
  const along = (a: JunctionArm, d: number) => {
    let c = cumCache.get(a.road);
    if (!c) cumCache.set(a.road, (c = cumulative(a.road.p)));
    const L = c[c.length - 1];
    const s = Math.max(0, Math.min(L, c[a.ni] + a.step * d));
    const pt = pointAt(a.road.p, c, s);
    // direction pointing away from the junction
    return { x: pt.x, z: pt.z, ox: pt.dx * a.step, oz: pt.dz * a.step };
  };
  const crosswalks: Array<[number, number, number]> = [];
  // ways of the same street continuing at an end point (OSM splits streets into short pieces)
  const endIndex = new Map<string, MunichRoad[]>();
  for (const r of roads) {
    if (r.c !== 1 && r.c !== 2) continue;
    for (const k of [key(r.p[0], r.p[1]), key(r.p[r.p.length - 2], r.p[r.p.length - 1])]) {
      let l = endIndex.get(k);
      if (!l) endIndex.set(k, (l = []));
      l.push(r);
    }
  }
  const continues = (a: JunctionArm) => {
    const p = a.road.p;
    const end = a.step > 0 ? key(p[p.length - 2], p[p.length - 1]) : key(p[0], p[1]);
    return (endIndex.get(end) ?? []).some((o) => o !== a.road && o.n === a.road.n);
  };
  // 1) candidate crosswalks
  interface Cw { j: Junction; a: JunctionArm; ri: number; d: number; maxD: number }
  const cands: Cw[] = [];
  for (const j of sig.list) {
    for (const a of j.arms) {
      if (a.road.c > 2 || a.road.w < 5.0) continue;
      if (a.wayLen < 11 && !continues(a)) continue;
      const ri = roadIdxMap.get(a.road) ?? -1;
      // first spot past the crossing carriageway (up to 4 m further out on skewed / split junctions)
      const maxD = Math.max(0, a.wayLen - 1.8);
      let d = Math.min(maxD, a.clearance + 1.8);
      for (let extra = 1; extra <= 4; extra++) {
        const q = along(a, d);
        if (ri < 0 || !blocked(q.x, q.z, ri, q.ox, q.oz, false, 0.4)) break;
        d = Math.min(maxD, a.clearance + 1.8 + extra);
      }
      // short connector inside a complex intersection (leads straight into another junction): no zebra
      let internal = false;
      for (let t = a.clearance + 4; t <= a.clearance + 20 && !internal; t += 2) {
        const q = along(a, t);
        if (inJunctionCore(q.x, q.z, j)) internal = true;
      }
      if (internal) continue;
      cands.push({ j, a, ri, d, maxD });
    }
  }

  // 2) align & merge: carriageways of one street at one intersection get their zebra on one common
  //    line across the street (otherwise the two halves are staggered); overlapping/touching forks
  //    (no median island between them) merge into one continuous full-width zebra crossing
  const cluster = (j: Junction) => {
    let cx = 0, cz = 0, n = 0;
    for (const o of sig.list) if (Math.hypot(o.x - j.x, o.z - j.z) < 20) { cx += o.x; cz += o.z; n++; }
    return { x: cx / n, z: cz / n };
  };
  interface DrawCw {
    x: number;
    z: number;
    ox: number;
    oz: number;
    hw: number;
    members: Cw[];
  }
  const drawList: DrawCw[] = [];
  const used = new Set<Cw>();
  for (const c of cands) {
    if (used.has(c)) continue;
    const cc = cluster(c.j);
    const group = cands.filter((o) => {
      if (o.a.road.n !== c.a.road.n || !o.a.road.n) return o === c;
      if (Math.hypot(o.j.x - c.j.x, o.j.z - c.j.z) > 20) return false;
      return o.a.ox * c.a.ox + o.a.oz * c.a.oz > 0.85;
    });
    if (group.length < 2) {
      used.add(c);
      const q = along(c.a, c.d);
      drawList.push({ x: q.x, z: q.z, ox: q.ox, oz: q.oz, hw: c.a.road.w / 2, members: [c] });
      continue;
    }
    let dx = 0, dz = 0;
    for (const g of group) { dx += g.a.ox; dz += g.a.oz; }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    // distance of each crosswalk from the intersection centre along the common direction
    const proj = (g: Cw, d: number) => { const q = along(g.a, d); return (q.x - cc.x) * dx + (q.z - cc.z) * dz; };
    const target = Math.max(...group.map((g) => proj(g, g.d)));
    const nx = -dz, nz = dx;
    const items = group.map((g) => {
      used.add(g);
      // walk along the arm until the projection reaches the common line
      let d = g.d;
      for (let k = 0; k < 40 && proj(g, d) < target - 0.05 && d < g.maxD; k++) d = Math.min(g.maxD, d + 0.25);
      g.d = d;
      const q = along(g.a, d);
      const hw = g.a.road.w / 2;
      const alongVal = (q.x - cc.x) * dx + (q.z - cc.z) * dz;
      const lat = (q.x - cc.x) * nx + (q.z - cc.z) * nz;
      return { g, q, hw, alongVal, minLat: lat - hw, maxLat: lat + hw };
    });
    items.sort((u, v) => u.minLat - v.minLat);
    let spanStart = 0;
    while (spanStart < items.length) {
      let spanEnd = spanStart;
      let spanMaxLat = items[spanStart].maxLat;
      while (spanEnd + 1 < items.length && items[spanEnd + 1].minLat <= spanMaxLat + 0.6) {
        spanEnd++;
        spanMaxLat = Math.max(spanMaxLat, items[spanEnd].maxLat);
      }
      const span = items.slice(spanStart, spanEnd + 1);
      if (span.length === 1) {
        const it = span[0];
        drawList.push({ x: it.q.x, z: it.q.z, ox: it.q.ox, oz: it.q.oz, hw: it.hw, members: [it.g] });
      } else {
        const minLat = span[0].minLat;
        const midLat = (minLat + spanMaxLat) * 0.5;
        const spanHw = (spanMaxLat - minLat) * 0.5;
        let avgAlong = 0;
        for (const it of span) avgAlong += it.alongVal;
        avgAlong /= span.length;
        drawList.push({
          x: cc.x + dx * avgAlong + nx * midLat,
          z: cc.z + dz * avgAlong + nz * midLat,
          ox: dx,
          oz: dz,
          hw: spanHw,
          members: span.map((it) => it.g),
        });
      }
      spanStart = spanEnd + 1;
    }
  }

  // 3) draw
  const overlapsBay = (px: number, pz: number, ox: number, oz: number, halfW: number, halfL: number): boolean => {
    if (!parkingBays || parkingBays.length === 0) return false;
    const nx = -oz, nz = ox;
    for (let i = 0; i < parkingBays.length; i++) {
      const bx = parkingBays[i].x - px;
      const bz = parkingBays[i].z - pz;
      const alongD = Math.abs(bx * ox + bz * oz);
      const acrossD = Math.abs(bx * nx + bz * nz);
      // Parking bay is 2.5 m x 6.0 m (half-length 3.0 m) on the kerb lane: keep zebra & stop line clear
      if (alongD <= halfL + 4.5 && acrossD <= halfW + 0.5) return true;
    }
    return false;
  };
  for (const cw of drawList) {
    const myHw = cw.hw;
    // overlapping zebras (two arms of one carriageway) are skipped; side-by-side carriageways keep both
    // overlapping zebra = nearly the same spot along the walking line: < 3.5 m apart along the road
    // direction and within the combined half widths across it (opposite sides of a junction are fine)
    if (crosswalks.some(([px, pz, hw]) => {
      const ex = px - cw.x, ez = pz - cw.z;
      const alongD = Math.abs(ex * cw.ox + ez * cw.oz);
      const acrossD = Math.abs(ex * -cw.oz + ez * cw.ox);
      return alongD < 3.5 && acrossD < (hw + myHw) * 0.95;
    })) continue;
    if (exclude && exclude(cw.x, cw.z)) continue;
    if (overlapsBay(cw.x, cw.z, cw.ox, cw.oz, myHw, 1.6)) continue;
    const memberRis = new Set(cw.members.map((m) => m.ri).filter((ri) => ri >= 0));
    let primaryRi = -1;
    let bestPrio = -Infinity;
    for (const ri of memberRis) {
      if (prioOf[ri] > bestPrio) { bestPrio = prioOf[ri]; primaryRi = ri; }
    }
    if (primaryRi >= 0 && blocked(cw.x, cw.z, primaryRi, cw.ox, cw.oz, false, 0.4, memberRis.size > 1 ? memberRis : undefined)) continue;

    const stopLines: Array<{ m: Cw; st: { x: number; z: number; ox: number; oz: number } }> = [];
    let stopHitsBay = false;
    for (const m of cw.members) {
      if (!m.a.incoming) continue;
      const st = along(m.a, Math.min(m.maxD + 1.8, Math.max(m.a.clearance + 5.0, Math.hypot(cw.x - m.j.x, cw.z - m.j.z) + 3.2)));
      if (overlapsBay(st.x, st.z, -st.ox, -st.oz, m.a.road.w / 2, 0.25)) {
        stopHitsBay = true;
        break;
      }
      stopLines.push({ m, st });
    }
    if (stopHitsBay) continue;
    crosswalks.push([cw.x, cw.z, myHw]);

    const stripeW = 0.5;
    const stripeStep = 0.96;
    const usable = Math.max(stripeW, 2 * myHw - 0.8);
    const stripeCount = Math.max(1, Math.floor((usable - stripeW) / stripeStep) + 1);
    const startO = -((stripeCount - 1) * stripeStep + stripeW) * 0.5;
    for (let k = 0; k < stripeCount; k++) {
      const o = startO + k * stripeStep;
      quad(cw.x, cw.z, cw.ox, cw.oz, 3.2, o, o + stripeW, bright);
    }
    for (const { m, st } of stopLines) {
      const edge = m.a.road.w / 2 - 0.3;
      if (m.ri < 0 || !blocked(st.x, st.z, m.ri, -st.ox, -st.oz, true, 0.4)) {
        quad(st.x, st.z, -st.ox, -st.oz, 0.5, m.a.road.o ? -edge : 0.28, edge, bright);
      }
    }
  }

  for (const t of rails) {
    marks.ribbon(t, 0.1, steel, 0.7175, false);
    marks.ribbon(t, 0.1, steel, -0.7175, false);
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.48, metalness: 0.04, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    transparent: true,
  });
  // thin lines get thinner than a pixel far away and shimmer: fade them out with distance
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', 'varying float vMarkDist;\n#include <common>')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvMarkDist = -mvPosition.z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'varying float vMarkDist;\n#include <common>')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a *= 1.0 - smoothstep(45.0, 120.0, vMarkDist);');
  };
  return marks.mesh(mat, 7, 0.022);
}

/* ================================================================ 3D primitives for signals */

function addBox(
  geo: Geo, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number,
  bx: [number, number], bz: [number, number], col: THREE.Color
): void {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const p = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + bx[0] * lx + bz[0] * lz, cy + ly, cz + bx[1] * lx + bz[1] * lz,
  ];
  const q = (a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number) => {
    geo.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col, nx, ny, nz);
    geo.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col, nx, ny, nz);
  };
  const fbl = p(-hx, -hy, hz), fbr = p(hx, -hy, hz), ftr = p(hx, hy, hz), ftl = p(-hx, hy, hz);
  const bbl = p(-hx, -hy, -hz), bbr = p(hx, -hy, -hz), btr = p(hx, hy, -hz), btl = p(-hx, hy, -hz);
  q(fbl, fbr, ftr, ftl, bz[0], 0, bz[1]);
  q(bbr, bbl, btl, btr, -bz[0], 0, -bz[1]);
  q(fbr, bbr, btr, ftr, bx[0], 0, bx[1]);
  q(bbl, fbl, ftl, btl, -bx[0], 0, -bx[1]);
  q(ftl, ftr, btr, btl, 0, 1, 0);
  q(bbl, bbr, fbr, fbl, 0, -1, 0);
}

function addPole(geo: Geo, x: number, z: number, y0: number, y1: number, r0: number, r1: number, col: THREE.Color, segs = 8): void {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const nx = (c0 + c1) * 0.5, nz = (s0 + s1) * 0.5;
    geo.tri(x + c0 * r0, y0, z + s0 * r0, x + c1 * r0, y0, z + s1 * r0, x + c1 * r1, y1, z + s1 * r1, col, nx, 0, nz);
    geo.tri(x + c0 * r0, y0, z + s0 * r0, x + c1 * r1, y1, z + s1 * r1, x + c0 * r1, y1, z + s0 * r1, col, nx, 0, nz);
  }
}

function addDisc(geo: Geo, cx: number, cy: number, cz: number, r: number, bx: [number, number], dir: [number, number], col: THREE.Color, segs = 10): void {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    geo.tri(
      cx, cy, cz,
      cx + bx[0] * Math.cos(a0) * r, cy + Math.sin(a0) * r, cz + bx[1] * Math.cos(a0) * r,
      cx + bx[0] * Math.cos(a1) * r, cy + Math.sin(a1) * r, cz + bx[1] * Math.cos(a1) * r,
      col, dir[0], 0, dir[1]
    );
  }
}

/* ================================================================ street furniture */

export interface FurnitureOptions {
  roads: MunichRoad[];
  junctions: Map<string, Junction>;
  play: Box;
  physics: PhysicsWorld;
  isFree: (x: number, z: number, r: number) => boolean;
  onCarriageway: (x: number, z: number) => boolean;
  keepClear?: { x: number; z: number; r: number } | null;
  keepClearZones?: Array<{ x: number; z: number; r: number }>;
  /** further streets lit by historic candelabra (city specific) */
  candelabraStreets?: Iterable<string>;
}

const HISTORIC_BOULEVARDS = new Set([
  'Ludwigstraße',
  'Odeonsplatz',
  'Geschwister-Scholl-Platz',
  'Professor-Huber-Platz',
  'Leopoldstraße',
  'Brienner Straße',
  'Theatinerstraße',
  'Residenzstraße',
  'Maximilianstraße',
]);

export function buildStreetFurniture(o: FurnitureOptions): THREE.Group {
  const candelabraNames = new Set(o.candelabraStreets ?? []);
  const g = new THREE.Group();
  g.name = 'StreetFurniture';
  const clear = (x: number, z: number) => {
    if (o.keepClear && Math.hypot(x - o.keepClear.x, z - o.keepClear.z) <= o.keepClear.r) return false;
    if (o.keepClearZones) {
      for (const zc of o.keepClearZones) {
        if (Math.hypot(x - zc.x, z - zc.z) <= zc.r) return false;
      }
    }
    return true;
  };

  // ---------------------------------------------------------------- lamps (historic Münchner Kandelaber on royal boulevards + standard Munich lamps elsewhere)
  const lamps: Array<{ x: number; z: number; yaw: number }> = [];
  const candelabra: Array<{ x: number; z: number; yaw: number }> = [];
  for (const r of o.roads) {
    if (r.c < 1 || r.c > 2 || r.w < 5) continue;
    const isRoyal = Boolean(r.n && (HISTORIC_BOULEVARDS.has(r.n) || candelabraNames.has(r.n)));
    let side = 1;
    for (const piece of cutAtJunctions(r, o.junctions, 3)) {
      const cum = cumulative(piece.p), L = cum[cum.length - 1];
      const step = isRoyal ? 38 : 50;
      for (let s = 6; s < L - 4; s += step) {
        const pt = pointAt(piece.p, cum, s);
        const nx = -pt.dz * side, nz = pt.dx * side;
        const x = pt.x + nx * (r.w / 2 + 0.9), z = pt.z + nz * (r.w / 2 + 0.9);
        side = -side;
        if (!inBox(x, z, o.play) || !clear(x, z) || o.onCarriageway(x, z) || !o.isFree(x, z, 0.8)) continue;
        if (lamps.some((l) => Math.abs(l.x - x) < 8 && Math.abs(l.z - z) < 8)) continue;
        if (candelabra.some((l) => Math.abs(l.x - x) < 8 && Math.abs(l.z - z) < 8)) continue;
        (isRoyal ? candelabra : lamps).push({ x, z, yaw: Math.atan2(-nx, -nz) });
      }
    }
  }
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#ffe8d8',
    emissive: '#ff9668',
    emissiveIntensity: 1.65,
    roughness: 0.18,
  });
  if (lamps.length) {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#2d3a32', roughness: 0.55, metalness: 0.5 });
    const poleG = new THREE.CylinderGeometry(0.06, 0.1, 5.4, 8);
    poleG.translate(0, 2.7, 0);
    const armG = new THREE.BoxGeometry(0.06, 0.06, 0.9);
    armG.translate(0, 5.25, 0.45);
    const headG = new THREE.CylinderGeometry(0.18, 0.28, 0.45, 6);
    headG.translate(0, 5.0, 0.9);
    const one = new THREE.Vector3(1, 1, 1);
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const instances = lamps.map((l) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, l.yaw);
      const m = new THREE.Matrix4().compose(v.set(l.x, 0, l.z), q, one);
      o.physics.addStaticCylinder(l.x, 1.5, l.z, 1.5, 0.14);
      return { matrices: [m, m, m] };
    });
    g.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: poleG, material: poleMat, castShadow: false },
          { geometry: armG, material: poleMat, castShadow: false },
          { geometry: headG, material: glassMat, castShadow: false },
        ],
        instances
      ), 'Laterne')
    );
  }
  if (candelabra.length) {
    // Authentic Ludwigstraße / Odeonsplatz cast-iron twin-lantern Münchner Kandelaber
    const ironMat = new THREE.MeshStandardMaterial({ color: '#1d2622', roughness: 0.44, metalness: 0.68 });
    const baseG = new THREE.CylinderGeometry(0.14, 0.22, 1.15, 8);
    baseG.translate(0, 0.575, 0);
    const shaftG = new THREE.CylinderGeometry(0.065, 0.11, 4.95, 8);
    shaftG.translate(0, 3.6, 0);
    const crossG = new THREE.BoxGeometry(1.55, 0.07, 0.07);
    crossG.translate(0, 5.75, 0);
    const globeL = new THREE.SphereGeometry(0.22, 10, 8);
    globeL.translate(-0.74, 6.02, 0);
    const globeR = new THREE.SphereGeometry(0.22, 10, 8);
    globeR.translate(0.74, 6.02, 0);
    const capL = new THREE.ConeGeometry(0.24, 0.2, 8);
    capL.translate(-0.74, 6.3, 0);
    const capR = new THREE.ConeGeometry(0.24, 0.2, 8);
    capR.translate(0.74, 6.3, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const instances = candelabra.map((l) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, l.yaw);
      const m = new THREE.Matrix4().compose(v.set(l.x, 0, l.z), q, one);
      o.physics.addStaticCylinder(l.x, 1.5, l.z, 1.5, 0.2);
      return { matrices: [m, m, m, m, m, m, m] };
    });
    g.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: baseG, material: ironMat, castShadow: false },
          { geometry: shaftG, material: ironMat, castShadow: false },
          { geometry: crossG, material: ironMat, castShadow: false },
          { geometry: globeL, material: glassMat, castShadow: false },
          { geometry: globeR, material: glassMat, castShadow: false },
          { geometry: capL, material: ironMat, castShadow: false },
          { geometry: capR, material: ironMat, castShadow: false },
        ],
        instances
      ), 'Laterne')
    );
  }

  // ---------------------------------------------------------------- Munich traffic lights (portals, cantilevers & poles)
  const sig = selectSignalized(o.junctions, o.play);
  const metalGeo = new Geo(false), bodyGeo = new Geo(false), litGeo = new Geo(false);
  const cSteel = new THREE.Color('#4c5259'), cDark = new THREE.Color('#343940');
  const cWhite = new THREE.Color('#f0f0ec'), cRedBand = new THREE.Color('#cc2929');
  const cHousing = new THREE.Color('#181a1f'), cOff = new THREE.Color('#23262c');
  const cRed = new THREE.Color(2.4, 0.18, 0.12), cGreen = new THREE.Color(0.18, 2.25, 0.58);
  const placedPoles: Array<[number, number]> = [];

  const addMast = (x: number, z: number, h: number, r: number) => {
    addPole(metalGeo, x, z, 0, h, r, r * 0.78, cSteel);
    addPole(metalGeo, x, z, 1.25, 1.55, r + 0.007, r + 0.007, cWhite);
    addPole(metalGeo, x, z, 1.55, 1.85, r + 0.007, r + 0.007, cRedBand);
    o.physics.addStaticCylinder(x, 1.5, z, 1.5, r + 0.03);
  };

  const addHead = (hx: number, hy: number, hz: number, bx: [number, number], bz: [number, number], green: boolean, border: boolean) => {
    if (border) addBox(bodyGeo, hx - bz[0] * 0.09, hy, hz - bz[1] * 0.09, 0.48, 1.14, 0.035, bx, bz, cWhite);
    addBox(bodyGeo, hx, hy, hz, 0.34, 1.0, 0.22, bx, bz, cHousing);
    for (let k = 0; k < 3; k++) {
      const ly = hy + (1 - k) * 0.31;
      addBox(bodyGeo, hx + bz[0] * 0.18, ly + 0.105, hz + bz[1] * 0.18, 0.25, 0.03, 0.15, bx, bz, cHousing);
      for (const s of [-1, 1]) {
        addBox(bodyGeo, hx + bx[0] * 0.115 * s + bz[0] * 0.16, ly + 0.03, hz + bx[1] * 0.115 * s + bz[1] * 0.16, 0.025, 0.13, 0.12, bx, bz, cHousing);
      }
      const lit = (k === 0 && !green) || (k === 2 && green);
      addDisc(lit ? litGeo : bodyGeo, hx + bz[0] * 0.118, ly, hz + bz[1] * 0.118, lit ? 0.095 : 0.092, bx, bz, lit ? (green ? cGreen : cRed) : cOff, lit ? 12 : 10);
    }
  };

  for (const j of sig.list) {
    if (!clear(j.x, j.z)) continue;
    const main = j.arms.find((a) => a.road.c === 2);
    if (!main) continue;

    for (const a of j.arms) {
      if (!a.incoming || a.road.c > 2 || a.road.w < 4.8 || a.wayLen < 11) continue;
      const d = a.clearance + 4.8, curb = a.road.w / 2 + 0.65;
      const px = j.x + a.ox * d + a.oz * curb, pz = j.z + a.oz * d - a.ox * curb;
      if (!inBox(px, pz, o.play) || !clear(px, pz) || !o.isFree(px, pz, 0.45) || o.onCarriageway(px, pz)) continue;
      if (placedPoles.some(([qx, qz]) => Math.hypot(qx - px, qz - pz) < 10.5)) continue;

      placedPoles.push([px, pz]);
      const green = Math.abs(a.ox * main.ox + a.oz * main.oz) > 0.65;
      const bx: [number, number] = [-a.oz, a.ox];
      const bz: [number, number] = [a.ox, a.oz];
      const wide = a.road.c === 2 && a.road.w >= 9.0;
      const overhead = a.road.c === 2 || a.road.w >= 6.5;

      if (!overhead) {
        addMast(px, pz, 3.65, 0.085);
        addHead(px + bz[0] * 0.18, 2.9, pz + bz[1] * 0.18, bx, bz, green, false);
        continue;
      }

      const fullSpan = a.road.w + 1.3;
      const ox = px + bx[0] * fullSpan, oz = pz + bx[1] * fullSpan;
      const portal =
        wide && inBox(ox, oz, o.play) && clear(ox, oz) && o.isFree(ox, oz, 0.45) && !o.onCarriageway(ox, oz) &&
        !placedPoles.some(([qx, qz]) => Math.hypot(qx - ox, qz - oz) < 5);

      const mastH = wide ? 5.95 : 5.75, boomY = wide ? 5.72 : 5.55;
      const armLen = portal ? fullSpan : Math.min(a.road.w * (a.road.o ? 0.78 : 0.65) + 0.65, wide ? 8.2 : 6.4);

      addMast(px, pz, mastH, wide ? 0.125 : 0.11);
      addHead(px + bz[0] * 0.2, 2.85, pz + bz[1] * 0.2, bx, bz, green, false);
      addBox(metalGeo, px + bx[0] * (armLen * 0.5), boomY, pz + bx[1] * (armLen * 0.5), armLen + 0.2, wide ? 0.16 : 0.13, wide ? 0.16 : 0.13, bx, bz, cSteel);
      addBox(
        metalGeo,
        px + bx[0] * (wide ? armLen * 0.5 : 0.75), boomY - 0.35, pz + bx[1] * (wide ? armLen * 0.5 : 0.75),
        wide ? armLen - 0.2 : 1.4, 0.075, 0.075, bx, bz, cDark
      );
      if (portal) {
        placedPoles.push([ox, oz]);
        addMast(ox, oz, mastH, 0.125);
      }

      const offsets = wide
        ? a.road.o ? [0.65 + a.road.w * 0.3, 0.65 + a.road.w * 0.7] : [0.65 + a.road.w * 0.18, 0.65 + a.road.w * 0.42]
        : [Math.min(armLen - 0.6, 0.65 + a.road.w * (a.road.o ? 0.48 : 0.27))];
      for (const off of offsets) {
        if (off > armLen - 0.5) continue;
        const hx = px + bx[0] * off, hz = pz + bx[1] * off;
        addPole(metalGeo, hx, hz, boomY - 0.82, boomY, 0.038, 0.038, cDark, 6);
        addHead(hx + bz[0] * 0.14, boomY - 0.82, hz + bz[1] * 0.14, bx, bz, green, true);
      }
    }
  }

  if (metalGeo.n) {
    const m = new THREE.Mesh(metalGeo.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.62 }));
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  if (bodyGeo.n) {
    const m = new THREE.Mesh(bodyGeo.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }));
    m.castShadow = true;
    g.add(m);
  }
  if (litGeo.n) g.add(new THREE.Mesh(litGeo.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })));

  return g;
}
