import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { inBox } from './crop';
import { buildChunkedInstances } from './chunkedInstances';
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
        if (l > 0.01) arms.push({ road: e.road, ox: dx / l, oz: dz / l, incoming, wayLen, clearance: 4 });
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
  play: Box
): THREE.Mesh {
  const marks = new Flat(1);
  const white = new THREE.Color('#f7f7f2');
  const bright = new THREE.Color('#ffffff');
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

  const blocked = (x: number, z: number, ri: number, dx: number, dz: number, anyOther: boolean, margin = 0.2) => {
    const bucket = grid.get(cKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!bucket) return false;
    const myPrio = prioOf[ri];
    for (const s of bucket) {
      if (s.ri === ri) continue;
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

  const arrow = (x: number, z: number, dx: number, dz: number, off: number) => {
    const nx = -dz, nz = dx, cx = x + nx * off, cz = z + nz * off;
    const pt = (o: number, s: number) => [cx + nx * o + dx * s, cz + nz * o + dz * s];
    const s0 = pt(-0.17, -2.0), s1 = pt(0.17, -2.0), s2 = pt(0.17, 0.55), s3 = pt(-0.17, 0.55);
    const tip = pt(0, 2.05), lw = pt(-0.58, 0.45), rw = pt(0.58, 0.45);
    marks.tri(s0[0], s0[1], s1[0], s1[1], s2[0], s2[1], bright);
    marks.tri(s0[0], s0[1], s2[0], s2[1], s3[0], s3[1], bright);
    marks.tri(lw[0], lw[1], rw[0], rw[1], tip[0], tip[1], bright);
  };

  const line = (
    p: Ring, cum: number[], L: number, ri: number, width: number, off: number,
    col: THREE.Color, anyOther: boolean, dashed: boolean
  ) => {
    const hw = width * 0.5, step = dashed ? 1.7 : 2.2, period = 7.8;
    const steps = Math.max(1, Math.ceil(L / step));
    let prev = false, plx = 0, plz = 0, prx = 0, prz = 0;
    for (let k = 0; k <= steps; k++) {
      const s = Math.min(L, (k / steps) * L);
      if (dashed && s % period > 3.4) { prev = false; continue; }
      const pt = pointAt(p, cum, s);
      if (!inBox(pt.x, pt.z, markBox)) { prev = false; continue; }
      const nx = -pt.dz, nz = pt.dx, cx = pt.x + nx * off, cz = pt.z + nz * off;
      if (blocked(cx, cz, ri, pt.dx, pt.dz, anyOther)) { prev = false; continue; }
      const lx = cx + nx * hw, lz = cz + nz * hw, rx = cx - nx * hw, rz = cz - nz * hw;
      if (prev && Math.hypot(lx - plx, lz - plz) < step * 2.6 && Math.hypot(rx - prx, rz - prz) < step * 2.6) {
        marks.tri(plx, plz, prx, prz, lx, lz, col);
        marks.tri(prx, prz, rx, rz, lx, lz, col);
      }
      plx = lx; plz = lz; prx = rx; prz = rz; prev = true;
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
          line(p, cum, L, ri, 0.17, 0.18, bright, false, false);
          line(p, cum, L, ri, 0.17, -0.18, bright, false, false);
        } else {
          const lead = Math.min(8, L * 0.25);
          const sA = piece.startJ && L > 13 ? lead : 0;
          const sB = piece.endJ && L > 13 ? L - lead : L;
          const drawSub = (a: number, b: number, dashed: boolean) => {
            const sub = subPolyline(p, cum, a, b), sc = cumulative(sub);
            line(sub, sc, sc[sc.length - 1], ri, dashed ? 0.15 : 0.16, 0, dashed ? white : bright, false, dashed);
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

      if ((main && r.w >= 5.2) || r.w >= 6.8) {
        line(p, cum, L, ri, 0.15, edge, white, true, false);
        line(p, cum, L, ri, 0.15, -edge, white, true, false);
      }

      if (main || r.w >= 6.8) {
        const stations: number[] = [];
        if (piece.endJ && L > 10) stations.push(L - 4.8);
        if (piece.startJ && !r.o && L > 10) stations.push(4.8);
        if (!stations.length && L >= 12) stations.push(L * 0.5);
        for (let s = 22; s < L - 16; s += 40) if (stations.every((a) => Math.abs(a - s) > 16)) stations.push(s);
        for (const s of stations) {
          const pt = pointAt(p, cum, s);
          if (!inBox(pt.x, pt.z, play)) continue;
          const nx = -pt.dz, nz = pt.dx;
          if (!piece.startJ || s > 7 || L < 15 || r.o) {
            for (const o of fwdOffs) if (!blocked(pt.x + nx * o, pt.z + nz * o, ri, pt.dx, pt.dz, false, -0.4)) arrow(pt.x, pt.z, pt.dx, pt.dz, o);
          }
          if (!r.o && (!piece.endJ || s < L - 7 || L < 15)) {
            for (const o of bwdOffs) if (!blocked(pt.x + nx * o, pt.z + nz * o, ri, -pt.dx, -pt.dz, false, -0.4)) arrow(pt.x, pt.z, -pt.dx, -pt.dz, -o);
          }
        }
      }

      if (piece.endJ && !piece.endSig && L > 5) {
        const e = pointAt(p, cum, L - 0.5);
        if (inBox(e.x, e.z, play) && !blocked(e.x, e.z, ri, e.dx, e.dz, true, 0.3)) quad(e.x, e.z, e.dx, e.dz, 0.52, r.o ? -edge : 0.28, edge, bright);
      }
      if (piece.startJ && !piece.startSig && !r.o && L > 5) {
        const s0 = pointAt(p, cum, 0.5);
        if (inBox(s0.x, s0.z, play) && !blocked(s0.x, s0.z, ri, -s0.dx, -s0.dz, true, 0.3)) quad(s0.x, s0.z, s0.dx, s0.dz, 0.52, -edge, -0.28, bright);
      }
    }
  }

  // Zebra pedestrian crossings & stop lines at every signalized intersection arm
  const crosswalks: Array<[number, number]> = [];
  for (const j of sig.list) {
    for (const a of j.arms) {
      if (a.road.c > 2 || a.road.w < 5.0 || a.wayLen < 11) continue;
      const ri = roadIdxMap.get(a.road) ?? -1;
      const cx = j.x + a.ox * (a.clearance + 1.8), cz = j.z + a.oz * (a.clearance + 1.8);
      if (crosswalks.some(([px, pz]) => Math.hypot(px - cx, pz - cz) < 8.5)) continue;
      if (ri >= 0 && blocked(cx, cz, ri, a.ox, a.oz, true, 0.4)) continue;
      crosswalks.push([cx, cz]);

      const hw = a.road.w / 2, edge = hw - 0.3;
      for (let o = -hw + 0.5; o <= hw - 0.5; o += 0.96) quad(cx, cz, a.ox, a.oz, 3.2, o, o + 0.5, bright);
      if (a.incoming) {
        const sx = j.x + a.ox * (a.clearance + 5.0), sz = j.z + a.oz * (a.clearance + 5.0);
        if (ri < 0 || !blocked(sx, sz, ri, -a.ox, -a.oz, true, 0.4)) {
          quad(sx, sz, -a.ox, -a.oz, 0.6, a.road.o ? -edge : 0.28, edge, bright);
        }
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
  return marks.mesh(mat, 6, 0.022);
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
    const isRoyal = Boolean(r.n && HISTORIC_BOULEVARDS.has(r.n));
    let side = 1;
    for (const piece of cutAtJunctions(r, o.junctions, 3)) {
      const cum = cumulative(piece.p), L = cum[cum.length - 1];
      const step = isRoyal ? 26 : 32;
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
  const glassMat = new THREE.MeshStandardMaterial({ color: '#fff4d6', emissive: '#ffcf86', emissiveIntensity: 0.42, roughness: 0.2 });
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
      buildChunkedInstances(
        [
          { geometry: poleG, material: poleMat },
          { geometry: armG, material: poleMat },
          { geometry: headG, material: glassMat, castShadow: false },
        ],
        instances
      )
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
      buildChunkedInstances(
        [
          { geometry: baseG, material: ironMat },
          { geometry: shaftG, material: ironMat },
          { geometry: crossG, material: ironMat },
          { geometry: globeL, material: glassMat, castShadow: false },
          { geometry: globeR, material: glassMat, castShadow: false },
          { geometry: capL, material: ironMat },
          { geometry: capR, material: ironMat },
        ],
        instances
      )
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

  // ---------------------------------------------------------------- map-edge barriers
  const barriers: Array<{ x: number; z: number; yaw: number }> = [];
  const unit = 2.4;
  for (const r of o.roads) {
    if (r.c > 3) continue;
    for (let i = 0; i < r.p.length - 2; i += 2) {
      const ax = r.p[i], az = r.p[i + 1], bx = r.p[i + 2], bz = r.p[i + 3];
      const ain = inBox(ax, az, o.play);
      if (ain === inBox(bx, bz, o.play)) continue;
      let lo = 0, hi = 1;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2;
        if (inBox(ax + (bx - ax) * mid, az + (bz - az) * mid, o.play) === ain) lo = mid; else hi = mid;
      }
      const l = Math.hypot(bx - ax, bz - az) || 1, t = ain ? lo : hi;
      const cx = ax + (bx - ax) * t, cz = az + (bz - az) * t;
      const nx = -(bz - az) / l, nz = (bx - ax) / l;
      const count = Math.max(1, Math.ceil((r.w + 1.2) / unit));
      for (let k = 0; k < count; k++) {
        const off = (k - (count - 1) / 2) * unit;
        barriers.push({ x: cx + nx * off, z: cz + nz * off, yaw: Math.atan2(nx, nz) });
      }
    }
  }
  if (barriers.length) {
    const stripe = document.createElement('canvas');
    stripe.width = 256; stripe.height = 32;
    const sctx = stripe.getContext('2d')!;
    sctx.fillStyle = '#f4f4f0'; sctx.fillRect(0, 0, 256, 32);
    sctx.fillStyle = '#d7261e';
    for (let x = -32; x < 256; x += 48) {
      sctx.beginPath(); sctx.moveTo(x, 32); sctx.lineTo(x + 24, 0); sctx.lineTo(x + 48, 0); sctx.lineTo(x + 24, 32); sctx.fill();
    }
    const tex = new THREE.CanvasTexture(stripe);
    tex.colorSpace = THREE.SRGBColorSpace;
    const boards = new THREE.InstancedMesh(new THREE.BoxGeometry(unit - 0.1, 0.32, 0.06).translate(0, 0.95, 0), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), barriers.length);
    const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 1, 0.5).translate(-unit / 2 + 0.15, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#d7261e', roughness: 0.6 }), barriers.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    barriers.forEach((b, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, b.yaw - Math.PI / 2);
      m.compose(v.set(b.x, 0, b.z), q, one);
      boards.setMatrixAt(i, m); legs.setMatrixAt(i, m);
    });
    for (const im of [boards, legs]) { im.castShadow = true; im.frustumCulled = false; g.add(im); }
  }

  return g;
}
