import { getSelectedMapId, MAP_LABELS } from '../world/GameMap';
import * as THREE from 'three';
import { VehicleConfig } from '../types/game';
import { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import { detectInfotainmentScreen } from './CabinSurfaceDetection';

export interface DashboardNaviTarget {
  label: string;
  targetX: number;
  targetZ: number;
  /** 'approach' = heading to Item Drive start, 'drive' = on Item Drive, 'insurance' = Level 4 Insurance Point, 'finish' = Level 5 Siegestor */
  phase: 'approach' | 'drive' | 'insurance' | 'finish';
}

interface SharedNaviAssets {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  screenMat: THREE.MeshBasicMaterial;
  screenDamageMat: THREE.MeshStandardMaterial;
  bezelMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  unitBoxGeo: THREE.BoxGeometry;
  unitPlaneGeo: THREE.PlaneGeometry;
}

let shared: SharedNaviAssets | null = null;
let lastDrawTime = -1;
let lastAngleBucket = 9999;
let lastDistBucket = -1;
let lastLabel = '';
let lastPhase = '';
let lastCarPlay = false;
let lastDamagedNaviScreen: THREE.Mesh | null = null;
let sharedNaviDamaged = false;

const NAVI_CHARRED_COLOR = new THREE.Color('#171413');
const NAVI_EMBER_COLOR = new THREE.Color('#ff3d00');
const NAVI_BLACK = new THREE.Color('#000000');
const NAVI_SCREEN_BASE_COLOR = new THREE.Color('#d4d7e0');
const NAVI_BEZEL_BASE_COLOR = new THREE.Color('#0c0e13');
const NAVI_ACCENT_BASE_COLOR = new THREE.Color('#ff5f00');
const NAVI_ACCENT_BASE_EMISSIVE = new THREE.Color('#ff5500');

function getSharedAssets(): SharedNaviAssets {
  if (shared) return shared;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 152;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  shared = {
    canvas,
    ctx,
    tex,
    // Strictly below bloom threshold so the tiny cabin screen stays razor-sharp in cockpit view
    screenMat: new THREE.MeshBasicMaterial({ map: tex, color: NAVI_SCREEN_BASE_COLOR.clone() }),
    // Swapped onto the driven car's navi screen while burning/wrecked so it chars & glows red with the cabin
    screenDamageMat: new THREE.MeshStandardMaterial({
      map: tex,
      color: NAVI_SCREEN_BASE_COLOR.clone(),
      roughness: 0.35,
      metalness: 0.12,
    }),
    bezelMat: new THREE.MeshStandardMaterial({ color: NAVI_BEZEL_BASE_COLOR.clone(), roughness: 0.28, metalness: 0.45 }),
    accentMat: new THREE.MeshStandardMaterial({
      color: NAVI_ACCENT_BASE_COLOR.clone(),
      emissive: NAVI_ACCENT_BASE_EMISSIVE.clone(),
      emissiveIntensity: 0.5,
      roughness: 0.35,
    }),
    unitBoxGeo: new THREE.BoxGeometry(1, 1, 1),
    unitPlaneGeo: new THREE.PlaneGeometry(1, 1),
  };

  drawNaviCanvas(shared.ctx, 0, 250, 'ITEM DRIVE', 'approach', false);
  tex.needsUpdate = true;
  return shared;
}

function drawNaviCanvas(
  ctx: CanvasRenderingContext2D,
  relAngle: number,
  distMeters: number,
  label: string,
  phase: DashboardNaviTarget['phase'],
  hasCarPlay: boolean
): void {
  const W = 256;
  const H = 152;

  // Sleek dark automotive infotainment backdrop
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0a0e16');
  bg.addColorStop(1, '#121826');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle top status bar
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(0, 0, W, 26);

  // Accent bar color: SIXT orange for Item Drive, protection blue for Insurance Point, emerald for Finish Line
  const accent = phase === 'finish' ? '#34d399' : phase === 'insurance' ? '#2fd2ff' : '#ff6a00';
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 3);

  // Status bar left: SIXT NAV (or CarPlay badge when NG upgrade is equipped)
  ctx.font = '700 12px Oswald, "Arial Narrow", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.fillText(hasCarPlay ? 'SIXT CARPLAY' : 'SIXT NAV', 10, 14);

  // Status bar right: live distance in metres
  const distText = distMeters >= 1000 ? `${(distMeters / 1000).toFixed(1)} KM` : `${Math.max(0, Math.round(distMeters))} M`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#e8edf5';
  ctx.fillText(distText, W - 10, 14);

  // Left half: glowing automotive compass dial with live rotating directional arrow
  const cx = 66;
  const cy = 90;
  const r = 42;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
  ctx.stroke();

  // Outer glowing accent ring arc
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, relAngle - Math.PI * 0.5 - 0.55, relAngle - Math.PI * 0.5 + 0.55);
  ctx.stroke();

  // Rotating high-contrast navigation arrow pointing toward the target relative to car heading
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(relAngle);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.moveTo(0, -29);
  ctx.lineTo(20, 21);
  ctx.lineTo(0, 10);
  ctx.lineTo(-20, 21);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(0, -31);
  ctx.lineTo(20, 18);
  ctx.lineTo(0, 7);
  ctx.lineTo(-20, 18);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -22);
  ctx.lineTo(10, 10);
  ctx.lineTo(0, 4);
  ctx.lineTo(-10, 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Right half: bold crisp destination label ("ITEM DRIVE", "ITEM DRIVE END", or "FINISH LINE")
  const rx = 186;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const parts = label.split(' ');
  if (parts.length >= 3) {
    ctx.font = '900 22px Anton, Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(parts.slice(0, -1).join(' '), rx, 66);
    ctx.font = '900 28px Anton, Impact, "Arial Black", sans-serif';
    ctx.fillStyle = accent;
    ctx.fillText(parts[parts.length - 1], rx, 98);
  } else if (parts.length === 2) {
    ctx.font = '900 28px Anton, Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(parts[0], rx, 66);
    ctx.fillStyle = accent;
    ctx.fillText(parts[1], rx, 98);
  } else {
    ctx.font = '900 28px Anton, Impact, "Arial Black", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, rx, 82);
  }

  const sub =
    phase === 'approach'
      ? 'FOLLOW ARROW'
      : phase === 'drive'
        ? 'FOLLOW ARROW'
        : MAP_LABELS[getSelectedMapId()].finishGate.toUpperCase();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(128, 120, 116, 20);
  ctx.font = '600 11px Oswald, "Arial Narrow", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(sub, rx, 130);
}

