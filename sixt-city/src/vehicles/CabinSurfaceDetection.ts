import * as THREE from 'three';
import type { VehicleConfig } from '../types/game';

/**
 * Finds the flat driver-facing surfaces of a GLB cabin (interior mirror glass, both door mirror
 * glasses, instrument cluster) purely from geometry, so it works for every car whether or not the
 * model names its parts. All results are in `chassisMesh` local space (+Z forward, +Y up, driver
 * on +X).
 *
 * Each region is searched for triangles whose normal looks back at the driver (-Z). Those are
 * grouped into planes (quantised normal + plane offset) and the plane with the best score
 * (area, size close to a real mirror/cluster, named or mirror-like material) wins.
 */

export interface CabinSurface {
  /** centre of the surface, already pushed a few mm toward the viewer */
  center: THREE.Vector3;
  /** unit normal pointing toward the viewer */
  normal: THREE.Vector3;
  /** unit right / up axes inside the surface (right = viewer's right) */
  right: THREE.Vector3;
  up: THREE.Vector3;
  width: number;
  height: number;
  /** true = found on the model, false = estimated fallback (gets its own housing) */
  detected: boolean;
  /** the model's own triangles of that surface (x,y,z per vertex, chassis space): exact outline */
  triangles?: Float32Array;
  /** material id per triangle of `triangles` (same id = same model part) */
  triMats?: Int32Array;
}

export interface CabinSurfaces {
  interiorMirror: CabinSurface;
  leftMirror: CabinSurface;
  rightMirror: CabinSurface;
  cluster: CabinSurface;
}

interface Region {
  x: [number, number];
  y: [number, number];
  z: [number, number];
  /** min |n.z| of the driver-facing normal */
  minFacing: number;
  /** wanted width / height range (m) */
  w: [number, number];
  h: [number, number];
  /** ideal size (score bonus) */
  idealW: number;
  idealH: number;
  /** preferred centre x */
  idealX: number;
  mirrorLike: boolean;
}

interface Tri {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  area: number;
  named: boolean;
  shiny: boolean;
  /** material id (same material = same part, used to close gaps in curved glass) */
  mat: number;
}

const MIRROR_NAME_RE = /mirror|spiegel/i;
const GLASS_NAME_RE = /glass|window|windscreen|windshield/i;
const CLUSTER_NAME_RE = /dash|cluster|gauge|instrument|screen|display|speedo|tacho|meter/i;

function isSeeThrough(m: THREE.Material): boolean {
  if (GLASS_NAME_RE.test(m.name || '') && !MIRROR_NAME_RE.test(m.name || '')) return true;
  return m.transparent && m.opacity < 0.85;
}

function collectTris(
  root: THREE.Object3D,
  toLocal: THREE.Matrix4,
  regions: Region[],
  exclude: (o: THREE.Object3D) => boolean,
  nameRe: RegExp[]
): Tri[][] {
  const out: Tri[][] = regions.map(() => []);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();
  const m = new THREE.Matrix4();
  // whole-region bounds for a cheap early out per mesh
  const all = new THREE.Box3();
  for (const r of regions) all.union(new THREE.Box3(new THREE.Vector3(r.x[0], r.y[0], r.z[0]), new THREE.Vector3(r.x[1], r.y[1], r.z[1])));
  const meshBox = new THREE.Box3();
  const matIds = new Map<THREE.Material, number>();

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || !o.geometry) return;
    if (exclude(o)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos) return;
    m.multiplyMatrices(toLocal, o.matrixWorld);
    if (!geo.boundingBox) geo.computeBoundingBox();
    meshBox.copy(geo.boundingBox!).applyMatrix4(m);
    if (!meshBox.intersectsBox(all)) return;

    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const groups = geo.groups.length > 0 && Array.isArray(o.material) ? geo.groups : [{ start: 0, count: geo.index ? geo.index.count : pos.count, materialIndex: 0 }];
    const flip = m.determinant() < 0;
    const idx = geo.index;
    for (const grp of groups) {
      const mat = mats[grp.materialIndex ?? 0] ?? mats[0];
      if (!mat || isSeeThrough(mat)) continue;
      const std = mat as THREE.MeshStandardMaterial;
      const shiny = (std.metalness ?? 0) >= 0.6 && (std.roughness ?? 1) <= 0.45;
      const names = nameRe.map((re) => re.test(mat.name || '') || re.test(o.name || ''));
      let matId = matIds.get(mat);
      if (matId === undefined) matIds.set(mat, (matId = matIds.size));
      const end = Math.min(grp.start + grp.count, idx ? idx.count : pos.count);
      for (let i = grp.start; i + 2 < end; i += 3) {
        a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m);
        b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(m);
        c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(m);
        const px = (a.x + b.x + c.x) / 3;
        const py = (a.y + b.y + c.y) / 3;
        const pz = (a.z + b.z + c.z) / 3;
        if (!all.containsPoint(n.set(px, py, pz))) continue;
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        n.crossVectors(e1, e2);
        if (flip) n.negate();
        const len = n.length();
        if (len < 2e-7) continue;
        n.divideScalar(len);
        for (let r = 0; r < regions.length; r++) {
          const reg = regions[r];
          if (px < reg.x[0] || px > reg.x[1] || py < reg.y[0] || py > reg.y[1] || pz < reg.z[0] || pz > reg.z[1]) continue;
          if (-n.z < reg.minFacing) continue;
          out[r].push({
            ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z,
            nx: n.x, ny: n.y, nz: n.z, area: len * 0.5, named: names[r] ?? false, shiny, mat: matId,
          });
        }
      }
    }
  });
  return out;
}

