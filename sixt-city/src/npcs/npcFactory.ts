import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadSharedGltf } from '../engine/gltfLoader';
import { shareSkeletons } from '../engine/shareSkeletons';
import {
  applyMunichOutfit,
  attachMunichAccessories,
  MUNICH_OUTFITS,
  MunichOutfit,
  REFERENCE_LINEUP,
  TRACHTEN_LINEUP,
} from './munichOutfits';
import { NPC_MODELS, NpcModelId } from './npcConfig';

const CLIPS = '/models/character/mixamo_anims.glb';
/** metres per second the Mixamo walk clip covers at timeScale 1 (same as OfficerFactory) */
export const NPC_WALK_CLIP_SPEED = 1.35;

/**
 * 4-tier distance LOD levels for efficient rendering:
 * - 0 (Close, < 28 m):  Full rigged SkinnedMesh + 3D Munich accessories + castShadow + 60 Hz animation
 * - 1 (Mid, 28–68 m):   Full rigged SkinnedMesh, accessories hidden, castShadow off, 20 Hz throttled animation
 * - 2 (Far, 68–160 m):  Ultra-lightweight ~90-triangle outfit-colored proxy (0 bones, 0 shadows, 0 skinning!)
 * - 3 (Culled, > 160 m): Hidden (0 draw calls, 0 triangles, 0 animation CPU)
 */
export type NpcLodLevel = 0 | 1 | 2 | 3;

export interface NpcAvatar {
  root: THREE.Group;
  detailGroup: THREE.Group;
  proxyGroup: THREE.Group;
  proxyLeftLeg: THREE.Mesh;
  proxyRightLeg: THREE.Mesh;
  detailMeshes: THREE.Mesh[];
  accessories: THREE.Object3D[];
  mixer: THREE.AnimationMixer;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  bones: Map<string, THREE.Bone>;
  modelId: NpcModelId;
  outfitId: string;
  lod: NpcLodLevel;
  animAccum: number;
  proxyPhase: number;
}

interface Template {
  id: NpcModelId;
  baseHeight: number;
  model: THREE.Object3D;
  idle: THREE.AnimationClip | null;
  walk: THREE.AnimationClip | null;
}

const baseName = (n: string) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');

// Shared ultra-low-poly geometries for LOD 2 distant pedestrian proxies (~92 tris total per NPC!)
const proxyGeo = {
  head: new THREE.SphereGeometry(0.11, 8, 6),
  hair: new THREE.SphereGeometry(0.118, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.6),
  torso: new THREE.CylinderGeometry(0.16, 0.145, 0.56, 8, 1),
  leg: new THREE.CylinderGeometry(0.068, 0.056, 0.82, 6, 1),
};
proxyGeo.leg.translate(0, -0.41, 0);

const proxyMatCache = new Map<string, THREE.MeshLambertMaterial>();
function proxyMat(rgb: [number, number, number]): THREE.MeshLambertMaterial {
  const k = `${rgb[0]},${rgb[1]},${rgb[2]}`;
  let m = proxyMatCache.get(k);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color: new THREE.Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255) });
    proxyMatCache.set(k, m);
  }
  return m;
}

function buildLodProxy(baseHeight: number, outfit: MunichOutfit): {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
} {
  const s = baseHeight / 1.76;
  const g = new THREE.Group();
  g.visible = false;

  const topColor = outfit.man2HoodieVest ? ([74, 80, 52] as [number, number, number]) : outfit.top;
  const torso = new THREE.Mesh(proxyGeo.torso, proxyMat(topColor));
  torso.position.set(0, 1.16 * s, 0);
  torso.scale.set(s, s, s * 0.72);

  const head = new THREE.Mesh(proxyGeo.head, proxyMat(outfit.proxySkin));
  head.position.set(0, 1.60 * s, 0);
  head.scale.setScalar(s);

  const hair = new THREE.Mesh(proxyGeo.hair, proxyMat(outfit.proxyHair));
  hair.position.set(0, 1.615 * s, -0.005);
  hair.scale.setScalar(s);

  const legMat = proxyMat(outfit.bottom);
  const leftLeg = new THREE.Mesh(proxyGeo.leg, legMat);
  leftLeg.position.set(0.095 * s, 0.86 * s, 0);
  leftLeg.scale.setScalar(s);

  const rightLeg = new THREE.Mesh(proxyGeo.leg, legMat);
  rightLeg.position.set(-0.095 * s, 0.86 * s, 0);
  rightLeg.scale.setScalar(s);

  g.add(torso, head, hair, leftLeg, rightLeg);
  return { group: g, leftLeg, rightLeg };
}

/**
 * Loads the 4 rigged Munich NPC base models once and hands out animated copies
 * dressed in the 7 Munich reference outfits with built-in 4-tier distance LOD.
 */
export class NpcFactory {
  private readonly templates = new Map<NpcModelId, Template>();
  private readonly templateList: Template[] = [];

  public get ready(): boolean {
    return this.templateList.length > 0;
  }

  public get templateCount(): number {
    return this.templateList.length;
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
    const results = modelResults.map((res, idx) => {
      const spec = NPC_MODELS[idx];
      if (res.status !== 'fulfilled') {
        console.info(`[npcs] ${spec.url} missing`, res.reason);
        return null;
      }
      return this.prepare(spec.id, spec.baseHeight, SkeletonUtils.clone(res.value.scene) as THREE.Group, anims);
    });
    for (const t of results) {
      if (t) {
        this.templates.set(t.id, t);
        this.templateList.push(t);
      }
    }
  }