interface ScreenPlacement {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  width: number;
  height: number;
}

const SCREEN_MAT_RE = /screen|display|navscreen|pingmu|zhongkong|monitor|idrive|mmi|lcd|oled/i;
const GLASS_MAT_RE = /glass|window|windscreen|windshield/i;

function isGlassMaterial(m: THREE.Material): boolean {
  if (GLASS_MAT_RE.test(m.name || '')) return true;
  if (m.transparent && m.opacity < 0.85) return true;
  return false;
}

function isScreenLikeMaterial(m: THREE.Material): boolean {
  if (SCREEN_MAT_RE.test(m.name || '')) return true;
  const std = m as THREE.MeshStandardMaterial;
  if (std.emissiveMap) return true;
  return false;
}

function clampScreenNormal(n: THREE.Vector3): THREE.Vector3 {
  if (n.z > -0.45) n.set(0.08, 0.1, -0.99);
  n.x = THREE.MathUtils.clamp(n.x, -0.22, 0.28);
  n.y = THREE.MathUtils.clamp(n.y, -0.04, 0.34);
  n.z = Math.min(-0.65, n.z);
  return n.normalize();
}

/**
 * Finds the exact surface of the car's existing factory center-console infotainment screen
 * in `chassisMesh` local space so the live SIXT Navi sits directly flush on top of it
 * and completely hides the factory screen underneath.
 */
