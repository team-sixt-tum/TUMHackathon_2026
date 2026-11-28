import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { buildChunkedInstances } from '../munich/chunkedInstances';
import { inBox } from '../munich/crop';
import { canvasTexture, Flat, hash, inPoly, Ring, ringArea, speckle } from '../munich/geometry';
import { Box } from '../munich/types';
import { ParkingLot } from './types';

export interface LotOptions {
  lots: ParkingLot[];
  view: Box;
  collide: Box;
  physics: PhysicsWorld;
  isFree: (x: number, z: number, r: number) => boolean;
  /** a drivable road runs here (no parked cars, no bay paint) */
  onCarriageway: (x: number, z: number) => boolean;
  keepClear: Array<{ x: number; z: number; r: number }>;
}

const CAR_COLORS = ['#f4f4f2', '#1d1f24', '#9aa0a8', '#c8ccd2', '#2b4a7a', '#8a1c1c', '#5a6068', '#e8e2d2', '#0f3b2e', '#b8862f', '#ffffff', '#3d3f45'];

/** Low-poly parked car (body + glasshouse + wheels), 4.5 m long, nose at +Z */
function parkedCarGeometry(): { body: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const body = new THREE.BoxGeometry(1.8, 0.72, 4.45, 1, 1, 1);
  body.translate(0, 0.62, 0);
  const p = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    // rounded-off nose and tail tops
    if (p.getY(i) > 0.9) p.setZ(i, p.getZ(i) * 0.94);
  }
  body.computeVertexNormals();
  const cabin = new THREE.BoxGeometry(1.6, 0.56, 2.3);
  const cp = cabin.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    if (cp.getY(i) > 0) {
      cp.setZ(i, cp.getZ(i) * 0.72 - 0.1);
      cp.setX(i, cp.getX(i) * 0.9);
    }
  }
  cabin.translate(0, 1.25, -0.25);
  cabin.computeVertexNormals();
  const wheels: THREE.BufferGeometry[] = [];
  for (const x of [-0.82, 0.82]) {
    for (const z of [-1.4, 1.38]) {
      const w = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10);
      w.rotateZ(Math.PI / 2);
      w.translate(x, 0.33, z);
      wheels.push(w);
    }
  }
  const glass = mergeGeometries([cabin.toNonIndexed(), ...wheels.map((w) => w.toNonIndexed())], false)!;
  return { body: body.toNonIndexed(), glass };
}

/**
 * Surface car parks: asphalt with white bay lines laid out along each lot's main axis
 * (double rows of 2.5 x 5 m bays between 6 m aisles) and holiday-season occupancy.
 */
