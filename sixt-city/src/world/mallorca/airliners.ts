import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { buildChunkedInstances } from '../munich/chunkedInstances';
import { inBox } from '../munich/crop';
import { hash, Ring } from '../munich/geometry';
import { Box } from '../munich/types';
import { AeroStand } from './types';

/** Fuselage length of the base model (A320-sized narrow-body), nose at +Z */
const LEN = 37.6;
const R = 1.98;
/** fuselage centre-line height above the apron */
const CY = 3.15;
/** nose tip -> nose gear (the gear stops on the stand's stop bar) */
const NOSE_TO_GEAR = 5.2;

/** Fictional island airlines: tail + engine colour */
const LIVERIES = ['#0b2f6b', '#e2231a', '#ffcc00', '#00a3b4', '#ff5f00', '#2d2a6e', '#1c7c3a', '#7a1f5c', '#f2f2f2', '#14a0e0'];

export interface AirlinerSpot {
  x: number;
  z: number;
  /** nose direction */
  dx: number;
  dz: number;
  scale: number;
  livery: number;
}

/* ------------------------------------------------------------------ geometry */

function fuselageTexture(): THREE.CanvasTexture {
  // u (x) = round the fuselage (0 = belly, 0.5 = crown), v (y) = along it (top = nose)
  const W = 512;
  const H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f7f7f5';
  ctx.fillRect(0, 0, W, H);
  // light grey belly
  const belly = ctx.createLinearGradient(0, 0, W, 0);
  belly.addColorStop(0, 'rgba(160,166,174,1)');
  belly.addColorStop(0.16, 'rgba(160,166,174,0)');
  belly.addColorStop(0.84, 'rgba(160,166,174,0)');
  belly.addColorStop(1, 'rgba(160,166,174,1)');
  ctx.fillStyle = belly;
  ctx.fillRect(0, 0, W, H);
  const vy = (z: number) => H * (1 - (z + LEN / 2) / LEN);
  // cabin windows on both sides (y = +0.3 r)
  for (const u of [0.298, 0.702]) {
    // thin grey cheat line under the windows
    ctx.fillStyle = 'rgba(70, 92, 120, 0.55)';
    ctx.fillRect(u * W - 3, vy(14), 6, vy(-12) - vy(14));
    ctx.fillStyle = '#1c232c';
    for (let z = -11.5; z < 12.8; z += 0.53) {
      ctx.fillRect(u * W - 4, vy(z) - 6, 8, 10);
    }
    // doors
    ctx.strokeStyle = 'rgba(80,86,96,0.8)';
    ctx.lineWidth = 2;
    for (const z of [13.6, 9.6, -13.2]) ctx.strokeRect(u * W - 13, vy(z) - 26, 26, 46);
  }
  // cockpit windscreen
  ctx.fillStyle = '#141a22';
  ctx.beginPath();
  ctx.moveTo(W * 0.37, vy(16.1));
  ctx.lineTo(W * 0.63, vy(16.1));
  ctx.lineTo(W * 0.58, vy(17.15));
  ctx.lineTo(W * 0.42, vy(17.15));
  ctx.closePath();
  ctx.fill();
  // fictional airline title above the windows
  ctx.save();
  ctx.fillStyle = '#18305e';
  ctx.font = '900 54px Inter, Arial Black, sans-serif';
  ctx.textAlign = 'center';
  for (const [u, rot] of [[0.37, Math.PI / 2], [0.63, -Math.PI / 2]] as Array<[number, number]>) {
    ctx.save();
    ctx.translate(u * W, vy(4));
    ctx.rotate(rot);
    ctx.fillText('ISLA AIR', 0, 18);
    ctx.restore();
  }
  ctx.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function fuselageGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const n = 90;
  for (let i = 0; i <= n; i++) {
    const z = -LEN / 2 + (i / n) * LEN;
    let r = R;
    const tail = -LEN / 2 + 8.2;
    const nose = LEN / 2 - 5.6;
    if (z < tail) {
      const t = (tail - z) / 8.2;
      r = R * Math.max(0.12, 1 - t * t * 0.86);
    } else if (z > nose) {
      const t = (z - nose) / 5.6;
      r = R * Math.sqrt(Math.max(0, 1 - t * t * 0.985));
    }
    if (i === 0 || i === n) r = 0.001;
    pts.push(new THREE.Vector2(r, z));
  }
  const g = new THREE.LatheGeometry(pts, 28);
  // lathe axis (+y) -> fuselage axis (+z, nose forward); u = round the fuselage, v = along it
  g.rotateX(Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    const z = p.getZ(i);
    // upswept tail cone
    const tail = -LEN / 2 + 9;
    if (z < tail) {
      const t = (tail - z) / 9;
      if (y < 0) y *= 1 - 0.55 * t;
      y += 1.05 * t * t;
    }
    // droop of the nose
    const nose = LEN / 2 - 4;
    if (z > nose) y -= ((z - nose) / 4) ** 2 * 0.35;
    p.setXYZ(i, x, y + CY, z);
  }
  g.computeVertexNormals();
  return g;
}

