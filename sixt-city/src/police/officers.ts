import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { shareSkeletons } from '../engine/shareSkeletons';
import { fitCharacterToHeight, loadSharedGltf } from '../engine/gltfLoader';

export const OFFICER_MODELS = ['/models/police/officer-m.glb', '/models/police/officer-f.glb'] as const;
const MODELS = OFFICER_MODELS;
const CLIPS = '/models/character/mixamo_anims.glb';
const OFFICER_HEIGHT = 1.8;
/** metres per second the Mixamo walk clip covers at timeScale 1 */
export const WALK_CLIP_SPEED = 1.35;

export interface Officer {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  /** bones by base name (Hips, LeftUpLeg …) for posing (seated crew) */
  bones: Map<string, THREE.Bone>;
}

interface Template {
  model: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  walk: THREE.AnimationClip | null;
  patch: { bone: string; position: THREE.Vector3; quaternion: THREE.Quaternion; scale: number } | null;
}

const baseName = (n: string) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');

/** White "POLIZEI" lettering on navy, like the back of a Bavarian uniform jacket / vest */
function patchMaterial(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#18202f';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#f4f6fa';
  ctx.font = 'bold 92px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('POLIZEI', c.width / 2, c.height / 2 + 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2 });
}

/**
 * Loads the two rigged police officers once and hands out animated copies.
 * Idle and walk come from the shared Mixamo clips (same skeleton names as the player model);
 * every officer gets a "POLIZEI" patch on the back that moves with the upper spine.
 */
export class OfficerFactory {
  private templates: Template[] = [];
  private readonly patchGeo = new THREE.PlaneGeometry(0.34, 0.085);
  private readonly patchMat = patchMaterial();

  public get ready(): boolean {
    return this.templates.length > 0;
  }

