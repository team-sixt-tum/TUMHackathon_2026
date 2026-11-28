/* ?webgpu: node-material versions of small onBeforeCompile patches */
import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import * as TSL_ from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TSL = TSL_ as any;

/** streetDetails road markings: alpha fades out between 45 and 120 m view distance */
export function withDistanceFade(source: THREE.MeshStandardMaterial): THREE.Material {
  const mat = new GPU.MeshStandardNodeMaterial();
  mat.setValues({
    vertexColors: source.vertexColors,
    roughness: source.roughness,
    metalness: source.metalness,
    depthWrite: source.depthWrite,
    polygonOffset: source.polygonOffset,
    polygonOffsetFactor: source.polygonOffsetFactor,
    polygonOffsetUnits: source.polygonOffsetUnits,
    transparent: source.transparent,
  } as never);
  mat.opacityNode = TSL.materialOpacity.mul(TSL.float(1).sub(TSL.smoothstep(45, 120, TSL.positionView.z.negate())));
  source.dispose();
  return mat as unknown as THREE.Material;
}
