import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * A parked car does not change until someone drives it, hits it or it gets damaged. Its opaque
 * parts (body, cabin, wheels, ...) are then baked into one mesh per material, in the car's own
 * space: same geometry, same materials, same look, but a few dozen draw calls fewer per car.
 * The original meshes are only hidden and come back the moment the car is touched.
 */
export class ParkedCarBatch {
  public readonly group = new THREE.Group();
  /** damage state the batch was baked with (a new dent invalidates it) */
  public readonly signature: string;
  private readonly hidden: THREE.Mesh[] = [];
  private active = true;

  private constructor(signature: string) {
    this.signature = signature;
    this.group.name = 'ParkedCarBatch';
  }

  /** Bakes `root` (null when there is nothing worth merging) */
  public static build(root: THREE.Object3D, exclude: Set<THREE.Object3D>, signature: string): ParkedCarBatch | null {
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const groups = new Map<string, { material: THREE.Material; receiveShadow: boolean; renderOrder: number; layers: number; meshes: THREE.Mesh[] }>();

    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // excluded objects and everything under them (shadow proxy, animated add-on models)
      for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (exclude.has(p)) return;
      const key = batchKey(o, root);
      if (!key) return;
      let g = groups.get(key);
      if (!g) {
        g = { material: o.material as THREE.Material, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder, layers: o.layers.mask, meshes: [] };
        groups.set(key, g);
      }
      g.meshes.push(o);
    });

    const batch = new ParkedCarBatch(signature);
    const m = new THREE.Matrix4();
    for (const g of groups.values()) {
      // a single mesh gains nothing: it stays as it is
      if (g.meshes.length < 2) continue;
      const parts: THREE.BufferGeometry[] = [];
      for (const mesh of g.meshes) {
        const part = new THREE.BufferGeometry();
        for (const [name, attr] of Object.entries(mesh.geometry.attributes)) part.setAttribute(name, toFloat(attr));
        if (mesh.geometry.index) part.setIndex(mesh.geometry.index.clone());
        part.applyMatrix4(m.multiplyMatrices(inv, mesh.matrixWorld));
        parts.push(part);
      }
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const out = new THREE.Mesh(merged, g.material);
      out.name = `Parked_${g.material.name || 'material'}`;
      out.castShadow = false; // the car's shadow comes from its shadow proxy
      out.receiveShadow = g.receiveShadow;
      out.renderOrder = g.renderOrder;
      out.layers.mask = g.layers;
      out.matrixAutoUpdate = false;
      batch.group.add(out);
      batch.hidden.push(...g.meshes);
    }
    if (!batch.hidden.length) return null;
    batch.group.matrixAutoUpdate = false;
    root.add(batch.group);
    for (const mesh of batch.hidden) mesh.visible = false;
    return batch;
  }

  public get mergedMeshes(): number {
    return this.hidden.length;
  }

  public get drawCalls(): number {
    return this.group.children.length;
  }

  /** Back to the live meshes (driving, a crash, a repair) and free the baked copy */
  public dispose(): void {
    if (!this.active) return;
    this.active = false;
    for (const mesh of this.hidden) mesh.visible = true;
    this.group.removeFromParent();
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.hidden.length = 0;
  }
}

/** Mergeable meshes with the same key end up in one draw call; null = keep the mesh as it is */
function batchKey(mesh: THREE.Mesh, root: THREE.Object3D): string | null {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return null;
  if (Array.isArray(mesh.material)) return null;
  const mat = mesh.material as THREE.Material;
  // glass and other see-through parts are depth-sorted per mesh: they stay separate
  if (mat.transparent) return null;
  if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length) return null;
  if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return null;
  // hidden parts (e.g. dropped details) stay hidden
  for (let p: THREE.Object3D | null = mesh; p && p !== root; p = p.parent) if (!p.visible) return null;
  // a mirrored part would flip its winding inside a merged mesh
  if (mesh.matrixWorld.determinant() < 0) return null;
  const g = mesh.geometry;
  if (!g.attributes.position || g.morphAttributes.position) return null;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return null;
  const sig: string[] = [];
  for (const name of Object.keys(g.attributes).sort()) {
    // every attribute is copied as plain floats (interleaved / quantised GLB data included)
    sig.push(`${name}:${g.attributes[name].itemSize}`);
  }
  return `${mat.uuid}|${g.index ? 'i' : 'n'}|${sig.join(',')}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${mesh.layers.mask}`;
}

/** Plain Float32 copy of any attribute (interleaved, normalised or quantised: same values) */
function toFloat(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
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
