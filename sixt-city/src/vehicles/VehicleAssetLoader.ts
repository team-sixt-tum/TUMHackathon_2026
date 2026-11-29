import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { fetchAndParseGltf, loadSharedGltf } from '../engine/gltfLoader';
import { detectMobileDevice } from '../mobile/isMobileDevice';
import { VehicleConfig } from '../types/game';
import { attachLicensePlatesToGltfVehicle } from './LicensePlateBuilder';
import { buildProceduralVehicle, BuiltVehicleVisuals } from './ProceduralVehicleBuilder';
import { restingWheelBottomY as getRestingWheelBottomY } from './rideHeight';

/**
 * Downscales oversized embedded GLB textures on mobile phones to keep total GPU VRAM well
 * inside smartphone WebGL budgets (~75% less texture VRAM per 1024px map) while staying sharp
 * on phone screens. Desktop is completely untouched.
 */
function downscaleTextureForMobile(tex: THREE.Texture, maxSize: number): void {
  const img = tex.image as
    | (CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; close?: () => void })
    | undefined;
  if (!img) return;
  const w = img.naturalWidth ?? img.width ?? 0;
  const h = img.naturalHeight ?? img.height ?? 0;
  if (w <= maxSize && h <= maxSize) return;
  if (w <= 0 || h <= 0) return;

  const scale = maxSize / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(img, 0, 0, nw, nh);
  if (typeof img.close === 'function') {
    try {
      img.close();
    } catch {
      /* ignore already-closed ImageBitmap */
    }
  }
  tex.image = canvas;
  tex.needsUpdate = true;
}


const smoothedGeometries = new WeakSet<THREE.BufferGeometry>();

/**
 * Plain-colour body paint on scanned/exported car meshes ships with split, noisy vertex normals
 * that read as creases and dents in the reflections. Rebuilds them as smooth normals (hard edges
 * above ~55 degrees stay sharp). Untextured, non-normal-mapped paint only: UVs are not needed there.
 */
function smoothPaintNormals(mesh: THREE.Mesh): void {
  const mat = mesh.material;
  if (Array.isArray(mat) || !/paint|body/i.test(mat.name || '')) return;
  const std = mat as THREE.MeshStandardMaterial;
  if (std.map || std.normalMap || std.transparent) return;
  const geo = mesh.geometry as THREE.BufferGeometry;
  if (smoothedGeometries.has(geo) || mesh instanceof THREE.SkinnedMesh) return;
  const pos = geo.attributes.position;
  if (!pos || pos.count < 500 || geo.groups.length > 1) return;
  try {
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      arr[i * 3] = pos.getX(i);
      arr[i * 3 + 1] = pos.getY(i);
      arr[i * 3 + 2] = pos.getZ(i);
    }
    const flat = new THREE.BufferGeometry();
    flat.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    if (geo.index) flat.setIndex(new THREE.BufferAttribute(Uint32Array.from(geo.index.array as ArrayLike<number>), 1));
    const smooth = toCreasedNormals(flat.index ? flat.toNonIndexed() : flat, Math.PI * 0.3);
    flat.dispose();
    smoothedGeometries.add(smooth);
    mesh.geometry = smooth;
  } catch {
    /* keep the original normals */
  }
}

/** Anisotropic filtering on desktop; mobile caps anisotropy & downscales heavy textures to prevent VRAM OOM */
function prepareVehicleTextures(root: THREE.Object3D, preserveMaterialName?: string): void {
  const isMobile = detectMobileDevice();
  const seen = new Set<THREE.Texture>();
  const colorTex = new Set<THREE.Texture>();

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const rec = m as unknown as Record<string, unknown>;
      if (rec.map instanceof THREE.Texture) colorTex.add(rec.map);
      if (rec.emissiveMap instanceof THREE.Texture) colorTex.add(rec.emissiveMap);
    }
  });

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const skipResize = preserveMaterialName && m.name === preserveMaterialName;
      for (const v of Object.values(m as unknown as Record<string, unknown>)) {
        if (!(v instanceof THREE.Texture) || seen.has(v)) continue;
        seen.add(v);
        if (isMobile) {
          v.anisotropy = 2;
          if (!skipResize) {
            downscaleTextureForMobile(v, colorTex.has(v) ? 512 : 128);
          }
        } else {
          v.anisotropy = 8;
        }
      }
    }
  });
}

/**
 * Loads an external GLB/glTF vehicle model from `config.modelPath`, automatically
 * normalizing scale, pivot centering, and tire-to-ground alignment so Sketchfab
 * and multi-source GLBs render at accurate real-world proportions flush with the road.
 *
 * Keeps the real GLB interior intact and crystal-clear from inside the driver's seat,
 * and either re-pivots a named steering wheel node OR surgically extracts steering wheel
 * triangle islands into compacted wheel geometry with exact PCA steering-column alignment.
 */
export async function loadVehicleVisuals(config: VehicleConfig): Promise<BuiltVehicleVisuals> {
  if (config.modelPath) {
    try {
      const gltf = await fetchAndParseGltf(config.modelPath);
      if (gltf) {
        prepareVehicleTextures(gltf.scene);
        return await wrapExternalGltf(gltf.scene, config);
      }
    } catch (err) {
      console.warn(`[VehicleAssetLoader] Falling back to procedural car for ${config.id}:`, err);
    }
  }

  return buildProceduralVehicle(config);
}

const sharedBuiltTemplate = new Map<string, Promise<BuiltVehicleVisuals>>();

/**
 * Clones a fully processed BuiltVehicleVisuals template in ~1 ms: geometries and shadow proxy
 * are shared (marked `sharedGeometry = true` so VehicleDamage clones lazily on first crash),
 * while materials are cloned per instance so burns/scratches stay independent per car.
 */
function cloneBuiltVehicleVisuals(template: BuiltVehicleVisuals): BuiltVehicleVisuals {
  const root = template.root.clone(true);
  const nodeMap = new Map<THREE.Object3D, THREE.Object3D>();
  const matMap = new Map<THREE.Material, THREE.Material>();

  const cloneMat = (m: THREE.Material): THREE.Material => {
    let copy = matMap.get(m);
    if (!copy) {
      copy = m.clone();
      matMap.set(m, copy);
    }
    return copy;
  };

  const pair = (src: THREE.Object3D, dst: THREE.Object3D): void => {
    nodeMap.set(src, dst);
    if (src === template.driverDoorPivot || src === template.passengerDoorPivot) {
      dst.userData = { ...src.userData };
    }
    if (dst instanceof THREE.Mesh && src !== template.shadowProxy) {
      dst.userData = { ...src.userData, sharedGeometry: true };
      dst.material = Array.isArray(dst.material) ? dst.material.map(cloneMat) : cloneMat(dst.material);
    }
    const len = Math.min(src.children.length, dst.children.length);
    for (let i = 0; i < len; i++) {
      pair(src.children[i], dst.children[i]);
    }
  };
  pair(template.root, root);

  const mapNode = <T extends THREE.Object3D>(n: T): T => (nodeMap.get(n) as T | undefined) ?? n;

  return {
    root,
    chassisMesh: mapNode(template.chassisMesh),
    wheelNodes: template.wheelNodes.map(mapNode) as [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D],
    brakeLightMat: cloneMat(template.brakeLightMat) as THREE.MeshStandardMaterial,
    reverseLightMat: cloneMat(template.reverseLightMat) as THREE.MeshStandardMaterial,
    steeringWheelNode: template.steeringWheelNode ? mapNode(template.steeringWheelNode) : undefined,
    driverDoorPivot: template.driverDoorPivot ? mapNode(template.driverDoorPivot) : undefined,
    passengerDoorPivot: template.passengerDoorPivot ? mapNode(template.passengerDoorPivot) : undefined,
    isExternalModel: template.isExternalModel,
    interiorParts: template.interiorParts?.map(mapNode),
    lodMeshes: template.lodMeshes?.map(mapNode),
    shadowProxy: template.shadowProxy ? mapNode(template.shadowProxy) : undefined,
  };
}

/**
 * Like loadVehicleVisuals, but for many copies of the same model (police patrol cars):
 * the GLB is downloaded, parsed, extracted, merged, and post-processed ONCE into a template,
 * then every patrol car gets a fast clone with its own materials.
 */
export async function loadVehicleVisualsShared(
  config: VehicleConfig,
  postProcess?: (visuals: BuiltVehicleVisuals) => void
): Promise<BuiltVehicleVisuals> {
  if (!config.modelPath) return buildProceduralVehicle(config);
  const key = `${config.id}|${config.modelPath}`;
  let pending = sharedBuiltTemplate.get(key);
  if (!pending) {
    pending = loadSharedGltf(config.modelPath)
      .then((gltf) => {
        const cloned = gltf.scene.clone(true);
        // Preserve police body_texture at 2048px until applyPoliceLook() repaints & downscales it
        prepareVehicleTextures(cloned, config.isPolice ? 'body_texture' : undefined);
        return wrapExternalGltf(cloned, config);
      })
      .then((built) => {
        postProcess?.(built);
        return built;
      });
    pending.catch(() => {
      sharedBuiltTemplate.delete(key);
    });
    sharedBuiltTemplate.set(key, pending);
  }
  const template = await pending;
  return cloneBuiltVehicleVisuals(template);
}

/** Releases cached vehicle template promises once patrol spawning is complete */
export function clearSharedVehicleTemplates(): void {
  sharedBuiltTemplate.clear();
}

function findNodeFlexible(root: THREE.Object3D, rawName: string): THREE.Object3D | undefined {
  const exact = root.getObjectByName(rawName);
  if (exact) return exact;
  // GLTFLoader sanitizes node names (strips ':', spaces, '#', etc.)
  const sanitized = THREE.PropertyBinding.sanitizeNodeName(rawName);
  const bySanitized = root.getObjectByName(sanitized);
  if (bySanitized) return bySanitized;

  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetNorm = normalize(rawName);
  let found: THREE.Object3D | undefined;
  root.traverse((obj) => {
    if (!found && obj.name && normalize(obj.name) === targetNorm) {
      found = obj;
    }
  });
  return found;
}