/**
 * A curved glass falls into several plane buckets; the chosen one alone leaves strips of the
 * factory glass uncovered (dark lines). Add every triangle of the same material(s) lying inside
 * the chosen rectangle close to its plane.
 */
function fillGaps(
  chosen: Tri[], all: Tri[], R: THREE.Vector3, U: THREE.Vector3, N: THREE.Vector3,
  x0: number, x1: number, y0: number, y1: number, depth: number
): { triangles: Float32Array; triMats: Int32Array } {
  const mats = new Set(chosen.map((t) => t.mat));
  const set = new Set(chosen);
  // generous: aspheric door-mirror glass curves away beyond the flat bucket's rectangle
  const m = 0.05;
  for (const t of all) {
    if (set.has(t) || !mats.has(t.mat)) continue;
    const cx = (t.ax + t.bx + t.cx) / 3;
    const cy = (t.ay + t.by + t.cy) / 3;
    const cz = (t.az + t.bz + t.cz) / 3;
    const x = cx * R.x + cy * R.y + cz * R.z;
    const y = cx * U.x + cy * U.y + cz * U.z;
    const d = cx * N.x + cy * N.y + cz * N.z;
    if (x < x0 - m || x > x1 + m || y < y0 - m || y > y1 + m || Math.abs(d - depth) > 0.035) continue;
    set.add(t);
  }
  const out = new Float32Array(set.size * 9);
  const outMats = new Int32Array(set.size);
  let i = 0;
  for (const t of set) {
    out.set([t.ax, t.ay, t.az, t.bx, t.by, t.bz, t.cx, t.cy, t.cz], i * 9);
    outMats[i++] = t.mat;
  }
  return { triangles: out, triMats: outMats };
}

/** in-plane extent (area-weighted 2% outliers trimmed on each side) and front-most depth */
function measure(list: Tri[], R: THREE.Vector3, U: THREE.Vector3, N: THREE.Vector3) {
  // the patch may be several disconnected islands: keep the largest connected-ish span by
  // trimming area-weighted outliers (2% on each side)
  const xs: Array<[number, number]> = [];
  const ys: Array<[number, number]> = [];
  let depth = -Infinity;
  for (const t of list) {
    for (const [vx, vy, vz] of [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]] as const) {
      const x = vx * R.x + vy * R.y + vz * R.z;
      const y = vx * U.x + vy * U.y + vz * U.z;
      xs.push([x, t.area]);
      ys.push([y, t.area]);
      depth = Math.max(depth, vx * N.x + vy * N.y + vz * N.z);
    }
  }
  const trim = (arr: Array<[number, number]>): [number, number] => {
    arr.sort((q, r) => q[0] - r[0]);
    const total = arr.reduce((s, q) => s + q[1], 0);
    let acc = 0;
    let lo = arr[0][0];
    let hi = arr[arr.length - 1][0];
    for (const q of arr) {
      acc += q[1];
      if (acc >= total * 0.02) {
        lo = q[0];
        break;
      }
    }
    acc = 0;
    for (let i = arr.length - 1; i >= 0; i--) {
      acc += arr[i][1];
      if (acc >= total * 0.02) {
        hi = arr[i][0];
        break;
      }
    }
    return [lo, hi];
  };
  const [x0, x1] = trim(xs);
  const [y0, y1] = trim(ys);
  return { x0, x1, y0, y1, depth };
}

/**
 * A flat glass the modeller split into pieces with slightly different normals / offsets lands in
 * several plane buckets, and the winning bucket is only part of it. Grow it over the touching
 * triangles of the same material lying in the same plane.
 */
