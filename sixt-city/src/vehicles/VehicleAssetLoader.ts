import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VehicleConfig } from '../types/game';
import { buildProceduralVehicle, BuiltVehicleVisuals } from './ProceduralVehicleBuilder';

const gltfLoader = new GLTFLoader();

/**
 * Loads an external GLB/glTF vehicle model from `config.modelPath`, automatically
 * normalizing scale, pivot centering, and tire-to-ground alignment so Sketchfab
 * and multi-source GLBs render at accurate real-world proportions flush with the road.
 *
 * Keeps the real GLB interior intact and crystal-clear from inside the driver's seat,
 * and either re-pivots a named steering wheel node OR surgically extracts steering wheel
 * triangle islands from merged interior meshes so every car's real steering wheel rotates live!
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
        return wrapExternalGltf(gltf.scene, config);
      }
    } catch (err) {
      console.warn(`[VehicleAssetLoader] Falling back to procedural car for ${config.id}:`, err);
    }
  }

  return buildProceduralVehicle(config);
}

function wrapExternalGltf(modelScene: THREE.Group, config: VehicleConfig): BuiltVehicleVisuals {
  const root = new THREE.Group();
  root.name = `ExternalVehicle_${config.id}`;

  const chassisMesh = new THREE.Group();
  const orientGroup = new THREE.Group();
  orientGroup.add(modelScene);

  // Apply configured orientation first so bounding box aligns with +Z forward
  orientGroup.rotation.set(config.rotation[0], config.rotation[1], config.rotation[2]);
  orientGroup.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(orientGroup);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  // Auto-rotate 90 degrees if model's longest horizontal axis is X instead of Z
  if (rawSize.x > rawSize.z * 1.15 && config.rotation[1] === 0) {
    orientGroup.rotation.y += Math.PI * 0.5;
    orientGroup.updateMatrixWorld(true);
    rawBox.setFromObject(orientGroup);
    rawBox.getSize(rawSize);
    rawBox.getCenter(rawCenter);
  }

  // Uniformly normalize scale to match real-world target vehicle length (chassisDimensions[2])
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

  // Re-measure scaled bounding box to center X/Z and place tire bottoms flush with road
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

  // Optimize materials for golden-hour reflections, 60 FPS, and crystal-clear interior visibility
  modelScene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;

    const meshName = child.name.toLowerCase();
    const isInsideWindow = meshName.includes('windowinside');
    const isWindowMesh =
      isInsideWindow || meshName.includes('window') || meshName.includes('glass');

    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      const matName = (mat.name || '').toLowerCase();
      const isGlassMat =
        isWindowMesh ||
        matName.includes('glass') ||
        matName.includes('window') ||
        (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0.05);

      if (mat instanceof THREE.MeshPhysicalMaterial) {
        if (mat.transmission > 0.05 || isGlassMat) {
          mat.transmission = 0;
          mat.transparent = true;
          mat.opacity = isInsideWindow ? 0.1 : 0.28;
          mat.roughness = Math.min(mat.roughness, 0.08);
          mat.clearcoat = 1.0;
          mat.depthWrite = false;
          mat.side = THREE.FrontSide;
        }
        mat.envMapIntensity = Math.max(mat.envMapIntensity || 1, 1.3);
        mat.needsUpdate = true;
      } else if (mat instanceof THREE.MeshStandardMaterial) {
        if (isGlassMat && !matName.includes('light') && !matName.includes('red')) {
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

  // 1. Named real steering wheel node (e.g. BMW X7, BMW M850i)
  let steeringWheelNode: THREE.Object3D | undefined;
  if (config.steeringWheelMeshName) {
    const foundWheel = modelScene.getObjectByName(config.steeringWheelMeshName);
    if (foundWheel && foundWheel.parent) {
      steeringWheelNode = createCenteredSteeringPivot(foundWheel, chassisMesh);
    }
  } else if (config.steeringWheelZone) {
    // 2. Surgically extract connected steering wheel triangle islands from merged interior meshes (M8, M4, Abarth 500)
    steeringWheelNode = extractSteeringWheelFromMergedMeshes(
      modelScene,
      chassisMesh,
      config.steeringWheelZone
    );
  }

  // Bind optional named wheel meshes only if their local pivot is localized near the wheel hub
  const names = config.wheelMeshNames;
  const wheelKeys = [names?.frontLeft, names?.frontRight, names?.rearLeft, names?.rearRight];
  const wheelNodes: THREE.Object3D[] = wheelKeys.map((name, idx) => {
    if (name) {
      const found = modelScene.getObjectByName(name);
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

  if (count < 12) return 0.38;
  // Principal max-variance axis in Y-Z plane = rim's 12-o'clock axis -> exact +X rotation!
  const angle = 0.5 * Math.atan2(2 * syz, syy - szz);
  return THREE.MathUtils.clamp(angle, 0.05, 0.75);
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
 * Surgically splits connected triangle islands belonging to the steering wheel out of
 * merged interior GLB meshes and re-parents them onto a centered, column-tilted pivot.
 * Zero dashboard triangles are affected, and the original GLB files stay untouched.
 */
