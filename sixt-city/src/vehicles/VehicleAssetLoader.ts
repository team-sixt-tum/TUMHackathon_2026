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
 * and re-pivots any named steering wheel node so it turns dynamically with steering input.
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
          // Keep windshields reflective from outside yet super clear looking out from inside!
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

  // Re-pivot the real GLB steering wheel around its own hub center so it rotates smoothly when steering!
  let steeringWheelNode: THREE.Object3D | undefined;
  if (config.steeringWheelMeshName) {
    const foundWheel = modelScene.getObjectByName(config.steeringWheelMeshName);
    if (foundWheel && foundWheel.parent) {
      steeringWheelNode = createCenteredSteeringPivot(foundWheel, chassisMesh);
    }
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
 * Reparents a real GLB steering wheel node into a pivot Group placed at the steering
 * wheel's exact bounding-box hub center in chassis local space (tilted slightly to match
 * the steering column), preserving its exact world transform while allowing clean Z-axis spin.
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
  const columnTilt = new THREE.Group();
  columnTilt.name = 'RealSteeringColumnTilt';
  columnTilt.position.copy(hubLocal);
  columnTilt.rotation.x = -0.28; // Standard steering column inclination

  const spinPivot = new THREE.Group();
  spinPivot.name = 'RealSteeringWheelPivot';
  columnTilt.add(spinPivot);
  chassisSpace.add(columnTilt);
  chassisSpace.updateMatrixWorld(true);

  // attach() preserves wheelObj's exact world position, rotation, and scale!
  spinPivot.attach(wheelObj);
  return spinPivot;
}
