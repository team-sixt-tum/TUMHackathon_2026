import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadSharedGltf, prefetchSharedGltf } from '../engine/gltfLoader';
import { attachSixtSocks, buildProceduralSock } from './SixtSocks';
import { seatedOccupants } from './SeatedOccupants';
import { CharacterWardrobe } from './Wardrobe';
import { wardrobeStore } from '../wardrobe/wardrobeStore';
import { InputManager } from '../engine/InputManager';
import {
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_PROP,
  COLLISION_GROUP_VEHICLE,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
  PhysicsWorld,
} from '../engine/PhysicsWorld';

/**
 * Playable third-person character controller backed by Rapier's KinematicCharacterController
 * with capsule collision, curb autostepping, gravity, jumping, sprinting, and procedural
 * animated resort-style character visuals.
 */
export class CharacterController {
  public readonly root = new THREE.Group();
  /** Settles once the GLB character has loaded (or fallen back to the procedural one) */
  public readonly modelReady: Promise<void>;

  private readonly physics: PhysicsWorld;
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;

  // Articulated procedural limbs (used as immediate fallback while GLB loads)
  private readonly proceduralGroup = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();

  // Rigged GLB character (Gavin Reed) + Mixamo animation mixer
  private modelGroup: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private animActions: Partial<Record<'idle' | 'walk' | 'run' | 'jump', THREE.AnimationAction>> = {};
  private currentAnimState: 'idle' | 'walk' | 'run' | 'jump' = 'idle';
  private disposed = false;

  // Merch from the store: one fitting for the walking model, one for the rest-pose copy the car seats are cloned from
  private wardrobe: CharacterWardrobe | null = null;
  private seatWardrobe: CharacterWardrobe | null = null;
  private seatTemplate: THREE.Object3D | null = null;
  private seatPublishTimer: number | null = null;
  private unsubscribeWardrobe: (() => void) | null = null;

  // 3D in-game phone call pose (hand + smartphone raised to the right ear when on foot)
  private phoneCallActive = false;
  private phoneBlend = 0;
  private phoneVoiceLevel = 0;
  private phonePlayerTalking = false;
  private phoneAnimTime = 0;
  private phoneBones = new Map<string, THREE.Object3D>();
  private phoneMesh: THREE.Group | null = null;
  private phoneScreenMat: THREE.MeshBasicMaterial | null = null;
  private procPhoneMesh: THREE.Group | null = null;
  private phoneHandLocalBasis: { f: THREE.Vector3; a: THREE.Vector3; n: THREE.Vector3 } | null = null;

  // Foot grounding: the skinned model node, sole sample points (in the local space of the
  // foot / toe bone that drives them) and the smoothed ground height the feet stand on.
  private modelNode: THREE.Object3D | null = null;
  private soleSamples: { bone: THREE.Bone; local: THREE.Vector3 }[] = [];
  private visualFeetY = 0;
  private plantWeight = 0;
  private airTime = 0;
  private jumping = false;
  private readonly groundRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly groundProbeGroups = makeCollisionGroups(
    COLLISION_GROUP_PLAYER,
    COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE
  );
  private readonly tmpSole = new THREE.Vector3();

  private active = true;
  private scripted = false;
  private verticalVelocity = 0;
  private grounded = false;
  private facingYaw = 0;
  /** aiming (sticker laser): face this yaw instead of the walking direction, null = off */
  public aimYaw: number | null = null;
  /** fitting room: gravity still applies, but walking and jumping do not answer */
  public inputLocked = false;
  private animPhase = 0;
  private horizontalSpeed = 0;
  private isSprinting = false;
  private desiredVelX = 0;
  private desiredVelZ = 0;

  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();

  private readonly moveFilterGroups = makeCollisionGroups(
    COLLISION_GROUP_PLAYER,
    COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PROP
  );

  // Capsule half-height = 0.52, radius = 0.32 -> total height = 1.68m, feet at center.y - 0.84
  private readonly feetOffset = 0.84;
  /** Gap Rapier's character controller keeps between the capsule and whatever it stands on */
  private static readonly CONTROLLER_SKIN = 0.05;
  /** Soles rest this far above the walkable surface (the flat road layers are drawn up to 1.2 cm above it) */
  private static readonly SOLE_CLEARANCE = 0.015;

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.physics = physics;
    this.root.name = 'PlayerCharacter';

    this.buildProceduralCharacterMesh();
    this.root.add(this.proceduralGroup);
    scene.add(this.root);
    this.modelReady = this.loadGavinCharacter();

    const sp = { x: 0, y: 1.05, z: 0 };
    const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(sp.x, sp.y, sp.z);
    this.body = physics.world.createRigidBody(rbDesc);
    // the character never pushes cars (solver groups): the physics step may be skipped while it walks
    physics.ignoreForRest(this.body);