/** Tapered, swept slab from root (t = 0) to tip (t = 1) along `dir` */
function surface(
  span: number,
  rootChord: number,
  tipChord: number,
  sweep: number,
  thick: number,
  mapPoint: (t: number, along: number, thickness: number) => THREE.Vector3
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 1, 1);
  g.translate(0.5, 0, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getX(i);
    const chord = rootChord + (tipChord - rootChord) * t;
    const along = p.getZ(i) * chord - sweep * t;
    const th = p.getY(i) * thick * (1 - 0.55 * t);
    const v = mapPoint(t * span, along, th);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const ng = g.toNonIndexed();
  ng.deleteAttribute('uv');
  ng.computeVertexNormals();
  return ng;
}

function flipWinding(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i += 3) {
    const x = p.getX(i + 1);
    const y = p.getY(i + 1);
    const z = p.getZ(i + 1);
    p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    p.setXYZ(i + 2, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function colored(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = ng.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return ng;
}

/** Wings, stabilisers, pylons and landing gear (vertex coloured) */
function airframeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wingY = CY - 1.25;
  const dihedral = Math.tan((5.5 * Math.PI) / 180);
  for (const side of [1, -1]) {
    const wing = surface(16.4, 6.4, 1.6, 6.4, 0.42, (s, along, th) => new THREE.Vector3(side * (1.2 + s), wingY + th + s * dihedral, 1.2 + along));
    parts.push(colored(side < 0 ? flipWinding(wing) : wing, '#d9dde2'));
    // winglet
    const tipX = side * 17.6;
    const winglet = surface(2.1, 1.5, 0.7, 0.9, 0.12, (s, along, th) => new THREE.Vector3(tipX + side * th, wingY + 16.4 * dihedral + s, 1.2 - 6.4 + along + 0.7));
    parts.push(colored(side < 0 ? winglet : flipWinding(winglet), '#d9dde2'));
    const stab = surface(6.1, 3.7, 1.5, 2.6, 0.22, (s, along, th) => new THREE.Vector3(side * (0.4 + s), CY + 1.0 + th + s * 0.1, -LEN / 2 + 4.6 + along));
    parts.push(colored(side < 0 ? flipWinding(stab) : stab, '#d9dde2'));
    // pylon
    const pylon = new THREE.BoxGeometry(0.35, 0.9, 3.4);
    pylon.translate(side * 5.7, wingY - 0.1 + 5.7 * dihedral * 0.5, 2.3);
    parts.push(colored(pylon, '#c9ced4'));
    // engine intake face
    const intake = new THREE.CircleGeometry(0.92, 18);
    intake.translate(side * 5.7, 1.62, 4.62);
    parts.push(colored(intake, '#1a1d22'));
    // main gear: strut + two wheels
    const strut = new THREE.CylinderGeometry(0.12, 0.12, 1.6, 6);
    strut.translate(side * 3.8, 1.35, -1.2);
    parts.push(colored(strut, '#9aa0a8'));
    for (const dz of [-0.45, 0.45]) {
      const w = new THREE.CylinderGeometry(0.58, 0.58, 0.42, 12);
      w.rotateZ(Math.PI / 2);
      w.translate(side * 3.8, 0.58, -1.2 + dz);
      parts.push(colored(w, '#202226'));
    }
  }
  const noseStrut = new THREE.CylinderGeometry(0.1, 0.1, 1.5, 6);
  noseStrut.translate(0, 1.15, LEN / 2 - NOSE_TO_GEAR);
  parts.push(colored(noseStrut, '#9aa0a8'));
  const noseWheel = new THREE.CylinderGeometry(0.38, 0.38, 0.5, 10);
  noseWheel.rotateZ(Math.PI / 2);
  noseWheel.translate(0, 0.38, LEN / 2 - NOSE_TO_GEAR);
  parts.push(colored(noseWheel, '#202226'));
  // anti-collision beacons
  const beacon = new THREE.SphereGeometry(0.16, 6, 4);
  beacon.translate(0, CY + R + 0.05, 0);
  parts.push(colored(beacon, '#ff2a1a'));
  return mergeGeometries(parts, false)!;
}

/** Fin + engine nacelles: painted in the airline colour (instance colour) */
function liveryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const fin = surface(6.4, 6.0, 2.4, 4.3, 0.32, (s, along, th) => new THREE.Vector3(th, CY + R - 0.5 + s, -LEN / 2 + 7.3 + along));
  parts.push(fin);
  for (const side of [1, -1]) {
    const nac = new THREE.CylinderGeometry(1.0, 0.82, 4.1, 18, 1, true);
    nac.rotateX(Math.PI / 2);
    nac.translate(side * 5.7, 1.62, 2.6);
    const ng = nac.toNonIndexed();
    ng.deleteAttribute('uv');
    parts.push(ng);
  }
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ placement */

/**
 * One aircraft per usable stand: the nose gear stops on the stand line's end (the straight
 * final part of the lead-in), the fuselage points along it. Every few stands stay empty.
 */
export function airlinerSpots(stands: AeroStand[], view: Box, nearTerminal: (x: number, z: number) => number): AirlinerSpot[] {
  const out: AirlinerSpot[] = [];
  stands.forEach((s, i) => {
    const p = s.p;
    const n = p.length / 2;
    if (n < 2) return;
    // which end is the stop point: the end next to the terminal (contact stands), otherwise the
    // end of the longest straight segment
    const segLen = (k: number) => Math.hypot(p[k * 2 + 2] - p[k * 2], p[k * 2 + 3] - p[k * 2 + 1]);
    const first = segLen(0);
    const last = segLen(n - 2);
    const dA = nearTerminal(p[0], p[1]);
    const dB = nearTerminal(p[n * 2 - 2], p[n * 2 - 1]);
    let endAtB: boolean;
    if (Math.min(dA, dB) < 70 && Math.abs(dA - dB) > 8) endAtB = dB < dA;
    else endAtB = last >= first;
    const ex = endAtB ? p[n * 2 - 2] : p[0];
    const ez = endAtB ? p[n * 2 - 1] : p[1];
    const qx = endAtB ? p[n * 2 - 4] : p[2];
    const qz = endAtB ? p[n * 2 - 3] : p[3];
    const l = Math.hypot(ex - qx, ez - qz);
    if (l < 1) return;
    const dx = (ex - qx) / l;
    const dz = (ez - qz) / l;
    const scale = 0.92 + hash(i * 7 + 3) * 0.24;
    const back = (LEN / 2 - NOSE_TO_GEAR) * scale;
    const x = ex - dx * back;
    const z = ez - dz * back;
    if (!inBox(x, z, view, -10)) return;
    if (hash(i * 13 + 1) < 0.18) return; // an empty stand now and then
    for (const o of out) if (Math.hypot(o.x - x, o.z - z) < 30) return;
    out.push({ x, z, dx, dz, scale, livery: Math.floor(hash(i * 31 + 5) * LIVERIES.length) });
  });
  return out;
}

export function buildAirliners(spots: AirlinerSpot[], physics: PhysicsWorld, collide: Box): THREE.Group {
  const body = fuselageGeometry();
  const frame = airframeGeometry();
  const livery = liveryGeometry();
  const bodyMat = new THREE.MeshStandardMaterial({ map: fuselageTexture(), roughness: 0.32, metalness: 0.15 });
  const frameMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide });
  const liveryMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.38, metalness: 0.1, side: THREE.DoubleSide });
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const instances = spots.map((s) => {
    const yaw = Math.atan2(s.dx, s.dz);
    q.setFromAxisAngle(up, yaw);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(s.x, 0, s.z), q, new THREE.Vector3(s.scale, s.scale, s.scale));
    if (inBox(s.x, s.z, collide)) {
      // fuselage (incl. the gear underneath) and both engines
      physics.addStaticBox(s.x, 2.9 * s.scale, s.z, R * s.scale, 2.3 * s.scale, (LEN / 2 - 1.5) * s.scale, 0.4, 0.05, yaw);
      for (const side of [1, -1]) {
        const ex = s.x + (Math.cos(yaw) * side * 5.7 + Math.sin(yaw) * 2.6) * s.scale;
        const ez = s.z + (-Math.sin(yaw) * side * 5.7 + Math.cos(yaw) * 2.6) * s.scale;
        physics.addStaticBox(ex, 1.62 * s.scale, ez, 1.0 * s.scale, 1.0 * s.scale, 2.1 * s.scale, 0.4, 0.05, yaw);
      }
    }
    return { matrices: [m, m, m], color: new THREE.Color(LIVERIES[s.livery]) };
  });
  const group = buildChunkedInstances(
    [
      { geometry: body, material: bodyMat, castShadow: true, receiveShadow: true, useInstanceColor: false },
      { geometry: frame, material: frameMat, castShadow: true, receiveShadow: true, useInstanceColor: false },
      { geometry: livery, material: liveryMat, castShadow: true, receiveShadow: false, useInstanceColor: true },
    ],
    instances,
    400
  );
  group.name = 'Airliners';
  return group;
}

