import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { inBox } from './crop';
import { Flat, Ring } from './geometry';
import { Box, MunichRoad } from './types';

/* ================================================================ junctions */

export interface Junction {
  x: number;
  z: number;
  /** clearance radius: markings stop here */
  r: number;
  /** roads meeting here, with the direction pointing away from the junction */
  arms: Array<{ road: MunichRoad; ox: number; oz: number }>;
}

const key = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

/**
 * Finds real intersections of drivable roads (shared OSM nodes). Two ways that simply continue
 * each other (same street split into several ways) are not a junction.
 */
export function findJunctions(roads: MunichRoad[]): Map<string, Junction> {
  const nodes = new Map<string, Array<{ road: MunichRoad; i: number; isEnd: boolean }>>();
  for (const road of roads) {
    if (road.c > 3) continue;
    const n = road.p.length / 2;
    for (let i = 0; i < n; i++) {
      const k = key(road.p[i * 2], road.p[i * 2 + 1]);
      let list = nodes.get(k);
      if (!list) nodes.set(k, (list = []));
      list.push({ road, i, isEnd: i === 0 || i === n - 1 });
    }
  }
  const out = new Map<string, Junction>();
  for (const [k, list] of nodes) {
    if (list.length < 2) continue;
    // outgoing arms
    const arms: Junction['arms'] = [];
    for (const e of list) {
      const p = e.road.p;
      const n = p.length / 2;
      const x = p[e.i * 2];
      const z = p[e.i * 2 + 1];
      const push = (j: number) => {
        const dx = p[j * 2] - x;
        const dz = p[j * 2 + 1] - z;
        const l = Math.hypot(dx, dz);
        if (l > 0.01) arms.push({ road: e.road, ox: dx / l, oz: dz / l });
      };
      if (e.i > 0) push(e.i - 1);
      if (e.i < n - 1) push(e.i + 1);
    }
    if (arms.length < 3) {
      // two ways continuing into each other
      if (arms.length < 2) continue;
      const dot = arms[0].ox * arms[1].ox + arms[0].oz * arms[1].oz;
      if (dot < -0.8) continue;
    }
    const x = list[0].road.p[list[0].i * 2];
    const z = list[0].road.p[list[0].i * 2 + 1];
    let r = 0;
    for (const a of arms) r = Math.max(r, a.road.w / 2);
    out.set(k, { x, z, r: r + 1.2, arms });
  }
  return out;
}

/* ================================================================ polyline helpers */

