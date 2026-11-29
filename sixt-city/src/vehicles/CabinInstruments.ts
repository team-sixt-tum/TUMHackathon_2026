import * as THREE from 'three';
import { detectMobileDevice } from '../mobile/isMobileDevice';
import type { VehicleConfig } from '../types/game';
import type { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import { CabinSurface, CabinSurfaces, detectCabinSurfaces } from './CabinSurfaceDetection';

/**
 * Live cabin of the car you drive:
 *  - real mirrors: interior rear-view mirror (adjusted onto the rear window, panorama-wide so the
 *    driver and front passenger show at its sides, rear seats and the street behind in the
 *    middle) and both door mirrors. Each one renders the scene from the eye
 *    reflected across the mirror plane through an off-axis frustum fitted exactly to the glass,
 *    so the whole render target lands on the mirror 1:1 and the reflection is physically right
 *    for wherever the driver's head is.
 *  - a live instrument cluster (speed, rpm / power, gear) laid flush over the factory cluster.
 *
 * Overlays exist on every car but are only shown on the one being driven (parked cars keep their
 * factory mirror/cluster textures, and no extra renders happen for them).
 */

const MIRROR_SLOTS = ['interior', 'left', 'right'] as const;
type MirrorSlot = (typeof MIRROR_SLOTS)[number];

// ---------------------------------------------------------------------------------------------
// Shared assets (one set for the whole game; only one car is driven at a time)
// ---------------------------------------------------------------------------------------------

interface SharedAssets {
  mirrorTargets: Record<MirrorSlot, THREE.WebGLRenderTarget>;
  mirrorMats: Record<MirrorSlot, THREE.MeshBasicMaterial>;
  /** plane with u flipped: the mirror shows the reflected camera image left-right swapped */
  mirrorGeo: THREE.PlaneGeometry;
  housingMat: THREE.MeshStandardMaterial;
  unitBox: THREE.BoxGeometry;
  clusterCanvas: HTMLCanvasElement;
  clusterCtx: CanvasRenderingContext2D;
  clusterTex: THREE.CanvasTexture;
  clusterMat: THREE.MeshBasicMaterial;
  clusterDamageMat: THREE.MeshStandardMaterial;
  clusterGeo: THREE.PlaneGeometry;
  bezelMat: THREE.MeshStandardMaterial;
}

let shared: SharedAssets | null = null;
let sharedCabinDamaged = false;

const CABIN_CHARRED_COLOR = new THREE.Color('#171413');
const CABIN_EMBER_COLOR = new THREE.Color('#ff3d00');
const CABIN_BLACK = new THREE.Color('#000000');
const CLUSTER_BASE_COLOR = new THREE.Color('#d8dbe3');
const BEZEL_BASE_COLOR = new THREE.Color('#0b0d11');
const HOUSING_BASE_COLOR = new THREE.Color('#111317');

const CLUSTER_W = 640;
const CLUSTER_H = 240;
const CLUSTER_ASPECT = CLUSTER_W / CLUSTER_H;

/** per-car nudges where detection lands beside the factory cluster (dx: metres to the driver's right) */
const CLUSTER_ADJUST: Record<string, { dx: number; dy?: number; scale: number }> = {
  'bmw-m5-g90-2025': { dx: -0.13, scale: 1.55 },
};

function makeTarget(w: number, h: number): THREE.WebGLRenderTarget {
  const isMobile = detectMobileDevice();
  const rt = new THREE.WebGLRenderTarget(w, h, {
    // Mobile WebGL2 GPUs frequently reject or OOM on RGBA16F + 4x MSAA renderbuffers.
    // Standard 8-bit non-MSAA targets keep live mirrors working smoothly on every phone.
    type: isMobile ? THREE.UnsignedByteType : THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: true,
    samples: isMobile ? 0 : 4,
  });
  rt.texture.name = 'CabinMirrorRT';
  return rt;
}

function getShared(): SharedAssets {
  if (shared) return shared;

  const mirrorTargets = {
    interior: makeTarget(512, 144),
    left: makeTarget(256, 176),
    right: makeTarget(256, 176),
  };
  const mirrorMats = {} as Record<MirrorSlot, THREE.MeshBasicMaterial>;
  for (const slot of MIRROR_SLOTS) {
    // brightened a little: the cabin around the mirrors is dark, a true 85 % reads as murky
    mirrorMats[slot] = new THREE.MeshBasicMaterial({
      map: mirrorTargets[slot].texture,
      color: slot === 'interior' ? new THREE.Color(1.15, 1.15, 1.17) : new THREE.Color(1.05, 1.05, 1.08),
      // door-mirror glass comes from model triangles of either winding
      side: THREE.DoubleSide,
    });
    mirrorMats[slot].name = `CabinMirror_${slot}`;
  }
  const mirrorGeo = new THREE.PlaneGeometry(1, 1);
  const uv = mirrorGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));

  const clusterCanvas = document.createElement('canvas');
  clusterCanvas.width = CLUSTER_W;
  clusterCanvas.height = CLUSTER_H;
  const clusterCtx = clusterCanvas.getContext('2d')!;
  const clusterTex = new THREE.CanvasTexture(clusterCanvas);
  clusterTex.colorSpace = THREE.SRGBColorSpace;
  clusterTex.anisotropy = 4;

  shared = {
    mirrorTargets,
    mirrorMats,
    mirrorGeo,
    housingMat: new THREE.MeshStandardMaterial({ color: '#111317', roughness: 0.45, metalness: 0.3 }),
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    clusterCanvas,
    clusterCtx,
    clusterTex,
    // just under the bloom threshold so digits stay crisp
    clusterMat: new THREE.MeshBasicMaterial({ map: clusterTex, color: CLUSTER_BASE_COLOR.clone() }),
    // swapped onto the cluster screen while burning/wrecked so it chars & glows red in sync with the cabin
    clusterDamageMat: new THREE.MeshStandardMaterial({
      map: clusterTex,
      color: CLUSTER_BASE_COLOR.clone(),
      roughness: 0.35,
      metalness: 0.12,
    }),
    clusterGeo: new THREE.PlaneGeometry(1, 1),
    bezelMat: new THREE.MeshStandardMaterial({ color: BEZEL_BASE_COLOR.clone(), roughness: 0.3, metalness: 0.4 }),
  };
  drawCluster(shared.clusterCtx, { speedKmh: 0, rpmRatio: 0, rpm: 0, gearLabel: 'P', maxKmh: 260, electric: false });
  clusterTex.needsUpdate = true;
  return shared;
}