function detectFactoryScreenPlacement(config: VehicleConfig, visuals: BuiltVehicleVisuals): ScreenPlacement {
  const [, ey, ez] = config.cockpitEyeOffset;
  const sw = config.steeringWheelZone?.center;

  visuals.chassisMesh.updateMatrixWorld(true);
  const invChassis = new THREE.Matrix4().copy(visuals.chassisMesh.matrixWorld).invert();
  const toChassis = new THREE.Matrix4();
  const normMat = new THREE.Matrix3();

  // Search box around the center console (x in [-0.20, +0.18] avoids the driver instrument cluster at x ≈ +0.37)
  const minXBound = -0.21;
  const maxXBound = 0.18;
  const minYBound = ey - 0.24;
  const maxYBound = ey + 0.02;
  const minZBound = ez + 0.36;
  const maxZBound = ez + 0.92;

  const opaqueMeshes: THREE.Mesh[] = [];
  const screenCandidateMeshes: THREE.Mesh[] = [];

  visuals.chassisMesh.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry || o === visuals.shadowProxy) return;
    if (visuals.steeringWheelNode) {
      let cur: THREE.Object3D | null = o;
      while (cur) {
        if (cur === visuals.steeringWheelNode) return;
        cur = cur.parent;
      }
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.every(isGlassMaterial)) return;
    opaqueMeshes.push(o);
    if (mats.some(isScreenLikeMaterial)) {
      screenCandidateMeshes.push(o);
    }
  });

  // 1. Priority: exact named/emissive factory screen triangles inside the center-console search box
  if (screenCandidateMeshes.length > 0) {
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const triN = new THREE.Vector3();
    const avgN = new THREE.Vector3();
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let hitCount = 0;
    const pts: THREE.Vector3[] = [];

    for (const mesh of screenCandidateMeshes) {
      const geo = mesh.geometry as THREE.BufferGeometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos) continue;
      toChassis.multiplyMatrices(invChassis, mesh.matrixWorld);
      const idx = geo.index;
      const triCount = idx ? idx.count / 3 : pos.count / 3;

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(toChassis);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(toChassis);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(toChassis);

        const cx = (vA.x + vB.x + vC.x) / 3;
        const cy = (vA.y + vB.y + vC.y) / 3;
        const cz = (vA.z + vB.z + vC.z) / 3;
        if (cx < minXBound || cx > maxXBound || cy < minYBound || cy > maxYBound || cz < minZBound || cz > maxZBound) {
          continue;
        }
        e1.subVectors(vB, vA);
        e2.subVectors(vC, vA);
        triN.crossVectors(e1, e2);
        const area2 = triN.length();
        if (area2 < 1e-6) continue;
        triN.divideScalar(area2);
        // Only driver-facing screen quads (roughly vertical, facing +-Z for single/double-sided GLBs)
        if (Math.abs(triN.z) < 0.55) continue;
        if (triN.z > 0) triN.negate();

        avgN.addScaledVector(triN, area2);
        for (const v of [vA, vB, vC]) {
          if (v.x < minX) minX = v.x;
          if (v.x > maxX) maxX = v.x;
          if (v.y < minY) minY = v.y;
          if (v.y > maxY) maxY = v.y;
          if (v.z < minZ) minZ = v.z;
          if (v.z > maxZ) maxZ = v.z;
          pts.push(v.clone());
        }
        hitCount++;
      }
    }

    const spanW = maxX - minX;
    const spanH = maxY - minY;
    if (hitCount >= 2 && spanW >= 0.09 && spanW <= 0.45 && spanH >= 0.05 && spanH <= 0.25 && avgN.lengthSq() > 1e-6) {
      const normal = clampScreenNormal(avgN.normalize());
      const center = new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
      // Push cleanly past the front-most vertex of the factory screen along its normal (+10 mm)
      let maxProj = -Infinity;
      const centerProj = center.dot(normal);
      for (const p of pts) {
        const d = p.dot(normal);
        if (d > maxProj) maxProj = d;
      }
      center.addScaledVector(normal, Math.max(0, maxProj - centerProj) + 0.01);
      return {
        pos: center,
        normal,
        width: THREE.MathUtils.clamp(spanW + 0.028, 0.22, 0.34),
        height: THREE.MathUtils.clamp(spanH + 0.022, 0.125, 0.19),
      };
    }
  }

  // 2. The flat, solid, driver-facing rectangle in the centre of the dashboard (most models use
  //    one texture atlas for the whole interior, so the screen has no own material)
  const flat = detectInfotainmentScreen(config, visuals.chassisMesh, invChassis, (o) => {
    let cur: THREE.Object3D | null = o;
    while (cur) {
      if (cur === visuals.steeringWheelNode || cur === visuals.shadowProxy) return true;
      cur = cur.parent;
    }
    return false;
  });
  if (flat) {
    const normal = clampScreenNormal(flat.normal.clone());
    return {
      pos: flat.center.clone().addScaledVector(normal, 0.01),
      normal,
      width: THREE.MathUtils.clamp(flat.width + 0.02, 0.22, 0.34),
      height: THREE.MathUtils.clamp(flat.height + 0.016, 0.125, 0.19),
    };
  }

  // 3. Universal fallback: raycast straight forward (+Z) onto the car's center dashboard screen surface
  if (opaqueMeshes.length > 0) {
    const raycaster = new THREE.Raycaster();
    const worldOrigin = new THREE.Vector3();
    const worldDir = new THREE.Vector3(0, 0, 1).transformDirection(visuals.chassisMesh.matrixWorld).normalize();
    raycaster.near = 0.04;
    raycaster.far = 0.72;

    const hits: Array<{ p: THREE.Vector3; n: THREE.Vector3 }> = [];
    // Sample the upper-center infotainment screen band above the AC vents
    const xOffsets = [-0.08, -0.04, 0, 0.04, 0.08];
    const yOffsets = [ey - 0.065, ey - 0.095, ey - 0.125, ey - 0.155];
    const startZ = ez + 0.26;

    for (const oy of yOffsets) {
      for (const ox of xOffsets) {
        worldOrigin.set(ox, oy, startZ).applyMatrix4(visuals.chassisMesh.matrixWorld);
        raycaster.set(worldOrigin, worldDir);
        const res = raycaster.intersectObjects(opaqueMeshes, false);
        for (const hit of res) {
          const hitLocal = hit.point.clone().applyMatrix4(invChassis);
          if (hitLocal.z < minZBound || hitLocal.z > maxZBound) continue;
          if (!hit.face) continue;
          normMat.getNormalMatrix(hit.object.matrixWorld);
          const nWorld = hit.face.normal.clone().applyMatrix3(normMat).normalize();
          const nLocal = nWorld.transformDirection(invChassis).normalize();
          // Require a genuinely vertical/tilted dashboard screen surface (ignore horizontal dash top)
          if (Math.abs(nLocal.z) > 0.58) {
            if (nLocal.z > 0) nLocal.negate();
            hits.push({ p: hitLocal, n: nLocal });
            break;
          }
        }
      }
    }

    if (hits.length >= 3) {
      // Prefer the upper half of valid hits where the factory infotainment screen sits above the AC vents
      hits.sort((a, b) => b.p.y - a.p.y);
      const topY = hits[0].p.y;
      const screenBand = hits.filter((h) => h.p.y >= topY - 0.09);
      const used = screenBand.length >= 3 ? screenBand : hits;

      const avgN = new THREE.Vector3();
      const center = new THREE.Vector3();
      for (const h of used) {
        center.add(h.p);
        avgN.add(h.n);
      }
      center.divideScalar(used.length);
      const normal = clampScreenNormal(avgN.normalize());

      // Anchor x close to center console, y centered in the detected screen band
      center.x = THREE.MathUtils.clamp(center.x, -0.05, 0.05);
      // Push flush just in front (+14 mm) of the rearmost hit in the band so nothing peeks through
      const centerProj = center.dot(normal);
      let maxProj = centerProj;
      for (const h of used) {
        const d = h.p.dot(normal);
        if (d > maxProj) maxProj = d;
      }
      center.addScaledVector(normal, maxProj - centerProj + 0.014);

      return {
        pos: center,
        normal,
        width: 0.275,
        height: 0.15,
      };
    }
  }

  // 4. Procedural / minimal fallback
  const y = sw ? Math.min(ey - 0.11, sw[1] + 0.09) : ey - 0.12;
  const z = sw ? sw[2] + 0.09 : ez + 0.52;
  return {
    pos: new THREE.Vector3(0, y, z),
    normal: new THREE.Vector3(0.14, 0.1, -0.985).normalize(),
    width: 0.26,
    height: 0.145,
  };
}