function cumulative(p: Ring): number[] {
  const s = [0];
  for (let i = 2; i < p.length; i += 2) s.push(s[s.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
  return s;
}

function pointAt(p: Ring, cum: number[], s: number): { x: number; z: number; dx: number; dz: number } {
  const n = cum.length;
  let i = 0;
  while (i < n - 2 && cum[i + 1] < s) i++;
  const len = cum[i + 1] - cum[i] || 1e-6;
  const t = Math.max(0, Math.min(1, (s - cum[i]) / len));
  const dx = (p[i * 2 + 2] - p[i * 2]) / len;
  const dz = (p[i * 2 + 3] - p[i * 2 + 1]) / len;
  return { x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t, z: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t, dx, dz };
}

function subPolyline(p: Ring, cum: number[], s0: number, s1: number): Ring {
  const a = pointAt(p, cum, s0);
  const out: Ring = [a.x, a.z];
  for (let i = 1; i < cum.length - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(p[i * 2], p[i * 2 + 1]);
  const b = pointAt(p, cum, s1);
  out.push(b.x, b.z);
  return out;
}

export interface Piece {
  p: Ring;
  /** this piece starts / ends at a junction */
  startJ: boolean;
  endJ: boolean;
}

/** Splits a road into the pieces between junctions (junction areas removed, plus `extra` metres) */
export function cutAtJunctions(road: MunichRoad, junctions: Map<string, Junction>, extra = 0): Piece[] {
  const p = road.p;
  const cum = cumulative(p);
  const L = cum[cum.length - 1];
  const gaps: Array<[number, number]> = [];
  for (let i = 0; i < cum.length; i++) {
    const j = junctions.get(key(p[i * 2], p[i * 2 + 1]));
    if (j) gaps.push([cum[i] - j.r - extra, cum[i] + j.r + extra]);
  }
  gaps.sort((a, b) => a[0] - b[0]);
  const pieces: Piece[] = [];
  let s = 0;
  let startJ = false;
  for (const [g0, g1] of gaps) {
    if (g0 > s + 1.5) pieces.push({ p: subPolyline(p, cum, s, Math.min(g0, L)), startJ, endJ: true });
    if (g1 > s) {
      s = g1;
      startJ = true;
    }
  }
  if (L > s + 1.5) pieces.push({ p: subPolyline(p, cum, s, L), startJ, endJ: false });
  return pieces;
}

/* ================================================================ markings */

/** Lane lines that stop at junctions, solid edge lines, stop lines and zebra crossings */
export function buildMarkings(
  roads: MunichRoad[],
  rails: Ring[],
  junctions: Map<string, Junction>,
  play: Box
): THREE.Mesh {
  const marks = new Flat(1);
  const white = new THREE.Color('#ecebe4');
  const steel = new THREE.Color('#3a3c40');

  const bar = (x: number, z: number, dx: number, dz: number, along: number, a0: number, a1: number) => {
    // quad centred on (x, z): `along` metres in direction d, from offset a0 to a1 across (right = (-dz, dx))
    const nx = -dz;
    const nz = dx;
    const h = along / 2;
    const p = (o: number, s: number) => [x + nx * o + dx * s, z + nz * o + dz * s];
    const A = p(a0, -h);
    const B = p(a1, -h);
    const C = p(a1, h);
    const D = p(a0, h);
    marks.tri(A[0], A[1], B[0], B[1], C[0], C[1], white);
    marks.tri(A[0], A[1], C[0], C[1], D[0], D[1], white);
  };

  for (const r of roads) {
    const main = r.c === 2;
    if (!main && !(r.c === 1 && r.w >= 7.5)) continue;
    const lanes = r.l || Math.max(1, Math.round(r.w / 3.3));
    for (const piece of cutAtJunctions(r, junctions)) {
      const p = piece.p;
      if (r.o) {
        for (let k = 1; k < lanes; k++) marks.dashes(p, 0.14, white, -r.w / 2 + 0.3 + (k * (r.w - 0.6)) / lanes, 3, 6);
      } else if (lanes >= 4) {
        marks.ribbon(p, 0.16, white, 0, false); // solid centre on wide two-way roads
        marks.dashes(p, 0.13, white, r.w / 4, 3, 6);
        marks.dashes(p, 0.13, white, -r.w / 4, 3, 6);
      } else {
        marks.dashes(p, 0.15, white, 0, 3, 6);
      }
      if (main && r.w >= 6) {
        marks.ribbon(p, 0.13, white, r.w / 2 - 0.35, false);
        marks.ribbon(p, 0.13, white, -(r.w / 2 - 0.35), false);
      }
      // stop lines where traffic arrives at a junction (right-hand traffic)
      const cum = cumulative(p);
      const L = cum[cum.length - 1];
      const edge = r.w / 2 - 0.35;
      if (piece.endJ && L > 4) {
        const e = pointAt(p, cum, L - 0.4);
        if (inBox(e.x, e.z, play)) bar(e.x, e.z, e.dx, e.dz, 0.45, r.o ? -edge : 0.1, edge);
      }
      if (piece.startJ && !r.o && L > 4) {
        const s0 = pointAt(p, cum, 0.4);
        if (inBox(s0.x, s0.z, play)) bar(s0.x, s0.z, s0.dx, s0.dz, 0.45, -edge, -0.1);
      }
    }
  }

  // zebra crossings where footways cross drivable roads (playable area only)
  const drive = roads.filter((r) => r.c <= 2 && r.w >= 5.5);
  const done: Array<[number, number]> = [];
  for (const f of roads) {
    if (f.c !== 4) continue;
    for (let i = 0; i < f.p.length - 2; i += 2) {
      const ax = f.p[i];
      const az = f.p[i + 1];
      const bx = f.p[i + 2];
      const bz = f.p[i + 3];
      if (!inBox(ax, az, play) && !inBox(bx, bz, play)) continue;
      for (const r of drive) {
        for (let j = 0; j < r.p.length - 2; j += 2) {
          const cx = r.p[j];
          const cz = r.p[j + 1];
          const ex = r.p[j + 2] - cx;
          const ez = r.p[j + 3] - cz;
          const fx = bx - ax;
          const fz = bz - az;
          const den = fx * ez - fz * ex;
          if (Math.abs(den) < 1e-6) continue;
          const t = ((cx - ax) * ez - (cz - az) * ex) / den;
          const u = ((cx - ax) * fz - (cz - az) * fx) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const x = ax + fx * t;
          const z = az + fz * t;
          if (done.some(([px, pz]) => Math.hypot(px - x, pz - z) < 8)) continue;
          // not inside the junction box itself
          let inJunction = false;
          for (const jn of junctions.values()) {
            if (Math.abs(jn.x - x) < 30 && Math.abs(jn.z - z) < 30 && Math.hypot(jn.x - x, jn.z - z) < jn.r - 0.5) {
              inJunction = true;
              break;
            }
          }
          if (inJunction) continue;
          done.push([x, z]);
          const el = Math.hypot(ex, ez);
          const dx = ex / el;
          const dz = ez / el;
          for (let o = -r.w / 2 + 0.6; o <= r.w / 2 - 0.5; o += 1.0) bar(x, z, dx, dz, 3.2, o, o + 0.5);
        }
      }
    }
  }

  for (const t of rails) {
    marks.ribbon(t, 0.1, steel, 0.7175, false);
    marks.ribbon(t, 0.1, steel, -0.7175, false);
  }
  return marks.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1, depthWrite: false }), 6);
}