function growCoplanar(chosen: Tri[], all: Tri[], N: THREE.Vector3): Tri[] {
  const mats = new Set(chosen.map((t) => t.mat));
  let planeD = 0;
  let area = 0;
  for (const t of chosen) {
    planeD += (((t.ax + t.bx + t.cx) * N.x + (t.ay + t.by + t.cy) * N.y + (t.az + t.bz + t.cz) * N.z) / 3) * t.area;
    area += t.area;
  }
  planeD /= Math.max(1e-9, area);
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
  const verts = (t: Tri) => [key(t.ax, t.ay, t.az), key(t.bx, t.by, t.bz), key(t.cx, t.cy, t.cz)];
  const set = new Set(chosen);
  // vertex -> candidate triangles
  const byVert = new Map<string, Tri[]>();
  for (const t of all) {
    if (set.has(t) || !mats.has(t.mat)) continue;
    if (t.nx * N.x + t.ny * N.y + t.nz * N.z < 0.97) continue;
    const d = ((t.ax + t.bx + t.cx) * N.x + (t.ay + t.by + t.cy) * N.y + (t.az + t.bz + t.cz) * N.z) / 3;
    if (Math.abs(d - planeD) > 0.006) continue;
    for (const v of verts(t)) {
      let l = byVert.get(v);
      if (!l) byVert.set(v, (l = []));
      l.push(t);
    }
  }
  const queue = [...chosen];
  while (queue.length > 0) {
    const t = queue.pop()!;
    for (const v of verts(t)) {
      for (const o of byVert.get(v) ?? []) {
        if (set.has(o)) continue;
        set.add(o);
        queue.push(o);
      }
    }
  }
  return [...set];
}

