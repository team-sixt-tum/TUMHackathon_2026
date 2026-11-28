import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { VehicleConfig } from '../types/game';
import { attachLicensePlatesToGltfVehicle } from './LicensePlateBuilder';
import { buildProceduralVehicle, BuiltVehicleVisuals } from './ProceduralVehicleBuilder';

const gltfLoader = new GLTFLoader();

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
      const headRes = await fetch(config.modelPath, { method: 'HEAD' });
      const contentType = headRes.headers.get('content-type') ?? '';
      const looksValid =
        headRes.ok &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml');

      if (looksValid) {
        const gltf = await gltfLoader.loadAsync(config.modelPath);
        await yieldToBrowser();
        return await wrapExternalGltf(gltf.scene, config);
      }
    } catch (err) {
      console.warn(`[VehicleAssetLoader] Falling back to procedural car for ${config.id}:`, err);
    }
  }

  return buildProceduralVehicle(config);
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

  const wheelY = config.wheelPositions[0][1];
  const restingWheelBottomY =
    wheelY - config.physics.suspensionRestLength * 0.84 - config.physics.wheelRadius;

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

      if (mat instanceof THREE.MeshPhysicalMaterial) {
        if (isGlassMat) {
          mat.transmission = 0;
          mat.transparent = true;
          mat.opacity = isInsideWindow ? 0.1 : 0.28;
          mat.roughness = Math.min(mat.roughness, 0.08);
          mat.clearcoat = 1.0;
          mat.depthWrite = false;
          mat.side = THREE.FrontSide;
        } else if (mat.transmission > 0) {
          mat.transmission = 0;
        }
        mat.envMapIntensity = Math.max(mat.envMapIntensity || 1, 1.3);
        mat.needsUpdate = true;
      } else if (mat instanceof THREE.MeshStandardMaterial) {
        if (isGlassMat) {
          mat.transparent = true;
          mat.opacity = isInsideWindow ? 0.1 : 0.28;
          mat.depthWrite = false;
          mat.side = THREE.FrontSide;
        }
        mat.envMapIntensity = Math.max(mat.envMapIntensity || 1, 1.2);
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

  await yieldToBrowser();
  // Road wheels: auto-detect tyre/rim/disc geometry around each wheel and re-pivot it on the hub
  const autoWheels = extractRoadWheels(modelScene, chassisMesh, config, restingWheelBottomY);
  await yieldToBrowser();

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

  await yieldToBrowser();
  // Performance: collapse the hundreds of static body/interior meshes into one mesh per material
  mergeStaticMeshes(modelScene, chassisMesh, [...wheelNodes, ...(steeringWheelNode ? [steeringWheelNode] : [])]);
  // ...and the many cut-out parts of each moving wheel / the steering wheel inside their pivots
  for (const node of [...wheelNodes, steeringWheelNode]) {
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
    isExternalModel: true,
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
    // read through the attribute accessors: works for plain AND interleaved buffers
    const srcAttr = sourceGeo.attributes[attrName] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    const itemSize = srcAttr.itemSize;
    const srcArray = (srcAttr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
      ? (srcAttr as THREE.InterleavedBufferAttribute).data.array
      : (srcAttr as THREE.BufferAttribute).array;
    const Ctor = srcArray.constructor as new (len: number) => THREE.TypedArray;
    const dstArr = new Ctor(newVertCount * itemSize);
    for (let i = 0; i < newVertCount; i++) {
      const oldIdx = uniqueOldIndices[i];
      const dstBase = i * itemSize;
      for (let k = 0; k < itemSize; k++) {
        dstArr[dstBase + k] = srcAttr.getComponent(oldIdx, k);
      }
    }
    // keep raw (possibly quantised) values; normalisation flag stays the same
    outGeo.setAttribute(attrName, new THREE.BufferAttribute(dstArr, itemSize, srcAttr.normalized));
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
      for (const [rootId, s] of compStats) {
        const sx = s.maxX - s.minX;
        const sy = s.maxY - s.minY;
        const sz = s.maxZ - s.minZ;
        if (Math.max(sx, sy, sz) > 0.44) continue;
        if (s.maxZ > zone.maxZ) continue;
        if (s.minX < zoneCenter.x - padXY || s.maxX > zoneCenter.x + padXY) continue;
        if (s.minY < zoneCenter.y - padXY || s.maxY > zoneCenter.y + padXY) continue;
        if (s.minZ < zoneCenter.z - padZ) continue;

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
  const exactTiltX = computeSteeringColumnTiltX(extractedMeshes, chassisSpace, hubLocal);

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
  const p = new THREE.Vector3();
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
    // vertices at the same position belong together (non-indexed / split-normal exports
    // otherwise make every triangle its own island)
    const byPos = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis); // metres, 1 mm buckets
      const k = `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)},${Math.round(p.z * 1e3)}`;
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
      p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
      // split islands by car side: some models join the left and right tyre in one piece
      const r = find(i) * 2 + (p.x < 0 ? 0 : 1);
      rootOf[i] = r;
      const s = islands.get(r);
      if (!s) {
        islands.set(r, { minX: p.x, minY: p.y, minZ: p.z, maxX: p.x, maxY: p.y, maxZ: p.z, wheel: -1 });
      } else {
        if (p.x < s.minX) s.minX = p.x;
        if (p.y < s.minY) s.minY = p.y;
        if (p.z < s.minZ) s.minZ = p.z;
        if (p.x > s.maxX) s.maxX = p.x;
        if (p.y > s.maxY) s.maxY = p.y;
        if (p.z > s.maxZ) s.maxZ = p.z;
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


/**
 * Merges every static mesh of a GLB car (everything that is not a wheel or the steering wheel)
 * into one mesh per material, baked into chassis space. Typical cars drop from several hundred
 * draw calls to a few dozen. Meshes that cannot be merged safely (skinned, morphs, quantised
 * or multi-material geometry) are left untouched.
 */
function mergeStaticMeshes(modelScene: THREE.Object3D, chassisSpace: THREE.Group, keep: THREE.Object3D[]): void {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const isKept = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (keep.includes(p)) return true;
    return false;
  };

  const groups = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[] }>();
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh || !obj.visible) return;
    if (Array.isArray(obj.material) || isKept(obj)) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    if (!geo.attributes.position || geo.groups.length > 1) return;
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) return;
    const attrs = Object.keys(geo.attributes).sort();
    // only float attributes can be transformed / merged safely
    const arr = (a: string) => {
      const at = geo.attributes[a] as THREE.BufferAttribute & { data?: { array: unknown } };
      return (at.array ?? at.data?.array) as unknown;
    };
    if (attrs.some((a) => !(arr(a) instanceof Float32Array))) return;
    const k = `${obj.material.uuid}|${attrs.join(',')}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { material: obj.material, meshes: [] }));
    g.meshes.push(obj);
  });

  const m = new THREE.Matrix4();
  for (const { material, meshes } of groups.values()) {
    if (meshes.length < 2) continue;
    const parts: THREE.BufferGeometry[] = [];
    for (const mesh of meshes) {
      m.multiplyMatrices(invChassis, mesh.matrixWorld);
      const g = mesh.geometry.clone();
      // de-interleave so attributes can be concatenated
      for (const name of Object.keys(g.attributes)) {
        const a = g.attributes[name];
        if ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
          g.setAttribute(name, (a as THREE.InterleavedBufferAttribute).clone() as unknown as THREE.BufferAttribute);
        }
      }
      if (!g.index) {
        const idx = new Uint32Array(g.attributes.position.count);
        for (let i = 0; i < idx.length; i++) idx[i] = i;
        g.setIndex(new THREE.BufferAttribute(idx, 1));
      }
      g.applyMatrix4(m);
      if (m.determinant() < 0) {
        // mirrored instance: flip winding so front faces stay front faces
        const ix = g.index!;
        const flipped = new Uint32Array(ix.count);
        for (let i = 0; i < ix.count; i += 3) {
          flipped[i] = ix.getX(i);
          flipped[i + 1] = ix.getX(i + 2);
          flipped[i + 2] = ix.getX(i + 1);
        }
        g.setIndex(new THREE.BufferAttribute(flipped, 1));
      } else if (!(g.index!.array instanceof Uint32Array)) {
        g.setIndex(new THREE.BufferAttribute(Uint32Array.from(g.index!.array as ArrayLike<number>), 1));
      }
      g.morphAttributes = {};
      parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `Merged_${material.name || 'material'}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // transparent glass is sorted per object; keep it after the opaque body
    mesh.renderOrder = material.transparent ? 2 : 0;
    chassisSpace.add(mesh);
    // (geometries are not disposed: GLTF may share them with meshes that stay)
    for (const old of meshes) old.parent?.remove(old);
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