  private prepare(
    id: NpcModelId,
    baseHeight: number,
    scene: THREE.Group,
    anims: GLTF
  ): Template {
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

    return { id, baseHeight, model, idle, walk };
  }

  /** Creates a specific (modelId, outfitIndex) NPC — used by both the game and the 7-character showcase */
  public createSpecific(modelId: NpcModelId, outfitIndex: number, rng: () => number): NpcAvatar | null {
    const t = this.templates.get(modelId);
    if (!t) return null;
    const outfits = MUNICH_OUTFITS[modelId];
    const outfit: MunichOutfit = outfits[outfitIndex % outfits.length];

    const clone = SkeletonUtils.clone(t.model) as THREE.Group;
    shareSkeletons(clone);
    applyMunichOutfit(clone, modelId, outfit);

    const bones = new Map<string, THREE.Bone>();
    const detailMeshes: THREE.Mesh[] = [];
    clone.traverse((o) => {
      if (o instanceof THREE.Bone) bones.set(baseName(o.name), o);
      else if (o instanceof THREE.Mesh) detailMeshes.push(o);
    });
    const accessories = attachMunichAccessories(clone, outfit, bones);

    // Subtle natural height diversity (+/- 2.5%)
    const heightScale = 0.975 + rng() * 0.05;
    clone.scale.multiplyScalar(heightScale);

    const proxy = buildLodProxy(t.baseHeight * heightScale, outfit);

    const root = new THREE.Group();
    root.name = `MunichNpc_${modelId}_${outfit.id}`;
    root.add(clone);
    root.add(proxy.group);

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

    return {
      root,
      detailGroup: clone,
      proxyGroup: proxy.group,
      proxyLeftLeg: proxy.leftLeg,
      proxyRightLeg: proxy.rightLeg,
      detailMeshes,
      accessories,
      mixer,
      idle,
      walk,
      bones,
      modelId,
      outfitId: outfit.id,
      lod: 0,
      animAccum: 0,
      proxyPhase: rng() * Math.PI * 2,
    };
  }

  /**
   * Cycles cleanly through the 7 signature Munich reference outfits (plus bonus man2 Trachtenhemd)
   * so all faces appear repeatedly in distinct Munich outfits across the city.
   */
  public create(variantIndex: number, rng: () => number): NpcAvatar | null {
    if (this.templateList.length === 0) return null;
    // 7 reference looks + 1 bonus man2 Trachtenhemd = 8-slot cycle
    const slot = variantIndex % (REFERENCE_LINEUP.length + 1);
    if (slot < REFERENCE_LINEUP.length) {
      const ref = REFERENCE_LINEUP[slot];
      const created = this.createSpecific(ref.modelId, ref.outfitIndex, rng);
      if (created) return created;
    } else {
      const created = this.createSpecific('man2', 1, rng);
      if (created) return created;
    }
    const fallback = this.templateList[variantIndex % this.templateList.length];
    return this.createSpecific(fallback.id, 0, rng);
  }

  /** Creates a Bavarian Trachten NPC (Lederhose, Dirndl, Trachtenhemd) for traffic car drivers */
  public createTrachten(variantIndex: number, rng: () => number): NpcAvatar | null {
    if (this.templateList.length === 0) return null;
    const entry = TRACHTEN_LINEUP[variantIndex % TRACHTEN_LINEUP.length];
    const created = this.createSpecific(entry.modelId, entry.outfitIndex, rng);
    if (created) return created;
    const fallback = this.templateList[variantIndex % this.templateList.length];
    return this.createSpecific(fallback.id, 0, rng);
  }

  /** Blend between standing idle and walking (supports negative speed for real backward footsteps) */
  public static setGait(npc: NpcAvatar, speed: number): void {
    const abs = Math.abs(speed);
    const w = Math.min(1, abs / 0.55);
    npc.walk?.setEffectiveWeight(w);
    npc.idle?.setEffectiveWeight(1 - w);
    if (npc.walk) {
      const rate = Math.max(0.55, abs / NPC_WALK_CLIP_SPEED);
      npc.walk.timeScale = speed < 0 ? -rate : rate;
    }
  }

  /**
   * Applies distance-based LOD cleanly so full detail, accessories, shadows, and 60 Hz
   * skeletal animation only run when the camera is close.
   */
  public static setLod(npc: NpcAvatar, level: NpcLodLevel): void {
    if (npc.lod === level) return;
    npc.lod = level;

    if (level === 3) {
      npc.root.visible = false;
      return;
    }
    npc.root.visible = true;

    const showDetail = level <= 1;
    npc.detailGroup.visible = showDetail;
    npc.proxyGroup.visible = level === 2;

    if (showDetail) {
      const close = level === 0;
      for (const acc of npc.accessories) acc.visible = close;
      for (const m of npc.detailMeshes) m.castShadow = close;
    }
  }

  /** Cheap zero-bone walking leg swing for LOD 2 distant proxies */
  public static updateProxyWalk(npc: NpcAvatar, speed: number, dt: number): void {
    if (speed > 0.1) {
      npc.proxyPhase += dt * speed * 5.2;
      const swing = Math.sin(npc.proxyPhase) * 0.42;
      npc.proxyLeftLeg.rotation.x = swing;
      npc.proxyRightLeg.rotation.x = -swing;
      npc.proxyGroup.position.y = Math.abs(Math.cos(npc.proxyPhase)) * 0.035;
    } else {
      npc.proxyLeftLeg.rotation.x = 0;
      npc.proxyRightLeg.rotation.x = 0;
      npc.proxyGroup.position.y = 0;
    }
  }
}