/** Lets the browser render a frame between the heavy preparation steps of a car model */
function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function wrapExternalGltf(modelScene: THREE.Group, config: VehicleConfig): Promise<BuiltVehicleVisuals> {
  makeGeometriesUnique(modelScene);
  const root = new THREE.Group();
  root.name = `ExternalVehicle_${config.id}`;

  const chassisMesh = new THREE.Group();
  const orientGroup = new THREE.Group();
  orientGroup.add(modelScene);

  orientGroup.rotation.set(config.rotation[0], config.rotation[1], config.rotation[2]);
  orientGroup.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(orientGroup);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  if (rawSize.x > rawSize.z * 1.15 && config.rotation[1] === 0) {
    orientGroup.rotation.y += Math.PI * 0.5;
    orientGroup.updateMatrixWorld(true);
    rawBox.setFromObject(orientGroup);
    rawBox.getSize(rawSize);
    rawBox.getCenter(rawCenter);
  }

  const targetLength = config.chassisDimensions[2];
  const currentLength = Math.max(rawSize.z, 0.0001);
  const autoScale = targetLength / currentLength;

  const scaleGroup = new THREE.Group();
  scaleGroup.add(orientGroup);
  scaleGroup.scale.set(
    autoScale * config.scale[0],
    autoScale * config.scale[1],
    autoScale * config.scale[2]
  );
  scaleGroup.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(scaleGroup);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  // The road, in chassis space, under a car standing still: the tyres are stood exactly on it
  const restingWheelBottomY = getRestingWheelBottomY(config);

  scaleGroup.position.set(
    -scaledCenter.x + config.positionOffset[0],
    restingWheelBottomY - scaledBox.min.y + config.positionOffset[1],
    -scaledCenter.z + config.positionOffset[2]
  );

  // Optimize materials & shadow draw-calls for 15-car 60 FPS performance & solid opaque bodies
  let totalMeshCount = 0;
  modelScene.traverse((child) => {
    if (child instanceof THREE.Mesh) totalMeshCount++;
  });
  const isHighMeshModel = totalMeshCount > 220;
  const tempSphere = new THREE.Sphere();
  const tempMeshBox = new THREE.Box3();

  modelScene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (isHighMeshModel) {
      tempMeshBox.setFromObject(child);
      tempMeshBox.getBoundingSphere(tempSphere);
      child.castShadow = tempSphere.radius >= 0.32;
    } else {
      child.castShadow = true;
    }
    child.receiveShadow = true;

    if (config.smoothBodyNormals) smoothPaintNormals(child);
    const meshName = child.name.toLowerCase();
    const isInsideWindow = meshName.includes('windowinside');

    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      const matName = (mat.name || '').toLowerCase();
      // Only treat as glass based on the MATERIAL itself (never mutate a shared carpaint material!)
      const isOpaqueBodyMat =
        matName.includes('paint') ||
        matName.includes('body') ||
        matName.includes('metal') ||
        matName.includes('chrome') ||
        matName.includes('plastic') ||
        matName.includes('interior') ||
        matName.includes('light') ||
        matName.includes('red');
      const isGlassMat =
        !isOpaqueBodyMat &&
        (matName.includes('glass') ||
          matName.includes('window') ||
          matName.includes('windshield') ||
          (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0.35));
      // Some Sketchfab/CSR2 interior atlases store specular/glossiness in the PNG alpha channel
      // and export with alphaMode=BLEND (transparent=true, opacity=1, depthWrite=false), turning
      // matte leather steering wheels invisible and breaking cabin depth sorting.
      const isMisflaggedOpaqueInterior =
        matName.includes('interior') &&
        !matName.includes('glass') &&
        !matName.includes('window') &&
        mat.transparent &&
        mat.opacity >= 0.95;

      if (mat instanceof THREE.MeshPhysicalMaterial) {
        if (isGlassMat) {
          mat.transmission = 0;
          mat.transparent = true;
          mat.opacity = isInsideWindow ? 0.1 : 0.28;
          mat.roughness = Math.min(mat.roughness, 0.08);
          mat.clearcoat = 1.0;
          mat.depthWrite = false;
          mat.side = THREE.FrontSide;
        } else {
          if (mat.transmission > 0) {
            mat.transmission = 0;
          }
          if (isMisflaggedOpaqueInterior) {
            mat.transparent = false;
            mat.depthWrite = true;
            mat.alphaTest = 0;
          }
        }
        // pink sky + strong sun already light the paint: a high env boost blows white bodies out flat
        mat.envMapIntensity = isGlassMat ? 1.3 : 0.8;
        if (!isGlassMat && (matName.includes('paint') || matName.includes('body'))) {
          // mirror-glossy paint turns every slight waviness of a scanned body mesh into creases
          mat.roughness = Math.max(mat.roughness, 0.42);
          mat.clearcoatRoughness = Math.max(mat.clearcoatRoughness ?? 0, 0.3);
        }
        mat.needsUpdate = true;
      } else if (mat instanceof THREE.MeshStandardMaterial) {
        if (isGlassMat) {
          mat.transparent = true;
          mat.opacity = isInsideWindow ? 0.1 : 0.28;
          mat.depthWrite = false;
          mat.side = THREE.FrontSide;
        } else if (isMisflaggedOpaqueInterior) {
          mat.transparent = false;
          mat.depthWrite = true;
          mat.alphaTest = 0;
        }
        mat.envMapIntensity = isGlassMat ? 1.2 : 0.75;
        if (!isGlassMat && (matName.includes('paint') || matName.includes('body'))) {
          mat.roughness = Math.max(mat.roughness, 0.42);
        }
        mat.needsUpdate = true;
      }
    }
  });

  chassisMesh.add(scaleGroup);
  root.add(chassisMesh);
  root.updateMatrixWorld(true);

  // Attach front & rear "GTA  SIXT" license plates flush to each car's bumper / tailgate recess
  attachLicensePlatesToGltfVehicle(modelScene, chassisMesh, config, restingWheelBottomY);

  // 1. Named real steering wheel node (handles GLTFLoader sanitized names!)
  let steeringWheelNode: THREE.Object3D | undefined;
  if (config.steeringWheelMeshName) {
    const foundWheel = findNodeFlexible(modelScene, config.steeringWheelMeshName);
    if (foundWheel && foundWheel.parent) {
      steeringWheelNode = createCenteredSteeringPivot(foundWheel, chassisMesh);
    }
  }
  // 2. Fallback / primary surgical island extractor for merged or multi-submesh steering wheels
  if (!steeringWheelNode && config.steeringWheelZone) {
    steeringWheelNode = extractSteeringWheelFromMergedMeshes(
      modelScene,
      chassisMesh,
      config.steeringWheelZone
    );
  }

  // Road wheels: auto-detect tyre/rim/disc geometry around each wheel and re-pivot it on the hub
  const autoWheels = extractRoadWheels(modelScene, chassisMesh, config, restingWheelBottomY);

  // Driver's door (front-left, +X side): re-pivot named door nodes OR extract door triangle islands
  // onto an A-pillar hinge pivot so every car smoothly swings its 3D door open when entering
  const driverDoorPivot = extractDriverDoor(modelScene, chassisMesh, config, restingWheelBottomY, 1);
  // Front-right (passenger, -X) door: opened when the way around to the driver's door is blocked
  const passengerDoorPivot = extractDriverDoor(modelScene, chassisMesh, config, restingWheelBottomY, -1);

  // Bind optional named wheel meshes only if their local pivot is localized near the wheel hub
  const names = config.wheelMeshNames;
  const wheelKeys = [names?.frontLeft, names?.frontRight, names?.rearLeft, names?.rearRight];
  const wheelNodes: THREE.Object3D[] = wheelKeys.map((name, idx) => {
    if (autoWheels[idx]) return autoWheels[idx]!;
    if (name) {
      const found = findNodeFlexible(modelScene, name);
      if (found) {
        const localBox = new THREE.Box3().setFromObject(found);
        const worldCenter = new THREE.Vector3();
        const nodeWorldPos = new THREE.Vector3();
        localBox.getCenter(worldCenter);
        found.getWorldPosition(nodeWorldPos);
        if (worldCenter.distanceTo(nodeWorldPos) < 0.35) {
          return found;
        }
      }
    }
    const placeholder = new THREE.Object3D();
    placeholder.name = `VirtualWheel_${idx}`;
    root.add(placeholder);
    return placeholder;
  });

  // Performance: collapse the hundreds of static body/interior meshes into one mesh per material
  // tag cabin parts first so interior and exterior pieces are merged separately
  const movingNodes: THREE.Object3D[] = [
    ...wheelNodes,
    ...(steeringWheelNode ? [steeringWheelNode] : []),
    ...(driverDoorPivot ? [driverDoorPivot] : []),
    ...(passengerDoorPivot ? [passengerDoorPivot] : []),
  ];
  await tagInteriorMeshes(modelScene, chassisMesh, [
    ...wheelNodes,
    ...(driverDoorPivot ? [driverDoorPivot] : []),
    ...(passengerDoorPivot ? [passengerDoorPivot] : []),
  ]);
  mergeStaticMeshes(modelScene, chassisMesh, movingNodes);
  // drop the empty GLB scaffolding left after merging (thousands of nodes otherwise updated every frame)
  pruneStaticHierarchy(root, movingNodes);
  const interiorParts: THREE.Object3D[] = [];
  chassisMesh.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData.interior) interiorParts.push(o);
  });
  if (steeringWheelNode) interiorParts.push(steeringWheelNode);
  // ...and the many cut-out parts of each moving wheel / the steering wheel / the driver door inside their pivots
  for (const node of [...wheelNodes, steeringWheelNode, driverDoorPivot, passengerDoorPivot]) {
    if (node && !node.name.startsWith('VirtualWheel_')) mergeStaticMeshes(node, node as THREE.Group, []);
  }

  const dummyBrakeMat = new THREE.MeshStandardMaterial({ color: '#ff1f1f' });
  const dummyReverseMat = new THREE.MeshStandardMaterial({ color: '#ffffff' });

  return {
    root,
    chassisMesh,
    wheelNodes: wheelNodes as [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D],
    brakeLightMat: dummyBrakeMat,
    reverseLightMat: dummyReverseMat,
    steeringWheelNode,
    driverDoorPivot,
    passengerDoorPivot,
    isExternalModel: true,
    interiorParts,
    ...(await buildShadowProxy(root)),
  };
}

/**
 * Computes the exact steering column tilt angle (rotation around +X) from the steering
 * wheel's actual 3D vertex distribution in chassis local space via 2D Y-Z PCA.
 * Guarantees pure in-plane wheel rotation with zero wobbling or folding away!
 */