/**
 * Mounts a sleek flush-fit infotainment navigation display directly on top of each vehicle's
 * existing center-console screen (completely covering any factory screen underneath).
 */
export function createDashboardNaviDisplay(config: VehicleConfig, visuals: BuiltVehicleVisuals): THREE.Group {
  const a = getSharedAssets();
  const place = detectFactoryScreenPlacement(config, visuals);

  const g = new THREE.Group();
  g.name = 'DashboardItemDriveNavi';
  g.position.copy(place.pos);

  // Align local -Z directly along the factory screen's outward surface normal
  const fwd = place.normal.clone().negate().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, fwd).normalize();
  const trueUp = new THREE.Vector3().crossVectors(fwd, right).normalize();
  const rotMat = new THREE.Matrix4().makeBasis(right, trueUp, fwd);
  g.quaternion.setFromRotationMatrix(rotMat);

  const w = place.width;
  const h = place.height;
  const d = 0.014;

  // Slim OEM black glass-bezel housing (no floating stalk — sits flush against the factory screen!)
  const frame = new THREE.Mesh(a.unitBoxGeo, a.bezelMat);
  frame.scale.set(w, h, d);
  g.add(frame);

  // Crisp glowing SIXT NAV screen facing driver (-Z)
  const screen = new THREE.Mesh(a.unitPlaneGeo, a.screenMat);
  screen.scale.set(w - 0.014, h - 0.012, 1);
  screen.position.set(0, 0.001, -(d * 0.5 + 0.001));
  screen.rotation.y = Math.PI;
  g.add(screen);
  g.userData.screenMesh = screen;

  // Thin SIXT-orange lower accent hairline
  const trim = new THREE.Mesh(a.unitBoxGeo, a.accentMat);
  trim.scale.set(w - 0.01, 0.004, d + 0.002);
  trim.position.set(0, -h * 0.5 + 0.002, -0.0005);
  g.add(trim);

  for (const child of g.children) {
    child.castShadow = false;
    child.receiveShadow = false;
  }

  return g;
}

