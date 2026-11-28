import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadSharedGltf } from '../engine/gltfLoader';
import { applyMunichOutfit, MUNICH_OUTFITS, MunichOutfit } from './munichOutfits';
import { NPC_MODELS, NpcModelId } from './npcConfig';

const CLIPS = '/models/character/mixamo_anims.glb';
/** metres per second the Mixamo walk clip covers at timeScale 1 (same as OfficerFactory) */
export const NPC_WALK_CLIP_SPEED = 1.35;

export interface NpcAvatar {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  modelId: NpcModelId;
  outfitId: string;
}

interface Template {
  id: NpcModelId;
  model: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  walk: THREE.AnimationClip | null;
}

const baseName = (n: string) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');

/**
 * Loads the 4 rigged Munich NPC base models once and hands out animated copies
 * dressed in Munich-style outfits (same architecture as src/police/officers.ts).
 */
export class NpcFactory {
  private readonly templates: Template[] = [];

  public get ready(): boolean {
    return this.templates.length > 0;
  }

  public get templateCount(): number {
    return this.templates.length;
  }

  public async load(): Promise<void> {
    const [animsResult, ...modelResults] = await Promise.allSettled([
      loadSharedGltf(CLIPS),
      ...NPC_MODELS.map((spec) => loadSharedGltf(spec.url)),
    ]);
    if (animsResult.status !== 'fulfilled') {
      console.info('[npcs] shared mixamo animations missing', animsResult.reason);
      return;
    }
    const anims = animsResult.value;
    modelResults.forEach((res, idx) => {
      const spec = NPC_MODELS[idx];
      if (res.status === 'fulfilled') {
        this.templates.push(
          this.prepare(spec.id, spec.baseHeight, SkeletonUtils.clone(res.value.scene) as THREE.Group, anims)
        );
      } else {
        console.info(`[npcs] ${spec.url} missing`, res.reason);
      }
    });
  }

  private prepare(
    id: NpcModelId,
    baseHeight: number,
    scene: THREE.Group,
    anims: GLTF
  ): Template {
    // Normalize height cleanly, feet on the ground (y = 0), facing +Z
    const box = new THREE.Box3().setFromObject(scene);
    const s = baseHeight / Math.max(0.1, box.max.y - box.min.y);
    scene.scale.multiplyScalar(s);
    scene.position.y -= box.min.y * s;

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

      // Retarget onto a throwaway copy so the template retains its clean bind pose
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

    return { id, model, idle, walk };
  }

  /**
   * Creates an animated Munich NPC.
   * `variantIndex` cycles across all (face × Munich outfit) combinations so every face appears
   * in multiple distinct Munich outfits.
   */
  public create(variantIndex: number, rng: () => number): NpcAvatar | null {
    if (this.templates.length === 0) return null;
    const tIdx = variantIndex % this.templates.length;
    const t = this.templates[tIdx];
    const outfits = MUNICH_OUTFITS[t.id];
    const outfitIndex = Math.floor(variantIndex / this.templates.length) % outfits.length;
    const outfit: MunichOutfit = outfits[outfitIndex];

    const clone = SkeletonUtils.clone(t.model) as THREE.Group;
    applyMunichOutfit(clone, t.id, outfit);

    // Subtle natural height diversity (+/- 3%)
    const heightScale = 0.97 + rng() * 0.06;
    clone.scale.multiplyScalar(heightScale);

    const root = new THREE.Group();
    root.name = `MunichNpc_${t.id}_${outfit.id}`;
    root.add(clone);

    const mixer = new THREE.AnimationMixer(clone);
    const idle = t.idle ? mixer.clipAction(t.idle) : null;
    const walk = t.walk ? mixer.clipAction(t.walk) : null;
    idle?.play();
    walk?.play();
    if (walk) {
      walk.time = rng() * walk.getClip().duration;
      walk.setEffectiveWeight(0);
    }
    if (idle) {
      idle.time = rng() * idle.getClip().duration;
    }

    return { root, mixer, idle, walk, modelId: t.id, outfitId: outfit.id };
  }

  /** Blend between standing idle and walking and match stride cadence to ground speed */
  public static setGait(npc: NpcAvatar, speed: number): void {
    const w = Math.min(1, speed / 0.55);
    npc.walk?.setEffectiveWeight(w);
    npc.idle?.setEffectiveWeight(1 - w);
    if (npc.walk) npc.walk.timeScale = Math.max(0.55, speed / NPC_WALK_CLIP_SPEED);
  }
}