function computeSteeringColumnTiltX(
  objects: THREE.Object3D[],
  chassisSpace: THREE.Group,
  hubLocal: THREE.Vector3
): number {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const toChassis = new THREE.Matrix4();
  const pt = new THREE.Vector3();

  let syy = 0;
  let szz = 0;
  let syz = 0;
  let count = 0;

  for (const rootObj of objects) {
    rootObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const geo = obj.geometry as THREE.BufferGeometry;
      const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
      if (!pos || pos.count === 0) return;

      toChassis.multiplyMatrices(invChassis, obj.matrixWorld);
      const index = geo.index;
      if (index) {
        const step = Math.max(1, Math.floor(index.count / 1500));
        for (let i = 0; i < index.count; i += step) {
          const vi = index.getX(i);
          pt.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(toChassis);
          const dy = pt.y - hubLocal.y;
          const dz = pt.z - hubLocal.z;
          syy += dy * dy;
          szz += dz * dz;
          syz += dy * dz;
          count++;
        }
      } else {
        const step = Math.max(1, Math.floor(pos.count / 1500));
        for (let i = 0; i < pos.count; i += step) {
          pt.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
          const dy = pt.y - hubLocal.y;
          const dz = pt.z - hubLocal.z;
          syy += dy * dy;
          szz += dz * dz;
          syz += dy * dz;
          count++;
        }
      }
    });
  }

  if (count < 12) return 0.42;
  const angle = 0.5 * Math.atan2(2 * syz, syy - szz);
  return THREE.MathUtils.clamp(angle, 0.22, 0.56);
}

/**
 * Reparents a real GLB steering wheel node into a pivot Group placed at the steering
 * wheel's exact bounding-box hub center in chassis local space (aligned to its exact
 * PCA steering column axis), preserving its world transform while allowing pure in-plane spin.
 */
function createCenteredSteeringPivot(
  wheelObj: THREE.Object3D,
  chassisSpace: THREE.Group
): THREE.Object3D {
  chassisSpace.updateMatrixWorld(true);
  const wheelBox = new THREE.Box3().setFromObject(wheelObj);
  const hubWorld = new THREE.Vector3();
  wheelBox.getCenter(hubWorld);

  const hubLocal = chassisSpace.worldToLocal(hubWorld.clone());
  const exactTiltX = computeSteeringColumnTiltX([wheelObj], chassisSpace, hubLocal);

  const columnTilt = new THREE.Group();
  columnTilt.name = 'RealSteeringColumnTilt';
  columnTilt.position.copy(hubLocal);
  columnTilt.rotation.x = exactTiltX;

  const spinPivot = new THREE.Group();
  spinPivot.name = 'RealSteeringWheelPivot';
  columnTilt.add(spinPivot);
  chassisSpace.add(columnTilt);
  chassisSpace.updateMatrixWorld(true);

  spinPivot.attach(wheelObj);
  return spinPivot;
}

/**
 * Creates a compact BufferGeometry containing ONLY the vertices referenced by `indices`.
 * This ensures `Box3.setFromObject()` computes the exact steering wheel bounds (ignoring
 * all other vertices of the original interior mesh) and saves GPU memory.
 */
function buildCompactedSubGeometry(
  sourceGeo: THREE.BufferGeometry,
  indices: number[]
): THREE.BufferGeometry {
  const oldToNew = new Map<number, number>();
  const newIndices = new Uint32Array(indices.length);
  const uniqueOldIndices: number[] = [];

  for (let i = 0; i < indices.length; i++) {
    const oldIdx = indices[i];
    let mapped = oldToNew.get(oldIdx);
    if (mapped === undefined) {
      mapped = uniqueOldIndices.length;
      oldToNew.set(oldIdx, mapped);
      uniqueOldIndices.push(oldIdx);
    }
    newIndices[i] = mapped;
  }

  const outGeo = new THREE.BufferGeometry();
  const newVertCount = uniqueOldIndices.length;

  for (const attrName of Object.keys(sourceGeo.attributes)) {
    // Unpack into Float32Array via attribute accessors: works for plain, interleaved, and
    // meshopt-quantized normalized integer buffers without truncating denormalized floats to 0.
    const srcAttr = sourceGeo.attributes[attrName] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    const itemSize = srcAttr.itemSize;
    const dstArr = new Float32Array(newVertCount * itemSize);
    for (let i = 0; i < newVertCount; i++) {
      const oldIdx = uniqueOldIndices[i];
      const dstBase = i * itemSize;
      for (let k = 0; k < itemSize; k++) {
        dstArr[dstBase + k] = srcAttr.getComponent(oldIdx, k);
      }
    }
    outGeo.setAttribute(attrName, new THREE.BufferAttribute(dstArr, itemSize, false));
  }

  const IndexCtor = newVertCount > 65535 ? Uint32Array : Uint16Array;
  const finalIdx = new IndexCtor(newIndices.length);
  for (let i = 0; i < newIndices.length; i++) finalIdx[i] = newIndices[i];
  outGeo.setIndex(new THREE.BufferAttribute(finalIdx, 1));
  outGeo.computeBoundingBox();
  outGeo.computeBoundingSphere();
  return outGeo;
}

/**
 * Surgically splits connected triangle islands belonging to the steering wheel out of
 * merged interior GLB meshes (and captures whole steering wheel sub-meshes), then
 * re-parents them onto an exact PCA-aligned steering column pivot.
 */
function extractSteeringWheelFromMergedMeshes(
  modelScene: THREE.Group,
  chassisSpace: THREE.Group,
  zone: {
    center: [number, number, number];
    radius: number;
    maxZ: number;
    tiltX?: number;
    maxColumnDepth?: number;
    splitByVolume?: boolean;
  }
): THREE.Object3D | undefined {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const zoneCenter = new THREE.Vector3(...zone.center);
  const zoneBox = new THREE.Box3(
    new THREE.Vector3(
      zoneCenter.x - zone.radius * 1.15,
      zoneCenter.y - zone.radius * 1.15,
      zoneCenter.z - zone.radius * 1.15
    ),
    new THREE.Vector3(
      zoneCenter.x + zone.radius * 1.15,
      zoneCenter.y + zone.radius * 1.15,
      Math.max(zone.maxZ, zoneCenter.z + zone.radius)
    )
  );

  const candidateMeshes: THREE.Mesh[] = [];
  const wholeWheelMeshes: THREE.Mesh[] = [];
  const meshBox = new THREE.Box3();
  const boxSize = new THREE.Vector3();
  const boxCenter = new THREE.Vector3();

  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    meshBox.setFromObject(obj);
    meshBox.applyMatrix4(invChassis);
    if (!meshBox.intersectsBox(zoneBox)) return;

    meshBox.getSize(boxSize);
    meshBox.getCenter(boxCenter);
    const maxDim = Math.max(boxSize.x, boxSize.y, boxSize.z);
    // Whole sub-mesh strictly inside the steering wheel box (e.g. Golf R, X5, badges)
    if (
      maxDim <= 0.44 &&
      meshBox.max.z <= zone.maxZ &&
      Math.abs(meshBox.min.x - zoneCenter.x) <= zone.radius &&
      Math.abs(meshBox.max.x - zoneCenter.x) <= zone.radius &&
      Math.abs(meshBox.min.y - zoneCenter.y) <= zone.radius &&
      Math.abs(meshBox.max.y - zoneCenter.y) <= zone.radius &&
      Math.abs(boxCenter.z - zoneCenter.z) <= zone.radius * 0.85
    ) {
      wholeWheelMeshes.push(obj);
    } else {
      candidateMeshes.push(obj);
    }
  });

  const extractedMeshes: THREE.Mesh[] = [...wholeWheelMeshes];
  const tempPt = new THREE.Vector3();
  const meshToChassis = new THREE.Matrix4();

  for (const mesh of candidateMeshes) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute | undefined;
    const indexAttr = geo.index;
    if (!posAttr || !indexAttr || indexAttr.count < 3) continue;

    meshToChassis.multiplyMatrices(invChassis, mesh.matrixWorld);
    const vCount = posAttr.count;
    const idxArray = indexAttr.array;

    const vx = new Float32Array(vCount);
    const vy = new Float32Array(vCount);
    const vz = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      tempPt.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(meshToChassis);
      vx[i] = tempPt.x;
      vy[i] = tempPt.y;
      vz[i] = tempPt.z;
    }

    const keepIndices: number[] = [];
    const wheelIndices: number[] = [];

    if (zone.splitByVolume) {
      // Precision per-triangle cylindrical disc split (cleanly detaches wheels even if welded to the column!)
      const minZ = zoneCenter.z - 0.16;
      const rLimit = zone.radius;
      for (let i = 0; i < idxArray.length; i += 3) {
        const i0 = idxArray[i];
        const i1 = idxArray[i + 1];
        const i2 = idxArray[i + 2];
        const cx = (vx[i0] + vx[i1] + vx[i2]) / 3;
        const cy = (vy[i0] + vy[i1] + vy[i2]) / 3;
        const cz = (vz[i0] + vz[i1] + vz[i2]) / 3;
        const rad = Math.hypot(cx - zoneCenter.x, cy - zoneCenter.y);
        if (rad <= rLimit && cz >= minZ && cz <= zone.maxZ) {
          wheelIndices.push(i0, i1, i2);
        } else {
          keepIndices.push(i0, i1, i2);
        }
      }
    } else {
      // Union-Find connected triangle components
      const parent = new Int32Array(vCount);
      for (let i = 0; i < vCount; i++) parent[i] = i;
      const find = (x: number): number => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };
      const union = (a: number, b: number) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[ra] = rb;
      };

      for (let i = 0; i < idxArray.length; i += 3) {
        union(idxArray[i], idxArray[i + 1]);
        union(idxArray[i + 1], idxArray[i + 2]);
      }

      // Per-island bounding boxes in chassis local space
      const compStats = new Map<
        number,
        { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
      >();
      for (let i = 0; i < vCount; i++) {
        const r = find(i);
        let s = compStats.get(r);
        if (!s) {
          s = {
            minX: vx[i],
            minY: vy[i],
            minZ: vz[i],
            maxX: vx[i],
            maxY: vy[i],
            maxZ: vz[i],
          };
          compStats.set(r, s);
        } else {
          if (vx[i] < s.minX) s.minX = vx[i];
          if (vy[i] < s.minY) s.minY = vy[i];
          if (vz[i] < s.minZ) s.minZ = vz[i];
          if (vx[i] > s.maxX) s.maxX = vx[i];
          if (vy[i] > s.maxY) s.maxY = vy[i];
          if (vz[i] > s.maxZ) s.maxZ = vz[i];
        }
      }

      const selectedRoots = new Set<number>();
      const padXY = zone.radius * 1.05;
      const padZ = zone.radius * 0.95;
      const colTilt = zone.tiltX ?? 0.42;
      const colNy = -Math.sin(colTilt);
      const colNz = Math.cos(colTilt);
      for (const [rootId, s] of compStats) {
        const sx = s.maxX - s.minX;
        const sy = s.maxY - s.minY;
        const sz = s.maxZ - s.minZ;
        if (Math.max(sx, sy, sz) > 0.44) continue;
        if (s.maxZ > zone.maxZ) continue;
        if (s.minX < zoneCenter.x - padXY || s.maxX > zoneCenter.x + padXY) continue;
        if (s.minY < zoneCenter.y - padXY || s.maxY > zoneCenter.y + padXY) continue;
        if (s.minZ < zoneCenter.z - padZ) continue;
        if (zone.maxColumnDepth !== undefined) {
          const cy = (s.minY + s.maxY) * 0.5;
          const cz = (s.minZ + s.maxZ) * 0.5;
          const depth = (cy - zoneCenter.y) * colNy + (cz - zoneCenter.z) * colNz;
          if (depth > zone.maxColumnDepth) continue;
        }

        selectedRoots.add(rootId);
      }

      if (selectedRoots.size === 0) continue;

      for (let i = 0; i < idxArray.length; i += 3) {
        const i0 = idxArray[i];
        const i1 = idxArray[i + 1];
        const i2 = idxArray[i + 2];
        if (selectedRoots.has(find(i0))) {
          wheelIndices.push(i0, i1, i2);
        } else {
          keepIndices.push(i0, i1, i2);
        }
      }
    }

    if (wheelIndices.length === 0) continue;

    const IndexCtor = vCount > 65535 ? Uint32Array : Uint16Array;
    if (keepIndices.length > 0) {
      geo.setIndex(new THREE.BufferAttribute(new IndexCtor(keepIndices), 1));
    } else {
      mesh.visible = false;
    }

    // Compact wheel geometry so Box3 measures ONLY the extracted wheel (not the whole interior!)
    const wheelGeo = buildCompactedSubGeometry(geo, wheelIndices);
    const wheelMesh = new THREE.Mesh(wheelGeo, mesh.material);
    wheelMesh.name = `${mesh.name}_ExtractedSteeringWheel`;
    wheelMesh.castShadow = mesh.castShadow;
    wheelMesh.receiveShadow = mesh.receiveShadow;

    mesh.parent?.add(wheelMesh);
    wheelMesh.position.copy(mesh.position);
    wheelMesh.quaternion.copy(mesh.quaternion);
    wheelMesh.scale.copy(mesh.scale);
    wheelMesh.updateMatrixWorld(true);
    extractedMeshes.push(wheelMesh);
  }

  if (extractedMeshes.length === 0) return undefined;

  // Compute true hub center of ONLY the compacted steering wheel meshes!
  const combinedBox = new THREE.Box3();
  for (const m of extractedMeshes) {
    combinedBox.expandByObject(m);
  }
  const hubWorld = new THREE.Vector3();
  combinedBox.getCenter(hubWorld);
  const hubLocal = chassisSpace.worldToLocal(hubWorld.clone());
  const exactTiltX = zone.tiltX ?? computeSteeringColumnTiltX(extractedMeshes, chassisSpace, hubLocal);

  const columnTilt = new THREE.Group();
  columnTilt.name = 'ExtractedSteeringColumnTilt';
  columnTilt.position.copy(hubLocal);
  columnTilt.rotation.x = exactTiltX;

  const spinPivot = new THREE.Group();
  spinPivot.name = 'ExtractedSteeringWheelPivot';
  columnTilt.add(spinPivot);
  chassisSpace.add(columnTilt);
  chassisSpace.updateMatrixWorld(true);

  for (const m of extractedMeshes) {
    spinPivot.attach(m);
  }

  return spinPivot;
}