/**
 * Updates the single shared Dashboard Navi canvas texture for the currently driven vehicle.
 * Throttled to ~12 Hz and skipped whenever heading/distance didn't change — virtually zero CPU cost.
 */
export function updateSharedDashboardNavi(
  carX: number,
  carZ: number,
  fwdX: number,
  fwdZ: number,
  target: DashboardNaviTarget | null,
  hasCarPlay: boolean,
  elapsedSec: number
): void {
  if (!shared || !target) return;
  if (elapsedSec - lastDrawTime < 0.08) return;

  const dx = target.targetX - carX;
  const dz = target.targetZ - carZ;
  const dist = Math.hypot(dx, dz);

  // Car forward = (fwdX, fwdZ); driver's RIGHT (toward -X passenger side) = (-fwdZ, fwdX)
  const dotFwd = dx * fwdX + dz * fwdZ;
  const dotRight = dx * -fwdZ + dz * fwdX;
  const relAngle = Math.atan2(dotRight, dotFwd);

  const angleBucket = Math.round((relAngle * 180) / Math.PI / 2); // 2° resolution
  const distBucket = Math.round(dist / 5) * 5; // 5m steps
  if (
    angleBucket === lastAngleBucket &&
    distBucket === lastDistBucket &&
    target.label === lastLabel &&
    target.phase === lastPhase &&
    hasCarPlay === lastCarPlay
  ) {
    return;
  }

  lastDrawTime = elapsedSec;
  lastAngleBucket = angleBucket;
  lastDistBucket = distBucket;
  lastLabel = target.label;
  lastPhase = target.phase;
  lastCarPlay = hasCarPlay;

  drawNaviCanvas(shared.ctx, relAngle, dist, target.label, target.phase, hasCarPlay);
  shared.tex.needsUpdate = true;
}

/**
 * Syncs the driven car's Dashboard Navi screen, bezel, and accent hairline with VehicleDamage
 * charring & red ember glow (and restores them cleanly on repair or when exiting the car).
 */
