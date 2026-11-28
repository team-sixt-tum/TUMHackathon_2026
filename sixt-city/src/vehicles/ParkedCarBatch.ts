import * as THREE from 'three';
import { markStaticSubtree, unmarkStaticSubtree } from '../engine/staticSubtree';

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

  /**
   * Starts baking `root`. The work (copying, transforming, merging) is split into small tasks
   * that run a few milliseconds per frame, so a car coming to rest never causes a hitch.
   */
  public static start(root: THREE.Object3D, exclude: Set<THREE.Object3D>, signature: string, opts: BakeOptions = {}): ParkedCarBuilder {
    return new ParkedCarBuilder(root, exclude, signature, opts);
  }

  /**
   * Static scenery: bakes `root` at once and removes the merged originals from the scene graph
   * for good (nothing ever restores them). Shadow casting is kept per mesh.
   */
  public static bakeStatic(root: THREE.Object3D, exclude: Set<THREE.Object3D>, cellSize = 0): number {
    const res = new ParkedCarBuilder(root, exclude, 'static', { shadows: true, cellSize }).step(Infinity);
    if (!res || res === 'pending') return 0;
    const n = res.hidden.length;
    for (const mesh of res.hidden) mesh.removeFromParent();
    res.hidden.length = 0;
    res.active = false;
    return n;
  }

  /** Called by the builder once every group is merged */
  public static finish(root: THREE.Object3D, signature: string, meshes: Array<{ mesh: THREE.Mesh; sources: THREE.Mesh[] }>): ParkedCarBatch | null {
    const batch = new ParkedCarBatch(signature);
    for (const { mesh, sources } of meshes) {
      batch.group.add(mesh);
      batch.hidden.push(...sources);
    }
    if (!batch.hidden.length) return null;
    batch.group.matrixAutoUpdate = false;
    root.add(batch.group);
    for (const mesh of batch.hidden) {
      mesh.visible = false;
      // the car is asleep: its hidden originals need no matrix updates until it wakes
      markStaticSubtree(mesh);
    }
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
    for (const mesh of this.hidden) {
      unmarkStaticSubtree(mesh);
      mesh.visible = true;
    }
    this.group.removeFromParent();
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.hidden.length = 0;
  }
}

export interface BakeOptions {
  /** keep each mesh's own shadow casting (static scenery); cars cast through their shadow proxy */
  shadows?: boolean;
  /** > 0: merge per material and per square cell of this size (world x/z), so cells stay cullable */
  cellSize?: number;
}

interface BakeGroup {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  layers: number;
  meshes: THREE.Mesh[];
}

/** Time-sliced bake of one parked car (see ParkedCarBatch.start) */
export class ParkedCarBuilder {
  private readonly root: THREE.Object3D;
  private readonly signature: string;
  private readonly tasks: Array<() => void> = [];
  private readonly done: Array<{ mesh: THREE.Mesh; sources: THREE.Mesh[] }> = [];
  private readonly groups: BakeGroup[] = [];
  private aborted = false;

  private readonly shadows: boolean;