  public async load(): Promise<void> {
    const [animsResult, ...modelResults] = await Promise.allSettled([
      loadSharedGltf(CLIPS),
      ...MODELS.map((url) => loadSharedGltf(url)),
    ]);
    if (animsResult.status !== 'fulfilled') return;
    const anims = animsResult.value;
    modelResults.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        this.templates.push(this.prepare(SkeletonUtils.clone(res.value.scene) as THREE.Group, anims));
      } else {
        console.info(`[police] ${MODELS[idx]} missing`, res.reason);
      }
    });
  }

  private prepare(scene: THREE.Group, anims: GLTF): Template {
    // 1.80 m tall, feet on the ground, facing +Z
    fitCharacterToHeight(scene, OFFICER_HEIGHT);
    let skinned: THREE.SkinnedMesh | null = null;
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        if (o instanceof THREE.SkinnedMesh) {
          o.frustumCulled = false;
          if (!skinned) skinned = o;
        }
      }
    });
    const model = new THREE.Group();
    model.add(scene);
    model.updateMatrixWorld(true);

    let idle: THREE.AnimationClip | null = null;
    let walk: THREE.AnimationClip | null = null;
    let animSkinned: THREE.SkinnedMesh | null = null;
    anims.scene.traverse((o) => {
      if (!animSkinned && o instanceof THREE.SkinnedMesh) animSkinned = o;
    });
    if (skinned && animSkinned) {
      const target = skinned as THREE.SkinnedMesh;
      const source = animSkinned as THREE.SkinnedMesh;
      const sourceRoot = anims.scene as THREE.Group & { skeleton?: THREE.Skeleton };
      sourceRoot.skeleton = source.skeleton;
      sourceRoot.updateMatrixWorld(true);
      const srcByBase = new Map<string, string>();
      for (const b of source.skeleton.bones) srcByBase.set(baseName(b.name), b.name);
      const names: Record<string, string> = {};
      for (const b of target.skeleton.bones) {
        const m = srcByBase.get(baseName(b.name));
        if (m) names[b.name] = m;
      }
      // retarget onto a throwaway copy so the template keeps its rest pose
      const dummy = SkeletonUtils.clone(model);
      let dummySkinned: THREE.SkinnedMesh | null = null;
      dummy.traverse((o) => {
        if (!dummySkinned && o instanceof THREE.SkinnedMesh) dummySkinned = o;
      });
      const opts = { hip: '__none__', names, preserveBoneMatrix: true, preserveBonePositions: true };
      const retarget = (clip: THREE.AnimationClip | undefined) => {
        if (!clip || !dummySkinned) return null;
        const out = SkeletonUtils.retargetClip(dummySkinned, sourceRoot as unknown as THREE.SkinnedMesh, clip, opts);
        for (const t of out.tracks) t.name = t.name.replace(/^\.bones\[([^\]]+)\]\./, '$1.');
        return out;
      };
      idle = retarget(anims.animations.find((c) => c.name === 'Idel' || c.name === 'Idle'));
      walk = retarget(anims.animations.find((c) => c.name === 'Walk'));
    }

    // "POLIZEI" patch: placed in the upper-spine bone's space, behind the back
    let patch: Template['patch'] = null;
    let spine: THREE.Bone | null = null;
    model.traverse((o) => {
      if (!spine && o instanceof THREE.Bone && baseName(o.name) === 'Spine2') spine = o;
    });
    if (spine) {
      const bone = spine as THREE.Bone;
      const wp = bone.getWorldPosition(new THREE.Vector3());
      const wq = bone.getWorldQuaternion(new THREE.Quaternion());
      const ws = bone.getWorldScale(new THREE.Vector3());
      const target = wp.clone().add(new THREE.Vector3(0, 0.04, -0.16));
      const local = bone.worldToLocal(target.clone());
      const faceBack = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      patch = {
        bone: bone.name,
        position: local,
        quaternion: wq.clone().invert().multiply(faceBack),
        scale: 1 / ws.x,
      };
    }
    return { model, idle, walk, patch };
  }

  /** a new animated officer; kind picks the model (alternating gives mixed pairs) */
  public create(kind: number): Officer | null {
    if (this.templates.length === 0) return null;
    const t = this.templates[kind % this.templates.length];
    const clone = SkeletonUtils.clone(t.model) as THREE.Group;
    // one bone update / upload per officer instead of one per body part
    shareSkeletons(clone);
    const root = new THREE.Group();
    root.add(clone);
    const bones = new Map<string, THREE.Bone>();
    clone.traverse((o) => {
      if (o instanceof THREE.Bone) bones.set(baseName(o.name), o);
    });
    if (t.patch) {
      const bone = clone.getObjectByName(t.patch.bone);
      if (bone) {
        const patch = new THREE.Mesh(this.patchGeo, this.patchMat);
        patch.position.copy(t.patch.position);
        patch.quaternion.copy(t.patch.quaternion);
        patch.scale.setScalar(t.patch.scale);
        patch.castShadow = false;
        bone.add(patch);
      }
    }
    const mixer = new THREE.AnimationMixer(clone);
    const idle = t.idle ? mixer.clipAction(t.idle) : null;
    const walk = t.walk ? mixer.clipAction(t.walk) : null;
    idle?.play();
    walk?.play();
    if (walk) walk.setEffectiveWeight(0);
    return { root, mixer, idle, walk, bones };
  }

  /** blend between standing and walking (supports negative speed for real backward footsteps) */
  public static setGait(o: Officer, speed: number): void {
    const abs = Math.abs(speed);
    const w = Math.min(1, abs / 0.55);
    o.walk?.setEffectiveWeight(w);
    o.idle?.setEffectiveWeight(1 - w);
    if (o.walk) {
      const rate = Math.max(0.6, abs / WALK_CLIP_SPEED);
      o.walk.timeScale = speed < 0 ? -rate : rate;
    }
  }

  /**
   * Seated pose for the patrol-car crew: thighs forward, knees bent, hands towards the
   * dashboard. Applied after the mixer so it wins over the idle clip.
   */
  public static applySeated(o: Officer): void {
    const rot = (name: string, x: number, y = 0, z = 0) => {
      const b = o.bones.get(name);
      if (b) b.rotation.set(b.rotation.x + x, b.rotation.y + y, b.rotation.z + z);
    };
    rot('LeftUpLeg', -1.45);
    rot('RightUpLeg', -1.45);
    rot('LeftLeg', 1.5);
    rot('RightLeg', 1.5);
    rot('LeftArm', 0.9, 0, 0.35);
    rot('RightArm', 0.9, 0, -0.35);
    rot('LeftForeArm', 0, 0, 0.5);
    rot('RightForeArm', 0, 0, -0.5);
  }
}
