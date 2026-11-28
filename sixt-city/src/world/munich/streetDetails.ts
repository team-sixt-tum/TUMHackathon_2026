import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { inBox } from './crop';
import { buildChunkedInstances } from './chunkedInstances';
import { Ring } from './geometry';
import { Box, MunichRoad } from './types';

/* ================================================================ junctions & polylines */

export interface JunctionArm {
  road: MunichRoad;
  ox: number;
  oz: number;
  clearance: number;
}

export interface Junction {
  key: string;
  x: number;
  z: number;
  r: number;
  arms: JunctionArm[];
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
      const push = (j: number) => {
        const dx = p[j * 2] - x, dz = p[j * 2 + 1] - z, l = Math.hypot(dx, dz);
        if (l > 0.01) arms.push({ road: e.road, ox: dx / l, oz: dz / l, clearance: 4 });
      };
      if (e.i > 0) push(e.i - 1);
      if (e.i < n - 1) push(e.i + 1);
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

function cutAtJunctions(road: MunichRoad, junctions: Map<string, Junction>, extra = 0): Ring[] {
  const p = road.p;
  const cum = cumulative(p);
  const n = cum.length, L = cum[n - 1];
  const gaps: Array<{ g0: number; g1: number }> = [];
  const armClear = (j: Junction, i: number, nb: number) => {
    const dx = p[nb * 2] - p[i * 2], dz = p[nb * 2 + 1] - p[i * 2 + 1], l = Math.hypot(dx, dz) || 1;
    return clearanceAlong(j, dx / l, dz / l);
  };
  for (let i = 0; i < n; i++) {
    const j = junctions.get(key(p[i * 2], p[i * 2 + 1]));
    if (!j) continue;
    gaps.push({
      g0: cum[i] - (i > 0 ? armClear(j, i, i - 1) : j.r) - extra,
      g1: cum[i] + (i < n - 1 ? armClear(j, i, i + 1) : j.r) + extra,
    });
  }
  gaps.sort((a, b) => a.g0 - b.g0);
  const pieces: Ring[] = [];
  let s = 0;
  for (const g of gaps) {
    if (g.g0 > s + 1.2) pieces.push(subPolyline(p, cum, s, Math.min(g.g0, L)));
    if (g.g1 > s) s = g.g1;
  }
  if (L > s + 1.2) pieces.push(subPolyline(p, cum, s, L));
  return pieces;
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
    for (const p of cutAtJunctions(r, o.junctions, 3)) {
      const cum = cumulative(p), L = cum[cum.length - 1];
      const step = isRoyal ? 26 : 32;
      for (let s = 6; s < L - 4; s += step) {
        const pt = pointAt(p, cum, s);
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