// ---------------------------------------------------------------------------------------------
// Instrument cluster drawing
// ---------------------------------------------------------------------------------------------

interface ClusterState {
  speedKmh: number;
  rpm: number;
  rpmRatio: number;
  gearLabel: string;
  maxKmh: number;
  electric: boolean;
}

/** angle sweep of both dials (radians, canvas space: 0 = +x, clockwise) */
const DIAL_START = Math.PI * 0.75;
const DIAL_SWEEP = Math.PI * 1.5;

function drawDial(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  ratio: number,
  majorCount: number,
  label: (i: number) => string,
  redFrom: number | null,
  accent: string
): void {
  // track
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, r, DIAL_START, DIAL_START + DIAL_SWEEP);
  ctx.stroke();

  if (redFrom !== null) {
    ctx.strokeStyle = 'rgba(230,40,40,0.85)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, DIAL_START + DIAL_SWEEP * redFrom, DIAL_START + DIAL_SWEEP);
    ctx.stroke();
  }

  // value arc
  const v = THREE.MathUtils.clamp(ratio, 0, 1);
  if (v > 0.002) {
    const grad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0, accent);
    grad.addColorStop(1, '#ffd2a8');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy, r, DIAL_START, DIAL_START + DIAL_SWEEP * v);
    ctx.stroke();
  }

  // ticks + numbers
  ctx.lineCap = 'butt';
  ctx.font = '600 15px Oswald, "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const minor = majorCount * 2;
  for (let i = 0; i <= minor; i++) {
    const a = DIAL_START + (DIAL_SWEEP * i) / minor;
    const major = i % 2 === 0;
    const r0 = r - (major ? 20 : 13);
    const r1 = r - 8;
    ctx.strokeStyle = major ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = major ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
    if (major) {
      ctx.fillStyle = 'rgba(226,232,240,0.9)';
      const rt = r - 34;
      ctx.fillText(label(i / 2), cx + Math.cos(a) * rt, cy + Math.sin(a) * rt);
    }
  }

  // needle
  const na = DIAL_START + DIAL_SWEEP * v;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(na);
  ctx.shadowColor = accent;
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ff7a1a';
  ctx.beginPath();
  ctx.moveTo(-10, -3);
  ctx.lineTo(r - 6, -1);
  ctx.lineTo(r - 6, 1);
  ctx.lineTo(-10, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#05070b';
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawCluster(ctx: CanvasRenderingContext2D, s: ClusterState): void {
  const W = CLUSTER_W;
  const H = CLUSTER_H;
  const accent = '#ff5f00';

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b0f17');
  bg.addColorStop(1, '#05070b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // speedometer (left)
  const step = s.maxKmh > 200 ? 40 : 20;
  const speedMajors = Math.ceil(s.maxKmh / step);
  const speedMax = speedMajors * step;
  drawDial(ctx, 128, 128, 104, Math.abs(s.speedKmh) / speedMax, speedMajors, (i) => String(i * step), null, accent);

  // rpm (right) or power for electric cars
  if (s.electric) {
    drawDial(ctx, W - 128, 128, 104, s.rpmRatio, 5, (i) => String(i * 20), null, '#34d399');
  } else {
    drawDial(ctx, W - 128, 128, 104, s.rpm / 8000, 8, (i) => String(i), 0.85, accent);
  }

  // centre: big digital speed + gear
  const cx = W / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 76px Anton, Impact, "Arial Black", sans-serif';
  ctx.fillText(String(Math.abs(Math.round(s.speedKmh))), cx, 104);
  ctx.font = '600 16px Oswald, "Arial Narrow", sans-serif';
  ctx.fillStyle = 'rgba(203,213,225,0.85)';
  ctx.fillText('KM/H', cx, 152);

  // gear selector strip
  const gears = ['P', 'R', 'N', 'D'];
  const active = s.gearLabel === 'P' || s.gearLabel === 'R' || s.gearLabel === 'N' ? s.gearLabel : 'D';
  ctx.font = '700 20px Oswald, "Arial Narrow", sans-serif';
  gears.forEach((g, i) => {
    const gx = cx - 51 + i * 34;
    const on = g === active;
    ctx.fillStyle = on ? accent : 'rgba(255,255,255,0.28)';
    ctx.fillText(on && g === 'D' && /^\d$/.test(s.gearLabel) ? `D${s.gearLabel}` : g, gx, 196);
  });

  // small labels
  ctx.font = '600 12px Oswald, "Arial Narrow", sans-serif';
  ctx.fillStyle = 'rgba(148,163,184,0.8)';
  ctx.fillText('KM/H', 128, 186);
  ctx.fillText(s.electric ? 'POWER %' : 'x1000 RPM', W - 128, 186);

  // SIXT orange hairline
  ctx.fillStyle = accent;
  ctx.fillRect(cx - 60, 6, 120, 3);
}

let lastClusterKey = '';
let lastClusterDraw = -1;

/** Redraws the shared cluster texture (~25 Hz at most, only when something visible changed) */
export function updateSharedCluster(
  speedKmh: number,
  rpm: number,
  rpmRatio: number,
  gearLabel: string,
  config: VehicleConfig,
  electric: boolean,
  elapsedSec: number
): void {
  if (!shared) return;
  if (elapsedSec - lastClusterDraw < 0.04) return;
  const key = `${Math.round(speedKmh)}|${Math.round(rpm / 40)}|${Math.round(rpmRatio * 100)}|${gearLabel}|${config.id}`;
  if (key === lastClusterKey) return;
  lastClusterKey = key;
  lastClusterDraw = elapsedSec;
  drawCluster(shared.clusterCtx, {
    speedKmh,
    rpm,
    rpmRatio,
    gearLabel,
    maxKmh: Math.max(160, config.physics.maxSpeedKmh + 40),
    electric,
  });
  shared.clusterTex.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// Per-car overlays
// ---------------------------------------------------------------------------------------------

/** detection is pure geometry of the model: cache it per model */
const surfaceCache = new Map<string, CabinSurfaces>();

function orient(obj: THREE.Object3D, s: CabinSurface): void {
  const m = new THREE.Matrix4().makeBasis(s.right, s.up, s.normal);
  obj.quaternion.setFromRotationMatrix(m);
}

/**
 * Door-mirror glass: ONE flat plate with the outline of the model's glass. The detected triangles
 * are taken into the mirror frame (R, U, N); only the dominant depth layer is kept (the glass
 * itself, not the protruding housing rim), its 2D convex hull becomes the plate, placed just in
 * front of the frontmost kept triangle. UVs are the mirror frame, u flipped like a mirror.
 */
export function mirrorGeometryFromTriangles(
  s: CabinSurface,
  w0: number,
  h0: number
): { geo: THREE.BufferGeometry; w: number; h: number } | null {
  const t = s.triangles!;
  const triCount = t.length / 9;
  const p = new THREE.Vector3();
  const lx = new Float32Array(triCount * 3);
  const ly = new Float32Array(triCount * 3);
  const lz = new Float32Array(triCount * 3);
  const triDepth = new Float32Array(triCount);
  const triArea = new Float32Array(triCount);
  /** |cos| between the triangle and the mirror plane: glass ~1, housing rim walls ~0 */
  const triFacing = new Float32Array(triCount);
  for (let i = 0; i < triCount * 3; i++) {
    p.set(t[i * 3] - s.center.x, t[i * 3 + 1] - s.center.y, t[i * 3 + 2] - s.center.z);
    lx[i] = p.dot(s.right);
    ly[i] = p.dot(s.up);
    lz[i] = p.dot(s.normal);
  }
  const bins = new Map<number, number>();
  for (let k = 0; k < triCount; k++) {
    const i = k * 3;
    triDepth[k] = (lz[i] + lz[i + 1] + lz[i + 2]) / 3;
    const ax = lx[i + 1] - lx[i], ay = ly[i + 1] - ly[i];
    const bx = lx[i + 2] - lx[i], by = ly[i + 2] - ly[i];
    triArea[k] = Math.abs(ax * by - ay * bx) * 0.5; // projected area
    const az = lz[i + 1] - lz[i], bz = lz[i + 2] - lz[i];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    triFacing[k] = Math.abs(nz) / Math.max(1e-12, Math.hypot(nx, ny, nz));
    const bin = Math.round(triDepth[k] / 0.008);
    bins.set(bin, (bins.get(bin) ?? 0) + triArea[k]);
  }
  let peak = 0;
  let peakArea = -1;
  for (const [bin, area] of bins) {
    if (area > peakArea) {
      peakArea = area;
      peak = bin * 0.008;
    }
  }
  // the glass material = the one covering most of that layer. A curved (aspheric) glass bends
  // away from the layer toward its outer edge: keep all of that material facing the driver too,
  // otherwise its outer part (and the blind-spot LED on it) stays uncovered as a dark patch
  let glassMat = -1;
  if (s.triMats) {
    const matArea = new Map<number, number>();
    for (let k = 0; k < triCount; k++) {
      if (Math.abs(triDepth[k] - peak) > 0.016) continue;
      matArea.set(s.triMats[k], (matArea.get(s.triMats[k]) ?? 0) + triArea[k]);
    }
    let best = -1;
    for (const [m, area] of matArea) {
      if (area > best) {
        best = area;
        glassMat = m;
      }
    }
  }
  // only inside the detected glass rectangle (+ a little for the curved edge): the mirror arm /
  // sail often shares the glass material and depth and would otherwise stretch the outline
  const mx = w0 / 2 + 0.012;
  const my = h0 / 2 + 0.012;
  const keep = (k: number): boolean => {
    const i = k * 3;
    const cx = (lx[i] + lx[i + 1] + lx[i + 2]) / 3;
    const cy = (ly[i] + ly[i + 1] + ly[i + 2]) / 3;
    const dd = Math.abs(triDepth[k] - peak);
    const outside = Math.abs(cx) > mx || Math.abs(cy) > my;
    // a glass bigger than the detected patch: same material, flat-on to the driver, near the layer
    if (outside) {
      return (
        s.triMats !== undefined && s.triMats[k] === glassMat && triFacing[k] > 0.85 && dd <= 0.03 &&
        Math.abs(cx) <= mx + 0.06 && Math.abs(cy) <= my + 0.03
      );
    }
    if (s.triMats && s.triMats[k] !== glassMat) return dd <= 0.016 && triFacing[k] > 0.6;
    return dd <= 0.05 && triFacing[k] > 0.6;
  };
  // connected islands of the kept triangles (vertices welded at 1 mm): the arm / sail bits that
  // share the glass material are separate pieces and would pull a spur into the convex hull
  const kept: number[] = [];
  for (let k = 0; k < triCount; k++) if (keep(k)) kept.push(k);
  const parent = kept.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const owner = new Map<string, number>();
  kept.forEach((k, ki) => {
    for (let j = 0; j < 3; j++) {
      const i = k * 3 + j;
      const key = `${Math.round(lx[i] * 1000)},${Math.round(ly[i] * 1000)},${Math.round(lz[i] * 1000)}`;
      const o = owner.get(key);
      if (o === undefined) owner.set(key, ki);
      else parent[find(o)] = find(ki);
    }
  });
  const islandArea = new Map<number, number>();
  /** area-weighted depth vs the glass layer, and the glass-material share of the area */
  const islandDepth = new Map<number, number>();
  const islandGlass = new Map<number, number>();
  kept.forEach((k, ki) => {
    const r = find(ki);
    islandArea.set(r, (islandArea.get(r) ?? 0) + triArea[k]);
    islandDepth.set(r, (islandDepth.get(r) ?? 0) + (triDepth[k] - peak) * triArea[k]);
    if (!s.triMats || s.triMats[k] === glassMat) islandGlass.set(r, (islandGlass.get(r) ?? 0) + triArea[k]);
  });
  const biggest = Math.max(0, ...islandArea.values());
  // the biggest island is the glass. Others only if they are glass in the same layer: a ring
  // standing in front of it is the housing lip around the glass (must stay visible as the frame,
  // not get covered by the reflection), pieces behind it are the arm / sail
  const islandOk = (r: number): boolean => {
    const a = islandArea.get(r) ?? 0;
    if (a <= 0) return false;
    if (a === biggest) return true;
    if ((islandGlass.get(r) ?? 0) <= a * 0.5) return false;
    return Math.abs((islandDepth.get(r) ?? 0) / a) <= 0.005;
  };
  const pts: Array<[number, number]> = [];
  let front = -Infinity;
  for (let ki = 0; ki < kept.length; ki++) {
    const k = kept[ki];
    if (!islandOk(find(ki))) continue;
    for (let j = 0; j < 3; j++) {
      const i = k * 3 + j;
      pts.push([lx[i], ly[i]]);
      front = Math.max(front, lz[i]);
    }
  }
  if (pts.length < 3) return null;

  // monotone chain convex hull
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const q of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Array<[number, number]> = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const q = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 3) return null;

  // fan around the centroid
  let cx = 0;
  let cy = 0;
  for (const [x, y] of hull) {
    cx += x;
    cy += y;
  }
  cx /= hull.length;
  cy /= hull.length;
  // image rectangle (centred on the holder) must cover the whole outline
  let w = w0;
  let h = h0;
  for (const [x, y] of hull) {
    w = Math.max(w, Math.abs(x) * 2);
    h = Math.max(h, Math.abs(y) * 2);
  }
  const z = front + 0.002;
  const verts: number[] = [cx, cy, z];
  for (const [x, y] of hull) verts.push(x, y, z);
  const uv: number[] = [];
  for (let i = 0; i < verts.length; i += 3) uv.push(1 - (verts[i] / w + 0.5), verts[i + 1] / h + 0.5);
  const index: number[] = [];
  for (let i = 1; i <= hull.length; i++) index.push(0, i, (i % hull.length) + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return { geo: g, w, h };
}

/** Restores shared cabin cluster/bezel/housing materials to pristine state */
export function resetSharedCabinDamage(): void {
  if (!shared || !sharedCabinDamaged) return;
  sharedCabinDamaged = false;

  shared.clusterDamageMat.color.copy(CLUSTER_BASE_COLOR);
  shared.clusterDamageMat.emissive.copy(CABIN_BLACK);
  shared.clusterDamageMat.emissiveIntensity = 0;
  shared.clusterDamageMat.roughness = 0.35;
  shared.clusterDamageMat.metalness = 0.12;

  shared.bezelMat.color.copy(BEZEL_BASE_COLOR);
  shared.bezelMat.emissive.copy(CABIN_BLACK);
  shared.bezelMat.emissiveIntensity = 0;
  shared.bezelMat.roughness = 0.3;
  shared.bezelMat.metalness = 0.4;

  shared.housingMat.color.copy(HOUSING_BASE_COLOR);
  shared.housingMat.emissive.copy(CABIN_BLACK);
  shared.housingMat.emissiveIntensity = 0;
  shared.housingMat.roughness = 0.45;
  shared.housingMat.metalness = 0.3;
}

function applySharedCabinDamage(a: SharedAssets, scorch: number, emberGlow: number): void {
  if (scorch <= 0.05 && emberGlow <= 0.01) {
    resetSharedCabinDamage();
    return;
  }
  sharedCabinDamaged = true;

  const s90 = Math.min(1, scorch * 0.9);
  const s85 = Math.min(1, scorch * 0.85);
  const emberLerp = emberGlow > 0.01 ? Math.min(1, emberGlow) : 0;
  const emberInt = emberGlow > 0.01 ? emberGlow * 0.65 : 0;

  a.clusterDamageMat.color.copy(CLUSTER_BASE_COLOR).lerp(CABIN_CHARRED_COLOR, s90);
  a.clusterDamageMat.roughness = THREE.MathUtils.lerp(0.35, 0.94, s85);
  a.clusterDamageMat.metalness = 0.12;
  a.clusterDamageMat.emissive.copy(CABIN_BLACK).lerp(CABIN_EMBER_COLOR, emberLerp);
  a.clusterDamageMat.emissiveIntensity = emberInt;

  a.bezelMat.color.copy(BEZEL_BASE_COLOR).lerp(CABIN_CHARRED_COLOR, s90);
  a.bezelMat.roughness = THREE.MathUtils.lerp(0.3, 0.94, s85);
  a.bezelMat.metalness = THREE.MathUtils.lerp(0.4, 0.12, s85);
  a.bezelMat.emissive.copy(CABIN_BLACK).lerp(CABIN_EMBER_COLOR, emberLerp);
  a.bezelMat.emissiveIntensity = emberInt;

  a.housingMat.color.copy(HOUSING_BASE_COLOR).lerp(CABIN_CHARRED_COLOR, s90);
  a.housingMat.roughness = THREE.MathUtils.lerp(0.45, 0.94, s85);
  a.housingMat.metalness = THREE.MathUtils.lerp(0.3, 0.12, s85);
  a.housingMat.emissive.copy(CABIN_BLACK).lerp(CABIN_EMBER_COLOR, emberLerp);
  a.housingMat.emissiveIntensity = emberInt;
}

export class CabinInstruments {
  public readonly group = new THREE.Group();
  public readonly mirrors: Record<MirrorSlot, THREE.Mesh>;
  private readonly mirrorGroup = new THREE.Group();
  private readonly clusterGroup = new THREE.Group();
  private readonly clusterScreen: THREE.Mesh;
  /**
   * the rear-view mirror as a driver would adjust it (chassis space): at the glass, its normal
   * bisecting eye -> mirror -> rear window. The factory glass mostly faces straight back, which
   * would reflect neither the rear window nor the people in front
   */
  public readonly interiorAim = new THREE.Object3D();
  private live = false;
  private mirrorsOn = false;
  private damagedMaterialActive = false;

  constructor(config: VehicleConfig, visuals: BuiltVehicleVisuals) {
    const a = getShared();
    this.group.name = 'CabinInstruments';
    // stickers / crash dents / interior culling leave it alone
    this.group.userData.interior = true;
    this.group.add(this.mirrorGroup, this.clusterGroup);

    const key = `${config.modelPath ?? 'procedural'}|${config.id}`;
    let surfaces = surfaceCache.get(key);
    if (!surfaces) {
      const chassis = visuals.chassisMesh;
      chassis.updateMatrixWorld(true);
      const toLocal = new THREE.Matrix4().copy(chassis.matrixWorld).invert();
      const skip = new Set<THREE.Object3D>();
      if (visuals.steeringWheelNode) skip.add(visuals.steeringWheelNode);
      for (const w of visuals.wheelNodes) skip.add(w);
      if (visuals.shadowProxy) skip.add(visuals.shadowProxy);
      const exclude = (o: THREE.Object3D): boolean => {
        for (let p: THREE.Object3D | null = o; p && p !== chassis; p = p.parent) {
          if (skip.has(p) || p.name === 'DashboardItemDriveNavi' || p.name === 'CabinInstruments') return true;
        }
        return false;
      };
      surfaces = detectCabinSurfaces(config, chassis, toLocal, exclude);
      surfaceCache.set(key, surfaces);
    }

    const make = (slot: MirrorSlot, s: CabinSurface): THREE.Mesh => {
      const holder = new THREE.Group();
      holder.position.copy(s.center).addScaledVector(s.normal, 0.003);
      orient(holder, s);
      const interior = slot === 'interior';
      let gw = interior ? s.width * INTERIOR_GROW_W : s.width;
      let gh = interior ? s.height * INTERIOR_GROW_H : s.height;
      let glass: THREE.Mesh;
      const shaped = !interior && s.detected && s.triangles ? mirrorGeometryFromTriangles(s, gw, gh) : null;
      if (shaped) {
        // door mirrors: one flat plate with the outline of the model's own glass
        glass = new THREE.Mesh(shaped.geo, a.mirrorMats[slot]);
        gw = shaped.w;
        gh = shaped.h;
      } else {
        glass = new THREE.Mesh(a.mirrorGeo, a.mirrorMats[slot]);
        glass.scale.set(gw, gh, 1);
      }
      glass.name = `CabinMirror_${slot}`;
      // the size of the image rectangle (the mirror camera frustum), independent of the outline
      glass.userData.mirrorW = gw;
      glass.userData.mirrorH = gh;
      holder.add(glass);
      if (interior && s.detected) {
        // slim frame around the enlarged glass so its overhang reads as part of the mirror
        const frame = new THREE.Mesh(a.unitBox, a.housingMat);
        frame.scale.set(gw + 0.012, gh + 0.012, 0.006);
        frame.position.z = -0.0035;
        holder.add(frame);
      }
      if (!s.detected) {
        // estimated position: give the glass its own housing so it never floats
        const housing = new THREE.Mesh(a.unitBox, a.housingMat);
        housing.scale.set(gw + 0.024, gh + 0.024, 0.045);
        housing.position.z = -0.0235;
        holder.add(housing);
      }
      this.mirrorGroup.add(holder);
      return glass;
    };
    this.mirrors = {
      interior: make('interior', surfaces.interiorMirror),
      left: make('left', surfaces.leftMirror),
      right: make('right', surfaces.rightMirror),
    };

    const im = surfaces.interiorMirror;
    const [ex, ey, ez] = config.cockpitEyeOffset;
    const toEye = new THREE.Vector3(ex, ey, ez).sub(im.center).normalize();
    const toRearWindow = new THREE.Vector3(0, ey + 0.02, ez - 1.5).sub(im.center).normalize();
    const aimN = toEye.add(toRearWindow).normalize();
    const aimR = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), aimN).normalize();
    const aimU = new THREE.Vector3().crossVectors(aimN, aimR).normalize();
    this.interiorAim.position.copy(this.mirrors.interior.parent!.position);
    this.interiorAim.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(aimR, aimU, aimN));
    this.interiorAim.userData.mirrorW = this.mirrors.interior.userData.mirrorW;
    this.interiorAim.userData.mirrorH = this.mirrors.interior.userData.mirrorH;
    this.interiorAim.name = 'CabinRearViewAim';
    this.group.add(this.interiorAim);

    // instrument cluster: fixed aspect panel sized to the factory one, flush on its (possibly
    // steeply tilted, e.g. VW analogue dials) face; standing it upright let it poke out of the hood
    const c = surfaces.cluster;
    const n = c.normal.clone();
    n.x = 0;
    n.y = THREE.MathUtils.clamp(n.y, 0.02, 0.8);
    n.z = Math.min(n.z, -0.55);
    n.normalize();
    const cs: CabinSurface = { ...c, normal: n, right: new THREE.Vector3(), up: new THREE.Vector3() };
    cs.right.crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
    cs.up.crossVectors(n, cs.right).normalize();
    const adj = CLUSTER_ADJUST[config.id];
    const w = THREE.MathUtils.clamp(Math.min(c.width, c.height * CLUSTER_ASPECT * 1.15), 0.2, 0.3) * (adj?.scale ?? 1);
    const h = w / CLUSTER_ASPECT;
    const holder = new THREE.Group();
    holder.position.copy(c.center).addScaledVector(n, 0.006);
    if (adj) holder.position.addScaledVector(cs.right, adj.dx).addScaledVector(cs.up, adj.dy ?? 0);
    orient(holder, cs);
    const bezel = new THREE.Mesh(a.unitBox, a.bezelMat);
    bezel.scale.set(w + 0.012, h + 0.012, 0.008);
    bezel.position.z = -0.004;
    const screen = new THREE.Mesh(a.clusterGeo, a.clusterMat);
    screen.scale.set(w, h, 1);
    screen.position.z = 0.0006;
    this.clusterScreen = screen;
    holder.add(bezel, screen);
    this.clusterGroup.add(holder);

    this.group.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = false;
    });
    this.group.visible = false;
    this.mirrorGroup.visible = false;
    visuals.chassisMesh.add(this.group);
  }

  /** driven = this car is the player's; mirrors only render in the cockpit view */
  public setLive(driven: boolean, cockpit: boolean): void {
    if (driven !== this.live) {
      this.live = driven;
      this.group.visible = driven;
      if (!driven && this.damagedMaterialActive) {
        this.damagedMaterialActive = false;
        this.clusterScreen.material = getShared().clusterMat;
      }
    }
    const on = driven && cockpit;
    if (on !== this.mirrorsOn) {
      this.mirrorsOn = on;
      this.mirrorGroup.visible = on;
    }
  }

  /** Syncs the live cluster & bezel/housing materials with the driven car's fire/wreck heat */
  public setDamageVisuals(scorch: number, emberGlow: number): void {
    const a = getShared();
    const useDamaged = scorch > 0.05 || emberGlow > 0.01;
    if (useDamaged !== this.damagedMaterialActive) {
      this.damagedMaterialActive = useDamaged;
      this.clusterScreen.material = useDamaged ? a.clusterDamageMat : a.clusterMat;
    }
    applySharedCabinDamage(a, scorch, emberGlow);
  }

  public mirrorsActive(): boolean {
    return this.mirrorsOn;
  }

  public hideMirrors(hidden: boolean): void {
    this.mirrorGroup.visible = this.mirrorsOn && !hidden;
  }
}

