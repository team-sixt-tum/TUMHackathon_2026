import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { shareSkeletons } from '../engine/shareSkeletons';
import { fitCharacterToHeight, loadSharedGltf } from '../engine/gltfLoader';

export type SeatRole = 'driver' | 'passenger';

export interface SeatedOccupant {
  /** Origin is the seat's eye point; same axes as the car (+X left, +Y up, +Z forward) */
  group: THREE.Group;
  head: THREE.Object3D | null;
  headRest: THREE.Quaternion;
  dispose(): void;
}

const PASSENGER_MODEL = '/models/police/officer-f.glb';
const PASSENGER_HEIGHT = 1.68;
/** the head joint sits at the base of the skull, this far below the eyes */
const HEAD_BELOW_EYE = 0.1;

const baseName = (n: string) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');

/** Removes the triangles whose UV centre fails `keep` (u, v in texture pixels of a 512 px map) */
function cullByUv(mesh: THREE.Mesh, keep: (x: number, y: number) => boolean): void {
  const geo = mesh.geometry;
  const uv = geo.getAttribute('uv');
  const index = geo.getIndex();
  if (!uv || !index) return;
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    const b = index.getX(i + 1);
    const c = index.getX(i + 2);
    const x = ((uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3) * 512;
    const y = ((uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3) * 512;
    if (keep(x, y)) kept.push(a, b, c);
  }
  // the geometry is shared with the uniformed officers (same cached GLB): cut a private copy
  // that reuses the vertex buffers and only owns the shorter index
  const cut = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) cut.setAttribute(name, geo.attributes[name]);
  cut.setIndex(kept);
  mesh.geometry = cut;
}

/**
 * The only rigged woman in the game's assets wears a police uniform. For the additional driver
 * she gets plain clothes: uniform textures swapped for solid colours, and the duty belt, cap,
 * tie and badges (separate islands in the uniform's UV layout) cut away.
 */
function dressAsCivilian(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    if (mat.name === 'Topmat') {
      // shirt body (top half of the map) and the two sleeves (bottom left)
      cullByUv(o, (x, y) => (y < 226 && x < 474) || (y > 288 && x < 358));
      o.material = new THREE.MeshStandardMaterial({
        name: 'CivilianTop',
        color: 0xf1ece2,
        roughness: 0.82,
        normalMap: mat.normalMap,
      });
    } else if (mat.name === 'Bottommat') {
      // the two trouser legs only
      cullByUv(o, (x, y) => y > 150 && x < 432);
      o.material = new THREE.MeshStandardMaterial({
        name: 'CivilianJeans',
        color: 0x3d5a80,
        roughness: 0.88,
        normalMap: mat.normalMap,
      });
    }
  });
}

/**
 * Real, fully rigged people for the car seats: the player's own character behind the wheel and
 * a woman as the booked additional driver. Each seat gets its own posed copy of a rest-pose
 * template (geometry and textures are shared with the original).
 */
class SeatedOccupantLibrary {
  private readonly templates: Partial<Record<SeatRole, THREE.Object3D>> = {};
  private readonly listeners = new Set<() => void>();
  private passengerLoad: Promise<void> | null = null;
  /** the additional-driver model could not be loaded: cars fall back to the simple figure */
  public passengerFailed = false;
  /** goes up whenever a template arrives, so cars can swap their placeholder figures */
  public version = 0;