  constructor(root: THREE.Object3D, exclude: Set<THREE.Object3D>, signature: string, opts: BakeOptions = {}) {
    this.root = root;
    this.signature = signature;
    this.shadows = !!opts.shadows;
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const byKey = new Map<string, BakeGroup>();
    const cell = opts.cellSize ?? 0;
    const centre = new THREE.Vector3();
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // excluded objects and everything under them (shadow proxy, animated add-on models)
      for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (exclude.has(p)) return;
      const base = batchKey(o, root);
      if (!base) return;
      let key = this.shadows ? `${base}|${o.castShadow ? 1 : 0}` : base;
      if (cell > 0) {
        const g = o.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        centre.copy(g.boundingSphere!.center).applyMatrix4(o.matrixWorld);
        key += `|${Math.floor(centre.x / cell)},${Math.floor(centre.z / cell)}`;
      }
      let g = byKey.get(key);
      if (!g) {
        g = { material: o.material as THREE.Material, castShadow: this.shadows && o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder, layers: o.layers.mask, meshes: [] };
        byKey.set(key, g);
      }
      g.meshes.push(o);
    });
    for (const g of byKey.values()) {
      // a single mesh gains nothing: it stays as it is
      if (g.meshes.length < 2) continue;
      this.groups.push(g);
      this.planGroup(g, inv);
    }
  }

  /**
   * Writes every mesh of the group, already transformed into car space, straight into one set of
   * merged arrays, a slice of vertices / indices per task. The car is asleep: poses are taken now.
   */
  private planGroup(g: BakeGroup, inv: THREE.Matrix4): void {
    const first = g.meshes[0].geometry;
    const names = Object.keys(first.attributes);
    const indexed = !!first.index;
    let vTotal = 0;
    let iTotal = 0;
    for (const m of g.meshes) {
      vTotal += m.geometry.attributes.position.count;
      iTotal += m.geometry.index ? m.geometry.index.count : 0;
    }
    const out = names.map((name) => ({ name, size: first.attributes[name].itemSize, arr: new Float32Array(vTotal * first.attributes[name].itemSize) }));
    const index = indexed ? (vTotal > 65535 ? new Uint32Array(iTotal) : new Uint16Array(iTotal)) : null;
    let vOff = 0;
    let iOff = 0;
    for (const mesh of g.meshes) {
      const src = mesh.geometry;
      const M = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
      const N = new THREE.Matrix3().getNormalMatrix(M);
      const count = src.attributes.position.count;
      const base = vOff;
      for (let i0 = 0; i0 < count; i0 += COPY_SLICE) {
        const i1 = Math.min(count, i0 + COPY_SLICE);
        this.tasks.push(() => {
          for (const o of out) writeVertices(o.name, src.attributes[o.name], o.arr, o.size, base, i0, i1, M, N);
        });
      }
      if (index && src.index) {
        const idx = src.index;
        const iBase = iOff;
        for (let j0 = 0; j0 < idx.count; j0 += COPY_SLICE * 2) {
          const j1 = Math.min(idx.count, j0 + COPY_SLICE * 2);
          this.tasks.push(() => {
            for (let j = j0; j < j1; j++) index[iBase + j] = idx.getX(j) + base;
          });
        }
        iOff += idx.count;
      }
      vOff += count;
    }
    this.tasks.push(() => {
      const merged = new THREE.BufferGeometry();
      for (const o of out) merged.setAttribute(o.name, new THREE.BufferAttribute(o.arr, o.size));
      if (index) merged.setIndex(new THREE.BufferAttribute(index, 1));
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, g.material);
      mesh.name = `Parked_${g.material.name || 'material'}`;
      // cars cast their shadow through the shadow proxy; static scenery keeps its own
      mesh.castShadow = g.castShadow;
      mesh.receiveShadow = g.receiveShadow;
      mesh.renderOrder = g.renderOrder;
      mesh.layers.mask = g.layers;
      mesh.matrixAutoUpdate = false;
      this.done.push({ mesh, sources: g.meshes });
    });
  }

  public get signatureKey(): string {
    return this.signature;
  }

  /**
   * Runs tasks for up to `budgetMs` (at least one). Returns 'pending' while work is left, then the
   * finished batch (or null when nothing could be merged).
   */
  public step(budgetMs: number): ParkedCarBatch | null | 'pending' {
    if (this.aborted) return null;
    const t0 = performance.now();
    while (this.tasks.length) {
      this.tasks.shift()!();
      if (performance.now() - t0 >= budgetMs) break;
    }
    if (this.tasks.length) return 'pending';
    return ParkedCarBatch.finish(this.root, this.signature, this.done);
  }

  /** The car moved or changed while baking: throw the partial work away */
  public abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.tasks.length = 0;
    for (const d of this.done) d.mesh.geometry.dispose();
    this.done.length = 0;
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

/** Vertices copied per baking task (keeps each slice well under a millisecond or two) */
const COPY_SLICE = 20000;

const tmpV = new THREE.Vector3();

/**
 * Vertices [i0, i1) of one attribute into the merged array at vertex offset `base`, in car space:
 * positions by the mesh matrix, normals by its normal matrix, tangents as directions (as
 * BufferGeometry.applyMatrix4 does). Interleaved / quantised GLB data is read as plain values.
 */
function writeVertices(
  name: string,
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  out: Float32Array,
  size: number,
  base: number,
  i0: number,
  i1: number,
  M: THREE.Matrix4,
  N: THREE.Matrix3
): void {
  for (let i = i0; i < i1; i++) {
    const o = (base + i) * size;
    if (name === 'position') {
      tmpV.set(attr.getX(i), attr.getY(i), attr.getZ(i)).applyMatrix4(M);
      out[o] = tmpV.x;
      out[o + 1] = tmpV.y;
      out[o + 2] = tmpV.z;
    } else if (name === 'normal') {
      tmpV.set(attr.getX(i), attr.getY(i), attr.getZ(i)).applyMatrix3(N).normalize();
      out[o] = tmpV.x;
      out[o + 1] = tmpV.y;
      out[o + 2] = tmpV.z;
    } else if (name === 'tangent') {
      tmpV.set(attr.getX(i), attr.getY(i), attr.getZ(i)).transformDirection(M);
      out[o] = tmpV.x;
      out[o + 1] = tmpV.y;
      out[o + 2] = tmpV.z;
      if (size > 3) out[o + 3] = attr.getW(i);
    } else {
      out[o] = attr.getX(i);
      if (size > 1) out[o + 1] = attr.getY(i);
      if (size > 2) out[o + 2] = attr.getZ(i);
      if (size > 3) out[o + 3] = attr.getW(i);
    }
  }
}
