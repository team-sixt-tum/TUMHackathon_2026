import * as THREE from 'three';
import type { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import type { VehicleConfig } from '../types/game';

/**
 * Removes the cabin / engine-bay triangles of a car that can never be seen: below the seats, inside
 * the dashboard, the engine under the closed bonnet, the backs of panels ...
 *
 * Every inner triangle gets its own colour ID and the car is rendered from a few hundred realistic
 * viewpoints: all around it (several distances and heights, from above) and from the driver's,
 * passenger's and rear seats in every direction. The outer shell occludes; glass and parts with
 * holes (grilles, alpha-tested textures) do not; moving parts (steering wheel, wheels, add-on
 * models) never hide anything. Only triangles that no view ever shows, and that are not next to a
 * visible one, are dropped. Vertices stay; only the index buffer shrinks.
 */

const TILE = 256;
const ATLAS = 1024;
const PER_ATLAS = (ATLAS / TILE) * (ATLAS / TILE);

interface InnerMesh {
  mesh: THREE.Mesh;
  /** first global triangle ID of this mesh (IDs start at 1, 0 = background / occluder) */
  base: number;
  tris: number;
  /** triangle -> 3 vertex indices of the original geometry */
  index: ArrayLike<number> | null;
}

export interface CullResult {
  before: number;
  after: number;
  ms: number;
}

/** visible-triangle index buffers per model (police cars share one model) */
const cache = new Map<string, Map<string, THREE.BufferAttribute>>();

/**
 * The result also goes into IndexedDB, so the next visit skips the rendering. The key holds the
 * model path, the eye point and a fingerprint of every mesh taking part (names, sizes, sampled
 * vertex positions), so a changed model is simply culled again. Bump when the algorithm changes.
 */
const STORE_VERSION = 1;
const DB_NAME = 'sixt-city-interior-culling';
const DB_STORE = 'visible';

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** per inner mesh (meshKey): one bit per triangle, set = kept */
type StoredResult = Array<[string, Uint8Array]>;

async function readStored(key: string): Promise<StoredResult | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as StoredResult) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeStored(key: string, value: StoredResult): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).put(value, key);
  } catch {
    // storage full / private mode: culled again next time
  }
}

/** FNV-1a over everything that decides the result */
function fingerprint(config: VehicleConfig, inner: InnerMesh[], occluders: THREE.Mesh[], toCar: THREE.Matrix4): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const addNum = (x: number) => {
    const v = Math.round(x * 1e4) | 0;
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ (v >>> 7), 0x5bd1e995) ^ (h2 >>> 13);
  };
  const addStr = (s: string) => {
    for (let i = 0; i < s.length; i++) addNum(s.charCodeAt(i));
  };
  const m = new THREE.Matrix4();
  const addMesh = (mesh: THREE.Mesh, role: number) => {
    const g = mesh.geometry as THREE.BufferGeometry;
    addNum(role);
    addStr(meshKey(mesh));
    addNum((mesh.material as THREE.Material).side);
    m.multiplyMatrices(toCar, mesh.matrixWorld);
    for (const e of m.elements) addNum(e);
    const pos = g.attributes.position.array as ArrayLike<number>;
    const step = Math.max(1, Math.floor(pos.length / 512));
    for (let i = 0; i < pos.length; i += step) addNum(pos[i]);
    const idx = g.index?.array;
    if (idx) {
      const istep = Math.max(1, Math.floor(idx.length / 512));
      for (let i = 0; i < idx.length; i += istep) addNum(idx[i]);
    }
  };
  addNum(STORE_VERSION);
  addStr(config.modelPath ?? config.id);
  for (const v of config.cockpitEyeOffset) addNum(v);
  for (const im of inner) addMesh(im.mesh, 1);
  for (const o of occluders) addMesh(o, 2);
  return `v${STORE_VERSION}|${config.modelPath ?? config.id}|${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}|${inner.length}|${occluders.length}`;
}