/** Groups triangles into (nearly) co-planar patches and returns the best one fitting the region */
function bestPlane(tris: Tri[], reg: Region, nStep: number, dStep: number): CabinSurface | null {
  if (tris.length === 0) return null;
  const buckets = new Map<string, Tri[]>();
  for (const t of tris) {
    const d = t.nx * t.ax + t.ny * t.ay + t.nz * t.az;
    const key = `${Math.round(t.nx / nStep)}|${Math.round(t.ny / nStep)}|${Math.round(d / dStep)}|${t.named ? 1 : 0}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(t);
  }

  let best: CabinSurface | null = null;
  let bestList: Tri[] | null = null;
  let bestScore = 0;
  const N = new THREE.Vector3();
  const R = new THREE.Vector3();
  const U = new THREE.Vector3();
  const C = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);

  // all triangles of a part named like the thing we look for (curved mirror glass spans many planes)
  const namedTris = tris.filter((t) => t.named);
  const candidates: Array<[Tri[], number]> = [...buckets.values()].map((l) => [l, 0.45] as [Tri[], number]);
  if (namedTris.length > 0) candidates.unshift([namedTris, 0.3]);

  for (const [list, minFill] of candidates) {
    let area = 0;
    N.set(0, 0, 0);
    let named = false;
    let shiny = 0;
    for (const t of list) {
      area += t.area;
      N.x += t.nx * t.area;
      N.y += t.ny * t.area;
      N.z += t.nz * t.area;
      named ||= t.named;
      if (t.shiny) shiny += t.area;
    }
    if (area < 0.002) continue;
    N.normalize();
    // viewer's right when looking along -N, keep "up" close to world up
    R.crossVectors(worldUp, N).normalize();
    U.crossVectors(N, R).normalize();
    const { x0, x1, y0, y1, depth } = measure(list, R, U, N);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < reg.w[0] || w > reg.w[1] || h < reg.h[0] || h > reg.h[1]) continue;
    // fill ratio: a mirror glass is a solid plate, not a frame of thin strips
    const fill = area / Math.max(1e-6, w * h);
    if (fill < minFill) continue;

    C.copy(R).multiplyScalar((x0 + x1) * 0.5).addScaledVector(U, (y0 + y1) * 0.5);
    // C is now the in-plane centre; put it onto the front-most plane depth
    C.addScaledVector(N, depth - C.dot(N));

    const sizeFit = 1 / (1 + Math.abs(w - reg.idealW) * 8 + Math.abs(h - reg.idealH) * 10);
    const xFit = 1 / (1 + Math.abs(C.x - reg.idealX) * 12);
    let score = Math.min(area, reg.idealW * reg.idealH * 1.4) * sizeFit * xFit * Math.min(1, fill);
    if (named) score *= 4;
    if (reg.mirrorLike && shiny / area > 0.5) score *= 2;
    if (score > bestScore) {
      bestScore = score;
      bestList = list;
      best = {
        center: C.clone(),
        normal: N.clone(),
        right: R.clone(),
        up: U.clone(),
        width: w,
        height: h,
        detected: true,
        ...fillGaps(list, tris, R, U, N, x0, x1, y0, y1, depth),
      };
    }
  }
  // mirrors only: a cluster display often continues seamlessly into the infotainment screen
  if (best && bestList && reg.mirrorLike) {
    const grown = growCoplanar(bestList, tris, best.normal);
    if (grown.length > bestList.length) {
      const { right: R2, up: U2, normal: N2 } = best;
      const m = measure(grown, R2, U2, N2);
      const w = m.x1 - m.x0;
      const h = m.y1 - m.y0;
      if (w <= reg.w[1] && h <= reg.h[1]) {
        const C2 = R2.clone().multiplyScalar((m.x0 + m.x1) * 0.5).addScaledVector(U2, (m.y0 + m.y1) * 0.5);
        C2.addScaledVector(N2, m.depth - C2.dot(N2));
        best = {
          ...best,
          center: C2,
          width: w,
          height: h,
          ...fillGaps(grown, tris, R2, U2, N2, m.x0, m.x1, m.y0, m.y1, m.depth),
        };
      }
    }
  }
  return best;
}

function fallbackSurface(center: THREE.Vector3, normal: THREE.Vector3, width: number, height: number): CabinSurface {
  const N = normal.clone().normalize();
  const R = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), N).normalize();
  const U = new THREE.Vector3().crossVectors(N, R).normalize();
  return { center, normal: N, right: R, up: U, width, height, detected: false };
}

/**
 * @param root      the chassis mesh (or any parent of the car geometry)
 * @param toLocal   matrix taking world space into chassis-local space
 * @param exclude   meshes to ignore (steering wheel, road wheels, our own overlays …)
 */
export function detectCabinSurfaces(
  config: VehicleConfig,
  root: THREE.Object3D,
  toLocal: THREE.Matrix4,
  exclude: (o: THREE.Object3D) => boolean = () => false
): CabinSurfaces {
  const [ex, ey, ez] = config.cockpitEyeOffset;
  const halfW = config.chassisDimensions[0] * 0.5;

  const inner: Region = {
    x: [-0.2, 0.2], y: [ey + 0.02, ey + 0.32], z: [ez + 0.22, ez + 0.78],
    minFacing: 0.7, w: [0.15, 0.34], h: [0.035, 0.12], idealW: 0.24, idealH: 0.065, idealX: 0, mirrorLike: true,
  };
  const side = (s: 1 | -1): Region => ({
    x: s > 0 ? [halfW - 0.2, halfW + 0.3] : [-halfW - 0.3, -halfW + 0.2],
    y: [ey - 0.32, ey + 0.08], z: [ez + 0.2, ez + 1.05],
    minFacing: 0.55, w: [0.1, 0.3], h: [0.07, 0.2], idealW: 0.18, idealH: 0.12, idealX: s * (halfW + 0.04), mirrorLike: true,
  });
  const cluster: Region = {
    x: [ex - 0.2, ex + 0.2], y: [ey - 0.3, ey - 0.02], z: [ez + 0.38, ez + 0.9],
    minFacing: 0.55, w: [0.12, 0.42], h: [0.05, 0.2], idealW: 0.3, idealH: 0.11, idealX: ex, mirrorLike: false,
  };
  const regions = [inner, side(1), side(-1), cluster];
  const tris = collectTris(root, toLocal, regions, exclude, [MIRROR_NAME_RE, MIRROR_NAME_RE, MIRROR_NAME_RE, CLUSTER_NAME_RE]);

  const find = (i: number): CabinSurface | null =>
    bestPlane(tris[i], regions[i], 0.12, 0.008) ?? bestPlane(tris[i], regions[i], 0.3, 0.03) ?? bestPlane(tris[i], regions[i], 0.6, 0.06);

  const facing = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
  const interiorMirror =
    find(0) ?? fallbackSurface(new THREE.Vector3(0, ey + 0.1, ez + 0.42), facing(0.25, -0.05, -1), 0.24, 0.065);
  const leftMirror =
    find(1) ?? fallbackSurface(new THREE.Vector3(halfW + 0.02, ey - 0.12, ez + 0.6), facing(-0.25, 0, -1), 0.17, 0.11);
  const rightMirror =
    find(2) ?? fallbackSurface(new THREE.Vector3(-halfW - 0.02, ey - 0.12, ez + 0.6), facing(0.25, 0, -1), 0.17, 0.11);
  const clusterSurf =
    find(3) ?? fallbackSurface(new THREE.Vector3(ex, ey - 0.13, ez + 0.62), facing(0, 0.25, -1), 0.28, 0.11);

  return { interiorMirror, leftMirror, rightMirror, cluster: clusterSurf };
}