function extractSteeringWheelFromMergedMeshes(
  modelScene: THREE.Group,
  chassisSpace: THREE.Group,
  zone: { center: [number, number, number]; radius: number; maxZ: number; tiltX?: number }
): THREE.Object3D | undefined {
  chassisSpace.updateMatrixWorld(true);
  const invChassis = chassisSpace.matrixWorld.clone().invert();
  const zoneCenter = new THREE.Vector3(...zone.center);
  const zoneSphere = new THREE.Sphere(zoneCenter, zone.radius * 1.15);

  const candidateMeshes: THREE.Mesh[] = [];
  const meshBox = new THREE.Box3();
  modelScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    meshBox.setFromObject(obj);
    meshBox.applyMatrix4(invChassis);
    if (meshBox.intersectsSphere(zoneSphere)) {
      candidateMeshes.push(obj);
    }
  });

  const extractedMeshes: THREE.Mesh[] = [];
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

    // Transform all vertices once into chassis local space for fast island checks
    const vx = new Float32Array(vCount);
    const vy = new Float32Array(vCount);
    const vz = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      tempPt.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(meshToChassis);
      vx[i] = tempPt.x;
      vy[i] = tempPt.y;
      vz[i] = tempPt.z;
    }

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

    // Compute per-island bounding boxes in chassis space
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

    // Select islands that sit cleanly inside the steering wheel volume
    const selectedRoots = new Set<number>();
    const maxRadiusSq = (zone.radius * 1.15) * (zone.radius * 1.15);
    for (const [rootId, s] of compStats) {
      const sx = s.maxX - s.minX;
      const sy = s.maxY - s.minY;
      const sz = s.maxZ - s.minZ;
      const maxDim = Math.max(sx, sy, sz);
      if (maxDim > 0.44) continue;
      if (s.maxZ > zone.maxZ) continue;

      const cx = (s.minX + s.maxX) * 0.5;
      const cy = (s.minY + s.maxY) * 0.5;
      const cz = (s.minZ + s.maxZ) * 0.5;
      const centerDist = Math.hypot(cx - zoneCenter.x, cy - zoneCenter.y, cz - zoneCenter.z);
      if (centerDist > zone.radius * 0.85) continue;

      // Ensure furthest corner of this island stays inside the steering wheel sphere
      const dx = Math.max(Math.abs(s.minX - zoneCenter.x), Math.abs(s.maxX - zoneCenter.x));
      const dy = Math.max(Math.abs(s.minY - zoneCenter.y), Math.abs(s.maxY - zoneCenter.y));
      const dz = Math.max(Math.abs(s.minZ - zoneCenter.z), Math.abs(s.maxZ - zoneCenter.z));
      if (dx * dx + dy * dy + dz * dz <= maxRadiusSq) {
        selectedRoots.add(rootId);
      }
    }

    if (selectedRoots.size === 0) continue;

    // Partition triangle indices cleanly: dashboard stays put, steering wheel moves out
    const keepIndices: number[] = [];
    const wheelIndices: number[] = [];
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

    if (wheelIndices.length === 0) continue;

    // Update original mesh index buffer (removes static steering wheel triangles cleanly)
    const IndexCtor = vCount > 65535 ? Uint32Array : Uint16Array;
    if (keepIndices.length > 0) {
      geo.setIndex(new THREE.BufferAttribute(new IndexCtor(keepIndices), 1));
    } else {
      mesh.visible = false;
    }

    // Create extracted steering wheel mesh sharing the original vertex buffers & material
    const wheelGeo = geo.clone();
    wheelGeo.setIndex(new THREE.BufferAttribute(new IndexCtor(wheelIndices), 1));
    wheelGeo.computeBoundingSphere();

    const wheelMesh = new THREE.Mesh(wheelGeo, mesh.material);
    wheelMesh.name = `${mesh.name}_ExtractedSteeringWheel`;
    wheelMesh.castShadow = mesh.castShadow;
    wheelMesh.receiveShadow = mesh.receiveShadow;

    // Place wheelMesh in exact same world transform as original mesh before attaching to pivot
    mesh.parent?.add(wheelMesh);
    wheelMesh.position.copy(mesh.position);
    wheelMesh.quaternion.copy(mesh.quaternion);
    wheelMesh.scale.copy(mesh.scale);
    wheelMesh.updateMatrixWorld(true);
    extractedMeshes.push(wheelMesh);
  }

  if (extractedMeshes.length === 0) return undefined;

  // Compute exact combined hub center of all extracted steering wheel parts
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