// ---------------------------------------------------------------------------------------------
// Mirror rendering
// ---------------------------------------------------------------------------------------------

/** field-of-view widening of the door mirrors (slightly convex look) */
const SIDE_WIDE = 1.2;
/**
 * door-mirror camera: near plane this far past the glass (m), so the own housing lip, rim and sail
 * in front of the glass are never rendered into the reflection; the door / flank is further away
 */
const MIRROR_NEAR_CLEAR = 0.08;
/**
 * rear-view mirror: panorama widening (like a wide-angle clip-on mirror) so the rear window sits
 * in the middle and the driver's and front passenger's heads at the sides, aimed a bit down
 * (heads) and toward the passenger side (the driver sits closer to the mirror axis)
 */
const INTERIOR_WIDE = 2.3;
const INTERIOR_AIM_UP = -0.25;
const INTERIOR_AIM_OUT = -0.1;
/** hemisphere fill light multiplier while rendering the rear-view mirror */
const REAR_FILL_BOOST = 2.2;
/**
 * the cockpit light hangs ~20 cm in front of the driver's face: in the mirror passes (where the
 * driver is visible) it would blow the face out, so it is dimmed to this fraction
 */
const MIRROR_CABIN_LIGHT = 0.2;
/**
 * Door mirrors adjusted like a driver would: aimed up (horizon in the middle, not the tarmac next
 * to the door) and a little outward (more road, less own flank). Fractions of the half view.
 * Left = driver side (+X): its outer edge is +x in the mirror camera, the right mirror's is -x.
 */