    const colDesc = RAPIER.ColliderDesc.capsule(0.52, 0.32)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP_PLAYER,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_VEHICLE | COLLISION_GROUP_PROP
        )
      )
      // Exclude vehicles from contact solver forces so the kinematic character body
      // can never push, tip, or launch cars even on overlap/exit while still colliding with them.
      .setSolverGroups(
        makeCollisionGroups(
          COLLISION_GROUP_PLAYER,
          COLLISION_GROUP_WORLD | COLLISION_GROUP_PROP
        )
      );
    this.collider = physics.world.createCollider(colDesc, this.body);

    this.controller = physics.world.createCharacterController(CharacterController.CONTROLLER_SKIN);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setSlideEnabled(true);
    this.controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((35 * Math.PI) / 180);
    this.controller.enableAutostep(0.32, 0.24, false);
    this.controller.enableSnapToGround(0.28);
    // Do not let Rapier apply character impulses to all dynamic bodies (which includes cars).
    // Lightweight dynamic props (traffic cones) are nudged selectively below.
    this.controller.setApplyImpulsesToDynamicBodies(false);
    this.controller.setCharacterMass(75);

    this.prevPos.set(sp.x, sp.y, sp.z);
    this.currPos.set(sp.x, sp.y, sp.z);
    this.interpPos.set(sp.x, sp.y, sp.z);
    this.syncVisualImmediate();
  }

  private buildProceduralCharacterMesh(): void {
    // Stylish Miami resort outfit: warm cream linen shirt, charcoal shorts, SIXT orange sneakers, aviator shades
    const skinMat = new THREE.MeshStandardMaterial({ color: '#d89b72', roughness: 0.72 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#261d18', roughness: 0.85 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: '#f4ece1', roughness: 0.78 });
    const accentTrimMat = new THREE.MeshStandardMaterial({ color: '#ff5f00', roughness: 0.45 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#252a34', roughness: 0.82 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 });
    const shadesMat = new THREE.MeshStandardMaterial({ color: '#11141a', roughness: 0.12, metalness: 0.8 });

    // Torso group sits at hip height (y = 0.92 above feet)
    this.torsoGroup.position.set(0, 0.92, 0);
    this.proceduralGroup.add(this.torsoGroup);

    // Torso / linen shirt
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.26), shirtMat);
    torso.position.y = 0.28;
    torso.castShadow = true;
    this.torsoGroup.add(torso);

    // Subtle SIXT orange collar/chest pocket accent
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.09, 0.02), accentTrimMat);
    pocket.position.set(0.11, 0.36, 0.135);
    this.torsoGroup.add(pocket);

    // Pelvis / belt
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.25), pantsMat);
    belt.position.y = -0.02;
    this.torsoGroup.add(belt);

    // Neck & Head
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.12, 8), skinMat);
    neck.position.y = 0.61;
    this.torsoGroup.add(neck);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 0.24), skinMat);
    head.position.y = 0.78;
    head.castShadow = true;
    this.torsoGroup.add(head);

    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.11, 0.26), hairMat);
    hair.position.set(0, 0.89, -0.01);
    hair.castShadow = true;
    this.torsoGroup.add(hair);

    // Sunglasses facing +Z
    const shades = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.065, 0.04), shadesMat);
    shades.position.set(0, 0.80, 0.12);
    this.torsoGroup.add(shades);

    // Left & Right Arms
    const buildArm = (pivot: THREE.Group, x: number) => {
      pivot.position.set(x, 0.50, 0);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.15), shirtMat);
      sleeve.position.y = -0.09;
      sleeve.castShadow = true;
      pivot.add(sleeve);

      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.11), skinMat);
      forearm.position.y = -0.36;
      forearm.castShadow = true;
      pivot.add(forearm);
      this.torsoGroup.add(pivot);
    };
    buildArm(this.leftArmPivot, -0.31);
    buildArm(this.rightArmPivot, 0.31);

    // Fallback smartphone attached to the procedural right arm (shown during calls while GLB loads)
    const procPhone = this.createSmartphoneMesh(false);
    procPhone.position.set(0.03, -0.52, 0.04);
    procPhone.rotation.set(0, Math.PI * 0.5, 0.15);
    procPhone.visible = false;
    this.rightArmPivot.add(procPhone);
    this.procPhoneMesh = procPhone;

    // Left & Right Legs
    const buildLeg = (pivot: THREE.Group, x: number) => {
      pivot.position.set(x, 0.88, 0);
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.42, 0.18), pantsMat);
      thigh.position.y = -0.21;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.38, 0.14), skinMat);
      shin.position.y = -0.58;
      shin.castShadow = true;
      pivot.add(shin);

      const sock = buildProceduralSock();
      sock.position.y = -0.65;
      pivot.add(sock);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.26), shoeMat);
      shoe.position.set(0, -0.82, 0.04);
      shoe.castShadow = true;
      pivot.add(shoe);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.035, 0.27), accentTrimMat);
      sole.position.set(0, -0.86, 0.04);
      pivot.add(sole);

      this.proceduralGroup.add(pivot);
    };
    buildLeg(this.leftLegPivot, -0.12);
    buildLeg(this.rightLegPivot, 0.12);
  }

  /** Kick off network downloads for the player character & animation clips at startup */
  public static prefetchAssets(): void {
    prefetchSharedGltf('/models/character/gavin_reed.glb');
    prefetchSharedGltf('/models/character/mixamo_anims.glb');
  }

  private async loadGavinCharacter(): Promise<void> {
    try {
      const [gavinGltf, animGltf] = await Promise.all([
        loadSharedGltf('/models/character/gavin_reed.glb'),
        loadSharedGltf('/models/character/mixamo_anims.glb'),
      ]);

      if (this.disposed) return;

      const model = SkeletonUtils.clone(gavinGltf.scene) as THREE.Group;
      let gavinSkinned: THREE.SkinnedMesh | null = null;
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj instanceof THREE.SkinnedMesh) {
            obj.frustumCulled = false;
            if (!gavinSkinned) gavinSkinned = obj;
          }
        }
      });

      let animSkinned: THREE.SkinnedMesh | null = null;
      animGltf.scene.traverse((obj) => {
        if (!animSkinned && obj instanceof THREE.SkinnedMesh) {
          animSkinned = obj;
        }
      });

      // Retarget Mixamo Idle / Walk / Run / Jump clips from mixamo_anims.glb onto a cloned dummy
      // so SkeletonUtils.retargetClip never mutates Gavin's live bone scales/transforms.
      // IMPORTANT: Pass animGltf.scene (with .skeleton attached) as source so AnimationMixer
      // inside retargetClip actually finds and animates all descendant bones!
      const mixer = new THREE.AnimationMixer(model);
      const actions: Partial<Record<'idle' | 'walk' | 'run' | 'jump', THREE.AnimationAction>> = {};

      const normalizeTrackNames = (clip: THREE.AnimationClip): THREE.AnimationClip => {
        for (const track of clip.tracks) {
          track.name = track.name.replace(/^\.bones\[([^\]]+)\]\./, '$1.');
        }
        return clip;
      };

      if (gavinSkinned && animSkinned) {
        const retargetDummy = SkeletonUtils.clone(model);
        let dummySkinned: THREE.SkinnedMesh | null = null;
        retargetDummy.traverse((obj) => {
          if (!dummySkinned && obj instanceof THREE.SkinnedMesh) {
            dummySkinned = obj;
          }
        });

        const targetMesh = dummySkinned ?? (gavinSkinned as THREE.SkinnedMesh);
        const sourceMesh = animSkinned as THREE.SkinnedMesh;
        const sourceRoot = animGltf.scene as THREE.Group & { skeleton?: THREE.Skeleton };
        sourceRoot.skeleton = sourceMesh.skeleton;
        sourceRoot.updateMatrixWorld(true);
        targetMesh.updateMatrixWorld(true);

        // Match both target and source Mixamo bones by stripping numeric suffixes (_01, _64, etc.)
        const srcByBase = new Map<string, string>();
        for (const bone of sourceMesh.skeleton.bones) {
          srcByBase.set(bone.name.replace(/_\d+$/, ''), bone.name);
        }
        const names: Record<string, string> = {};
        for (const bone of targetMesh.skeleton.bones) {
          const match = srcByBase.get(bone.name.replace(/_\d+$/, ''));
          if (match) {
            names[bone.name] = match;
          }
        }

        const baseRetargetOpts = {
          hip: '__none__',
          names,
          preserveBoneMatrix: true,
          preserveBonePositions: true,
        };

        const srcIdle = animGltf.animations.find((c) => c.name === 'Idel' || c.name === 'Idle');
        const srcWalk = animGltf.animations.find((c) => c.name === 'Walk');
        const srcRun = animGltf.animations.find((c) => c.name === 'Running' || c.name === 'Run');
        const srcJump = animGltf.animations.find((c) => c.name === 'Jump');
        const nativeIdle = gavinGltf.animations[0];

        if (srcIdle) {
          actions.idle = mixer.clipAction(
            normalizeTrackNames(
              SkeletonUtils.retargetClip(
                targetMesh,
                sourceRoot as unknown as THREE.SkinnedMesh,
                srcIdle,
                baseRetargetOpts
              )
            )
          );
        } else if (nativeIdle) {
          actions.idle = mixer.clipAction(nativeIdle);
        }

        if (srcWalk) {
          actions.walk = mixer.clipAction(
            normalizeTrackNames(
              SkeletonUtils.retargetClip(
                targetMesh,
                sourceRoot as unknown as THREE.SkinnedMesh,
                srcWalk,
                baseRetargetOpts
              )
            )
          );
        }

        if (srcRun) {
          actions.run = mixer.clipAction(
            normalizeTrackNames(
              SkeletonUtils.retargetClip(
                targetMesh,
                sourceRoot as unknown as THREE.SkinnedMesh,
                srcRun,
                baseRetargetOpts
              )
            )
          );
        }

        if (srcJump) {
          // Trim Jump to the crisp takeoff -> midair knee-tuck -> landing window (0.68s..1.50s)
          const jumpClip = normalizeTrackNames(
            SkeletonUtils.retargetClip(
              targetMesh,
              sourceRoot as unknown as THREE.SkinnedMesh,
              srcJump,
              { ...baseRetargetOpts, trim: [0.68, 1.5] }
            )
          );
          const jumpAction = mixer.clipAction(jumpClip);
          jumpAction.setLoop(THREE.LoopOnce, 1);
          jumpAction.clampWhenFinished = true;
          actions.jump = jumpAction;
        }
      }

      // Normalize Gavin's scale to 1.76m tall (raw GLB height is 1.613m with feet at y = 0, facing +Z)
      const scale = 1.76 / 1.613;
      model.scale.setScalar(scale);
      model.position.set(0, 0, 0);
      model.updateMatrixWorld(true);

      const wrapper = new THREE.Group();
      wrapper.name = 'GavinReedCharacter';
      wrapper.add(model);

      // Still in the rest pose here (no action has played yet): remember where the soles are
      this.soleSamples = this.collectSoleSamples(model);
      this.modelNode = model;
      // SIXT merch socks under cropped jeans (added before the driver copy so he keeps them on)
      attachSixtSocks(model);
      this.setupPhoneCallRig(model);

      // The same person sits behind the wheel while driving: the cars get copies of a rest-pose
      // twin that is dressed exactly like the walking model
      this.seatTemplate = SkeletonUtils.clone(wrapper);
      this.seatWardrobe = new CharacterWardrobe(this.seatTemplate);
      this.wardrobe = new CharacterWardrobe(wrapper);
      const outfit = wardrobeStore.getOutfit();
      this.wardrobe.apply(outfit);
      this.seatWardrobe.apply(outfit);
      seatedOccupants.setDriverTemplate(SkeletonUtils.clone(this.seatTemplate));
      this.unsubscribeWardrobe = wardrobeStore.subscribe(() => this.onOutfitChanged());

      this.modelGroup = wrapper;
      this.mixer = mixer;
      this.animActions = actions;
      this.currentAnimState = 'idle';

      const initialAction = actions.idle ?? actions.walk ?? actions.run;
      if (initialAction) {
        initialAction.play();
      }

      this.proceduralGroup.visible = false;
      this.root.add(wrapper);
    } catch (err) {
      console.warn('[CharacterController] Failed to load Gavin Reed GLB, keeping procedural fallback:', err);
    }
  }

  private onOutfitChanged(): void {
    const outfit = wardrobeStore.getOutfit();
    this.wardrobe?.apply(outfit);
    this.seatWardrobe?.apply(outfit);
    // re-seating the drivers clones a whole character: wait until the player stops trying things on
    if (this.seatPublishTimer !== null) window.clearTimeout(this.seatPublishTimer);
    this.seatPublishTimer = window.setTimeout(() => {
      this.seatPublishTimer = null;
      if (!this.disposed && this.seatTemplate) seatedOccupants.setDriverTemplate(SkeletonUtils.clone(this.seatTemplate));
    }, 600);
  }

  /** Fitting room: step to a spot and face `yaw`, keeping the current height */
  public standAt(x: number, z: number, yaw: number): void {
    this.facingYaw = yaw;
    this.setActive(true, new THREE.Vector3(x, this.currPos.y, z));
  }

  /**
   * Picks points on the underside of the shoes (rest pose) and stores each one in the local space
   * of the bone that moves it. Transforming them by the animated bones later gives the exact height
   * of the lowest sole point in any pose, without skinning the whole mesh on the CPU.
   */
  private collectSoleSamples(model: THREE.Object3D): { bone: THREE.Bone; local: THREE.Vector3 }[] {
    model.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const skinIndex = new THREE.Vector4();
    const skinWeight = new THREE.Vector4();
    const candidates: { bone: THREE.Bone; world: THREE.Vector3 }[] = [];
    let minY = Infinity;

    model.traverse((obj) => {
      if (!(obj instanceof THREE.SkinnedMesh)) return;
      const pos = obj.geometry.getAttribute('position');
      const idx = obj.geometry.getAttribute('skinIndex');
      const wgt = obj.geometry.getAttribute('skinWeight');
      if (!pos || !idx || !wgt) return;
      obj.skeleton.update();
      for (let i = 0; i < pos.count; i++) {
        obj.getVertexPosition(i, v).applyMatrix4(obj.matrixWorld);
        if (v.y > 0.09) continue; // only the bottom of the shoes matters
        skinIndex.fromBufferAttribute(idx, i);
        skinWeight.fromBufferAttribute(wgt, i);
        let best = 0;
        for (let k = 1; k < 4; k++) {
          if (skinWeight.getComponent(k) > skinWeight.getComponent(best)) best = k;
        }
        const bone = obj.skeleton.bones[skinIndex.getComponent(best)];
        if (!bone) continue;
        minY = Math.min(minY, v.y);
        candidates.push({ bone, world: v.clone() });
      }
    });
    if (!candidates.length) return [];

    // Two height bands above the lowest point: the flat sole (0 - 1.5 cm) and the rounded edge above
    // it (1.5 - 4.5 cm: back of the heel, toe tip), which touches down first when the foot is tilted.
    // Per bone and band keep the outline (extremes in 8 horizontal directions).
    const groups = new Map<string, { bone: THREE.Bone; points: THREE.Vector3[] }>();
    for (const c of candidates) {
      const h = c.world.y - minY;
      if (h > 0.045) continue;
      const key = `${c.bone.uuid}:${h <= 0.015 ? 0 : 1}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { bone: c.bone, points: [] }));
      group.points.push(c.world);
    }
    const samples: { bone: THREE.Bone; local: THREE.Vector3 }[] = [];
    for (const { bone, points } of groups.values()) {
      const picked = new Set<THREE.Vector3>();
      for (let d = 0; d < 8; d++) {
        const ax = Math.cos((d * Math.PI) / 4);
        const az = Math.sin((d * Math.PI) / 4);
        let bestPoint = points[0];
        let bestDot = -Infinity;
        for (const pt of points) {
          const dot = pt.x * ax + pt.z * az;
          if (dot > bestDot) {
            bestDot = dot;
            bestPoint = pt;
          }
        }
        picked.add(bestPoint);
      }
      for (const pt of picked) samples.push({ bone, local: bone.worldToLocal(pt.clone()) });
    }
    return samples;
  }

  /** Height of the surface under the feet (highest hit of a small ray fan), or null if none is close */
  private probeGroundY(x: number, y: number, z: number): number | null {
    const reach = this.feetOffset + 0.3;
    const spread = 0.16;
    let best: number | null = null;
    for (let i = 0; i < 5; i++) {
      this.groundRay.origin.x = x + (i === 1 ? spread : i === 2 ? -spread : 0);
      this.groundRay.origin.y = y;
      this.groundRay.origin.z = z + (i === 3 ? spread : i === 4 ? -spread : 0);
      const hit = this.physics.world.castRay(
        this.groundRay,
        reach,
        true,
        undefined,
        this.groundProbeGroups,
        this.collider
      );
      if (!hit) continue;
      const hitY = y - hit.timeOfImpact;
      if (best === null || hitY > best) best = hitY;
    }
    return best;
  }

  public setActive(active: boolean, teleportPos?: THREE.Vector3): void {
    this.active = active;
    if (!active) this.scripted = false;
    this.root.visible = active;
    this.collider.setEnabled(active && !this.scripted);

    if (active && teleportPos) {
      this.verticalVelocity = 0;
      this.body.setNextKinematicTranslation({
        x: teleportPos.x,
        y: teleportPos.y,
        z: teleportPos.z,
      });
      this.body.setTranslation({ x: teleportPos.x, y: teleportPos.y, z: teleportPos.z }, true);
      this.prevPos.copy(teleportPos);
      this.currPos.copy(teleportPos);
      this.interpPos.copy(teleportPos);
      this.syncVisualImmediate();
    } else if (!active) {
      this.horizontalSpeed = 0;
      this.isSprinting = false;
      this.desiredVelX = 0;
      this.desiredVelZ = 0;
    }
  }

  /** Put the character at a map's spawn point (feet on the ground at y = 0) */
  public placeAt(x: number, z: number, yaw: number): void {
    this.facingYaw = yaw;
    this.setActive(true, new THREE.Vector3(x, this.feetOffset + 0.21, z));
  }

  /** Loaded GLB character (null while it is still downloading) */
  public getModelGroup(): THREE.Group | null {
    return this.modelGroup;
  }

  public isActive(): boolean {
    return this.active;
  }

  public capturePreStep(): void {
    this.prevPos.copy(this.currPos);
  }

  /** Takes direct scripted control of Gavin's visual root (e.g. during GTA carjacking) */
  public beginScriptedPose(): void {
    this.scripted = true;
    this.active = true;
    this.root.visible = true;
    this.collider.setEnabled(false);
    this.horizontalSpeed = 0;
    this.isSprinting = false;
    this.desiredVelX = 0;
    this.desiredVelZ = 0;
  }

  /** Drives Gavin's world position, yaw, animation clip, and optional Mixamo bone overlay during scripted actions */
  public updateScriptedPose(
    feetWorldPos: THREE.Vector3,
    yaw: number,
    animState: 'idle' | 'walk' | 'run',
    speed: number,
    dt: number,
    boneOverlay?: (root: THREE.Group, bones: Map<string, THREE.Object3D>) => void
  ): void {
    if (!this.scripted) return;
    this.facingYaw = yaw;
    this.visualFeetY = feetWorldPos.y;
    const centerY = feetWorldPos.y + this.feetOffset;
    this.prevPos.set(feetWorldPos.x, centerY, feetWorldPos.z);
    this.currPos.set(feetWorldPos.x, centerY, feetWorldPos.z);
    this.interpPos.set(feetWorldPos.x, centerY, feetWorldPos.z);
    this.root.position.copy(feetWorldPos);
    this.root.rotation.y = yaw;
    if (this.modelNode) this.modelNode.position.y = 0;

    if (this.mixer && this.modelGroup) {
      if (animState !== this.currentAnimState) {
        const prevAction = this.animActions[this.currentAnimState];
        const nextAction = this.animActions[animState];
        if (nextAction) {
          nextAction.reset().setEffectiveWeight(1).play();
          if (prevAction && prevAction !== nextAction) {
            prevAction.crossFadeTo(nextAction, 0.12, true);
          }
        }
        this.currentAnimState = animState;
      }
      const activeAction = this.animActions[this.currentAnimState];
      if (activeAction) {
        if (this.currentAnimState === 'walk') {
          activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 2.4, 0.75, 1.8));
        } else if (this.currentAnimState === 'run') {
          activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 5.2, 0.9, 1.6));
        } else {
          activeAction.setEffectiveTimeScale(1);
        }
      }
      this.mixer.update(dt);
      boneOverlay?.(this.root, this.phoneBones);
      return;
    }

    // Procedural fallback animation while GLB is still loading
    if (speed > 0.2) {
      this.animPhase += dt * 9.0;
      const swing = Math.sin(this.animPhase) * 0.45;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.8;
      this.rightArmPivot.rotation.x = swing * 0.8;
    } else {
      this.leftLegPivot.rotation.x = 0;
      this.rightLegPivot.rotation.x = 0;
      this.leftArmPivot.rotation.x = 0;
      this.rightArmPivot.rotation.x = 0;
    }
  }

  public endScriptedPose(): void {
    this.scripted = false;
  }

  public stepPhysics(dt: number, input: InputManager, cameraYaw: number): void {
    if (!this.active || this.scripted) return;

    // Camera-relative horizontal movement vector (keyboard + optional mobile analog joystick)
    const analog = input.getAnalogMove();
    const keyForward =
      (input.isAnyDown(['KeyW', 'ArrowUp']) ? 1 : 0) -
      (input.isAnyDown(['KeyS', 'ArrowDown']) ? 1 : 0);
    const keyRight =
      (input.isAnyDown(['KeyD', 'ArrowRight']) ? 1 : 0) -
      (input.isAnyDown(['KeyA', 'ArrowLeft']) ? 1 : 0);

    const forwardInput = this.inputLocked ? 0 : keyForward !== 0 ? keyForward : analog.y;
    const rightInput = this.inputLocked ? 0 : keyRight !== 0 ? keyRight : analog.x;
    const analogMag = Math.min(1, Math.hypot(analog.x, analog.y));

    const hasMove = Math.abs(forwardInput) > 0.05 || Math.abs(rightInput) > 0.05;
    const moveScale = keyForward !== 0 || keyRight !== 0 ? 1 : analogMag;
    this.isSprinting = hasMove && (input.isDown('ShiftLeft') || input.isDown('ShiftRight'));
    const targetSpeed = hasMove ? (this.isSprinting ? 8.4 : 4.7 * moveScale) : 0;

    // Camera looks in (-sin(yaw), -cos(yaw)); right is (cos(yaw), -sin(yaw))
    const camFwdX = -Math.sin(cameraYaw);
    const camFwdZ = -Math.cos(cameraYaw);
    const camRightX = Math.cos(cameraYaw);
    const camRightZ = -Math.sin(cameraYaw);

    let dirX = camFwdX * forwardInput + camRightX * rightInput;
    let dirZ = camFwdZ * forwardInput + camRightZ * rightInput;
    const len = Math.hypot(dirX, dirZ);
    if (len > 0.001) {
      dirX /= len;
      dirZ /= len;
      // Smoothly rotate character toward movement direction
      const targetYaw = Math.atan2(dirX, dirZ);
      let deltaYaw = targetYaw - this.facingYaw;
      while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
      while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      this.facingYaw += deltaYaw * Math.min(1, 12 * dt);
    }
    if (this.aimYaw !== null) {
      // aiming: the body turns to where the camera looks, walking becomes strafing
      let d = this.aimYaw - this.facingYaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.facingYaw += d * Math.min(1, 14 * dt);
    }

    // Jump & gravity
    if (!this.inputLocked && this.grounded && input.consumePress('Space')) {
      this.verticalVelocity = 6.4;
      this.grounded = false;
      this.jumping = true;
    }
    this.verticalVelocity = Math.max(-24, this.verticalVelocity - 18.5 * dt);

    const desiredDx = dirX * targetSpeed * dt;
    const desiredDy = this.verticalVelocity * dt;
    const desiredDz = dirZ * targetSpeed * dt;
    this.desiredVelX = dirX * targetSpeed;
    this.desiredVelZ = dirZ * targetSpeed;

    this.controller.computeColliderMovement(
      this.collider,
      { x: desiredDx, y: desiredDy, z: desiredDz },
      undefined,
      this.moveFilterGroups
    );

    // Allow the character to nudge lightweight props (e.g. traffic cones), never vehicles.
    const numCollisions = this.controller.numComputedCollisions();
    for (let i = 0; i < numCollisions; i++) {
      const col = this.controller.computedCollision(i);
      const hitCollider = col?.collider;
      if (!col || !hitCollider) continue;
      const membership = (hitCollider.collisionGroups() >>> 16) & 0xffff;
      if ((membership & COLLISION_GROUP_PROP) === 0 || (membership & COLLISION_GROUP_VEHICLE) !== 0) {
        continue;
      }
      const hitBody = hitCollider.parent();
      if (!hitBody || !hitBody.isDynamic()) continue;

      const rem = col.translationDeltaRemaining;
      const n = col.normal1;
      const pushSpeed = -(rem.x * n.x + rem.y * n.y + rem.z * n.z) / Math.max(dt, 0.001);
      if (pushSpeed > 0.05) {
        const mass = hitBody.mass();
        const impulseMag = Math.min(18, mass * pushSpeed * 0.65);
        hitBody.applyImpulseAtPoint(
          { x: -n.x * impulseMag, y: -n.y * impulseMag, z: -n.z * impulseMag },
          col.witness1,
          true
        );
      }
    }

    const moved = this.controller.computedMovement();
    const cur = this.body.translation();
    const nextX = cur.x + moved.x;
    const nextY = cur.y + moved.y;
    const nextZ = cur.z + moved.z;

    this.body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.verticalVelocity < 0) {
      this.verticalVelocity = -0.6;
    }
    // The controller reports single ungrounded steps while hovering over flat ground; only a real
    // jump or a fall that lasts counts as airborne for the visuals.
    if (this.grounded) {
      this.airTime = 0;
      if (this.verticalVelocity <= 0) this.jumping = false;
    } else {
      this.airTime += dt;
    }

    this.horizontalSpeed = Math.hypot(moved.x, moved.z) / Math.max(dt, 0.001);
  }

  public capturePostStep(): void {
    if (!this.active) return;
    const t = this.body.translation();
    this.currPos.set(t.x, t.y, t.z);
  }

  public updateVisuals(alpha: number, dt: number): void {
    if (!this.active || this.scripted) return;

    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);

    // The capsule hovers a few (varying) centimetres above the ground, so the visual feet are put
    // on the surface found by a ray probe instead of at the capsule bottom.
    const airborne = this.jumping || this.airTime > 0.12;
    const capsuleFeetY = this.interpPos.y - this.feetOffset;
    const groundY = airborne ? null : this.probeGroundY(this.interpPos.x, this.interpPos.y, this.interpPos.z);
    const maxDrop = CharacterController.CONTROLLER_SKIN + 0.07;
    if (groundY !== null && groundY <= capsuleFeetY + 0.02 && groundY >= capsuleFeetY - maxDrop) {
      this.visualFeetY += (groundY - this.visualFeetY) * (1 - Math.exp(-28 * dt));
    } else {
      // in the air (or no surface in reach): ease back onto the capsule
      this.visualFeetY = capsuleFeetY - (capsuleFeetY - this.visualFeetY) * Math.exp(-12 * dt);
    }
    this.visualFeetY = THREE.MathUtils.clamp(this.visualFeetY, capsuleFeetY - maxDrop, capsuleFeetY + 0.02);
    this.plantWeight = THREE.MathUtils.clamp(this.plantWeight + (airborne ? -dt : dt) / 0.12, 0, 1);

    this.root.position.set(this.interpPos.x, this.visualFeetY, this.interpPos.z);
    this.root.rotation.y = this.facingYaw;

    if (this.mixer && this.modelGroup) {
      const nextState: 'idle' | 'walk' | 'run' | 'jump' = airborne
        ? 'jump'
        : this.horizontalSpeed > 0.35
          ? this.isSprinting
            ? 'run'
            : 'walk'
          : 'idle';

      if (nextState !== this.currentAnimState) {
        const prevAction = this.animActions[this.currentAnimState];
        const nextAction = this.animActions[nextState];
        if (nextAction) {
          const fadeDuration = nextState === 'jump' ? 0.08 : this.currentAnimState === 'jump' ? 0.14 : 0.18;
          nextAction.reset().setEffectiveWeight(1).play();
          if (prevAction && prevAction !== nextAction) {
            prevAction.crossFadeTo(nextAction, fadeDuration, true);
          }
        }
        this.currentAnimState = nextState;
      }

      const activeAction = this.animActions[this.currentAnimState];
      if (activeAction) {
        if (this.currentAnimState === 'walk') {
          activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(this.horizontalSpeed / 3.2, 0.85, 1.75));
        } else if (this.currentAnimState === 'run') {
          activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(this.horizontalSpeed / 6.2, 0.95, 1.65));
        } else if (this.currentAnimState === 'jump') {
          activeAction.setEffectiveTimeScale(1.15);
        } else {
          activeAction.setEffectiveTimeScale(1);
        }
      }

      this.mixer.update(dt);
      this.applyPhoneCallPose(dt);
      this.plantSoles();
      return;
    }

    // Procedural walk / sprint / jump / idle limb animation (fallback while loading)
    if (!this.grounded) {
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0.35, 10 * dt);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, -0.35, 10 * dt);
      this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, -0.6, 10 * dt);
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, -0.6, 10 * dt);
    } else if (this.horizontalSpeed > 0.35) {
      const freq = this.isSprinting ? 12.5 : 8.5;
      const amp = this.isSprinting ? 0.78 : 0.48;
      this.animPhase += dt * freq;
      const swing = Math.sin(this.animPhase) * amp;
      const bob = Math.abs(Math.cos(this.animPhase)) * (this.isSprinting ? 0.07 : 0.035);

      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.85;
      this.rightArmPivot.rotation.x = swing * 0.85;
      this.torsoGroup.position.y = 0.92 + bob;
      this.torsoGroup.rotation.x = this.isSprinting ? 0.14 : 0.05;
    } else {
      // Gentle idle breathing
      this.animPhase += dt * 2.2;
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0, 10 * dt);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, 0, 10 * dt);
      this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, 0, 10 * dt);
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, 0, 10 * dt);
      this.torsoGroup.position.y = 0.92 + Math.sin(this.animPhase) * 0.012;
      this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, 0, 8 * dt);
    }

    if (this.phoneCallActive) {
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, -2.15, 8 * dt);
      this.rightArmPivot.rotation.z = THREE.MathUtils.lerp(this.rightArmPivot.rotation.z, 0.35, 8 * dt);
      if (this.procPhoneMesh) this.procPhoneMesh.visible = true;
    } else {
      this.rightArmPivot.rotation.z = THREE.MathUtils.lerp(this.rightArmPivot.rotation.z, 0, 8 * dt);
      if (this.procPhoneMesh) this.procPhoneMesh.visible = false;
    }
  }

  /**
   * The clips are retargeted without hip translation, so the pelvis keeps a fixed height and the
   * feet would hover in a wide stride or dip below the surface on a straight leg. Shift the model
   * vertically so the lowest sole point of the current pose rests exactly on the ground.
   */
  private plantSoles(): void {
    const model = this.modelNode;
    if (!model || !this.soleSamples.length) return;
    this.root.updateMatrixWorld(true);
    let lowest = Infinity;
    for (const s of this.soleSamples) {
      const y = this.tmpSole.copy(s.local).applyMatrix4(s.bone.matrixWorld).y;
      if (y < lowest) lowest = y;
    }
    // sole height above the visual ground if the model sat unshifted on the root
    const unshifted = lowest - this.visualFeetY - model.position.y;
    const shift = THREE.MathUtils.clamp(CharacterController.SOLE_CLEARANCE - unshifted, -0.14, 0.14);
    model.position.y = shift * this.plantWeight;
  }

  private syncVisualImmediate(): void {
    this.visualFeetY = this.currPos.y - this.feetOffset;
    this.root.position.set(this.currPos.x, this.visualFeetY, this.currPos.z);
    this.root.rotation.y = this.facingYaw;
  }

  /** Toggle 3D phone-to-ear animation (only visible while on foot) */
  public setPhoneCallState(active: boolean, voiceLevel = 0, playerTalking = false): void {
    this.phoneCallActive = active;
    this.phoneVoiceLevel = THREE.MathUtils.clamp(voiceLevel, 0, 1);
    this.phonePlayerTalking = playerTalking;
  }

  private createSmartphoneMesh(trackScreen: boolean): THREE.Group {
    const phone = new THREE.Group();
    phone.name = 'AdvisorSmartphone';
    const w = 0.078;
    const h = 0.158;
    const d = 0.011;

    // Metallic titanium-silver side frame so the smartphone silhouette reads clearly from behind
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.004, h + 0.004, d - 0.002),
      new THREE.MeshStandardMaterial({ color: 0x8e95a3, roughness: 0.28, metalness: 0.85 })
    );
    frame.castShadow = true;
    phone.add(frame);

    // Matte dark graphite back & body
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: 0x151820, roughness: 0.3, metalness: 0.65 })
    );
    body.castShadow = true;
    phone.add(body);

    // Rear camera island (clearly visible from third-person camera behind character)
    const island = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.036, 0.0035),
      new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.18, metalness: 0.85 })
    );
    island.position.set(-0.017, 0.048, -d / 2 - 0.0016);
    phone.add(island);

    const lensMat = new THREE.MeshStandardMaterial({ color: 0x26344d, roughness: 0.08, metalness: 0.95 });
    for (const [lx, ly] of [
      [-0.023, 0.056],
      [-0.023, 0.04],
      [-0.01, 0.048],
    ]) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.0025, 10), lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(lx, ly, -d / 2 - 0.0034);
      phone.add(lens);
    }

    // Front screen (+Z side facing inward toward ear/cheek) with subtle SIXT call glow
    const screenMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, toneMapped: false });
    if (trackScreen) this.phoneScreenMat = screenMat;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.007, h - 0.009), screenMat);
    screen.position.z = d / 2 + 0.0005;
    phone.add(screen);

    return phone;
  }

  /** Collect Mixamo bones and attach the 3D smartphone to the right hand in local bone space */
  private setupPhoneCallRig(model: THREE.Object3D): void {
    this.phoneBones.clear();
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const key = o.name.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');
        if (!this.phoneBones.has(key)) this.phoneBones.set(key, o);
      }
    });

    const hand = this.phoneBones.get('RightHand');
    const middle = this.phoneBones.get('RightHandMiddle1');
    const index = this.phoneBones.get('RightHandIndex1');
    const pinky = this.phoneBones.get('RightHandPinky1');
    if (!hand || !middle || !index || !pinky) return;

    hand.updateWorldMatrix(true, true);
    const origin = hand.getWorldPosition(new THREE.Vector3());
    const fWorld = middle.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
    const acrossWorld = index.getWorldPosition(new THREE.Vector3()).sub(pinky.getWorldPosition(new THREE.Vector3()));
    const nWorld = acrossWorld.clone().cross(fWorld).normalize();
    const aWorld = fWorld.clone().cross(nWorld).normalize();

    const handInvQuat = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
    const fLocal = fWorld.clone().applyQuaternion(handInvQuat).normalize();
    const nLocal = nWorld.clone().applyQuaternion(handInvQuat).normalize();
    const aLocal = aWorld.clone().applyQuaternion(handInvQuat).normalize();
    this.phoneHandLocalBasis = { f: fLocal, a: aLocal, n: nLocal };

    const handWorldScale = hand.getWorldScale(new THREE.Vector3());
    const invScale = 1 / Math.max(0.0001, (handWorldScale.x + handWorldScale.y + handWorldScale.z) / 3);

    const phone = this.createSmartphoneMesh(true);
    phone.scale.setScalar(invScale);
    // Right-hand anatomy (handshake rule): fLocal = along fingers, aLocal = pinky->index/thumb, nLocal = out of palm.
    // Phone axes: +X width (fingertips->wrist = -fLocal), +Y tall/long side (along thumb/index = aLocal), +Z screen (nLocal).
    const basis = new THREE.Matrix4().makeBasis(fLocal.clone().negate(), aLocal, nLocal);
    phone.quaternion.setFromRotationMatrix(basis);
    // Slight natural grip tilt inside the cupped palm
    phone.rotateZ(THREE.MathUtils.degToRad(-8));
    // Sit phone inside the palm & curled fingers so the dark back faces outward and the screen faces the ear
    phone.position
      .set(0, 0, 0)
      .addScaledVector(fLocal, 0.056 * invScale)
      .addScaledVector(nLocal, 0.026 * invScale)
      .addScaledVector(aLocal, 0.022 * invScale);
    phone.visible = false;
    hand.add(phone);
    this.phoneMesh = phone;
  }

  /**
   * Procedurally raises Gavin's right arm, hand and smartphone to his right ear after the Mixamo
   * mixer runs, in two clear phases so the phone is already clearly visible in hand while rising:
   * - Phase 1 (0 -> 0.58): smartphone immediately appears in right hand and lifts up beside the cheek
   * - Phase 2 (0.45 -> 1.0): smoothly tucks the phone inward snugly against the right ear
   */
  private applyPhoneCallPose(dt: number): void {
    const targetBlend = this.phoneCallActive ? 1 : 0;
    // Deliberate ~0.85s raise so the phone in hand is clearly visible before touching the ear
    const speed = this.phoneCallActive ? 1.18 : 1.9;
    if (this.phoneBlend < targetBlend) {
      this.phoneBlend = Math.min(targetBlend, this.phoneBlend + dt * speed);
    } else if (this.phoneBlend > targetBlend) {
      this.phoneBlend = Math.max(targetBlend, this.phoneBlend - dt * speed);
    }

    const b = this.phoneBlend;
    // Show the smartphone immediately as soon as the call starts (and keep visible until lowered)
    if (this.phoneMesh) {
      this.phoneMesh.visible = this.phoneCallActive || b > 0.02;
      if (this.phoneScreenMat) {
        this.phoneScreenMat.color.set(0xff6a1a).multiplyScalar(0.45 + this.phoneVoiceLevel * 0.65);
      }
    }

    if (b <= 0.001) return;

    this.phoneAnimTime += dt;
    const smooth = (edge0: number, edge1: number, x: number) => {
      const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return t * t * (3 - 2 * t);
    };
    // p1: lifts arm from relaxed side pose up to visible mid-raise pose beside the head (Image 1)
    const p1 = smooth(0.0, 0.58, b);
    // p2: tucks phone smoothly from beside the cheek right onto the right ear (Image 2)
    const p2 = smooth(0.42, 1.0, b);
    // gripW: hand & fingers wrap around the phone right at the start so the phone sits firmly in hand immediately
    const gripW = smooth(0.0, 0.25, b);

    const head = this.phoneBones.get('Head');
    const shoulder = this.phoneBones.get('RightShoulder');
    const arm = this.phoneBones.get('RightArm');
    const foreArm = this.phoneBones.get('RightForeArm');
    const hand = this.phoneBones.get('RightHand');
    if (!head || !arm || !foreArm || !hand) return;

    this.root.updateMatrixWorld(true);

    const rootQuat = this.root.getWorldQuaternion(new THREE.Quaternion());
    const leftDir = new THREE.Vector3(1, 0, 0).applyQuaternion(rootQuat).normalize();
    const rightDir = leftDir.clone().negate();
    const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(rootQuat).normalize();
    const fwdDir = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQuat).normalize();

    const applyWorldDeltaBlended = (bone: THREE.Object3D, deltaWorld: THREE.Quaternion, weight: number) => {
      const animQuat = bone.quaternion.clone();
      const curWorld = bone.getWorldQuaternion(new THREE.Quaternion());
      const targetWorld = deltaWorld.clone().multiply(curWorld);
      const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      const targetLocal = parentInv.multiply(targetWorld);
      bone.quaternion.copy(animQuat).slerp(targetLocal, weight);
      bone.updateWorldMatrix(false, true);
    };

    // 1. Subtle natural lift of the right shoulder
    if (shoulder) {
      const liftDelta = new THREE.Quaternion().setFromAxisAngle(fwdDir, THREE.MathUtils.degToRad(-9));
      applyWorldDeltaBlended(shoulder, liftDelta, p1);
    }

    // 2. Analytical 2-bone IK from RightArm -> RightForeArm -> RightHand
    const sPos = arm.getWorldPosition(new THREE.Vector3());
    const ePos = foreArm.getWorldPosition(new THREE.Vector3());
    const hPos = hand.getWorldPosition(new THREE.Vector3());
    const headPos = head.getWorldPosition(new THREE.Vector3());

    const L1 = Math.max(0.05, sPos.distanceTo(ePos));
    const L2 = Math.max(0.05, ePos.distanceTo(hPos));

    // Phase 1 pose (p2 = 0): phone held clearly visible out beside the right cheek/head (Image 1).
    // Phase 2 pose (p2 = 1): phone tucked snugly against the right ear (Image 2).
    const talkLift = this.phonePlayerTalking ? 0.008 * Math.sin(this.phoneAnimTime * 9.5) * p2 : 0;
    const earTarget = headPos
      .clone()
      .addScaledVector(rightDir, THREE.MathUtils.lerp(0.255, 0.135, p2))
      .addScaledVector(upDir, THREE.MathUtils.lerp(-0.025, 0.025, p2) + talkLift)
      .addScaledVector(fwdDir, THREE.MathUtils.lerp(0.135, 0.068, p2));

    const toTarget = earTarget.clone().sub(sPos);
    const maxReach = (L1 + L2) * 0.985;
    const minReach = Math.abs(L1 - L2) + 0.04;
    const dist = THREE.MathUtils.clamp(toTarget.length(), minReach, maxReach);
    const dir = toTarget.normalize();

    const cosA = THREE.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    // Pole vector: elbow angles outward to the right, slightly down & forward (matches reference images)
    const pole = rightDir
      .clone()
      .multiplyScalar(0.86)
      .addScaledVector(upDir, THREE.MathUtils.lerp(-0.52, -0.38, p2))
      .addScaledVector(fwdDir, 0.34)
      .normalize();
    const polePerp = pole.clone().addScaledVector(dir, -pole.dot(dir));
    if (polePerp.lengthSq() < 1e-5) polePerp.copy(rightDir);
    polePerp.normalize();

    const elbowTarget = sPos
      .clone()
      .addScaledVector(dir, L1 * cosA)
      .addScaledVector(polePerp, L1 * sinA);

    // Rotate upper arm so it aims at elbowTarget
    const curUpperDir = ePos.clone().sub(sPos).normalize();
    const wantUpperDir = elbowTarget.clone().sub(sPos).normalize();
    const armDelta = new THREE.Quaternion().setFromUnitVectors(curUpperDir, wantUpperDir);
    applyWorldDeltaBlended(arm, armDelta, p1);

    // Re-read elbow & wrist after upper arm rotated, then bend forearm toward earTarget
    const eAfter = foreArm.getWorldPosition(new THREE.Vector3());
    const hAfter = hand.getWorldPosition(new THREE.Vector3());
    const curLowerDir = hAfter.clone().sub(eAfter).normalize();
    const wantLowerDir = earTarget.clone().sub(eAfter).normalize();
    const foreArmDelta = new THREE.Quaternion().setFromUnitVectors(curLowerDir, wantLowerDir);
    applyWorldDeltaBlended(foreArm, foreArmDelta, p1);

    // 3. Orient right hand so the smartphone is upright & clearly visible while rising, then flush to the ear
    if (this.phoneHandLocalBasis) {
      const handWorldQuat = hand.getWorldQuaternion(new THREE.Quaternion());
      const curF = this.phoneHandLocalBasis.f.clone().applyQuaternion(handWorldQuat).normalize();
      const curA = this.phoneHandLocalBasis.a.clone().applyQuaternion(handWorldQuat).normalize();
      const curN = this.phoneHandLocalBasis.n.clone().applyQuaternion(handWorldQuat).normalize();

      // Palm faces inward toward face/ear (slightly angled forward while rising so phone is unmistakable from behind)
      const n2 = leftDir
        .clone()
        .multiplyScalar(THREE.MathUtils.lerp(0.74, 0.92, p2))
        .addScaledVector(fwdDir, THREE.MathUtils.lerp(-0.65, -0.24, p2))
        .addScaledVector(upDir, 0.12)
        .normalize();
      const aDesired = upDir
        .clone()
        .multiplyScalar(THREE.MathUtils.lerp(0.98, 0.91, p2))
        .addScaledVector(fwdDir, THREE.MathUtils.lerp(-0.14, -0.41, p2));
      const a2 = aDesired.addScaledVector(n2, -aDesired.dot(n2)).normalize();
      const f2 = n2.clone().cross(a2).normalize();

      const fromMat = new THREE.Matrix4().makeBasis(curF, curA, curN);
      const toMat = new THREE.Matrix4().makeBasis(f2, a2, n2);
      const handDelta = new THREE.Quaternion().setFromRotationMatrix(toMat.multiply(fromMat.transpose()));
      applyWorldDeltaBlended(hand, handDelta, p1);

      // Curl fingers gently around the phone edges right away
      const handQNow = hand.getWorldQuaternion(new THREE.Quaternion());
      const fNow = this.phoneHandLocalBasis.f.clone().applyQuaternion(handQNow).normalize();
      const nNow = this.phoneHandLocalBasis.n.clone().applyQuaternion(handQNow).normalize();
      const curlAxis = fNow.clone().cross(nNow).normalize();
      const fingerDegs = [34, 48, 30];
      for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
        for (let j = 0; j < 3; j++) {
          const bone = this.phoneBones.get(`RightHand${finger}${j + 1}`);
          if (!bone) continue;
          const qCurl = new THREE.Quaternion().setFromAxisAngle(curlAxis, THREE.MathUtils.degToRad(fingerDegs[j]));
          applyWorldDeltaBlended(bone, qCurl, gripW);
        }
      }
      // Thumb wraps gently onto the front/side edge
      const thumbAxis = nNow.clone().cross(fNow).normalize();
      for (const [j, deg] of [
        [1, 22],
        [2, 26],
        [3, 18],
      ] as const) {
        const bone = this.phoneBones.get(`RightHandThumb${j}`);
        if (!bone) continue;
        const qThumb = new THREE.Quaternion().setFromAxisAngle(thumbAxis, THREE.MathUtils.degToRad(deg));
        applyWorldDeltaBlended(bone, qThumb, gripW);
      }
    }

    // 4. Subtle natural head tilt toward the phone once it reaches the ear + gentle talking nod
    const tiltRad = THREE.MathUtils.degToRad(5.5);
    const nodRad = this.phonePlayerTalking
      ? Math.sin(this.phoneAnimTime * 8.2) * 0.035 + Math.sin(this.phoneAnimTime * 4.5) * 0.02
      : Math.sin(this.phoneAnimTime * 1.1) * 0.014;
    const headTilt = new THREE.Quaternion()
      .setFromAxisAngle(fwdDir, tiltRad)
      .multiply(new THREE.Quaternion().setFromAxisAngle(leftDir, nodRad));
    applyWorldDeltaBlended(head, headTilt, p2);
  }
  public getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.interpPos);
  }

  public getYaw(): number {
    return this.facingYaw;
  }

  public getIsSprinting(): boolean {
    return this.isSprinting;
  }

  /** Player's intended horizontal velocity (m/s) from WASD/Shift, even when blocked by a solid NPC collider */
  public getDesiredVelocity(): { x: number; z: number } {
    return { x: this.desiredVelX, z: this.desiredVelZ };
  }

  public dispose(): void {
    this.disposed = true;
    this.unsubscribeWardrobe?.();
    if (this.seatPublishTimer !== null) window.clearTimeout(this.seatPublishTimer);
    this.mixer?.stopAllAction();
    this.controller.free();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}
