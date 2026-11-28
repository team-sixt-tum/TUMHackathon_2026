import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * A fleet car turned into passing traffic for the intro location.
 *
 * It is the same model as the rental car it is taken from (same geometry, same materials, same
 * paint), in three levels of detail that switch by distance to the camera:
 *
 *   near  the car's own meshes, shared with the fleet car (no copy); only the cabin is left out
 *   mid   outer shell simplified to about a third of the triangles, tiny parts dropped,
 *         merged into one mesh per material
 *   far   about a tenth of the triangles, small parts dropped, one mesh per material
 *
 * The simplified levels are baked once per model and shared by every traffic car using it.
 */

/** Camera distance (m) from which the mid / far level is shown */
export const TRAFFIC_LOD_MID = 30;
export const TRAFFIC_LOD_FAR = 85;

interface LevelSpec {
  /** share of the triangles kept on meshes worth simplifying */
  ratio: number;
  /** allowed geometric error, relative to the mesh size */
  error: number;
  /** parts smaller than this (m) are left out; wheels always stay */
  minSize: number;
  /** see-through parts smaller than this (m) are left out */
  minGlass: number;
}

const MID: LevelSpec = { ratio: 0.32, error: 0.012, minSize: 0.1, minGlass: 0.2 };
const FAR: LevelSpec = { ratio: 0.07, error: 0.08, minSize: 0.32, minGlass: 0.55 };

/**
 * Fewer triangles for one part. Tries the careful simplifier first (keeps silhouette, creases
 * and seams). Models whose faces are not connected to each other (every panel its own island)
 * defeat it, so it is retried allowing collapses across seams, and as a last resort with the
 * topology-free simplifier, which always reaches the target.
 */
function simplifyPart(index: Uint32Array, flat: Float32Array, target: number, error: number, far: boolean): Uint32Array {
  const stuck = (out: Uint32Array) => out.length > target * 1.6;
  let [best] = MeshoptSimplifier.simplify(index, flat, 3, target, error, far ? ['Permissive', 'Prune'] : ['Prune']);
  if (best.length < 3) best = index;
  if (!far && stuck(best)) {
    const [loose] = MeshoptSimplifier.simplify(index, flat, 3, target, error * 2, ['Permissive', 'Prune']);
    if (loose.length >= 3 && loose.length < best.length) best = loose;
  }
  if (stuck(best)) {
    const [sloppy] = MeshoptSimplifier.simplifySloppy(index, flat, 3, null, target, Math.max(error * 3, 0.05));
    if (sloppy.length >= 3 && sloppy.length < best.length) best = sloppy;
  }
  return best;
}

interface SourcePart {
  mesh: THREE.Mesh;
  material: THREE.Material;
  /** mesh space -> car root space */
  matrix: THREE.Matrix4;
  size: number;
  wheel: boolean;
  glass: boolean;
}

interface BakedLevel {
  meshes: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; renderOrder: number }>;
  triangles: number;
}

export interface TrafficCarInstance {
  /** stands on the road at its origin, nose towards +Z */
  object: THREE.Group;
  /** wheel pivots of the near level, to be spun by the caller */
  wheels: THREE.Object3D[];
}

const yieldToBrowser = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function isUnder(node: THREE.Object3D, pattern: RegExp, stop: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = node; p && p !== stop; p = p.parent) {
    if (pattern.test(p.name)) return true;
  }
  return false;
}

export class TrafficCarModel {
  /** triangles per level [near, mid, far], for the debug handle */
  public readonly triangles: [number, number, number];

  private constructor(
    public readonly id: string,
    private readonly source: THREE.Object3D,
    private readonly skip: Set<THREE.Object3D>,
    /** height of the car's origin above the road */
    private readonly rideY: number,
    private readonly mid: BakedLevel,
    private readonly far: BakedLevel,
    private readonly shadowProxy: THREE.Mesh | null,
    nearTriangles: number
  ) {
    this.triangles = [nearTriangles, mid.triangles, far.triangles];
  }