/* ================================================================ street furniture */

export interface FurnitureOptions {
  roads: MunichRoad[];
  junctions: Map<string, Junction>;
  play: Box;
  physics: PhysicsWorld;
  /** true if a circle is clear of buildings */
  isFree: (x: number, z: number, r: number) => boolean;
  /** true if the point is on some road's carriageway */
  onCarriageway: (x: number, z: number) => boolean;
  /** keep this area clear (SIXT stand) */
  keepClear?: { x: number; z: number; r: number } | null;
}

/** Munich-style street lamps, traffic lights at main junctions and barriers at the map edge */
export function buildStreetFurniture(o: FurnitureOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'StreetFurniture';
  const clear = (x: number, z: number) => !o.keepClear || Math.hypot(x - o.keepClear.x, z - o.keepClear.z) > o.keepClear.r;

  // ---------------------------------------------------------------- lamps
  const lamps: Array<{ x: number; z: number; yaw: number }> = [];
  for (const r of o.roads) {
    if (r.c < 1 || r.c > 2 || r.w < 5) continue;
    let side = 1;
    for (const piece of cutAtJunctions(r, o.junctions, 3)) {
      const cum = cumulative(piece.p);
      const L = cum[cum.length - 1];
      for (let s = 6; s < L - 4; s += 32) {
        const pt = pointAt(piece.p, cum, s);
        const nx = -pt.dz * side;
        const nz = pt.dx * side;
        const off = r.w / 2 + 0.9;
        const x = pt.x + nx * off;
        const z = pt.z + nz * off;
        side = -side;
        if (!inBox(x, z, o.play) || !clear(x, z)) continue;
        if (o.onCarriageway(x, z) || !o.isFree(x, z, 0.8)) continue;
        if (lamps.some((l) => Math.abs(l.x - x) < 8 && Math.abs(l.z - z) < 8)) continue;
        lamps.push({ x, z, yaw: Math.atan2(-nx, -nz) }); // head points to the road
      }
    }
  }
  if (lamps.length) {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#2d3a32', roughness: 0.55, metalness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: '#fff4d6', emissive: '#ffcf86', emissiveIntensity: 0.35, roughness: 0.2 });
    const poleG = new THREE.CylinderGeometry(0.06, 0.1, 5.4, 8);
    poleG.translate(0, 2.7, 0);
    const armG = new THREE.BoxGeometry(0.06, 0.06, 0.9);
    armG.translate(0, 5.25, 0.45);
    const headG = new THREE.CylinderGeometry(0.18, 0.28, 0.45, 6);
    headG.translate(0, 5.0, 0.9);
    const poles = new THREE.InstancedMesh(poleG, poleMat, lamps.length);
    const arms = new THREE.InstancedMesh(armG, poleMat, lamps.length);
    const heads = new THREE.InstancedMesh(headG, glassMat, lamps.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    lamps.forEach((l, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, l.yaw);
      m.compose(v.set(l.x, 0, l.z), q, one);
      poles.setMatrixAt(i, m);
      arms.setMatrixAt(i, m);
      heads.setMatrixAt(i, m);
      o.physics.addStaticCylinder(l.x, 1.5, l.z, 1.5, 0.14);
    });
    for (const im of [poles, arms, heads]) {
      im.castShadow = true;
      im.frustumCulled = false;
      g.add(im);
    }
  }

  // ---------------------------------------------------------------- traffic lights
  const signals: Array<{ x: number; z: number; yaw: number; green: boolean }> = [];
  for (const j of o.junctions.values()) {
    if (!inBox(j.x, j.z, o.play) || !clear(j.x, j.z)) continue;
    const mainArms = j.arms.filter((a) => a.road.c === 2);
    if (mainArms.length < 2 || j.arms.length < 3) continue;
    const ax = mainArms[0].ox;
    const az = mainArms[0].oz;
    for (const a of j.arms) {
      if (a.road.c > 2) continue;
      // pole on the right kerb of traffic arriving from this arm (heading = -out; right = (oz, -ox))
      const d = j.r + 0.6;
      const x = j.x + a.ox * d + a.oz * (a.road.w / 2 + 0.5);
      const z = j.z + a.oz * d - a.ox * (a.road.w / 2 + 0.5);
      if (!o.isFree(x, z, 0.5)) continue;
      signals.push({ x, z, yaw: Math.atan2(a.ox, a.oz), green: Math.abs(a.ox * ax + a.oz * az) > 0.7 });
    }
  }
  if (signals.length) {
    const greyMat = new THREE.MeshStandardMaterial({ color: '#3b3f44', roughness: 0.5, metalness: 0.6 });
    const boxMat = new THREE.MeshStandardMaterial({ color: '#15171a', roughness: 0.6 });
    const poleG = new THREE.CylinderGeometry(0.07, 0.08, 3.4, 8);
    poleG.translate(0, 1.7, 0);
    const boxG = new THREE.BoxGeometry(0.34, 0.95, 0.24);
    boxG.translate(0, 3.0, 0.15);
    const lightG = new THREE.CircleGeometry(0.1, 12);
    const poles = new THREE.InstancedMesh(poleG, greyMat, signals.length);
    const boxes = new THREE.InstancedMesh(boxG, boxMat, signals.length);
    const lit = new THREE.InstancedMesh(lightG, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), signals.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    const red = new THREE.Color(2.4, 0.15, 0.1);
    const green = new THREE.Color(0.2, 2.2, 0.6);
    signals.forEach((s, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, s.yaw);
      m.compose(v.set(s.x, 0, s.z), q, one);
      poles.setMatrixAt(i, m);
      boxes.setMatrixAt(i, m);
      // light disc on the front face: red on top, green at the bottom
      const local = new THREE.Vector3(0, s.green ? 2.72 : 3.28, 0.275).applyQuaternion(q);
      m.compose(v.set(s.x + local.x, local.y, s.z + local.z), q, one);
      lit.setMatrixAt(i, m);
      lit.setColorAt(i, s.green ? green : red);
      o.physics.addStaticCylinder(s.x, 1.5, s.z, 1.5, 0.12);
    });
    for (const im of [poles, boxes, lit]) {
      im.castShadow = im !== lit;
      im.frustumCulled = false;
      g.add(im);
    }
  }

  // ---------------------------------------------------------------- barriers at the map edge
  const barriers: Array<{ x: number; z: number; yaw: number }> = [];
  const crossings: Array<{ x: number; z: number; dx: number; dz: number; w: number }> = [];
  const B = o.play;
  for (const r of o.roads) {
    if (r.c > 3) continue;
    for (let i = 0; i < r.p.length - 2; i += 2) {
      const ax = r.p[i];
      const az = r.p[i + 1];
      const bx = r.p[i + 2];
      const bz = r.p[i + 3];
      const ain = inBox(ax, az, B);
      if (ain === inBox(bx, bz, B)) continue;
      // bisect for the boundary point
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2;
        const inside = inBox(ax + (bx - ax) * mid, az + (bz - az) * mid, B);
        if (inside === ain) lo = mid;
        else hi = mid;
      }
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const t = ain ? lo : hi;
      crossings.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / l, dz: (bz - az) / l, w: r.w });
    }
  }
  const unit = 2.4;
  for (const c of crossings) {
    const n = Math.max(1, Math.ceil((c.w + 1.2) / unit));
    const nx = -c.dz;
    const nz = c.dx;
    for (let k = 0; k < n; k++) {
      const off = (k - (n - 1) / 2) * unit;
      barriers.push({ x: c.x + nx * off, z: c.z + nz * off, yaw: Math.atan2(nx, nz) });
    }
  }
  if (barriers.length) {
    const stripe = document.createElement('canvas');
    stripe.width = 256;
    stripe.height = 32;
    const sctx = stripe.getContext('2d')!;
    sctx.fillStyle = '#f4f4f0';
    sctx.fillRect(0, 0, 256, 32);
    sctx.fillStyle = '#d7261e';
    for (let x = -32; x < 256; x += 48) {
      sctx.beginPath();
      sctx.moveTo(x, 32);
      sctx.lineTo(x + 24, 0);
      sctx.lineTo(x + 48, 0);
      sctx.lineTo(x + 24, 32);
      sctx.fill();
    }
    const tex = new THREE.CanvasTexture(stripe);
    tex.colorSpace = THREE.SRGBColorSpace;
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    const legMat = new THREE.MeshStandardMaterial({ color: '#d7261e', roughness: 0.6 });
    // local x = across the road
    const boardG = new THREE.BoxGeometry(unit - 0.1, 0.32, 0.06);
    boardG.translate(0, 0.95, 0);
    const legG = new THREE.BoxGeometry(0.06, 1.0, 0.5);
    legG.translate(-unit / 2 + 0.15, 0.5, 0);
    const boards = new THREE.InstancedMesh(boardG, boardMat, barriers.length);
    const legs = new THREE.InstancedMesh(legG, legMat, barriers.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    barriers.forEach((b, i) => {
      // local +x along (sin(yaw), cos(yaw)) rotated: we want local x along the across-road axis
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, b.yaw - Math.PI / 2);
      m.compose(v.set(b.x, 0, b.z), q, one);
      boards.setMatrixAt(i, m);
      legs.setMatrixAt(i, m);
    });
    for (const im of [boards, legs]) {
      im.castShadow = true;
      im.frustumCulled = false;
      g.add(im);
    }
  }

  return g;
}