interface MeshIslands {
  mesh: THREE.Mesh;
  /** island root id per vertex */
  rootOf: Int32Array;
  islands: Map<number, IslandStats>;
}

interface IslandStats {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  /** wheel index (0..3) this island is assigned to, -1 = stays on the body */
  wheel: number;
}

const CALIPER_NAME = /cal+iper/i;
const WHEEL_PART_NAME = /wheel|tire|tyre|rim|disc/i;

/** Brake calipers stay on the body. Stops at wheel nodes, because some models nest whole wheels under a "Calliper" group. */
function hasCaliperAncestor(obj: THREE.Object3D | null): boolean {
  for (let o = obj; o; o = o.parent) {
    if (CALIPER_NAME.test(o.name)) return true;
    if (o !== obj && WHEEL_PART_NAME.test(o.name)) return false;
  }
  return false;
}

/**
 * Finds the road wheels of a GLB car automatically and moves their geometry onto hub pivots
 * (chassis space, children of `chassisSpace`) so they can spin and steer.
 *
 * Works for separately modelled wheels as well as wheels merged into big body meshes:
 *  1. Split candidate meshes into connected triangle islands (in chassis space).
 *  2. Per wheel, the tyre is the largest roughly circular island touching the ground near the
 *     configured wheel position -> exact hub centre and visual radius.
 *  3. Every island that lies completely inside that tyre cylinder (rim, spokes, brake disc, bolts)
 *     moves with the wheel. Brake calipers (by node name) and wheel-arch liners stay on the body.
 */