/* ------------------------------------------------------------------ boarding bridges */

/** Glass-sided telescopic boarding bridges on a rotunda post with a wheeled drive column */
export function buildJetBridges(bridges: Ring[], view: Box, physics: PhysicsWorld, collide: Box): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, yaw: number, color: string) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.rotateY(yaw);
    g.translate(x, y, z);
    parts.push(colored(g, color));
  };
  const cyl = (r: number, h: number, x: number, y: number, z: number, color: string) => {
    const g = new THREE.CylinderGeometry(r, r, h, 10);
    g.translate(x, y, z);
    parts.push(colored(g, color));
  };
  for (const b of bridges) {
    let inside = false;
    for (let i = 0; i < b.length; i += 2) if (inBox(b[i], b[i + 1], view)) inside = true;
    if (!inside) continue;
    for (let i = 0; i + 3 < b.length; i += 2) {
      const ax = b[i];
      const az = b[i + 1];
      const bx = b[i + 2];
      const bz = b[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      const yaw = Math.atan2(bx - ax, bz - az);
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      box(2.9, 2.9, len + 0.2, mx, 5.0, mz, yaw, '#c7ccd2');
      // window band
      box(3.0, 0.8, len, mx, 5.35, mz, yaw, '#2a3542');
      box(3.05, 0.18, len + 0.25, mx, 6.55, mz, yaw, '#e9ecef');
    }
    // drive column with bogie near the aircraft end
    const n = b.length;
    const ex = b[n - 2] * 0.8 + b[n - 4] * 0.2;
    const ez = b[n - 1] * 0.8 + b[n - 3] * 0.2;
    cyl(0.32, 3.6, ex, 1.8, ez, '#8d939b');
    box(2.6, 0.7, 1.2, ex, 0.45, ez, 0, '#3a3e45');
    // rotunda column at the terminal end
    cyl(0.6, 3.6, b[0], 1.8, b[1], '#9aa0a8');
    if (inBox(ex, ez, collide)) physics.addStaticCylinder(ex, 1.8, ez, 1.8, 0.7);
    if (inBox(b[0], b[1], collide)) physics.addStaticCylinder(b[0], 1.8, b[1], 1.8, 0.7);
  }
  const group = new THREE.Group();
  group.name = 'JetBridges';
  if (!parts.length) return group;
  const g = mergeGeometries(parts, false)!;
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}