  /**
   * @param root   a loaded fleet car (its visuals root); it is only read, never changed
   * @param skip   nodes that are not part of the car's shell: cabin parts, shadow proxy, add-ons
   * @param isAborted checked between work slices
   */
  public static async build(
    id: string,
    root: THREE.Object3D,
    skip: Set<THREE.Object3D>,
    shadowProxy: THREE.Mesh | null,
    isAborted: () => boolean
  ): Promise<TrafficCarModel | null> {
    await MeshoptSimplifier.ready;
    if (isAborted()) return null;
    root.updateWorldMatrix(true, true);
    const inv = root.matrixWorld.clone().invert();
    const box = new THREE.Box3();
    const size = new THREE.Vector3();

    const parts: SourcePart[] = [];
    let nearTriangles = 0;
    const visit = (node: THREE.Object3D): void => {
      // the fleet car itself may be hidden right now (it is parked far away); its parts still count
      if (skip.has(node) || (node !== root && !node.visible)) return;
      if (node instanceof THREE.Mesh && !(node instanceof THREE.SkinnedMesh) && !node.userData.interior) {
        const geo = node.geometry as THREE.BufferGeometry;
        const pos = geo.getAttribute('position');
        const material = Array.isArray(node.material) ? node.material[0] : node.material;
        if (pos && pos.count >= 3 && material) {
          box.setFromObject(node).applyMatrix4(inv).getSize(size);
          const mat = material as THREE.MeshPhysicalMaterial;
          parts.push({
            mesh: node,
            material,
            matrix: new THREE.Matrix4().multiplyMatrices(inv, node.matrixWorld),
            size: Math.max(size.x, size.y, size.z),
            wheel: isUnder(node, /^WheelPivot_/, root),
            glass: mat.transparent || (mat.transmission ?? 0) > 0,
          });
          nearTriangles += (geo.index ? geo.index.count : pos.count) / 3;
        }
      }
      for (const child of node.children) visit(child);
    };
    visit(root);
    if (parts.length === 0) return null;

    const mid = await bakeLevel(parts, MID, isAborted);
    if (!mid || isAborted()) return null;
    const far = await bakeLevel(parts, FAR, isAborted);
    if (!far || isAborted()) {
      disposeLevel(mid);
      return null;
    }
    const origin = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
    return new TrafficCarModel(id, root, skip, origin.y, mid, far, shadowProxy, Math.round(nearTriangles));
  }