const SIDE_AIM_UP = 0.55;
const SIDE_AIM_OUT = 0.3;
/** the rear-view mirror glass is drawn a bit larger than the factory one (in a slim black frame) */
const INTERIOR_GROW_W = 1.2;
const INTERIOR_GROW_H = 1.1;

const MIRROR_SIZES: Record<'low' | 'medium' | 'high', Record<MirrorSlot, [number, number]>> = {
  // rear-view: panorama-wide (heads at the sides), so it needs far more pixels than the glass size
  low: { interior: [640, 160], left: [160, 112], right: [160, 112] },
  medium: { interior: [1024, 256], left: [256, 176], right: [256, 176] },
  high: { interior: [1280, 320], left: [320, 224], right: [320, 224] },
};

const MOBILE_MIRROR_SIZES: Record<MirrorSlot, [number, number]> = {
  interior: [384, 96],
  left: [128, 96],
  right: [128, 96],
};

/** the driven car's occupants (VehicleUpgradeVisuals): driver shown only in the door mirrors */
export interface DriverReflection {
  setDriverReflection(on: boolean, yaw?: number, pitch?: number): void;
}

const DOOR_SLOTS: readonly MirrorSlot[] = ['left', 'right'];
const ALL_SLOTS: readonly MirrorSlot[] = ['left', 'right', 'interior'];