function extractRoadWheels(
  modelScene: THREE.Group,
  chassisSpace: THREE.Group,
  config: VehicleConfig,
  groundY: number
): Array<THREE.Object3D | undefined> {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const result: Array<THREE.Object3D | undefined> = [undefined, undefined, undefined, undefined];

  // Search boxes around the configured wheel positions (generous: configs are approximate)
  const searchBoxes = config.wheelPositions.map(
    ([x, , z]) =>
      new THREE.Box3(
        new THREE.Vector3(x - 0.75, groundY - 0.2, z - 0.8),
        new THREE.Vector3(x + 0.75, groundY + 1.1, z + 0.8)
      )
  );

  // --- 1. islands of all candidate meshes
  const meshes: MeshIslands[] = [];
  const meshBox = new THREE.Box3();
  const toChassis = new THREE.Matrix4();
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo?.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count === 0 || geo.groups.length > 1 || Array.isArray(obj.material)) return;
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return;
    meshBox.setFromObject(obj).applyMatrix4(invChassis);
    if (!searchBoxes.some((b) => b.intersectsBox(meshBox))) return;
    if (!geo.index) {
      const idx = new Uint32Array(pos.count);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }

    toChassis.multiplyMatrices(invChassis, obj.matrixWorld);
    const n = pos.count;
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const idxArr = geo.index!.array;
    for (let i = 0; i + 2 < idxArr.length; i += 3) {
      const a = find(idxArr[i]);
      const b = find(idxArr[i + 1]);
      const c = find(idxArr[i + 2]);
      if (a !== b) parent[a] = b;
      const b2 = find(b);
      if (b2 !== c) parent[b2] = c;
    }
    // Transform vertices into chassis space once and bucket at 1 mm resolution via exact integer hash
    // (vertices at the same position belong together: split-normal exports otherwise isolate triangles)
    const e = toChassis.elements;
    const e0 = e[0], e1 = e[1], e2 = e[2];
    const e4 = e[4], e5 = e[5], e6 = e[6];
    const e8 = e[8], e9 = e[9], e10 = e[10];
    const e12 = e[12], e13 = e[13], e14 = e[14];
    const vx = new Float32Array(n);
    const vy = new Float32Array(n);
    const vz = new Float32Array(n);
    const byPos = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const x = e0 * px + e4 * py + e8 * pz + e12;
      const y = e1 * px + e5 * py + e9 * pz + e13;
      const z = e2 * px + e6 * py + e10 * pz + e14;
      vx[i] = x;
      vy[i] = y;
      vz[i] = z;
      const qx = Math.round(x * 1000) + 16384;
      const qy = Math.round(y * 1000) + 16384;
      const qz = Math.round(z * 1000) + 16384;
      const k = (qx * 32768 + qy) * 32768 + qz;
      const j = byPos.get(k);
      if (j === undefined) byPos.set(k, i);
      else {
        const ra = find(i);
        const rb = find(j);
        if (ra !== rb) parent[ra] = rb;
      }
    }
    const rootOf = new Int32Array(n);
    const islands = new Map<number, IslandStats>();
    for (let i = 0; i < n; i++) {
      const x = vx[i];
      const y = vy[i];
      const z = vz[i];
      // split islands by car side: some models join the left and right tyre in one piece
      const r = find(i) * 2 + (x < 0 ? 0 : 1);
      rootOf[i] = r;
      const s = islands.get(r);
      if (!s) {
        islands.set(r, { minX: x, minY: y, minZ: z, maxX: x, maxY: y, maxZ: z, wheel: -1 });
      } else {
        if (x < s.minX) s.minX = x;
        if (y < s.minY) s.minY = y;
        if (z < s.minZ) s.minZ = z;
        if (x > s.maxX) s.maxX = x;
        if (y > s.maxY) s.maxY = y;
        if (z > s.maxZ) s.maxZ = z;
      }
    }
    meshes.push({ mesh: obj, rootOf, islands });
  });

  // --- 2. find each tyre
  const hubs: Array<{ x: number; y: number; z: number; r: number } | null> = [];
  for (let w = 0; w < 4; w++) {
    const [wx, , wz] = config.wheelPositions[w];
    let best: IslandStats | null = null;
    let bestSize = 0;
    for (const m of meshes) {
      if (hasCaliperAncestor(m.mesh)) continue;
      for (const s of m.islands.values()) {
        const sy = s.maxY - s.minY;
        const sz = s.maxZ - s.minZ;
        const sx = s.maxX - s.minX;
        if (sy < 0.4 || sy > 1.15 || sx > 0.6) continue; // tyre-sized
        if (Math.abs(sy - sz) > sy * 0.12) continue; // round in side view
        if (Math.abs(s.minY - groundY) > 0.15) continue; // touches the road
        const cx = (s.minX + s.maxX) * 0.5;
        const cz = (s.minZ + s.maxZ) * 0.5;
        if (Math.abs(cx - wx) > 0.6 || Math.abs(cz - wz) > 0.7) continue;
        if (Math.sign(cx) !== Math.sign(wx)) continue; // correct side of the car
        if (sy > bestSize) {
          bestSize = sy;
          best = s;
        }
      }
    }
    hubs.push(
      best
        ? {
            x: (best.minX + best.maxX) * 0.5,
            y: (best.minY + best.maxY) * 0.5,
            z: (best.minZ + best.maxZ) * 0.5,
            r: (best.maxY - best.minY) * 0.5,
          }
        : null
    );
  }

  // --- 3. assign everything inside a tyre cylinder to that wheel
  for (const m of meshes) {
    if (hasCaliperAncestor(m.mesh)) continue;
    for (const s of m.islands.values()) {
      for (let w = 0; w < 4; w++) {
        const h = hubs[w];
        if (!h) continue;
        if (s.maxX - s.minX > 0.5 || Math.abs((s.minX + s.maxX) * 0.5 - h.x) > 0.32) continue;
        const dy = Math.max(Math.abs(s.minY - h.y), Math.abs(s.maxY - h.y));
        const dz = Math.max(Math.abs(s.minZ - h.z), Math.abs(s.maxZ - h.z));
        // bounding-box corner inside the tyre circle (+ small tolerance)
        if (Math.hypot(dy, dz) > h.r * 1.08 && Math.max(dy, dz) > h.r * 1.02) continue;
        s.wheel = w;
        break;
      }
    }
  }

  // --- 4. hub pivots (x = middle of all assigned parts), then split the meshes
  const xRange = hubs.map(() => ({ min: Infinity, max: -Infinity }));
  for (const m of meshes) {
    for (const s of m.islands.values()) {
      if (s.wheel < 0) continue;
      xRange[s.wheel].min = Math.min(xRange[s.wheel].min, s.minX);
      xRange[s.wheel].max = Math.max(xRange[s.wheel].max, s.maxX);
    }
  }
  const pivots: Array<THREE.Group | undefined> = hubs.map((h, w) => {
    if (!h) return undefined;
    if (Number.isFinite(xRange[w].min)) h.x = (xRange[w].min + xRange[w].max) * 0.5;
    const pivot = new THREE.Group();
    pivot.name = `WheelPivot_${w}`;
    pivot.position.set(h.x, h.y, h.z);
    chassisSpace.add(pivot);
    return pivot;
  });
  chassisSpace.updateMatrixWorld(true);

  for (const m of meshes) {
    const assigned = [...m.islands.values()].some((s) => s.wheel >= 0);
    if (!assigned) continue;
    const geo = m.mesh.geometry as THREE.BufferGeometry;
    const idxArr = geo.index!.array;
    const buckets: number[][] = [[], [], [], [], []]; // 0..3 wheels, 4 = body
    for (let i = 0; i + 2 < idxArr.length; i += 3) {
      const s = m.islands.get(m.rootOf[idxArr[i]])!;
      const b = s.wheel >= 0 && pivots[s.wheel] ? s.wheel : 4;
      buckets[b].push(idxArr[i], idxArr[i + 1], idxArr[i + 2]);
    }
    const IndexCtor = geo.attributes.position.count > 65535 ? Uint32Array : Uint16Array;

    for (let w = 0; w < 4; w++) {
      if (buckets[w].length === 0) continue;
      const part = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) part.setAttribute(name, geo.attributes[name]);
      part.setIndex(new THREE.BufferAttribute(new IndexCtor(buckets[w]), 1));
      part.computeBoundingSphere();
      part.computeBoundingBox();
      const wheelMesh = new THREE.Mesh(part, m.mesh.material);
      wheelMesh.name = `${m.mesh.name}_RoadWheel${w}`;
      wheelMesh.castShadow = m.mesh.castShadow;
      wheelMesh.receiveShadow = m.mesh.receiveShadow;
      m.mesh.parent?.add(wheelMesh);
      wheelMesh.position.copy(m.mesh.position);
      wheelMesh.quaternion.copy(m.mesh.quaternion);
      wheelMesh.scale.copy(m.mesh.scale);
      wheelMesh.updateMatrixWorld(true);
      pivots[w]!.attach(wheelMesh);
    }

    if (buckets[4].length > 0) {
      geo.setIndex(new THREE.BufferAttribute(new IndexCtor(buckets[4]), 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
    } else {
      m.mesh.visible = false;
    }
  }

  for (let w = 0; w < 4; w++) {
    if (pivots[w] && pivots[w]!.children.length > 0) result[w] = pivots[w];
  }
  const found = result.filter(Boolean).length;
  if (found < 4) {
    console.info(`[VehicleAssetLoader] ${config.id}: auto-detected ${found}/4 road wheels`);
  }
  return result;
}

const FL_DOOR_NAME =
  /(?:^|[^a-z])(?:left[\s_-]?door|door[\s_-]?fl|lf[\s_-]?door|door[\s_-]?lf|fl[\s_-]?door|front[\s_-]?left[\s_-]?door|driver[\s_-]?door|dfl)(?:[0-9]|[^a-z]|$)/i;
const FL_DOOR_EXCL =
  /(?:^|[^a-z0-9])(?:limiter|rear|rl|rr|fr|rf|lr|rb|lb|bl|br|right)(?:[^a-z0-9]|$)/i;

const FR_DOOR_NAME =
  /(?:^|[^a-z])(?:right[\s_-]?door|door[\s_-]?fr|rf[\s_-]?door|door[\s_-]?rf|fr[\s_-]?door|front[\s_-]?right[\s_-]?door|passenger[\s_-]?door|dfr)(?:[0-9]|[^a-z]|$)/i;
const FR_DOOR_EXCL =
  /(?:^|[^a-z0-9])(?:limiter|rear|rl|rr|fl|lf|lr|rb|lb|bl|br|left)(?:[^a-z0-9]|$)/i;

interface DoorBoundsMeta {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  hingeX: number;
  hingeY: number;
  hingeZ: number;
}

/**
 * Extracts the front-left (driver-side, +X) door of any external GLB vehicle onto a hinged
 * `DriverDoorPivot` located at the front A-pillar seam so negative `rotation.y` swings the
 * door cleanly outward (+X) during entry & carjacking sequences.
 *
 * Uses a 3-tier strategy covering 100% of models:
 *  1. Named front-left door nodes (e.g. BMW M4, X7, X5, VW Golf R, Tiguan, Touran, T-Cross, Police)
 *  2. Connected triangle islands on the driver's side (+X) spanning `cockpitEyeOffset.z` plus
 *     all companion islands (window glass, inner door card, handle, side mirror, trim)
 *  3. Clean volume-box panel cut fallback if a future model welds its door skin into the chassis
 */