  /** One traffic car. Every instance shares the model's geometry and materials. */
  public instantiate(): TrafficCarInstance {
    const object = new THREE.Group();
    object.name = `Traffic_${this.id}`;
    const body = new THREE.Group();
    body.position.y = this.rideY;
    object.add(body);

    const wheels: THREE.Object3D[] = [];
    const near = this.cloneShell(this.source, wheels) ?? new THREE.Group();
    near.position.set(0, 0, 0);
    near.quaternion.identity();
    near.scale.copy(this.source.scale);

    const level = (baked: BakedLevel): THREE.Group => {
      const group = new THREE.Group();
      for (const part of baked.meshes) {
        const mesh = new THREE.Mesh(part.geometry, part.material);
        mesh.renderOrder = part.renderOrder;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      group.scale.copy(this.source.scale);
      return group;
    };

    const lod = new THREE.LOD();
    lod.addLevel(near, 0);
    lod.addLevel(level(this.mid), TRAFFIC_LOD_MID, 0.08);
    lod.addLevel(level(this.far), TRAFFIC_LOD_FAR, 0.08);
    body.add(lod);

    // one cheap shadow caster for all three levels, like the fleet cars use
    if (this.shadowProxy) {
      const caster = new THREE.Mesh(this.shadowProxy.geometry, this.shadowProxy.material);
      caster.layers.mask = this.shadowProxy.layers.mask;
      caster.castShadow = true;
      caster.receiveShadow = false;
      caster.position.copy(this.shadowProxy.position);
      caster.quaternion.copy(this.shadowProxy.quaternion);
      caster.scale.copy(this.shadowProxy.scale).multiply(this.source.scale);
      body.add(caster);
    }
    return { object, wheels };
  }

  /** The car's own node tree again, pointing at the same geometry and materials, minus the cabin */
  private cloneShell(node: THREE.Object3D, wheels: THREE.Object3D[]): THREE.Object3D | null {
    if (this.skip.has(node) || (node !== this.source && !node.visible)) return null;
    let copy: THREE.Object3D;
    if (node instanceof THREE.Mesh) {
      if (node instanceof THREE.SkinnedMesh || node.userData.interior) return null;
      const mesh = new THREE.Mesh(node.geometry, node.material);
      mesh.renderOrder = node.renderOrder;
      mesh.castShadow = false;
      mesh.receiveShadow = node.receiveShadow;
      copy = mesh;
    } else if (node.type === 'Group' || node.type === 'Object3D' || node.type === 'Bone') {
      copy = new THREE.Group();
    } else {
      // lights, sprites, lines, flares: not part of the body
      return null;
    }
    copy.name = node.name;
    copy.position.copy(node.position);
    copy.quaternion.copy(node.quaternion);
    copy.scale.copy(node.scale);
    if (/^WheelPivot_/.test(node.name)) wheels.push(copy);
    for (const child of node.children) {
      const c = this.cloneShell(child, wheels);
      if (c) copy.add(c);
    }
    return copy;
  }

  /** Frees the baked levels. The near level and all materials belong to the fleet car. */
  public dispose(): void {
    disposeLevel(this.mid);
    disposeLevel(this.far);
  }
}

function disposeLevel(level: BakedLevel): void {
  for (const part of level.meshes) part.geometry.dispose();
}

/** Simplifies every part and merges the result into one geometry per material, in car space */
async function bakeLevel(parts: SourcePart[], spec: LevelSpec, isAborted: () => boolean): Promise<BakedLevel | null> {
  interface Bucket {
    material: THREE.Material;
    renderOrder: number;
    position: number[];
    normal: number[];
    uv: number[];
    color: number[] | null;
    index: number[];
  }
  const buckets = new Map<THREE.Material, Bucket>();
  const normalMatrix = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  let triangles = 0;
  let sliceStart = performance.now();

  for (const part of parts) {
    if (!part.wheel && part.size < (part.glass ? spec.minGlass : spec.minSize)) continue;
    const geo = part.mesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const col = (part.material as THREE.MeshStandardMaterial).vertexColors ? geo.getAttribute('color') : undefined;

    // the simplifier works on plain float positions and a 32-bit index
    const flat = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      flat[i * 3] = pos.getX(i);
      flat[i * 3 + 1] = pos.getY(i);
      flat[i * 3 + 2] = pos.getZ(i);
    }
    let index: Uint32Array;
    if (geo.index) {
      index = geo.index.array instanceof Uint32Array ? geo.index.array : Uint32Array.from(geo.index.array as ArrayLike<number>);
    } else {
      index = new Uint32Array(pos.count - (pos.count % 3));
      for (let i = 0; i < index.length; i++) index[i] = i;
    }
    // the part of the index buffer that is actually drawn (hidden cabin triangles are cut off by draw range)
    const start = Math.max(0, geo.drawRange.start);
    const end = Math.min(index.length, Number.isFinite(geo.drawRange.count) ? start + geo.drawRange.count : index.length);
    if (start > 0 || end < index.length) index = index.subarray(start, end - ((end - start) % 3));
    const tris = index.length / 3;
    if (tris < 1) continue;

    let chosen = index;
    if (tris >= 60) {
      const target = Math.max(36, Math.floor(tris * spec.ratio) * 3);
      chosen = simplifyPart(index, flat, target, spec.error, spec === FAR);
    }

    let bucket = buckets.get(part.material);
    if (!bucket) {
      bucket = {
        material: part.material,
        renderOrder: part.mesh.renderOrder,
        position: [],
        normal: [],
        uv: [],
        color: col ? [] : null,
        index: [],
      };
      buckets.set(part.material, bucket);
    }
    // only the vertices the simplified triangles still use are copied
    const remap = new Map<number, number>();
    normalMatrix.getNormalMatrix(part.matrix);
    const base = bucket.position.length / 3;
    for (let i = 0; i < chosen.length; i++) {
      const src = chosen[i];
      let dst = remap.get(src);
      if (dst === undefined) {
        dst = base + remap.size;
        remap.set(src, dst);
        v.set(flat[src * 3], flat[src * 3 + 1], flat[src * 3 + 2]).applyMatrix4(part.matrix);
        bucket.position.push(v.x, v.y, v.z);
        if (nor) n.set(nor.getX(src), nor.getY(src), nor.getZ(src)).applyMatrix3(normalMatrix).normalize();
        else n.set(0, 1, 0);
        bucket.normal.push(n.x, n.y, n.z);
        if (uv) bucket.uv.push(uv.getX(src), uv.getY(src));
        else bucket.uv.push(0, 0);
        if (bucket.color) {
          if (col) bucket.color.push(col.getX(src), col.getY(src), col.getZ(src));
          else bucket.color.push(1, 1, 1);
        }
      }
      bucket.index.push(dst);
    }
    triangles += chosen.length / 3;

    if (performance.now() - sliceStart > 10) {
      await yieldToBrowser();
      if (isAborted()) return null;
      sliceStart = performance.now();
    }
  }

  const meshes: BakedLevel['meshes'] = [];
  for (const bucket of buckets.values()) {
    if (bucket.index.length < 3) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
    if (bucket.color) geometry.setAttribute('color', new THREE.Float32BufferAttribute(bucket.color, 3));
    geometry.setIndex(bucket.position.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(bucket.index, 1) : new THREE.Uint16BufferAttribute(bucket.index, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    meshes.push({ geometry, material: bucket.material, renderOrder: bucket.renderOrder });
  }
  return { meshes, triangles: Math.round(triangles) };
}
