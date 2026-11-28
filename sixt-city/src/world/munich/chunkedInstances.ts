import * as THREE from 'three';

/**
 * Builds instanced meshes split into square spatial cells, each with its own bounding sphere,
 * so the renderer can frustum- and distance-cull whole cells (trees, lamps across the city).
 */
export function buildChunkedInstances(
  parts: Array<{
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    castShadow?: boolean;
    receiveShadow?: boolean;
    useInstanceColor?: boolean;
  }>,
  instances: Array<{ matrices: THREE.Matrix4[]; color?: THREE.Color }>,
  cellSize = 120
): THREE.Group {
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

  for (const ids of cells.values()) {
    parts.forEach((part, p) => {
      const im = new THREE.InstancedMesh(part.geometry, part.material, ids.length);
      const applyColor = part.useInstanceColor !== false;
      ids.forEach((id, j) => {
        im.setMatrixAt(j, instances[id].matrices[p]);
        const c = applyColor ? instances[id].color : undefined;
        if (c) im.setColorAt(j, c);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      im.castShadow = part.castShadow ?? true;
      im.receiveShadow = part.receiveShadow ?? true;
      im.frustumCulled = true;
      group.add(im);
    });
  }
  return group;
}
