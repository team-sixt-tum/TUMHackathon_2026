import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { detectMobileDevice } from '../mobile/isMobileDevice';
import { BuiltVehicleVisuals } from '../vehicles/ProceduralVehicleBuilder';
import { repaintLiveryPixels } from './policeLiveryAlgo';

/** Material of the source model that carries the livery texture */
const LIVERY_MATERIAL = 'body_texture';

let repainted: THREE.Texture | null = null;
let decalCache: { geometry: THREE.BufferGeometry; material: THREE.Material }[] | null = null;

function liveryMaterials(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m instanceof THREE.MeshStandardMaterial && m.name === LIVERY_MATERIAL && !out.includes(m)) out.push(m);
    }
  });
  return out;
}

/** The Romanian livery repainted once (blue fields, white stripes, no lettering / flags) */
function repaintedTexture(source: THREE.Texture): THREE.Texture {
  if (repainted) return repainted;
  const img = source.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  repaintLiveryPixels(data.data, canvas.width, canvas.height);
  ctx.putImageData(data, 0, 0);

  // Downscale the 2048px repainted livery for GPU upload (1024px desktop, 512px mobile) and free source
  const isMobile = detectMobileDevice();
  const maxDim = isMobile ? 512 : 1024;
  let finalCanvas = canvas;
  if (canvas.width > maxDim || canvas.height > maxDim) {
    finalCanvas = document.createElement('canvas');
    finalCanvas.width = Math.min(maxDim, canvas.width);
    finalCanvas.height = Math.min(maxDim, canvas.height);
    const dctx = finalCanvas.getContext('2d')!;
    dctx.imageSmoothingEnabled = true;
    dctx.imageSmoothingQuality = isMobile ? 'medium' : 'high';
    dctx.drawImage(canvas, 0, 0, finalCanvas.width, finalCanvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }

  const tex = new THREE.CanvasTexture(finalCanvas);
  tex.flipY = source.flipY;
  tex.colorSpace = source.colorSpace;
  tex.wrapS = source.wrapS;
  tex.wrapT = source.wrapT;
  tex.anisotropy = isMobile ? 2 : 4;
  tex.channel = source.channel;
  source.dispose();
  repainted = tex;
  return tex;
}

/** White "POLIZEI" lettering on a transparent canvas (Bavarian police font is a narrow sans) */
function letteringTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 150px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // slight letter spacing like the real door lettering
  const text = 'POLIZEI';
  const spacing = 14;
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1);
  let x = (c.width - total) / 2;
  ctx.textAlign = 'left';
  for (let i = 0; i < text.length; i++) {
    ctx.fillText(text[i], x, c.height / 2 + 6);
    x += widths[i] + spacing;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Paints a loaded police car in German colours: repainted livery texture plus "POLIZEI" decals
 * on both doors and the bonnet. The decal geometry is projected once onto the first car and
 * shared by all later copies (every copy has the same body).
 */
export function applyPoliceLook(visuals: BuiltVehicleVisuals): void {
  const mats = liveryMaterials(visuals.root);
  for (const m of mats) {
    if (m.map) {
      m.map = repaintedTexture(m.map);
      m.needsUpdate = true;
    }
  }

  if (!decalCache) decalCache = buildDecals(visuals);
  for (const d of decalCache) {
    const mesh = new THREE.Mesh(d.geometry, d.material);
    mesh.name = 'PolizeiDecal';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    visuals.chassisMesh.add(mesh);
  }
}

function buildDecals(visuals: BuiltVehicleVisuals): { geometry: THREE.BufferGeometry; material: THREE.Material }[] {
  const root = visuals.root;
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  root.updateMatrixWorld(true);
  // the painted body parts are the projection targets
  const targets: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && !(Array.isArray(o.material)) && o.material.name === LIVERY_MATERIAL) targets.push(o);
  });
  if (targets.length === 0) return [];
  const box = new THREE.Box3();
  for (const t of targets) box.expandByObject(t);
  const size = box.getSize(new THREE.Vector3());

  const material = new THREE.MeshStandardMaterial({
    map: letteringTexture(),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    roughness: 0.35,
    metalness: 0.1,
  });
  // decal vertices come out in world space = root space here; keep them relative to the chassis
  const toChassis = visuals.chassisMesh.matrixWorld.clone().invert();
  const midZ = (box.min.z + box.max.z) / 2;
  const doorY = box.min.y + size.y * 0.36;
  const letterLen = Math.min(2.0, size.z * 0.42);
  const letterH = letterLen * 0.19;
  const placements: Array<{ pos: THREE.Vector3; rot: THREE.Euler; size: THREE.Vector3 }> = [
    // right side (-X), readable from outside
    { pos: new THREE.Vector3(box.min.x, doorY, midZ - 0.05), rot: new THREE.Euler(0, -Math.PI / 2, 0), size: new THREE.Vector3(letterLen, letterH, 0.9) },
    // left side (+X)
    { pos: new THREE.Vector3(box.max.x, doorY, midZ - 0.05), rot: new THREE.Euler(0, Math.PI / 2, 0), size: new THREE.Vector3(letterLen, letterH, 0.9) },
    // bonnet, readable from the front
    { pos: new THREE.Vector3(0, box.min.y + size.y * 0.62, box.max.z - size.z * 0.17), rot: new THREE.Euler(-Math.PI / 2, 0, 0), size: new THREE.Vector3(size.x * 0.62, size.x * 0.12, 0.9) },
  ];
  const out: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
  for (const p of placements) {
    const parts: THREE.BufferGeometry[] = [];
    for (const t of targets) {
      // plain copy: DecalGeometry.clone() needs its source mesh, which crash damage cannot give it
      const g = new THREE.BufferGeometry().copy(new DecalGeometry(t, p.pos, p.rot, p.size));
      if (g.getAttribute('position').count > 0) parts.push(g);
    }
    for (const g of parts) {
      g.applyMatrix4(toChassis);
      out.push({ geometry: g, material });
    }
  }
  return out;
}