export function updateSharedDashboardNaviDamage(
  dashNavi: THREE.Group | null,
  scorch: number,
  emberGlow: number
): void {
  if (!shared) return;
  const useDamaged = !!dashNavi && (scorch > 0.05 || emberGlow > 0.01);

  if (!useDamaged) {
    if (lastDamagedNaviScreen) {
      lastDamagedNaviScreen.material = shared.screenMat;
      lastDamagedNaviScreen = null;
    }
    if (sharedNaviDamaged) {
      sharedNaviDamaged = false;
      shared.screenDamageMat.color.copy(NAVI_SCREEN_BASE_COLOR);
      shared.screenDamageMat.emissive.copy(NAVI_BLACK);
      shared.screenDamageMat.emissiveIntensity = 0;
      shared.screenDamageMat.roughness = 0.35;
      shared.screenDamageMat.metalness = 0.12;

      shared.bezelMat.color.copy(NAVI_BEZEL_BASE_COLOR);
      shared.bezelMat.emissive.copy(NAVI_BLACK);
      shared.bezelMat.emissiveIntensity = 0;
      shared.bezelMat.roughness = 0.28;
      shared.bezelMat.metalness = 0.45;

      shared.accentMat.color.copy(NAVI_ACCENT_BASE_COLOR);
      shared.accentMat.emissive.copy(NAVI_ACCENT_BASE_EMISSIVE);
      shared.accentMat.emissiveIntensity = 0.5;
      shared.accentMat.roughness = 0.35;
      shared.accentMat.metalness = 0;
    }
    return;
  }

  const screen = dashNavi.userData.screenMesh as THREE.Mesh | undefined;
  if (lastDamagedNaviScreen && lastDamagedNaviScreen !== screen) {
    lastDamagedNaviScreen.material = shared.screenMat;
    lastDamagedNaviScreen = null;
  }
  if (screen && screen.material !== shared.screenDamageMat) {
    screen.material = shared.screenDamageMat;
    lastDamagedNaviScreen = screen;
  }

  sharedNaviDamaged = true;
  const s90 = Math.min(1, scorch * 0.9);
  const s85 = Math.min(1, scorch * 0.85);
  const emberLerp = emberGlow > 0.01 ? Math.min(1, emberGlow) : 0;
  const emberInt = emberGlow > 0.01 ? emberGlow * 0.65 : 0;

  shared.screenDamageMat.color.copy(NAVI_SCREEN_BASE_COLOR).lerp(NAVI_CHARRED_COLOR, s90);
  shared.screenDamageMat.roughness = THREE.MathUtils.lerp(0.35, 0.94, s85);
  shared.screenDamageMat.metalness = 0.12;
  shared.screenDamageMat.emissive.copy(NAVI_BLACK).lerp(NAVI_EMBER_COLOR, emberLerp);
  shared.screenDamageMat.emissiveIntensity = emberInt;

  shared.bezelMat.color.copy(NAVI_BEZEL_BASE_COLOR).lerp(NAVI_CHARRED_COLOR, s90);
  shared.bezelMat.roughness = THREE.MathUtils.lerp(0.28, 0.94, s85);
  shared.bezelMat.metalness = THREE.MathUtils.lerp(0.45, 0.12, s85);
  shared.bezelMat.emissive.copy(NAVI_BLACK).lerp(NAVI_EMBER_COLOR, emberLerp);
  shared.bezelMat.emissiveIntensity = emberInt;

  shared.accentMat.color.copy(NAVI_ACCENT_BASE_COLOR).lerp(NAVI_CHARRED_COLOR, s90);
  shared.accentMat.roughness = THREE.MathUtils.lerp(0.35, 0.94, s85);
  shared.accentMat.metalness = THREE.MathUtils.lerp(0, 0.12, s85);
  if (emberGlow > 0.01) {
    shared.accentMat.emissive.copy(NAVI_ACCENT_BASE_EMISSIVE).lerp(NAVI_EMBER_COLOR, emberLerp);
    shared.accentMat.emissiveIntensity = Math.max(0.5, emberInt);
  } else {
    shared.accentMat.emissive.copy(NAVI_ACCENT_BASE_EMISSIVE);
    shared.accentMat.emissiveIntensity = scorch > 0.7 ? 0 : 0.5;
  }
}