function extractDriverDoor(
  modelScene: THREE.Group,
  chassisSpace: THREE.Group,
  config: VehicleConfig,
  groundY: number,
  /** 1 = driver's door (+X), -1 = front passenger door (-X, mirrored: positive rotation.y opens it) */
  side: 1 | -1 = 1
): THREE.Object3D | undefined {
  const isDriver = side === 1;
  const pivotName = isDriver ? 'DriverDoorPivot' : 'PassengerDoorPivot';
  const nameRe = isDriver ? FL_DOOR_NAME : FR_DOOR_NAME;
  const exclRe = isDriver ? FL_DOOR_EXCL : FR_DOOR_EXCL;
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();

  // Compute overall car bounds in chassis space
  const carBox = new THREE.Box3().setFromObject(modelScene).applyMatrix4(invChassis);
  if (carBox.isEmpty()) return undefined;
  const halfW = Math.max(carBox.max.x, -carBox.min.x, config.chassisDimensions[0] * 0.5);
  const eyeZ = config.cockpitEyeOffset[2];
  const meshBox = new THREE.Box3();
  // everything below works in "door side = +X" coordinates; the passenger side is mirrored into them
  const sideMaxX = isDriver ? carBox.max.x : -carBox.min.x;
  const sideBox = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): THREE.Box3 =>
    isDriver
      ? new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ))
      : new THREE.Box3(new THREE.Vector3(-maxX, minY, minZ), new THREE.Vector3(-minX, maxY, maxZ));

  // --- Tier 1: Named front-left door meshes ---
  const namedMeshes: THREE.Mesh[] = [];
  const namedBounds = new THREE.Box3();
  const namedSolidBounds = new THREE.Box3();

  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    let matched = false;
    for (let p: THREE.Object3D | null = obj; p && p !== modelScene; p = p.parent) {
      const nm = p.name.replace(/_/g, ' ');
      if (exclRe.test(nm)) {
        matched = false;
        break;
      }
      if (nameRe.test(nm)) {
        matched = true;
        break;
      }
    }
    if (!matched) return;

    meshBox.setFromObject(obj).applyMatrix4(invChassis);
    if (meshBox.isEmpty()) return;
    // Must lie on this door's side of the car
    const mMax = isDriver ? meshBox.max.x : -meshBox.min.x;
    const mMin = isDriver ? meshBox.min.x : -meshBox.max.x;
    if (mMax <= halfW * 0.38 || mMin <= 0.12) return;

    namedMeshes.push(obj);
    namedBounds.union(meshBox);
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const isMirrorLike = /mirror|signal/i.test(obj.name);
    if (!isMirrorLike && (!mat || !mat.transparent)) {
      namedSolidBounds.union(meshBox);
    }
  });

  if (namedMeshes.length > 0) {
    const refBox = namedSolidBounds.isEmpty() ? namedBounds : namedSolidBounds;
    const dz = namedBounds.max.z - namedBounds.min.z;
    const dy = namedBounds.max.y - namedBounds.min.y;
    if (dz >= 0.52 && dz <= 1.85 && dy >= 0.25) {
      // Hinge at front A-pillar edge (just inside the front seam so it swings clear of the fender)
      const hingeZ = refBox.max.z - 0.04;
      const refMaxX = isDriver ? refBox.max.x : -refBox.min.x;
      const refMinX = isDriver ? refBox.min.x : -refBox.max.x;
      const hingeX = side * THREE.MathUtils.clamp(refMaxX - 0.05, refMinX + 0.02, halfW);
      const hingeY = (refBox.min.y + refBox.max.y) * 0.5;

      const pivot = new THREE.Group();
      pivot.name = pivotName;
      pivot.position.set(hingeX, hingeY, hingeZ);
      chassisSpace.add(pivot);
      chassisSpace.updateMatrixWorld(true);

      for (const m of namedMeshes) {
        pivot.attach(m);
      }

      const boundsMeta: DoorBoundsMeta = {
        minX: refBox.min.x,
        maxX: refBox.max.x,
        minY: refBox.min.y,
        maxY: refBox.max.y,
        minZ: refBox.min.z,
        maxZ: refBox.max.z,
        hingeX,
        hingeY,
        hingeZ,
      };
      pivot.userData.doorBounds = boundsMeta;
      return pivot;
    }
  }

  // --- Tier 2: Connected triangle islands on the driver (+X) side ---
  const searchBox = sideBox(halfW * 0.34, groundY + 0.08, eyeZ - 1.15, sideMaxX + 0.25, carBox.max.y + 0.05, eyeZ + 1.45);

  interface DoorIsland {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
    verts: number;
    assigned: boolean;
  }
  interface DoorMeshEntry {
    mesh: THREE.Mesh;
    rootOf: Int32Array;
    islands: Map<number, DoorIsland>;
    isTransparent: boolean;
  }

  const entries: DoorMeshEntry[] = [];
  const toChassis = new THREE.Matrix4();

  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo?.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count === 0 || geo.groups.length > 1 || Array.isArray(obj.material)) return;
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return;

    meshBox.setFromObject(obj).applyMatrix4(invChassis);
    if (!meshBox.intersectsBox(searchBox)) return;

    if (!geo.index) {
      const idx = new Uint32Array(pos.count);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }

    toChassis.multiplyMatrices(invChassis, obj.matrixWorld);
    const n = pos.count;
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const idxArr = geo.index!.array;
    for (let i = 0; i + 2 < idxArr.length; i += 3) {
      const a = find(idxArr[i]);
      const b = find(idxArr[i + 1]);
      const c = find(idxArr[i + 2]);
      if (a !== b) parent[a] = b;
      const b2 = find(b);
      if (b2 !== c) parent[b2] = c;
    }

    const e = toChassis.elements;
    const e0 = e[0], e1 = e[1], e2 = e[2];
    const e4 = e[4], e5 = e[5], e6 = e[6];
    const e8 = e[8], e9 = e[9], e10 = e[10];
    const e12 = e[12], e13 = e[13], e14 = e[14];
    const vx = new Float32Array(n);
    const vy = new Float32Array(n);
    const vz = new Float32Array(n);
    const byPos = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const x = side * (e0 * px + e4 * py + e8 * pz + e12);
      const y = e1 * px + e5 * py + e9 * pz + e13;
      const z = e2 * px + e6 * py + e10 * pz + e14;
      vx[i] = x;
      vy[i] = y;
      vz[i] = z;
      const qx = Math.round(x * 1000) + 16384;
      const qy = Math.round(y * 1000) + 16384;
      const qz = Math.round(z * 1000) + 16384;
      const k = (qx * 32768 + qy) * 32768 + qz;
      const j = byPos.get(k);
      if (j === undefined) byPos.set(k, i);
      else {
        const ra = find(i);
        const rb = find(j);
        if (ra !== rb) parent[ra] = rb;
      }
    }

    const rootOf = new Int32Array(n);
    const islands = new Map<number, DoorIsland>();
    for (let i = 0; i < n; i++) {
      const x = vx[i];
      const y = vy[i];
      const z = vz[i];
      // Split left (+X) and right (-X) halves cleanly for symmetric door meshes
      const r = find(i) * 2 + (x < 0 ? 0 : 1);
      rootOf[i] = r;
      const s = islands.get(r);
      if (!s) {
        islands.set(r, { minX: x, minY: y, minZ: z, maxX: x, maxY: y, maxZ: z, verts: 1, assigned: false });
      } else {
        if (x < s.minX) s.minX = x;
        if (y < s.minY) s.minY = y;
        if (z < s.minZ) s.minZ = z;
        if (x > s.maxX) s.maxX = x;
        if (y > s.maxY) s.maxY = y;
        if (z > s.maxZ) s.maxZ = z;
        s.verts++;
      }
    }

    const mat = obj.material as THREE.Material;
    entries.push({ mesh: obj, rootOf, islands, isTransparent: !!mat.transparent });
  });

  // Pick the best primary solid outer driver-door skin island
  let seed: DoorIsland | null = null;
  let bestScore = -1;
  for (const entry of entries) {
    if (entry.isTransparent) continue;
    for (const s of entry.islands.values()) {
      const dx = s.maxX - s.minX;
      const dy = s.maxY - s.minY;
      const dz = s.maxZ - s.minZ;
      if (s.minX < halfW * 0.48 || s.maxX < halfW * 0.78) continue;
      if (dz < 0.70 || dz > 1.54 || dy < 0.34 || dy > 1.45 || dx > 0.42) continue;
      if (s.minZ > eyeZ + 0.20 || s.maxZ < eyeZ + 0.12) continue;
      const cz = (s.minZ + s.maxZ) * 0.5;
      const score = dz * dy * (1.25 - Math.abs(cz - (eyeZ + 0.24)) * 0.55) + s.maxX * 0.45;
      if (score > bestScore) {
        bestScore = score;
        seed = s;
      }
    }
  }

  if (seed) {
    // Envelope capturing the door skin + window glass + window frame + inner door card + mirror + handle
    // Keep envMinY tight (1.5 cm below painted door) so under-door sill/rocker trim stays on the body
    const envMinX = Math.max(halfW * 0.42, seed.minX - 0.18);
    const envMaxX = seed.maxX + 0.30;
    const envMinY = Math.max(groundY + 0.10, seed.minY - 0.015);
    const envMaxY = Math.min(carBox.max.y - 0.02, seed.maxY + 0.55);
    const envMinZ = seed.minZ - 0.06;
    const envMaxZ = seed.maxZ + 0.06;

    let assignedCount = 0;
    for (const entry of entries) {
      for (const s of entry.islands.values()) {
        if (
          s.minX >= envMinX &&
          s.maxX <= envMaxX &&
          s.minY >= envMinY &&
          s.maxY <= envMaxY &&
          s.minZ >= envMinZ &&
          s.maxZ <= envMaxZ
        ) {
          s.assigned = true;
          assignedCount++;
        }
      }
    }

    if (assignedCount > 0) {
      const hingeZ = seed.maxZ - 0.04;
      const hingeX = side * THREE.MathUtils.clamp(seed.maxX - 0.05, seed.minX + 0.02, halfW);
      const hingeY = (seed.minY + seed.maxY) * 0.5;

      const pivot = new THREE.Group();
      pivot.name = pivotName;
      pivot.position.set(hingeX, hingeY, hingeZ);
      chassisSpace.add(pivot);
      chassisSpace.updateMatrixWorld(true);

      for (const entry of entries) {
        let hasAssigned = false;
        for (const s of entry.islands.values()) {
          if (s.assigned) {
            hasAssigned = true;
            break;
          }
        }
        if (!hasAssigned) continue;

        const geo = entry.mesh.geometry as THREE.BufferGeometry;
        const idxArr = geo.index!.array;
        const doorIdx: number[] = [];
        const bodyIdx: number[] = [];
        for (let i = 0; i + 2 < idxArr.length; i += 3) {
          const s = entry.islands.get(entry.rootOf[idxArr[i]]);
          if (s && s.assigned) {
            doorIdx.push(idxArr[i], idxArr[i + 1], idxArr[i + 2]);
          } else {
            bodyIdx.push(idxArr[i], idxArr[i + 1], idxArr[i + 2]);
          }
        }
        if (doorIdx.length === 0) continue;

        const IndexCtor = geo.attributes.position.count > 65535 ? Uint32Array : Uint16Array;
        const doorGeo = buildCompactedSubGeometry(geo, doorIdx);
        const doorMesh = new THREE.Mesh(doorGeo, entry.mesh.material);
        doorMesh.name = `${entry.mesh.name}_DriverDoor`;
        doorMesh.castShadow = entry.mesh.castShadow;
        doorMesh.receiveShadow = entry.mesh.receiveShadow;
        entry.mesh.parent?.add(doorMesh);
        doorMesh.position.copy(entry.mesh.position);
        doorMesh.quaternion.copy(entry.mesh.quaternion);
        doorMesh.scale.copy(entry.mesh.scale);
        doorMesh.updateMatrixWorld(true);
        pivot.attach(doorMesh);

        if (bodyIdx.length > 0) {
          geo.setIndex(new THREE.BufferAttribute(new IndexCtor(bodyIdx), 1));
          geo.computeBoundingSphere();
          geo.computeBoundingBox();
        } else {
          entry.mesh.visible = false;
        }
      }

      if (pivot.children.length > 0) {
        const boundsMeta: DoorBoundsMeta = {
          minX: isDriver ? seed.minX : -seed.maxX,
          maxX: isDriver ? seed.maxX : -seed.minX,
          minY: seed.minY,
          maxY: Math.min(carBox.max.y - 0.05, seed.maxY + 0.35),
          minZ: seed.minZ,
          maxZ: seed.maxZ,
          hingeX,
          hingeY,
          hingeZ,
        };
        pivot.userData.doorBounds = boundsMeta;
        return pivot;
      }
      chassisSpace.remove(pivot);
    }
  }

  // --- Tier 3: Safety volume-box cut fallback (guarantees every future welded GLB still opens its door) ---
  const cutMinX = halfW * 0.66;
  const cutMaxX = sideMaxX + 0.25;
  const cutMinY = groundY + 0.22;
  const cutMaxY = carBox.max.y - 0.12;
  const cutMinZ = eyeZ - 0.44;
  const cutMaxZ = eyeZ + 0.78;
  const cutBox = sideBox(cutMinX, cutMinY, cutMinZ, cutMaxX, cutMaxY, cutMaxZ);

  const hingeZ = cutMaxZ - 0.04;
  const hingeX = side * (halfW - 0.06);
  const hingeY = (cutMinY + cutMaxY) * 0.5;
  const pivot = new THREE.Group();
  pivot.name = pivotName;
  pivot.position.set(hingeX, hingeY, hingeZ);
  chassisSpace.add(pivot);
  chassisSpace.updateMatrixWorld(true);

  const pt = new THREE.Vector3();
  const candidates: THREE.Mesh[] = [];
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    if (!geo?.attributes.position || geo.groups.length > 1 || Array.isArray(obj.material)) return;
    meshBox.setFromObject(obj).applyMatrix4(invChassis);
    if (meshBox.intersectsBox(cutBox)) candidates.push(obj);
  });

  for (const mesh of candidates) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    if (!geo.index) {
      const idx = new Uint32Array(pos.count);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    const idxArr = geo.index!.array;
    toChassis.multiplyMatrices(invChassis, mesh.matrixWorld);
    const vc = pos.count;
    const vx = new Float32Array(vc);
    const vy = new Float32Array(vc);
    const vz = new Float32Array(vc);
    for (let i = 0; i < vc; i++) {
      pt.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
      vx[i] = side * pt.x;
      vy[i] = pt.y;
      vz[i] = pt.z;
    }
    const doorIdx: number[] = [];
    const bodyIdx: number[] = [];
    for (let i = 0; i + 2 < idxArr.length; i += 3) {
      const i0 = idxArr[i], i1 = idxArr[i + 1], i2 = idxArr[i + 2];
      const cx = (vx[i0] + vx[i1] + vx[i2]) / 3;
      const cy = (vy[i0] + vy[i1] + vy[i2]) / 3;
      const cz = (vz[i0] + vz[i1] + vz[i2]) / 3;
      if (
        cx >= cutMinX && cx <= cutMaxX &&
        cy >= cutMinY && cy <= cutMaxY &&
        cz >= cutMinZ && cz <= cutMaxZ
      ) {
        doorIdx.push(i0, i1, i2);
      } else {
        bodyIdx.push(i0, i1, i2);
      }
    }
    if (doorIdx.length === 0) continue;
    const IndexCtor = vc > 65535 ? Uint32Array : Uint16Array;
    const doorGeo = buildCompactedSubGeometry(geo, doorIdx);
    const doorMesh = new THREE.Mesh(doorGeo, mesh.material);
    doorMesh.name = `${mesh.name}_DriverDoor`;
    doorMesh.castShadow = mesh.castShadow;
    doorMesh.receiveShadow = mesh.receiveShadow;
    mesh.parent?.add(doorMesh);
    doorMesh.position.copy(mesh.position);
    doorMesh.quaternion.copy(mesh.quaternion);
    doorMesh.scale.copy(mesh.scale);
    doorMesh.updateMatrixWorld(true);
    pivot.attach(doorMesh);
    if (bodyIdx.length > 0) {
      geo.setIndex(new THREE.BufferAttribute(new IndexCtor(bodyIdx), 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
    } else {
      mesh.visible = false;
    }
  }

  if (pivot.children.length > 0) {
    pivot.userData.doorBounds = {
      minX: isDriver ? cutMinX : -halfW,
      maxX: isDriver ? halfW : -cutMinX,
      minY: cutMinY,
      maxY: cutMaxY,
      minZ: cutMinZ,
      maxZ: cutMaxZ,
      hingeX,
      hingeY,
      hingeZ,
    } satisfies DoorBoundsMeta;
    return pivot;
  }

  chassisSpace.remove(pivot);
  return undefined;
}


/** Unpacks any interleaved or quantized attribute into a plain Float32 BufferAttribute for merging */
function ensureFloat32Attr(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
): THREE.BufferAttribute {
  const isInterleaved = (attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
  if (!isInterleaved && (attr as THREE.BufferAttribute).array instanceof Float32Array) {
    return (attr as THREE.BufferAttribute).clone();
  }
  const n = attr.count;
  const size = attr.itemSize;
  const out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) {
    const o = i * size;
    out[o] = attr.getX(i);
    if (size > 1) out[o + 1] = attr.getY(i);
    if (size > 2) out[o + 2] = attr.getZ(i);
    if (size > 3) out[o + 3] = attr.getW(i);
  }
  return new THREE.BufferAttribute(out, size);
}

/**
 * Merges every static mesh of a GLB car (everything that is not a wheel or the steering wheel)
 * into one mesh per material, baked into chassis space. Typical cars drop from several hundred
 * draw calls to a few dozen. Unpacks quantized/interleaved attributes so meshopt-compressed
 * GLBs merge just as cleanly as uncompressed ones.
 */
function mergeStaticMeshes(modelScene: THREE.Object3D, chassisSpace: THREE.Group, keep: THREE.Object3D[]): void {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const isKept = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (keep.includes(p)) return true;
    return false;
  };

  const groups = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[]; interior: boolean }>();
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    if (Array.isArray(obj.material) || isKept(obj)) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    if (!geo.attributes.position || geo.groups.length > 1) return;
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return;
    const attrs = Object.keys(geo.attributes).sort();
    const attrSig = attrs.map((a) => `${a}:${geo.attributes[a].itemSize}`).join(',');
    const interior = !!obj.userData.interior;
    const k = `${obj.material.uuid}|${attrSig}|${interior ? 'in' : 'out'}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { material: obj.material, meshes: [], interior }));
    g.meshes.push(obj);
  });

  const m = new THREE.Matrix4();
  for (const { material, meshes, interior } of groups.values()) {
    if (meshes.length < 2) continue;
    const parts: THREE.BufferGeometry[] = [];
    for (const mesh of meshes) {
      m.multiplyMatrices(invChassis, mesh.matrixWorld);
      const src = mesh.geometry as THREE.BufferGeometry;
      const g = new THREE.BufferGeometry();
      for (const name of Object.keys(src.attributes)) {
        g.setAttribute(name, ensureFloat32Attr(src.attributes[name]));
      }
      if (src.index) {
        const srcIdx = src.index;
        if (m.determinant() < 0) {
          const flipped = new Uint32Array(srcIdx.count);
          for (let i = 0; i < srcIdx.count; i += 3) {
            flipped[i] = srcIdx.getX(i);
            flipped[i + 1] = srcIdx.getX(i + 2);
            flipped[i + 2] = srcIdx.getX(i + 1);
          }
          g.setIndex(new THREE.BufferAttribute(flipped, 1));
        } else {
          g.setIndex(new THREE.BufferAttribute(Uint32Array.from(srcIdx.array as ArrayLike<number>), 1));
        }
      } else {
        const count = g.attributes.position.count;
        const idx = new Uint32Array(count);
        if (m.determinant() < 0) {
          for (let i = 0; i + 2 < count; i += 3) {
            idx[i] = i;
            idx[i + 1] = i + 2;
            idx[i + 2] = i + 1;
          }
        } else {
          for (let i = 0; i < count; i++) idx[i] = i;
        }
        g.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      g.applyMatrix4(m);
      parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `Merged_${material.name || 'material'}${interior ? '_interior' : ''}`;
    mesh.userData.interior = interior;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // transparent glass is sorted per object; keep it after the opaque body
    mesh.renderOrder = material.transparent ? 2 : 0;
    chassisSpace.add(mesh);
    const removedGeos = new Set<THREE.BufferGeometry>();
    for (const old of meshes) {
      old.parent?.remove(old);
      if (old.geometry) removedGeos.add(old.geometry as THREE.BufferGeometry);
    }
    // Dispose orphaned pre-merge geometries that are no longer referenced by any remaining mesh
    if (removedGeos.size > 0) {
      chassisSpace.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry) removedGeos.delete(o.geometry as THREE.BufferGeometry);
      });
      for (const g of removedGeos) g.dispose();
    }
  }
}

/**
 * GLTFLoader reuses one BufferGeometry for every mesh that references the same primitive.
 * The steering-wheel / road-wheel extraction cuts triangles out of a mesh's geometry in that
 * mesh's own space, so shared geometry must be copied first or the other instances break.
 */
function makeGeometriesUnique(modelScene: THREE.Object3D): void {
  const seen = new Set<THREE.BufferGeometry>();
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    if (seen.has(geo)) obj.geometry = geo.clone();
    else seen.add(geo);
  });
}

/**
 * Splits every mesh of a GLB car into an outer shell and hidden insides (userData.interior):
 * for 5 directions (top, left, right, front, back) a coarse depth map of the outermost surface is
 * built, 3x3 max-dilated once, and a triangle belongs to the shell if any corner lies on or near
 * that surface. Everything only reachable behind it (cabin, engine bay, underbody) is tagged
 * interior so crashes don't dent the cabin and shadow proxies skip hidden interior triangles.
 */
async function tagInteriorMeshes(modelScene: THREE.Object3D, chassisSpace: THREE.Group, exclude: THREE.Object3D[]): Promise<void> {
  let sliceStart = performance.now();
  const maybeYield = async () => {
    if (performance.now() - sliceStart > 28) {
      await yieldToBrowser();
      sliceStart = performance.now();
    }
  };
  chassisSpace.updateMatrixWorld(true);
  const inv = chassisSpace.matrixWorld.clone().invert();
  const isExcluded = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (exclude.includes(p)) return true;
    return false;
  };

  interface Entry {
    mesh: THREE.Mesh;
    pts: Float32Array; // chassis-space positions
    transparent: boolean;
  }
  const entries: Entry[] = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const m = new THREE.Matrix4();
  modelScene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || !o.visible || isExcluded(o)) return;
    if (Array.isArray(o.material)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position;
    if (!pos || pos.count === 0 || geo.groups.length > 1) return;
    m.multiplyMatrices(inv, o.matrixWorld);
    const e = m.elements;
    const e0 = e[0], e1 = e[1], e2 = e[2];
    const e4 = e[4], e5 = e[5], e6 = e[6];
    const e8 = e[8], e9 = e[9], e10 = e[10];
    const e12 = e[12], e13 = e[13], e14 = e[14];
    const count = pos.count;
    const pts = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const x = e0 * px + e4 * py + e8 * pz + e12;
      const y = e1 * px + e5 * py + e9 * pz + e13;
      const z = e2 * px + e6 * py + e10 * pz + e14;
      const b = i * 3;
      pts[b] = x;
      pts[b + 1] = y;
      pts[b + 2] = z;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const mat = o.material as THREE.Material;
    entries.push({ mesh: o, pts, transparent: mat.transparent || (mat as THREE.MeshPhysicalMaterial).transmission > 0 });
  });
  if (entries.length === 0 || !Number.isFinite(minX)) return;

  const CELL = 0.04;
  const invCell = 1 / CELL;
  const EPS = 0.06;
  const nx = Math.max(1, Math.ceil((maxX - minX) * invCell) + 1);
  const ny = Math.max(1, Math.ceil((maxY - minY) * invCell) + 1);
  const nz = Math.max(1, Math.ceil((maxZ - minZ) * invCell) + 1);

  // 5 depth maps: top (x,z -> +y), right (y,z -> +x), left (y,z -> -x), front (x,y -> +z), back (x,y -> -z)
  const dTop = new Float32Array(nx * nz).fill(-Infinity);
  const dRight = new Float32Array(ny * nz).fill(-Infinity);
  const dLeft = new Float32Array(ny * nz).fill(-Infinity);
  const dFront = new Float32Array(nx * ny).fill(-Infinity);
  const dBack = new Float32Array(nx * ny).fill(-Infinity);

  for (const entry of entries) {
    const pts = entry.pts;
    const len = pts.length;
    for (let b = 0; b < len; b += 3) {
      const x = pts[b];
      const y = pts[b + 1];
      const z = pts[b + 2];
      const ix = Math.min(nx - 1, Math.max(0, ((x - minX) * invCell) | 0));
      const iy = Math.min(ny - 1, Math.max(0, ((y - minY) * invCell) | 0));
      const iz = Math.min(nz - 1, Math.max(0, ((z - minZ) * invCell) | 0));
      const cXZ = iz * nx + ix;
      if (y > dTop[cXZ]) dTop[cXZ] = y;
      const cYZ = iz * ny + iy;
      if (x > dRight[cYZ]) dRight[cYZ] = x;
      if (-x > dLeft[cYZ]) dLeft[cYZ] = -x;
      const cXY = iy * nx + ix;
      if (z > dFront[cXY]) dFront[cXY] = z;
      if (-z > dBack[cXY]) dBack[cXY] = -z;
    }
  }

  // Pre-dilate each tiny 2D grid with a 3x3 max filter ONCE (~5k cells) instead of 9x lookups per vertex
  const dilate3x3 = (src: Float32Array, nu: number, nv: number): Float32Array => {
    const dst = new Float32Array(nu * nv);
    for (let v = 0; v < nv; v++) {
      const v0 = v > 0 ? v - 1 : 0;
      const v1 = v + 1 < nv ? v + 1 : nv - 1;
      for (let u = 0; u < nu; u++) {
        const u0 = u > 0 ? u - 1 : 0;
        const u1 = u + 1 < nu ? u + 1 : nu - 1;
        let best = -Infinity;
        for (let b = v0; b <= v1; b++) {
          const row = b * nu;
          for (let a = u0; a <= u1; a++) {
            const val = src[row + a];
            if (val > best) best = val;
          }
        }
        dst[v * nu + u] = best - EPS;
      }
    }
    return dst;
  };

  const tTop = dilate3x3(dTop, nx, nz);
  const tRight = dilate3x3(dRight, ny, nz);
  const tLeft = dilate3x3(dLeft, ny, nz);
  const tFront = dilate3x3(dFront, nx, ny);
  const tBack = dilate3x3(dBack, nx, ny);

  await maybeYield();

  for (const entry of entries) {
    if (entry.transparent) continue; // glass is always part of the shell
    const geo = entry.mesh.geometry as THREE.BufferGeometry;
    const pts = entry.pts;
    const n = pts.length / 3;
    const shell = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const b = i * 3;
      const x = pts[b];
      const y = pts[b + 1];
      const z = pts[b + 2];
      const ix = Math.min(nx - 1, Math.max(0, ((x - minX) * invCell) | 0));
      const iy = Math.min(ny - 1, Math.max(0, ((y - minY) * invCell) | 0));
      const iz = Math.min(nz - 1, Math.max(0, ((z - minZ) * invCell) | 0));
      const cXZ = iz * nx + ix;
      const cYZ = iz * ny + iy;
      const cXY = iy * nx + ix;
      if (
        y >= tTop[cXZ] ||
        x >= tRight[cYZ] ||
        -x >= tLeft[cYZ] ||
        z >= tFront[cXY] ||
        -z >= tBack[cXY]
      ) {
        shell[i] = 1;
      }
    }
    const idx = geo.index ? geo.index.array : null;
    const triCount = idx ? idx.length / 3 : n / 3;
    const outer: number[] = [];
    const inner: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx[t * 3] : t * 3;
      const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
      const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      (shell[a] || shell[b] || shell[c] ? outer : inner).push(a, b, c);
    }
    if (inner.length === 0) continue;
    const Ctor = n > 65535 ? Uint32Array : Uint16Array;
    if (outer.length === 0) {
      entry.mesh.userData.interior = true;
      continue;
    }
    // inside part: shares the vertex attributes, own index
    const part = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) part.setAttribute(name, geo.attributes[name]);
    part.setIndex(new THREE.BufferAttribute(new Ctor(inner), 1));
    part.computeBoundingSphere();
    part.computeBoundingBox();
    const im = new THREE.Mesh(part, entry.mesh.material);
    im.name = `${entry.mesh.name}_inside`;
    im.castShadow = entry.mesh.castShadow;
    im.receiveShadow = entry.mesh.receiveShadow;
    im.position.copy(entry.mesh.position);
    im.quaternion.copy(entry.mesh.quaternion);
    im.scale.copy(entry.mesh.scale);
    im.userData.interior = true;
    entry.mesh.parent?.add(im);
    geo.setIndex(new THREE.BufferAttribute(new Ctor(outer), 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    await maybeYield();
  }
}

/**
 * After merging, the original GLB hierarchy is mostly empty groups and hidden leftovers, yet three.js
 * still walks and updates every node each frame. Removes nodes without visible meshes and freezes the
 * local matrices of static parts. Moving parts (wheels, steering wheel) keep updating.
 */
function pruneStaticHierarchy(root: THREE.Object3D, moving: THREE.Object3D[]): void {
  const isMoving = (o: THREE.Object3D) => moving.includes(o) || o.name.startsWith('VirtualWheel_');
  const prune = (o: THREE.Object3D): boolean => {
    // returns true if o should be kept
    for (const child of [...o.children]) {
      if (!prune(child)) o.remove(child);
    }
    if (isMoving(o) || o === root) return true;
    if (o instanceof THREE.Mesh) return o.visible;
    return o.children.length > 0;
  };
  prune(root);
  const freeze = (o: THREE.Object3D, underMoving: boolean) => {
    const moves = underMoving || isMoving(o);
    if (o !== root && !moves) {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    }
    for (const c of o.children) freeze(c, moves);
  };
  // the car root itself moves with physics; only its static descendants are frozen
  for (const c of root.children) freeze(c, false);
}

/** Layer only the sun's shadow camera renders (main camera stays on layer 0) */
export const SHADOW_ONLY_LAYER = 1;
const SHADOW_PROXY_MATERIAL = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/**
 * Builds one merged, simplified shadow-caster mesh for the whole car so the shadow pass costs
 * 1 draw call per car instead of 30-100. Simplifies only large opaque outer meshes once
 * (skipping glass, interior, and unused visual LOD levels).
 */
async function buildShadowProxy(root: THREE.Object3D): Promise<{ shadowProxy?: THREE.Mesh }> {
  await MeshoptSimplifier.ready;
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const posOut: number[] = [];

  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.interior || o instanceof THREE.SkinnedMesh || !o.visible) return;
    if ((o.material as THREE.Material).transparent) return; // glass casts no solid shadow
    let inWheel = false;
    for (let p: THREE.Object3D | null = o.parent; p; p = p.parent) {
      if (/^WheelPivot_/.test(p.name)) {
        inWheel = true;
        break;
      }
    }
    if (!inWheel) {
      box.setFromObject(o).applyMatrix4(inv).getSize(size);
      if (Math.max(size.x, size.y, size.z) < 0.15) return; // skip tiny badges / bolts
    }
    meshes.push(o);
  });

  let sliceStart = performance.now();
  for (const mesh of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    const p = geo.attributes.position;
    if (!p || p.count === 0) continue;

    m.multiplyMatrices(inv, mesh.matrixWorld);
    const e = m.elements;
    const e0 = e[0], e1 = e[1], e2 = e[2];
    const e4 = e[4], e5 = e[5], e6 = e[6];
    const e8 = e[8], e9 = e[9], e10 = e[10];
    const e12 = e[12], e13 = e[13], e14 = e[14];

    const idx = geo.index;
    const triCount = (idx ? idx.count : p.count) / 3;
    let chosenIdx: ArrayLike<number> | null = idx ? idx.array : null;

    if (idx && triCount >= 1200) {
      const positions = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        positions[i * 3] = p.getX(i);
        positions[i * 3 + 1] = p.getY(i);
        positions[i * 3 + 2] = p.getZ(i);
      }
      const rawIdx = idx.array instanceof Uint32Array ? idx.array : Uint32Array.from(idx.array as ArrayLike<number>);
      const target = Math.max(90, Math.floor((rawIdx.length * 0.14) / 3) * 3);
      const [lod] = MeshoptSimplifier.simplify(rawIdx, positions, 3, target, 0.025);
      chosenIdx = lod.length >= 3 ? lod : rawIdx;
    }

    const count = chosenIdx ? chosenIdx.length : p.count;
    for (let i = 0; i < count; i++) {
      const vi = chosenIdx ? chosenIdx[i] : i;
      const px = p.getX(vi);
      const py = p.getY(vi);
      const pz = p.getZ(vi);
      posOut.push(
        e0 * px + e4 * py + e8 * pz + e12,
        e1 * px + e5 * py + e9 * pz + e13,
        e2 * px + e6 * py + e10 * pz + e14
      );
    }

    if (performance.now() - sliceStart > 28) {
      await yieldToBrowser();
      sliceStart = performance.now();
    }
  }

  if (posOut.length === 0) return {};
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  g.computeBoundingSphere();
  const shadowProxy = new THREE.Mesh(g, SHADOW_PROXY_MATERIAL);
  shadowProxy.name = 'ShadowProxy';
  shadowProxy.layers.set(SHADOW_ONLY_LAYER);
  shadowProxy.castShadow = true;
  shadowProxy.receiveShadow = false;
  root.add(shadowProxy);
  return { shadowProxy };
}
