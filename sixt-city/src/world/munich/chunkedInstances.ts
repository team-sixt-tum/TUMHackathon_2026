import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Part = {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  useInstanceColor?: boolean;
};

/**
 * Builds instanced meshes split into square spatial cells, each with its own bounding sphere,
 * so the renderer can frustum- and distance-cull whole cells (trees, lamps across the city).
 *
 * Parts that share a material, shadow flags, colour use and per-instance matrix (pole + arm of a
 * lamp, the five cast-iron pieces of a candelabra) are merged into one geometry first: same pixels,
 * one draw call per cell instead of one per part. 240 m cells: each cell holds only a handful of
 * lamps / a few dozen trees, so 120 m cells cost far more in draw calls and scene nodes than they
 * saved in culling.
 */
/** Name shown in the sticker HUD when a sticker is aimed at this object ("Palme", "Laterne"...) */
export function withStickerLabel<T extends THREE.Object3D>(obj: T, label: string): T {
  obj.userData.stickerLabel = label;
  return obj;
}

export function buildChunkedInstances(
  parts: Part[],
  instances: Array<{ matrices: THREE.Matrix4[]; color?: THREE.Color }>,
  cellSize = 240
): THREE.Group {
  if (perfOff('cell240')) cellSize = 120;
  const group = new THREE.Group();
  const cells = new Map<string, number[]>();
  const pos = new THREE.Vector3();
  instances.forEach((inst, i) => {
    pos.setFromMatrixPosition(inst.matrices[0]);
    const k = `${Math.floor(pos.x / cellSize)},${Math.floor(pos.z / cellSize)}`;
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(i);
  });

  const merged = perfOff('merge') ? parts.map((pt, i) => ({ geometry: pt.geometry, material: pt.material, castShadow: pt.castShadow ?? true, receiveShadow: pt.receiveShadow ?? true, useInstanceColor: pt.useInstanceColor !== false, matrix: i })) : mergeParts(parts, instances);
  for (const ids of cells.values()) {
    for (const part of merged) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, ids.length);
      ids.forEach((id, j) => {
        im.setMatrixAt(j, instances[id].matrices[part.matrix]);
        const c = part.useInstanceColor ? instances[id].color : undefined;
        if (c) im.setColorAt(j, c);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = part.castShadow;
      im.receiveShadow = part.receiveShadow;
      im.frustumCulled = true;
      im.matrixAutoUpdate = false;
      group.add(im);
    }
  }
  return group;
}

type MergedPart = {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  useInstanceColor: boolean;
  matrix: number;
};

/** Groups parts by (material, flags, identical matrix for every instance) and merges each group */
function mergeParts(parts: Part[], instances: Array<{ matrices: THREE.Matrix4[] }>): MergedPart[] {
  const sameMatrix = (a: number, b: number) =>
    instances.every((inst) => inst.matrices[a] === inst.matrices[b] || inst.matrices[a].equals(inst.matrices[b]));
  const groups: Array<Omit<MergedPart, 'geometry'> & { geos: THREE.BufferGeometry[] }> = [];
  parts.forEach((part, p) => {
    const flags = {
      castShadow: part.castShadow ?? true,
      receiveShadow: part.receiveShadow ?? true,
      useInstanceColor: part.useInstanceColor !== false,
    };
    const g = groups.find(
      (x) =>
        x.material === part.material &&
        x.castShadow === flags.castShadow &&
        x.receiveShadow === flags.receiveShadow &&
        x.useInstanceColor === flags.useInstanceColor &&
        sameMatrix(x.matrix, p)
    );
    if (g) g.geos.push(part.geometry);
    else groups.push({ material: part.material, ...flags, matrix: p, geos: [part.geometry] });
  });
  return groups.flatMap(({ geos, ...g }) => {
    const geo = geos.length > 1 ? mergeGeometries(geos) : geos[0];
    // incompatible attributes: keep the parts as they were
    return (geo ? [geo] : geos).map((geometry) => ({ ...g, geometry }));
  });
}