/** Gives the browser a frame between atlas renders, so cars streaming in mid-game never stall it */
function nextSlice(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Serializes cullHiddenInterior calls so concurrent vehicle spawns never race on renderer state */
let cullQueue: Promise<unknown> = Promise.resolve();

export function cullHiddenInterior(
  renderer: THREE.WebGLRenderer,
  visuals: BuiltVehicleVisuals,
  config: VehicleConfig,
  keep: THREE.Object3D[] = []
): Promise<CullResult | null> {
  const run = cullQueue.then(
    () => cullHiddenInteriorImpl(renderer, visuals, config, keep),
    () => cullHiddenInteriorImpl(renderer, visuals, config, keep)
  );
  cullQueue = run.catch(() => null);
  return run;
}

async function cullHiddenInteriorImpl(renderer: THREE.WebGLRenderer, visuals: BuiltVehicleVisuals, config: VehicleConfig, keep: THREE.Object3D[] = []): Promise<CullResult | null> {
  if (renderer.getContext().isContextLost()) return null;
  const t0 = performance.now();
  const root = visuals.root;
  root.updateMatrixWorld(true);
  const toCar = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // moving or see-through things never occlude (and are never culled)
  const live = new Set<THREE.Object3D>(keep);
  for (const w of visuals.wheelNodes) if (w) live.add(w);
  if (visuals.steeringWheelNode) live.add(visuals.steeringWheelNode);
  if (visuals.driverDoorPivot) live.add(visuals.driverDoorPivot);
  if (visuals.passengerDoorPivot) live.add(visuals.passengerDoorPivot);
  if (visuals.shadowProxy) live.add(visuals.shadowProxy);
  const isLive = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (live.has(p) || !p.visible) return true;
    return false;
  };
  const seeThrough = (m: THREE.Material) => {
    const s = m as THREE.MeshPhysicalMaterial;
    return m.transparent || m.alphaTest > 0 || (s.transmission ?? 0) > 0 || !!s.alphaMap || m.opacity < 1;
  };

  const inner: InnerMesh[] = [];
  const occluders: THREE.Mesh[] = [];
  let nextId = 1;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || isLive(o)) return;
    if (Array.isArray(o.material)) return;
    const mat = o.material as THREE.Material;
    if (seeThrough(mat)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    if (!geo.attributes.position || geo.groups.length > 1 || geo.drawRange.count !== Infinity) {
      occluders.push(o);
      return;
    }
    if (o.userData.interior) {
      const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
      inner.push({ mesh: o, base: nextId, tris, index: geo.index ? geo.index.array : null });
      nextId += tris;
    } else {
      occluders.push(o);
    }
  });
  if (!inner.length || nextId >= 1 << 24) return null;

  const key = `${config.modelPath ?? config.id}`;
  const cached = cache.get(key);
  if (cached) return apply(inner, cached, t0);

  // computed on an earlier visit?
  const storeKey = fingerprint(config, inner, occluders, toCar);
  const stored = await readStored(storeKey);
  if (stored) {
    const masks = new Map(stored);
    const result = new Map<string, THREE.BufferAttribute>();
    for (const im of inner) {
      const mask = masks.get(meshKey(im.mesh));
      if (mask && mask.length === Math.ceil(im.tris / 8)) result.set(meshKey(im.mesh), indexFromMask(im, mask));
    }
    cache.set(key, result);
    return apply(inner, result, t0);
  }

  // --- ID scene: occluders black, every inner triangle its own colour
  const scene = new THREE.Scene();
  const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [black];
  const place = (src: THREE.Mesh, geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    m.matrix.multiplyMatrices(toCar, src.matrixWorld);
    m.frustumCulled = false;
    scene.add(m);
  };
  for (const o of occluders) {
    const mat = black.clone();
    mat.side = (o.material as THREE.Material).side;
    disposables.push(mat);
    place(o, o.geometry, mat);
  }
  for (const im of inner) {
    if (im.tris > 20000) await nextSlice();
    const src = im.mesh.geometry as THREE.BufferGeometry;
    const pos = src.attributes.position;
    const P = new Float32Array(im.tris * 9);
    const C = new Uint8Array(im.tris * 9);
    for (let t = 0; t < im.tris; t++) {
      const id = im.base + t;
      for (let k = 0; k < 3; k++) {
        const vi = im.index ? im.index[t * 3 + k] : t * 3 + k;
        P[t * 9 + k * 3] = pos.getX(vi);
        P[t * 9 + k * 3 + 1] = pos.getY(vi);
        P[t * 9 + k * 3 + 2] = pos.getZ(vi);
        C[t * 9 + k * 3] = id & 255;
        C[t * 9 + k * 3 + 1] = (id >> 8) & 255;
        C[t * 9 + k * 3 + 2] = (id >> 16) & 255;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.BufferAttribute(C, 3, true));
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: (im.mesh.material as THREE.Material).side });
    disposables.push(g, mat);
    place(im.mesh, g, mat);
  }

  // --- viewpoints (car space: +Z forward, +Y up)
  const box = new THREE.Box3();
  for (const c of scene.children) box.expandByObject(c);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = size.length() / 2;
  const views: Array<{ eye: THREE.Vector3; target: THREE.Vector3; fov: number }> = [];
  for (const dist of [2.2, 5, 11]) {
    for (const h of [0.45, 1.1, 1.7, 2.8, 5.5]) {
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2 + (dist === 5 ? 0.13 : 0);
        const r = radius + dist;
        const eye = new THREE.Vector3(center.x + Math.sin(ang) * r, box.min.y + h, center.z + Math.cos(ang) * r);
        const fov = THREE.MathUtils.radToDeg(2 * Math.atan((radius * 1.15) / eye.distanceTo(center)));
        views.push({ eye, target: center.clone(), fov: Math.min(100, fov) });
      }
    }
  }
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    const eye = new THREE.Vector3(center.x + Math.sin(ang) * 2, box.max.y + 9, center.z + Math.cos(ang) * 2);
    views.push({ eye, target: center.clone(), fov: 45 });
  }
  // inside: driver, front passenger, rear bench, each looking every way (plus small head moves)
  const [ex, ey, ez] = config.cockpitEyeOffset;
  const seats = [new THREE.Vector3(ex, ey, ez), new THREE.Vector3(-ex, ey, ez), new THREE.Vector3(0, ey - 0.05, ez - 0.85)];
  const dirs = [
    new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0.7, -0.4, 0.6), new THREE.Vector3(-0.7, -0.4, 0.6), new THREE.Vector3(0, -0.6, 0.8),
  ];
  for (const s of seats) {
    for (const off of [new THREE.Vector3(), new THREE.Vector3(0.12, 0.06, 0), new THREE.Vector3(-0.12, 0.06, 0.08)]) {
      const eye = s.clone().add(off);
      for (const d of dirs) views.push({ eye, target: eye.clone().add(d), fov: 100 });
    }
  }

  // --- render into an atlas of tiles, read back once per atlas. Two atlases take turns: while the
  // GPU renders and copies one (asynchronous read-back), the IDs of the previous one are collected.
  const rtOptions = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true };
  const rts = [new THREE.WebGLRenderTarget(ATLAS, ATLAS, rtOptions), new THREE.WebGLRenderTarget(ATLAS, ATLAS, rtOptions)];
  const cam = new THREE.PerspectiveCamera(60, 1, 0.03, 80);
  const seen = new Uint8Array(nextId);
  const buffers = [new Uint8Array(ATLAS * ATLAS * 4), new Uint8Array(ATLAS * ATLAS * 4)];
  const collect = (pixels: Uint8Array) => {
    // RGB = triangle ID (little-endian RGBA words: R is the low byte)
    const words = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length >> 2);
    for (let i = 0; i < words.length; i++) {
      const id = words[i] & 0xffffff;
      if (id > 0 && id < nextId) seen[id] = 1;
    }
  };
  let previous: Promise<void> | null = null;
  let busy = 0;
  try {
    for (let v0 = 0, n = 0; v0 < views.length; v0 += PER_ATLAS, n++) {
      if (renderer.getContext().isContextLost()) return null;
      const rt = rts[n & 1];
      const pixels = buffers[n & 1];
      // one atlas (16 views + one read-back) per slice; the game renders frames in between
      if (busy > 8) {
        await nextSlice();
        busy = 0;
      }
      const sliceStart = performance.now();
      const prevTarget = renderer.getRenderTarget();
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      const prevAutoClear = renderer.autoClear;
      const prevToneMapping = renderer.toneMapping;
      const prevShadow = renderer.shadowMap.enabled;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.enabled = false;
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 1);
      // viewport / scissor live on the render target (renderer.setViewport would scale by the DPR)
      rt.scissorTest = false;
      rt.viewport.set(0, 0, ATLAS, ATLAS);
      renderer.setRenderTarget(rt);
      renderer.clear(true, true, false);
      rt.scissorTest = true;
      for (let k = 0; k < PER_ATLAS && v0 + k < views.length; k++) {
        const v = views[v0 + k];
        const x = (k % (ATLAS / TILE)) * TILE;
        const y = Math.floor(k / (ATLAS / TILE)) * TILE;
        rt.viewport.set(x, y, TILE, TILE);
        rt.scissor.set(x, y, TILE, TILE);
        renderer.setRenderTarget(rt);
        cam.fov = v.fov;
        cam.position.copy(v.eye);
        cam.up.set(0, 1, 0);
        if (Math.abs(v.target.clone().sub(v.eye).normalize().y) > 0.98) cam.up.set(0, 0, 1);
        cam.lookAt(v.target);
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
        renderer.render(scene, cam);
      }
      // the copy is queued right here, behind the draws; the data is fetched once the GPU is done
      const read = renderer.readRenderTargetPixelsAsync(rt, 0, 0, ATLAS, ATLAS, pixels);
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevClear, prevAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.toneMapping = prevToneMapping;
      renderer.shadowMap.enabled = prevShadow;
      busy += performance.now() - sliceStart;
      // the other buffer is free again once the previous atlas has been collected
      if (previous) await previous;
      previous = read.then(() => {
        const t = performance.now();
        collect(pixels);
        busy += performance.now() - t;
      });
    }
    if (previous) await previous;
  } finally {
    if (previous) await previous.catch(() => undefined);
    for (const rt of rts) rt.dispose();
    for (const d of disposables) d.dispose();
  }

  // --- keep visible triangles and their direct neighbours (safety margin for slivers)
  const result = new Map<string, THREE.BufferAttribute>();
  const toStore: StoredResult = [];
  for (const im of inner) {
    const geo = im.mesh.geometry as THREE.BufferGeometry;
    const vCount = geo.attributes.position.count;
    const vertexSeen = new Uint8Array(vCount);
    const vi = (t: number, k: number) => (im.index ? im.index[t * 3 + k] : t * 3 + k);
    for (let t = 0; t < im.tris; t++) {
      if (!seen[im.base + t]) continue;
      vertexSeen[vi(t, 0)] = 1;
      vertexSeen[vi(t, 1)] = 1;
      vertexSeen[vi(t, 2)] = 1;
    }
    const mask = new Uint8Array(Math.ceil(im.tris / 8));
    for (let t = 0; t < im.tris; t++) {
      if (seen[im.base + t] || vertexSeen[vi(t, 0)] || vertexSeen[vi(t, 1)] || vertexSeen[vi(t, 2)]) mask[t >> 3] |= 1 << (t & 7);
    }
    result.set(meshKey(im.mesh), indexFromMask(im, mask));
    toStore.push([meshKey(im.mesh), mask]);
  }
  cache.set(key, result);
  void writeStored(storeKey, toStore);
  return apply(inner, result, t0);
}

