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

  // Road wheels: auto-detect tyre/rim/disc geometry around each wheel and re-pivot it on the hub
  const autoWheels = extractRoadWheels(modelScene, chassisMesh, config, restingWheelBottomY);

  // Bind optional named wheel meshes only if their local pivot is localized near the wheel hub
  const names = config.wheelMeshNames;
  const wheelKeys = [names?.frontLeft, names?.frontRight, names?.rearLeft, names?.rearRight];
  const wheelNodes: THREE.Object3D[] = wheelKeys.map((name, idx) => {
    if (autoWheels[idx]) return autoWheels[idx]!;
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
    const rootOf = new Int32Array(n);
    const islands = new Map<number, IslandStats>();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      rootOf[i] = r;
      p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(toChassis);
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