  public onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private publish(role: SeatRole, template: THREE.Object3D): void {
    this.templates[role] = template;
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /** The player character in its rest pose (a copy the caller no longer touches) */
  public setDriverTemplate(model: THREE.Object3D): void {
    this.publish('driver', model);
  }

  /** Starts loading the additional driver early so she is there the moment the add-on is booked */
  public preloadPassenger(): void {
    void this.loadPassenger();
  }

  private loadPassenger(): Promise<void> {
    this.passengerLoad ??= loadSharedGltf(PASSENGER_MODEL)
      .then((gltf) => {
        const scene = SkeletonUtils.clone(gltf.scene) as THREE.Group;
        dressAsCivilian(scene);
        fitCharacterToHeight(scene, PASSENGER_HEIGHT);
        const template = new THREE.Group();
        template.name = 'AdditionalDriverCharacter';
        template.add(scene);
        this.publish('passenger', template);
      })
      .catch((err) => {
        console.warn('[SeatedOccupants] additional driver model missing, keeping the placeholder:', err);
        this.passengerFailed = true;
        this.version++;
        for (const fn of this.listeners) fn();
      });
    return this.passengerLoad;
  }

  /** A seated copy, or null while that model is still loading (onChange fires when it is in) */
  public create(role: SeatRole): SeatedOccupant | null {
    const template = this.templates[role];
    if (!template) {
      if (role === 'passenger') void this.loadPassenger();
      return null;
    }

    const model = SkeletonUtils.clone(template);
    shareSkeletons(model);
    model.visible = true;
    const group = new THREE.Group();
    group.name = `Seated_${role}`;
    group.add(model);
    group.updateMatrixWorld(true);

    const bones = new Map<string, THREE.Object3D>();
    const skeletons = new Set<THREE.Skeleton>();
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const key = baseName(o.name);
        if (!bones.has(key)) bones.set(key, o);
      }
      if (o instanceof THREE.Mesh) {
        o.frustumCulled = false;
        // inside the cabin: the car's own shadow proxy already covers it
        o.castShadow = false;
        if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton);
      }
    });

    const X = new THREE.Vector3(1, 0, 0);
    const bend = (name: string, deg: number) => {
      const bone = bones.get(name);
      if (!bone) return;
      const parentQuat = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
      const axis = X.clone().applyQuaternion(parentQuat.invert()).normalize();
      bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg)));
      bone.updateMatrixWorld(true);
    };
    // point a limb segment along a direction given in the seat's frame
    const aim = (name: string, childName: string, dir: [number, number, number]) => {
      const bone = bones.get(name);
      const child = bones.get(childName);
      if (!bone || !child) return;
      bone.updateWorldMatrix(true, true);
      const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
      const delta = new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(...dir).normalize());
      const world = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
      const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.copy(parentInv.multiply(world));
      bone.updateWorldMatrix(false, true);
    };

    bend('Spine', -10);
    aim('LeftUpLeg', 'LeftLeg', [0.1, -0.1, 1]);
    aim('RightUpLeg', 'RightLeg', [-0.1, -0.1, 1]);
    aim('LeftLeg', 'LeftFoot', [0, -0.8, 0.6]);
    aim('RightLeg', 'RightFoot', [0, -0.8, 0.6]);
    if (role === 'driver') {
      // both hands on the wheel
      aim('LeftArm', 'LeftForeArm', [0.14, -0.55, 0.8]);
      aim('LeftForeArm', 'LeftHand', [-0.26, 0.14, 1]);
      aim('RightArm', 'RightForeArm', [-0.14, -0.55, 0.8]);
      aim('RightForeArm', 'RightHand', [0.26, 0.14, 1]);
    } else {
      // hands resting on the thighs
      aim('LeftArm', 'LeftForeArm', [0.16, -0.9, 0.3]);
      aim('LeftForeArm', 'LeftHand', [-0.22, -0.42, 1]);
      aim('RightArm', 'RightForeArm', [-0.16, -0.9, 0.3]);
      aim('RightForeArm', 'RightHand', [0.22, -0.42, 1]);
    }
    bend('Neck', 4);
    bend('Head', 5);

    // slide the body so its eyes are at the group's origin
    const head = bones.get('Head') ?? null;
    if (head) {
      const headPos = head.getWorldPosition(new THREE.Vector3());
      model.position.sub(headPos);
      model.position.y -= HEAD_BELOW_EYE;
    }

    return {
      group,
      head,
      headRest: head ? head.quaternion.clone() : new THREE.Quaternion(),
      dispose: () => {
        group.removeFromParent();
        for (const s of skeletons) s.dispose();
      },
    };
  }
}

export const seatedOccupants = new SeatedOccupantLibrary();
