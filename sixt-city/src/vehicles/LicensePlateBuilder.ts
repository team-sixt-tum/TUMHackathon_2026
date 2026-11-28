import * as THREE from 'three';
import { VehicleConfig } from '../types/game';

/** Clean, compact, high-legibility license plate dimensions in meters */
const PLATE_WIDTH = 0.40;
const PLATE_HEIGHT = 0.145;
const PLATE_DEPTH = 0.01;
const HOLDER_PAD_X = 0.016;
const HOLDER_PAD_TOP = 0.01;
const HOLDER_PAD_BOTTOM = 0.018;
const HOLDER_DEPTH = 0.008;

let cachedPlateTexture: THREE.CanvasTexture | null = null;
let cachedPlateFrontMat: THREE.MeshStandardMaterial | null = null;
let cachedPlateEdgeMat: THREE.MeshStandardMaterial | null = null;
let cachedHolderMat: THREE.MeshStandardMaterial | null = null;
let cachedAccentMat: THREE.MeshStandardMaterial | null = null;

function createPlateTexture(): THREE.CanvasTexture {
  if (cachedPlateTexture) return cachedPlateTexture;

  const w = 1024;
  const h = 372;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Clean matte-white plate background (no blue strip, no glare washout)
    ctx.fillStyle = '#f6f7f9';
    ctx.fillRect(0, 0, w, h);

    // Subtle crisp inner black border
    ctx.strokeStyle = '#14171d';
    ctx.lineWidth = 12;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    // Clean, open, high-legibility geometric bold sans-serif (no stroke bloat!)
    const fontFamily = '"Helvetica Neue", "Inter", Arial, sans-serif';
    const tracking = 10;
    const wordGap = 112;
    let fontSize = 188;

    const measureTracked = (word: string) => {
      let total = 0;
      for (let i = 0; i < word.length; i++) {
        total += ctx.measureText(word[i]).width;
        if (i < word.length - 1) total += tracking;
      }
      return total;
    };

    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    const maxAllowedW = w - 68;
    let leftW = measureTracked('GTA');
    let rightW = measureTracked('SIXT');
    let combinedW = leftW + wordGap + rightW;
    if (combinedW > maxAllowedW) {
      fontSize = Math.floor(fontSize * (maxAllowedW / combinedW));
      ctx.font = `800 ${fontSize}px ${fontFamily}`;
      leftW = measureTracked('GTA');
      rightW = measureTracked('SIXT');
      combinedW = leftW + wordGap + rightW;
    }

    const drawTracked = (word: string, startX: number, y: number) => {
      let x = startX;
      for (let i = 0; i < word.length; i++) {
        const ch = word[i];
        ctx.fillText(ch, x, y);
        x += ctx.measureText(ch).width + tracking;
      }
    };

    ctx.fillStyle = '#0b0d12';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const startX = (w - combinedW) * 0.5;
    const midY = h * 0.525;

    drawTracked('GTA', startX, midY);

    // Two crisp stacked dots centered in the gap between GTA and SIXT (German plate seal style)
    const dotCx = startX + leftW + wordGap * 0.5;
    const dotR = 26;
    const dotOffsetY = 42;
    for (const dy of [-dotOffsetY, dotOffsetY]) {
      ctx.beginPath();
      ctx.arc(dotCx, midY - 2 + dy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }

    drawTracked('SIXT', startX + leftW + wordGap, midY);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  cachedPlateTexture = texture;
  return texture;
}

function getPlateMaterials(): {
  frontMat: THREE.MeshStandardMaterial;
  edgeMat: THREE.MeshStandardMaterial;
  holderMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
} {
  if (!cachedPlateFrontMat) {
    cachedPlateFrontMat = new THREE.MeshStandardMaterial({
      map: createPlateTexture(),
      roughness: 0.45,
      metalness: 0.04,
    });
  }
  if (!cachedPlateEdgeMat) {
    cachedPlateEdgeMat = new THREE.MeshStandardMaterial({
      color: '#1b1d22',
      roughness: 0.45,
      metalness: 0.35,
    });
  }
  if (!cachedHolderMat) {
    cachedHolderMat = new THREE.MeshStandardMaterial({
      color: '#121418',
      roughness: 0.55,
      metalness: 0.25,
    });
  }
  if (!cachedAccentMat) {
    cachedAccentMat = new THREE.MeshStandardMaterial({
      color: '#ff5f00',
      roughness: 0.35,
    });
  }
  return {
    frontMat: cachedPlateFrontMat,
    edgeMat: cachedPlateEdgeMat,
    holderMat: cachedHolderMat,
    accentMat: cachedAccentMat,
  };
}

/**
 * Builds a single 3D "GTA   SIXT" German license plate + sleek matte black holder frame.
 * Local orientation: plate face points toward +Z, centered at (0, 0, 0) on its back mounting plane.
 */
export function createGtaSixtLicensePlate(
  width = PLATE_WIDTH,
  height = PLATE_HEIGHT
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'GtaSixtLicensePlate';

  const { frontMat, edgeMat, holderMat, accentMat } = getPlateMaterials();

  // Matte black dealer license-plate holder frame behind the aluminum plate
  const holderW = width + HOLDER_PAD_X * 2;
  const holderH = height + HOLDER_PAD_TOP + HOLDER_PAD_BOTTOM;
  const holderOffsetY = (HOLDER_PAD_TOP - HOLDER_PAD_BOTTOM) * 0.5;
  const holderGeo = new THREE.BoxGeometry(holderW, holderH, HOLDER_DEPTH);
  const holderMesh = new THREE.Mesh(holderGeo, holderMat);
  holderMesh.position.set(0, holderOffsetY, HOLDER_DEPTH * 0.5);
  holderMesh.castShadow = false;
  holderMesh.receiveShadow = true;
  group.add(holderMesh);

  // Subtle SIXT orange accent strip along bottom rim of the plate holder
  const accentStrip = new THREE.Mesh(
    new THREE.BoxGeometry(holderW * 0.32, 0.008, 0.003),
    accentMat
  );
  accentStrip.position.set(0, -height * 0.5 - HOLDER_PAD_BOTTOM * 0.5, HOLDER_DEPTH + 0.0015);
  group.add(accentStrip);

  // Aluminum embossed plate (material index 4 = +Z front face)
  const plateGeo = new THREE.BoxGeometry(width, height, PLATE_DEPTH);
  const plateMats = [edgeMat, edgeMat, edgeMat, edgeMat, frontMat, edgeMat];
  const plateMesh = new THREE.Mesh(plateGeo, plateMats);
  plateMesh.position.set(0, 0, HOLDER_DEPTH + PLATE_DEPTH * 0.5 - 0.002);
  plateMesh.castShadow = false;
  plateMesh.receiveShadow = true;
  group.add(plateMesh);

  return group;
}

/**
 * Measured mounting heights (meters above resting ground plane) for every vehicle in the fleet,
 * matching each car's actual front bumper and rear trunk/tailgate/bumper license-plate recess.
 */
const PLATE_MOUNT_HEIGHTS: Record<string, { frontHeight: number; rearHeight: number }> = {
  'bmw-m8-convertible': { frontHeight: 0.42, rearHeight: 0.48 },
  'bmw-m4-competition': { frontHeight: 0.42, rearHeight: 0.76 },
  'bmw-x7-m60i': { frontHeight: 0.54, rearHeight: 0.96 },
  'bmw-m850i-gran-coupe': { frontHeight: 0.43, rearHeight: 0.63 },
  'bmw-m2-g87-coupe': { frontHeight: 0.42, rearHeight: 0.77 },
  'abarth-500': { frontHeight: 0.39, rearHeight: 0.77 },
  'audi-rs6-avant': { frontHeight: 0.42, rearHeight: 0.81 },
  'bmw-m3-touring': { frontHeight: 0.42, rearHeight: 0.81 },
  'bmw-m5-g90-2025': { frontHeight: 0.42, rearHeight: 0.79 },
  'vw-golf-r-2025': { frontHeight: 0.49, rearHeight: 0.50 },
  'bmw-x5-2024': { frontHeight: 0.52, rearHeight: 0.92 },
  'vw-tiguan-2024': { frontHeight: 0.52, rearHeight: 0.86 },
  'bmw-m340i-g20': { frontHeight: 0.42, rearHeight: 0.80 },
  'vw-touran': { frontHeight: 0.50, rearHeight: 0.72 },
  'vw-t-cross': { frontHeight: 0.42, rearHeight: 0.78 },
};

const EXISTING_PLATE_RE = /plate|nomera/i;
const IGNORE_PLATE_LIGHT_RE = /light|glow/i;

/**
 * Attaches front (+Z) and rear (-Z) "GTA   SIXT" license plates cleanly onto a normalized
 * external GLB vehicle. Automatically hides standalone original manufacturer plates and
 * samples the exact front/rear bumper & recess surface Z so plates sit flush with zero clipping.
 */
export function attachLicensePlatesToGltfVehicle(
  modelScene: THREE.Group,
  chassisMesh: THREE.Group,
  config: VehicleConfig,
  groundY: number
): void {
  chassisMesh.updateMatrixWorld(true);
  const invChassis = chassisMesh.matrixWorld.clone().invert();
  const toChassis = new THREE.Matrix4();
  const pt = new THREE.Vector3();

  const detectedFrontBox = new THREE.Box3();
  const detectedRearBox = new THREE.Box3();
  const tempBox = new THREE.Box3();
  const tempSize = new THREE.Vector3();

  // 1. Detect & hide standalone original manufacturer plate meshes (never hide full bumpers!)
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const matNames = (Array.isArray(obj.material) ? obj.material : [obj.material])
      .map((m) => m?.name || '')
      .join(' ');
    const tag = `${obj.name} ${matNames}`;
    if (!EXISTING_PLATE_RE.test(tag) || IGNORE_PLATE_LIGHT_RE.test(tag)) return;

    tempBox.setFromObject(obj).applyMatrix4(invChassis);
    tempBox.getSize(tempSize);
    // Standalone plate meshes are narrow in X (<= 0.65m) and short in Y (<= 0.65m)
    if (tempSize.x > 0.65 || tempSize.y > 0.65) return;

    const pos = obj.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (pos) {
      toChassis.multiplyMatrices(invChassis, obj.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        pt.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
        if (pt.z > 0.5) detectedFrontBox.expandByPoint(pt);
        else if (pt.z < -0.5) detectedRearBox.expandByPoint(pt);
      }
    }

    // Hide the original manufacturer / placeholder plate so "GTA SIXT" replaces it cleanly
    obj.visible = false;
  });

  // Helper: sample exact outermost bumper/recess surface Z in chassis local space at height targetY
  const sampleSurfaceZ = (targetY: number, isFront: boolean): number | null => {
    let extZ = isFront ? -Infinity : Infinity;
    const halfBandY = 0.072;
    const halfWidthX = 0.19;

    modelScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      const pos = obj.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos || pos.count === 0) return;

      toChassis.multiplyMatrices(invChassis, obj.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        pt.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
        if (Math.abs(pt.x) <= halfWidthX && Math.abs(pt.y - targetY) <= halfBandY) {
          if (isFront && pt.z > 0.4 && pt.z > extZ) extZ = pt.z;
          if (!isFront && pt.z < -0.4 && pt.z < extZ) extZ = pt.z;
        }
      }
    });

    return Number.isFinite(extZ) ? extZ : null;
  };

  const isSuv = config.bodyStyle === 'boxySuv' || config.bodyStyle === 'sleekSuv';
  const heights = PLATE_MOUNT_HEIGHTS[config.id] ?? {
    frontHeight: isSuv ? 0.52 : 0.42,
    rearHeight: isSuv ? 0.88 : 0.78,
  };

  // --- FRONT LICENSE PLATE (+Z) ---
  let frontY = groundY + heights.frontHeight;
  let frontZ: number;
  if (!detectedFrontBox.isEmpty()) {
    frontY = (detectedFrontBox.min.y + detectedFrontBox.max.y) * 0.5;
    const surfaceZ = sampleSurfaceZ(frontY, true);
    frontZ = Math.max(detectedFrontBox.max.z - 0.004, (surfaceZ ?? detectedFrontBox.max.z) + 0.004);
  } else {
    const surfaceZ = sampleSurfaceZ(frontY, true);
    frontZ = (surfaceZ ?? config.chassisDimensions[2] * 0.5) + 0.008;
  }

  const frontPlate = createGtaSixtLicensePlate();
  frontPlate.name = 'FrontLicensePlate_GTA_SIXT';
  frontPlate.position.set(0, frontY, frontZ);
  chassisMesh.add(frontPlate);

  // --- REAR LICENSE PLATE (-Z) ---
  let rearY = groundY + heights.rearHeight;
  let rearZ: number;
  if (!detectedRearBox.isEmpty()) {
    rearY = (detectedRearBox.min.y + detectedRearBox.max.y) * 0.5;
    const surfaceZ = sampleSurfaceZ(rearY, false);
    rearZ = Math.min(detectedRearBox.min.z + 0.004, (surfaceZ ?? detectedRearBox.min.z) - 0.004);
  } else {
    const surfaceZ = sampleSurfaceZ(rearY, false);
    rearZ = (surfaceZ ?? -config.chassisDimensions[2] * 0.5) - 0.008;
  }

  const rearPlate = createGtaSixtLicensePlate();
  rearPlate.name = 'RearLicensePlate_GTA_SIXT';
  rearPlate.position.set(0, rearY, rearZ);
  rearPlate.rotation.y = Math.PI;
  chassisMesh.add(rearPlate);
}