/** The index buffer holding only the kept triangles (original order) */
function indexFromMask(im: InnerMesh, mask: Uint8Array): THREE.BufferAttribute {
  const vCount = (im.mesh.geometry as THREE.BufferGeometry).attributes.position.count;
  let kept = 0;
  for (let t = 0; t < im.tris; t++) if (mask[t >> 3] & (1 << (t & 7))) kept++;
  const arr = vCount > 65535 ? new Uint32Array(kept * 3) : new Uint16Array(kept * 3);
  let o = 0;
  for (let t = 0; t < im.tris; t++) {
    if (!(mask[t >> 3] & (1 << (t & 7)))) continue;
    for (let k = 0; k < 3; k++) arr[o++] = im.index ? im.index[t * 3 + k] : t * 3 + k;
  }
  return new THREE.BufferAttribute(arr, 1);
}

function meshKey(mesh: THREE.Mesh): string {
  const g = mesh.geometry as THREE.BufferGeometry;
  return `${mesh.name}|${g.attributes.position.count}|${g.index ? g.index.count : 0}`;
}

function apply(inner: InnerMesh[], indices: Map<string, THREE.BufferAttribute>, t0: number): CullResult {
  let before = 0;
  let after = 0;
  for (const im of inner) {
    before += im.tris;
    const idx = indices.get(meshKey(im.mesh));
    if (!idx) {
      after += im.tris;
      continue;
    }
    const geo = im.mesh.geometry as THREE.BufferGeometry;
    // keep the full index next to the culled one (A/B switch: setInteriorCullingEnabled)
    if (!geo.userData.fullIndex) geo.userData.fullIndex = geo.index ?? null;
    geo.userData.culledIndex = idx.clone();
    geo.setIndex(geo.userData.culledIndex);
    after += idx.count / 3;
    if (idx.count === 0) im.mesh.visible = false;
  }
  return { before, after, ms: performance.now() - t0 };
}

/** Debug / A-B: switch every culled car between the full and the culled interior */
export function setInteriorCullingEnabled(root: THREE.Object3D, on: boolean): number {
  let n = 0;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    if (!g.userData.culledIndex) return;
    const want = on ? g.userData.culledIndex : g.userData.fullIndex;
    if (g.index !== want) {
      g.setIndex(want);
      n++;
    }
  });
  return n;
}