export function buildParkingLots(o: LotOptions): { group: THREE.Group; asphalt: THREE.Mesh; paint: THREE.Mesh } {
  const group = new THREE.Group();
  group.name = 'CarParks';
  const asphaltTex = canvasTexture(512, (ctx, s) => speckle(ctx, s, '#3c3e43', 30, 16000, 1.3));
  const asphalt = new Flat(9);
  const paint = new Flat(1);
  const white = new THREE.Color('#ffffff');
  const lineCol = new THREE.Color('#f1f1ec');
  const cars: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const clear = (x: number, z: number) => {
    for (const k of o.keepClear) if (Math.hypot(x - k.x, z - k.z) < k.r) return false;
    return true;
  };

  o.lots.forEach((lot, li) => {
    const ring = lot.o;
    let inside = false;
    for (let i = 0; i < ring.length; i += 2) if (inBox(ring[i], ring[i + 1], o.view)) inside = true;
    if (!inside) return;
    asphalt.poly(ring, undefined, white);
    const area = Math.abs(ringArea(ring));
    if (area < 250) return;
    // main axis: the longest edge
    let best = 0;
    let ux = 1;
    let uz = 0;
    for (let i = 0, n = ring.length; i < n; i += 2) {
      const j = (i + 2) % n;
      const dx = ring[j] - ring[i];
      const dz = ring[j + 1] - ring[i + 1];
      const l = Math.hypot(dx, dz);
      if (l > best) {
        best = l;
        ux = dx / l;
        uz = dz / l;
      }
    }
    const vx = -uz;
    const vz = ux;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      const u = ring[i] * ux + ring[i + 1] * uz;
      const v = ring[i] * vx + ring[i + 1] * vz;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const P = (u: number, v: number) => ({ x: ux * u + vx * v, z: uz * u + vz * v });
    const ok = (u: number, v: number) => {
      const p = P(u, v);
      return inPoly(p.x, p.z, ring) && !o.onCarriageway(p.x, p.z);
    };
    const playable = inBox((u0 + u1) / 2 * ux + (v0 + v1) / 2 * vx, (u0 + u1) / 2 * uz + (v0 + v1) / 2 * vz, o.collide, 60);
    const occupancy = 0.45 + hash(li * 5 + 1) * 0.4;
    // module across the axis: aisle 6 | bay 5 | bay 5
    for (let v = v0 + 6.5; v + 10 <= v1 - 0.5; v += 16) {
      for (const [row, dir] of [[v, -1], [v + 5, 1]] as Array<[number, number]>) {
        for (let u = u0 + 1; u + 2.5 <= u1 - 1; u += 2.5) {
          if (!ok(u, row + 0.3) || !ok(u, row + 4.7) || !ok(u + 2.5, row + 0.3) || !ok(u + 2.5, row + 4.7)) continue;
          // bay line on the left edge of the bay (and the right one of the last bay)
          const a = P(u, row);
          const b = P(u, row + 5);
          paint.ribbon([a.x, a.z, b.x, b.z], 0.12, lineCol, 0, false);
          if (!ok(u + 5, row + 0.3)) {
            const c = P(u + 2.5, row);
            const d = P(u + 2.5, row + 5);
            paint.ribbon([c.x, c.z, d.x, d.z], 0.12, lineCol, 0, false);
          }
          const r = hash(li * 7919 + Math.round(u * 3) * 131 + Math.round(row));
          if (r > occupancy) continue;
          const cc = P(u + 1.25, row + 2.5);
          if (!clear(cc.x, cc.z) || !o.isFree(cc.x, cc.z, 2.3)) continue;
          // nose into the bay, away from the aisle
          const nx = vx * dir;
          const nz = vz * dir;
          const yaw = Math.atan2(nx, nz) + (hash(li + u * 17) - 0.5) * 0.06;
          q.setFromAxisAngle(up, yaw);
          const m = new THREE.Matrix4().compose(new THREE.Vector3(cc.x, 0, cc.z), q, new THREE.Vector3(1, 0.95 + r * 0.25, 1));
          const color = new THREE.Color(CAR_COLORS[Math.floor(hash(li * 31 + u * 7 + row) * CAR_COLORS.length)]);
          cars.push({ matrices: [m, m], color });
          if (playable) o.physics.addStaticBox(cc.x, 0.75, cc.z, 0.9, 0.75, 2.2, 0.5, 0.05, yaw);
        }
      }
    }
  });

  const asphaltMesh = asphalt.mesh(
    new THREE.MeshStandardMaterial({ map: asphaltTex, vertexColors: true, roughness: 0.72, metalness: 0.04, depthWrite: false }),
    5,
    0.011
  );
  group.add(asphaltMesh);
  const paintMesh = paint.mesh(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    8,
    0.018
  );
  group.add(paintMesh);

  if (cars.length) {
    const { body, glass } = parkedCarGeometry();
    group.add(
      buildChunkedInstances(
        [
          { geometry: body, material: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.45 }), castShadow: true, useInstanceColor: true },
          { geometry: glass, material: new THREE.MeshStandardMaterial({ color: '#15191f', roughness: 0.15, metalness: 0.6 }), castShadow: false, useInstanceColor: false },
        ],
        cars,
        240
      )
    );
  }
  return { group, asphalt: asphaltMesh, paint: paintMesh };
}

/**
 * Car-park sun canopies and covered walkways (OSM building=roof): posts under every roof slab
 * so they do not float, with collision in the playable area.
 */
export function buildCanopyPosts(canopies: Array<{ ring: Ring; h: number }>, physics: PhysicsWorld, collide: Box): THREE.Group {
  const posts: THREE.Matrix4[][] = [];
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (const { ring, h } of canopies) {
    // posts along the edges, every ~7.5 m under carports (every ~16 m under raised walkways),
    // set 1 m in from the slab edge
    const n = ring.length / 2;
    if (n < 3) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < ring.length; i += 2) {
      cx += ring[i];
      cz += ring[i + 1];
    }
    cx /= n;
    cz /= n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2];
      const az = ring[i * 2 + 1];
      const bx = ring[j * 2];
      const bz = ring[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 6) continue;
      const k = Math.max(1, Math.round(len / (h > 6 ? 16 : 7.5)));
      for (let t = 0; t <= k; t++) {
        let x = ax + ((bx - ax) * t) / k;
        let z = az + ((bz - az) * t) / k;
        const d = Math.hypot(cx - x, cz - z) || 1;
        x += ((cx - x) / d) * 1.0;
        z += ((cz - z) / d) * 1.0;
        const thick = h > 6 ? 3.2 : 1;
        posts.push([new THREE.Matrix4().compose(v.set(x, 0, z), q, s.set(thick, h / 4, thick))]);
        if (inBox(x, z, collide)) physics.addStaticCylinder(x, h / 2, z, h / 2, 0.14 * thick);
      }
    }
  }
  const g = new THREE.CylinderGeometry(0.1, 0.12, 4.0, 6);
  g.translate(0, 2.0, 0);
  const group = buildChunkedInstances(
    [{ geometry: g, material: new THREE.MeshStandardMaterial({ color: '#d7dadf', roughness: 0.5, metalness: 0.6 }), castShadow: true, useInstanceColor: false }],
    posts.map((matrices) => ({ matrices }))
  );
  group.name = 'CanopyPosts';
  return group;
}