export class CabinMirrorRenderer {
  private readonly cam = new THREE.PerspectiveCamera();
  private frame = 0;
  private quality: 'low' | 'medium' | 'high' = 'medium';

  private readonly C = new THREE.Vector3();
  private readonly R = new THREE.Vector3();
  private readonly U = new THREE.Vector3();
  private readonly N = new THREE.Vector3();
  private readonly E = new THREE.Vector3();
  private readonly X = new THREE.Vector3();
  private readonly Z = new THREE.Vector3();
  private readonly rel = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly savedSky = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly carQuatInv = new THREE.Quaternion();

  constructor() {
    this.cam.matrixAutoUpdate = true;
  }

  public setQuality(q: 'low' | 'medium' | 'high'): void {
    this.quality = q;
  }

  /**
   * Renders the live mirrors of `inst` due this frame (see slotsThisFrame) for the viewer at the
   * camera position (world space). Call right AFTER the main render: the scene matrices are already up to date then, so
   * the (expensive) scene-wide matrix update is skipped; the image shows up one frame later.
   * The driver is shown as a real reflection in every mirror, head turned the way `view` looks
   * (rear-view: driver and front passenger at its sides), with the cockpit light dimmed.
   */
  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    view: THREE.Camera,
    inst: CabinInstruments,
    sky: THREE.Object3D,
    fillLight?: THREE.Light,
    driver?: DriverReflection,
    cabinLight?: THREE.Light
  ): void {
    const eye = view.position;
    if (!shared || !inst.mirrorsActive() || renderer.getContext().isContextLost()) return;
    this.frame++;
    const slots = this.slotsThisFrame();
    if (slots.length === 0) return;

    const prevTarget = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    this.savedSky.copy(sky.position);
    renderer.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    inst.hideMirrors(true);
    if (driver) this.showDriver(driver, view, inst);
    const prevFill = fillLight?.intensity ?? 0;
    const prevCabin = cabinLight?.intensity ?? 0;
    if (cabinLight) cabinLight.intensity = prevCabin * MIRROR_CABIN_LIGHT;
    const isMobile = detectMobileDevice();

    for (const slot of slots) {
      const interior = slot === 'interior';
      if (interior) {
        if (!this.setupCamera(inst.interiorAim, eye, isMobile ? 65 : 90, INTERIOR_WIDE, INTERIOR_AIM_OUT, INTERIOR_AIM_UP)) continue;
      } else {
        const aimOut = slot === 'left' ? SIDE_AIM_OUT : -SIDE_AIM_OUT;
        if (!this.setupCamera(inst.mirrors[slot], eye, isMobile ? 95 : 160, SIDE_WIDE, aimOut, SIDE_AIM_UP)) continue;
      }
      const target = shared.mirrorTargets[slot];
      const [tw, th] = isMobile ? MOBILE_MIRROR_SIZES[slot] : MIRROR_SIZES[this.quality][slot];
      if (target.width !== tw || target.height !== th) target.setSize(tw, th);

      sky.position.copy(this.cam.position);
      sky.updateMatrixWorld();
      // the roofed cabin only gets fill light: lift it for the rear-view mirror so the back seats
      // read clearly (intensity only, no shader recompiles)
      if (fillLight) fillLight.intensity = interior ? prevFill * REAR_FILL_BOOST : prevFill;

      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, this.cam);
    }

    if (fillLight) fillLight.intensity = prevFill;
    if (cabinLight) cabinLight.intensity = prevCabin;
    if (driver) driver.setDriverReflection(false);
    inst.hideMirrors(false);
    sky.position.copy(this.savedSky);
    sky.updateMatrixWorld();
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    scene.matrixWorldAutoUpdate = prevMatrixAuto;
  }

  /**
   * Which mirrors refresh this frame: on desktop the door mirrors refresh every frame and the
   * rear-view every other frame; on mobile one mirror refreshes every second frame to protect FPS.
   */
  private slotsThisFrame(): readonly MirrorSlot[] {
    if (detectMobileDevice()) {
      if (this.frame % 2 !== 0) return [];
      return [ALL_SLOTS[(this.frame >> 1) % ALL_SLOTS.length]];
    }
    return this.frame % 2 === 0 ? ALL_SLOTS : DOOR_SLOTS;
  }

  /** shows the driver for this mirror pass, head following the player's look (relative to the car) */
  private showDriver(driver: DriverReflection, view: THREE.Camera, inst: CabinInstruments): void {
    inst.group.getWorldQuaternion(this.carQuatInv).invert();
    this.look.set(0, 0, -1).applyQuaternion(view.quaternion).applyQuaternion(this.carQuatInv);
    const yaw = Math.atan2(this.look.x, this.look.z);
    const pitch = Math.asin(THREE.MathUtils.clamp(-this.look.y, -1, 1));
    driver.setDriverReflection(true, yaw, pitch);
  }

  /** Off-axis camera at the eye mirrored across the glass, frustum = the glass rectangle */
  private setupCamera(mesh: THREE.Object3D, eye: THREE.Vector3, far: number, wide: number, aimOut = 0, aimUp = 0): boolean {
    mesh.updateWorldMatrix(true, false);
    const e = mesh.matrixWorld.elements;
    this.R.set(e[0], e[1], e[2]);
    this.U.set(e[4], e[5], e[6]);
    this.N.set(e[8], e[9], e[10]).normalize();
    this.C.set(e[12], e[13], e[14]);
    this.R.normalize();
    this.U.normalize();
    const w: number = mesh.userData.mirrorW;
    const h: number = mesh.userData.mirrorH;

    const dist = this.rel.subVectors(eye, this.C).dot(this.N);
    if (dist < 0.02) return false; // eye behind the glass

    // reflected eye
    this.E.copy(eye).addScaledVector(this.N, -2 * dist);
    // camera looks along +N (back toward the driver's side); x = U x z, z = -N
    this.Z.copy(this.N).negate();
    this.X.crossVectors(this.U, this.Z).normalize();
    this.basis.makeBasis(this.X, this.U, this.Z);
    this.cam.position.copy(this.E);
    this.cam.quaternion.setFromRotationMatrix(this.basis);
    this.cam.updateMatrixWorld(true);

    this.rel.subVectors(this.C, this.E);
    const cx = this.rel.dot(this.X);
    const cy = this.rel.dot(this.U);
    // near plane a few cm past the glass: the housing lip / rim stands in front of the glass and
    // would otherwise show up inside the reflection as a dark outlined shape (seen from behind)
    const near = dist + MIRROR_NEAR_CLEAR;
    const k = near / dist;
    this.cam.near = near;
    this.cam.far = far;
    // wide > 1 = slightly convex mirror: the frustum grows around the glass centre, so more of the
    // cabin / road behind fits in (same factor on both axes: no squish)
    const hw = (w / 2) * wide;
    const hh = (h / 2) * wide;
    // "adjusting the mirror": shifting the window turns the reflected view (fractions of the half
    // extent; aimOut in camera x, which is mirrored relative to the driver's view of the glass)
    const ox = cx + aimOut * hw;
    const oy = cy + aimUp * hh;
    this.cam.projectionMatrix.makePerspective((ox - hw) * k, (ox + hw) * k, (oy + hh) * k, (oy - hh) * k, near, far);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    return true;
  }
}
