import { Box3, type Object3D, type SkinnedMesh } from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const sharedLoader = new GLTFLoader();
sharedLoader.setMeshoptDecoder(MeshoptDecoder);

/** In-flight and completed GLTF loads shared across subsystems (e.g. mixamo_anims, police, character) */
const gltfCache = new Map<string, Promise<GLTF>>();

/**
 * Fetches a GLB/glTF in a single GET request (verifying it is not an HTML SPA fallback)
 * and parses it with the Meshopt-enabled GLTFLoader.
 */
export async function fetchAndParseGltf(url: string): Promise<GLTF | null> {
  const res = await fetch(url);
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok || contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    return null;
  }
  const buffer = await res.arrayBuffer();
  const basePath = url.slice(0, url.lastIndexOf('/') + 1);
  return sharedLoader.parseAsync(buffer, basePath);
}

/**
 * Loads a GLTF once and shares the parsed result promise across callers.
 * Useful for models needed by multiple systems (mixamo_anims.glb, police-car.glb, character prefetch).
 */
export function loadSharedGltf(url: string): Promise<GLTF> {
  let pending = gltfCache.get(url);
  if (!pending) {
    pending = fetchAndParseGltf(url).then((gltf) => {
      if (!gltf) throw new Error(`Invalid or missing GLB at ${url}`);
      return gltf;
    });
    pending.catch(() => {
      gltfCache.delete(url);
    });
    gltfCache.set(url, pending);
  }
  return pending;
}

/** Kick off a background fetch+parse without throwing if the asset is optional */
export function prefetchSharedGltf(url: string): void {
  void loadSharedGltf(url).catch(() => undefined);
}

/** Releases cached raw GLTF scenes once startup cloning is done so JS/GPU memory can be reclaimed */
export function clearGltfCache(): void {
  gltfCache.clear();
}

/**
 * Scales a freshly loaded/cloned character so it stands `height` metres tall with its feet at y = 0.
 * The world matrices (bones included) are refreshed and the skinned bounds recomputed first:
 * a clone carries stale bone matrices and a cached bounding box, and measuring with those
 * returns the body's thickness instead of its height on Z-up (Sketchfab) rigs.
 */
export function fitCharacterToHeight(scene: Object3D, height: number): void {
  scene.updateMatrixWorld(true);
  const box = new Box3();
  const part = new Box3();
  scene.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    if (mesh.isSkinnedMesh) {
      mesh.skeleton.update();
      mesh.computeBoundingBox();
      part.copy(mesh.boundingBox!);
    } else {
      mesh.geometry.computeBoundingBox();
      part.copy(mesh.geometry.boundingBox!);
    }
    box.union(part.applyMatrix4(mesh.matrixWorld));
  });
  if (box.isEmpty()) return;
  const s = height / Math.max(0.1, box.max.y - box.min.y);
  scene.scale.multiplyScalar(s);
  scene.position.y -= box.min.y * s;
  scene.updateMatrixWorld(true);
}
