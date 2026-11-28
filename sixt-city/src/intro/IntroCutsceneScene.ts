import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CITIES } from '../config/cities';
import { detectMobileDevice } from '../mobile/isMobileDevice';
import { VehicleController } from '../vehicles/VehicleController';
import { IntroLocationSet } from './IntroLocationSet';
import { TrafficCarModel } from './TrafficCarModel';

/** Cars with an open roof read best on camera; first match that is loaded wins */
const PREFERRED_CAR_IDS = ['bmw-m8-convertible', 'mazda-mx5'];

/** Phone body in metres (width, height, thickness) */
const PHONE = { w: 0.071, h: 0.148, d: 0.009 };
/** Air left between skin and phone when fitting the grip */
const SKIN_GAP = 0.0012;
/** How far the palm-side edge of the phone is raised out of the hand */
const PHONE_TILT_DEG = 14;
const HAND_ROLL_DEG = 22;
const THUMB_LIFT_DEG = 24;

interface Shot {
  /** camera offset from the driver's head, in car space (x = left, y = up, z = forward) */
  from: [number, number, number];
  to: [number, number, number];
  /** look-at offset from the driver's head */
  look: [number, number, number];
  fov: number;
  seconds: number;
}

const SHOTS: Shot[] = [
  // front quarter, through the windshield
  { from: [-2.3, 0.55, 3.6], to: [-1.5, 0.4, 2.7], look: [-0.1, -0.12, 0], fov: 38, seconds: 8 },
  // driver's window, profile close-up
  { from: [1.35, 0.1, 0.95], to: [1.2, 0.08, 0.62], look: [0, -0.14, 0.16], fov: 36, seconds: 8 },
  // head-on over the bonnet
  { from: [0.35, 0.34, 2.9], to: [0.1, 0.32, 2.45], look: [0, -0.1, 0], fov: 30, seconds: 8 },
  // low behind the car: the road ahead, the city signs on the gantry, the tunnel
  { from: [-3.8, -0.72, -7.0], to: [-3.2, -0.66, -5.8], look: [0.2, 1.75, 8], fov: 46, seconds: 7 },
];
/** Length of the closing shot (see startExit) */
export const EXIT_SECONDS = 1.35;

/** The wide shot that shows the gantry: follows the close-up of a freshly picked sign */
const SIGN_SHOT = 3;

/**
 * Where the intro location stands in the world: far outside every city map, so nothing of a
 * city is in view (the far plane ends long before) and the set needs no room inside one.
 */
const SET_ORIGIN = new THREE.Vector3(0, 0, 5200);
/** Where the car stands across the set (0 = on the hard shoulder, the road right next to it) */
const PARK_X = 0;
/** metres the car is raised on top of "lowest point at ground level" */
const CAR_LIFT = 0.49;
/** Heading of the parked car / the set (0 = looking down +Z) */
const SET_YAW = 0;

/**
 * Opening cutscene: the player character sits in a parked SIXT car on a motorway lay-by
 * (IntroLocationSet), on the phone, while the camera cuts between a few slow dolly shots.
 * The car is one of the real fleet cars, borrowed from its parking bay for the call.
 * Driven by the GameEngine loop while the game itself is paused.
 */
export class IntroCutsceneScene {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly getCharacterModel: () => THREE.Object3D | null;
  private readonly setShadowFocus: (x: number, z: number) => void;
  private readonly car: VehicleController | null;
  private readonly fallbackFocus: THREE.Vector3;
  private readonly set: IntroLocationSet;
  private disposed = false;
  /** resolves once the passing traffic has been swapped for real fleet models (or that failed) */
  public readonly trafficReady: Promise<void>;
  /** where the borrowed car is parked in the city: it goes back there after the call */
  private readonly carHome: { x: number; y: number; z: number; yaw: number } | null = null;

  private readonly savedFov: number;
  private readonly savedNear: number;

  private seated: THREE.Object3D | null = null;
  /** borrowed from the engine: adding a new light mid-game would recompile every shader */
  private readonly phoneLight: THREE.PointLight | null;
  private readonly savedLightColor = new THREE.Color();
  private phone: THREE.Object3D | null = null;
  private screenMat: THREE.MeshBasicMaterial | null = null;
  private headBone: THREE.Object3D | null = null;
  private headRest = new THREE.Quaternion();
  private headTalk = new THREE.Quaternion();
  private foreArmBone: THREE.Object3D | null = null;
  private foreArmRest = new THREE.Quaternion();
  private foreArmTalk = new THREE.Quaternion();
  private playerTalking = false;
  private talkBlend = 0;
  private spineBone: THREE.Object3D | null = null;
  private spineRest = new THREE.Quaternion();

  private shotIndex = 0;
  private shotTime = 0;
  /** seconds into the closing shot (the dive into the tunnel), null while the call is on */
  private exitTime: number | null = null;
  private cityId: string | null = null;
  /** one-off shot of the sign that was just picked; the regular rotation resumes after it */
  private signCut: { shot: Shot; time: number } | null = null;
  private time = 0;
  private voiceLevel = 0;

  private readonly eye = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpAxisX = new THREE.Vector3(1, 0, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpIdQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();

  constructor(opts: {
    scene: THREE.Scene;
    /** direction to the sun, world space */
    sunDirection: THREE.Vector3;
    camera: THREE.PerspectiveCamera;
    vehicles: VehicleController[];
    near: THREE.Vector3;
    glowLight?: THREE.PointLight;
    getCharacterModel: () => THREE.Object3D | null;
    setShadowFocus: (x: number, z: number) => void;
  }) {
    this.camera = opts.camera;
    this.getCharacterModel = opts.getCharacterModel;
    this.setShadowFocus = opts.setShadowFocus;
    this.fallbackFocus = opts.near.clone();
    this.phoneLight = opts.glowLight ?? null;
    if (this.phoneLight) this.savedLightColor.copy(this.phoneLight.color);
    this.savedFov = this.camera.fov;
    this.savedNear = this.camera.near;
    this.car = this.pickCar(opts.vehicles, opts.near);
    this.camera.near = 0.08;

    const sunLocal = opts.sunDirection.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -SET_YAW);
    this.set = new IntroLocationSet(CITIES, sunLocal);
    this.set.group.position.copy(SET_ORIGIN);
    this.set.group.rotation.y = SET_YAW;
    this.set.group.updateMatrixWorld(true);
    opts.scene.add(this.set.group);
    this.fallbackFocus.copy(SET_ORIGIN);

    if (this.car) {
      const p = this.car.getPosition(new THREE.Vector3());
      this.carHome = { x: p.x, y: p.y, z: p.z, yaw: this.car.getYaw() };
      this.car.teleportTo(SET_ORIGIN.x + PARK_X, p.y, SET_ORIGIN.z, SET_YAW);
      // the game is paused: nothing else carries the new pose over to the visuals
      this.car.updateVisuals(1);
      this.car.visuals.root.updateMatrixWorld(true);
      // the city bay and this set do not share a ground height: put the tyres on the set's ground
      const lowest = new THREE.Box3().setFromObject(this.car.visuals.root).min.y;
      if (Number.isFinite(lowest)) {
        // the lowest thing in the model sits below the tyres, so the tyres alone need this much
        // more to stand on the ground (found by eye: without it the car looks sunk in)
        this.car.teleportTo(SET_ORIGIN.x + PARK_X, p.y - lowest + CAR_LIFT, SET_ORIGIN.z, SET_YAW);
        this.car.updateVisuals(1);
        this.car.visuals.root.updateMatrixWorld(true);
      }
    }

    this.trafficReady = this.buildTraffic(opts.vehicles).catch((err) => {
      console.warn('[intro] traffic keeps its stand-in cars:', err);
    });
  }

  /**
   * The cars driving past are the rental fleet itself: every loaded fleet car except the one
   * the player sits in becomes a traffic model with distance-based levels of detail.
   */
  private async buildTraffic(vehicles: VehicleController[]): Promise<void> {
    const models: TrafficCarModel[] = [];
    const t0 = performance.now();
    // On mobile, simplify at most 5 distinct fleet cars for the passing Autobahn traffic so the
    // intro stays snappy and avoids peak JS/GPU spikes while still showing real SIXT cars.
    const maxIntroModels = detectMobileDevice() ? 5 : vehicles.length;
    for (const v of vehicles) {
      if (models.length >= maxIntroModels) break;
      if (v === this.car || v.config.isPolice) continue;
      const skip = new Set<THREE.Object3D>(v.visuals.interiorParts ?? []);
      if (v.visuals.shadowProxy) skip.add(v.visuals.shadowProxy);
      if (v.visuals.steeringWheelNode) skip.add(v.visuals.steeringWheelNode);
      skip.add(v.upgrades.object);
      const stickers = v.visuals.root.userData.stickerGroup as THREE.Object3D | undefined;
      if (stickers) skip.add(stickers);
      const model = await TrafficCarModel.build(v.config.id, v.visuals.root, skip, v.visuals.shadowProxy ?? null, () => this.disposed);
      if (this.disposed) {
        model?.dispose();
        for (const m of models) m.dispose();
        return;
      }
      if (model) models.push(model);
    }
    this.set.useTrafficModels(models);
    console.info(
      `[intro] traffic: ${models.length} fleet models in ${Math.round(performance.now() - t0)} ms (triangles near/mid/far)`,
      models.map((m) => `${m.id} ${m.triangles.join('/')}`)
    );
  }

  /** Passing traffic: model and current detail level per car (debug) */
  public getTrafficInfo(): ReturnType<IntroLocationSet['getTrafficInfo']> {
    return this.set.getTrafficInfo();
  }

  /**
   * Closing shot: the camera takes off down the road, under the sign of the chosen city and
   * into the tunnel that leads there. Lasts EXIT_SECONDS; the screen fades to black on top.
   */
  public startExit(): void {
    if (this.exitTime !== null) return;
    this.exitTime = 0;
    this.set.clearLane(this.exitLane());
  }

  /** The lane under the chosen city's sign, kept inside the tunnel tube */
  private exitLane(): number {
    return THREE.MathUtils.clamp(this.set.getSignPosition(this.cityId, this.tmpB).x, 4, 11.5);
  }

  /** Where the scene plays: the engine points its level-of-detail and shadows here */
  public getFocus(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(SET_ORIGIN);
  }

  /** The city picked on the phone: its gantry sign lights up and the camera cuts to it */
  public setCity(cityId: string | null): void {
    this.cityId = cityId;
    this.set.setSelectedCity(cityId);
    if (!cityId) {
      this.signCut = null;
      return;
    }
    // Close-up from over the bonnet up at the gantry, pushing in. The chosen sign sits left of
    // centre: the phone covers the right of the frame.
    const sign = this.set.group.localToWorld(this.set.getSignPosition(cityId, new THREE.Vector3()));
    const carQuat = this.car ? this.car.visuals.root.quaternion : this.tmpIdQuat;
    if (this.car) this.car.getCockpitEyeWorldPosition(this.eye);
    else this.eye.copy(this.fallbackFocus).setY(1.6);
    const rel = sign.sub(this.eye).applyQuaternion(carQuat.clone().invert());
    const camX = rel.x * 0.2 - 0.4;
    this.signCut = {
      time: 0,
      shot: {
        from: [camX, 0.75, 2.6],
        to: [camX, 0.95, 5.4],
        look: [rel.x - 2.7, rel.y - 0.35, rel.z],
        fov: 27,
        seconds: 3.4,
      },
    };
  }

  private pickCar(vehicles: VehicleController[], near: THREE.Vector3): VehicleController | null {
    for (const id of PREFERRED_CAR_IDS) {
      const match = vehicles.find((v) => v.config.id === id && v.visuals.isExternalModel);
      if (match) return match;
    }
    let best: VehicleController | null = null;
    let bestDist = Infinity;
    for (const v of vehicles) {
      const d = v.visuals.root.position.distanceToSquared(near) + (v.visuals.isExternalModel ? 0 : 1e6);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    return best;
  }

  /** Back to the first shot */
  public restart(): void {
    this.shotIndex = 0;
    this.shotTime = 0;
    this.signCut = null;
    this.exitTime = null;
    this.playerTalking = false;
  }

  /** 0..1 loudness of the caller's voice: pulses the phone glow */
  public setVoiceLevel(level: number): void {
    this.voiceLevel = level;
  }

  /** Player holds push-to-talk: the character lifts the phone and speaks into it */
  public setPlayerTalking(talking: boolean): void {
    this.playerTalking = talking;
  }

  private rotateInRootSpace(bone: THREE.Object3D, rootQuat: THREE.Quaternion, axis: THREE.Vector3, angle: number): void {
    const axisWorld = axis.clone().applyQuaternion(rootQuat).normalize();
    const parentQuat = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
    const axisInParent = axisWorld.applyQuaternion(parentQuat.invert()).normalize();
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axisInParent, angle));
    bone.updateMatrixWorld(true);
  }

  /** Clone the player model, bend it into a driving pose and put a phone in its hand */
  private trySeatCharacter(): void {
    const source = this.getCharacterModel();
    if (!source || !this.car) return;

    const seated = SkeletonUtils.clone(source);
    seated.name = 'IntroSeatedCharacter';
    seated.visible = true;
    const carRoot = this.car.visuals.root;
    carRoot.add(seated);
    seated.position.set(0, 0, 0);
    seated.quaternion.identity();
    seated.updateMatrixWorld(true);

    const bones = new Map<string, THREE.Object3D>();
    seated.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const key = o.name.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');
        if (!bones.has(key)) bones.set(key, o);
      }
      if (o instanceof THREE.Mesh) o.frustumCulled = false;
    });

    const rootQuat = seated.getWorldQuaternion(new THREE.Quaternion());
    const X = new THREE.Vector3(1, 0, 0);
    const Y = new THREE.Vector3(0, 1, 0);
    const bend = (name: string, axis: THREE.Vector3, deg: number) => {
      const bone = bones.get(name);
      if (bone) this.rotateInRootSpace(bone, rootQuat, axis, THREE.MathUtils.degToRad(deg));
    };

    // Aim each limb segment at a direction given in the character's own frame
    // (+X left, +Y up, +Z forward), so the result does not depend on the pose we cloned.
    const aim = (name: string, childName: string, dir: [number, number, number]) => {
      const bone = bones.get(name);
      const child = bones.get(childName);
      if (!bone || !child) return;
      bone.updateWorldMatrix(true, true);
      const from = child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
      const to = new THREE.Vector3(...dir).normalize().applyQuaternion(rootQuat);
      const delta = new THREE.Quaternion().setFromUnitVectors(from, to);
      const world = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
      const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.copy(parentInv.multiply(world));
      bone.updateWorldMatrix(false, true);
    };

    bend('Spine', X, -10);
    aim('LeftUpLeg', 'LeftLeg', [0.1, -0.1, 1]);
    aim('RightUpLeg', 'RightLeg', [-0.1, -0.1, 1]);
    aim('LeftLeg', 'LeftFoot', [0, -0.8, 0.6]);
    aim('RightLeg', 'RightFoot', [0, -0.8, 0.6]);
    // left hand rests on the wheel
    aim('LeftArm', 'LeftForeArm', [0.12, -0.6, 0.75]);
    aim('LeftForeArm', 'LeftHand', [-0.3, 0.12, 1]);
    // right hand holds the phone up in front of the chest
    aim('RightArm', 'RightForeArm', [-0.12, -0.95, 0.3]);
    aim('RightForeArm', 'RightHand', [0.48, 0.82, 0.5]);
    bend('Neck', X, 8);
    bend('Head', X, 14);
    bend('Head', Y, -12);

    // slide the whole body so the head lands where this car's driver eye point is
    const head = bones.get('Head');
    const eyeWorld = this.car.getCockpitEyeWorldPosition(new THREE.Vector3());
    if (head) {
      const headWorld = head.getWorldPosition(new THREE.Vector3());
      const delta = eyeWorld.clone().sub(headWorld);
      delta.y -= 0.1;
      const localDelta = carRoot.worldToLocal(carRoot.getWorldPosition(new THREE.Vector3()).add(delta));
      seated.position.add(localDelta);
      seated.updateMatrixWorld(true);
      this.headBone = head;
      this.headRest.copy(head.quaternion);
    }
    const spine = bones.get('Spine1') ?? bones.get('Spine');
    if (spine) {
      this.spineBone = spine;
      this.spineRest.copy(spine.quaternion);
    }

    // Hands. A hand's frame is read from its own bones, so it works from any starting pose:
    // f = along the fingers, a = from the pinky side to the index side, n = out of the palm.
    const handFrame = (side: 'Left' | 'Right') => {
      const hand = bones.get(`${side}Hand`);
      const middle = bones.get(`${side}HandMiddle1`);
      const index = bones.get(`${side}HandIndex1`);
      const pinky = bones.get(`${side}HandPinky1`);
      if (!hand || !middle || !index || !pinky) return null;
      hand.updateWorldMatrix(true, true);
      const origin = hand.getWorldPosition(new THREE.Vector3());
      const f = middle.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
      const across = index.getWorldPosition(new THREE.Vector3()).sub(pinky.getWorldPosition(new THREE.Vector3()));
      const n = side === 'Right' ? across.clone().cross(f).normalize() : f.clone().cross(across).normalize();
      const a = side === 'Right' ? f.clone().cross(n).normalize() : n.clone().cross(f).normalize();
      return { hand, origin, f, a, n };
    };
    const turnWorld = (bone: THREE.Object3D, delta: THREE.Quaternion) => {
      const world = delta.clone().multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
      const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.copy(parentInv.multiply(world));
      bone.updateWorldMatrix(false, true);
    };
    /** Curl the four fingers toward the palm; degrees per knuckle, base joint first */
    const curlFingers = (side: 'Left' | 'Right', degs: [number, number, number], thumbDeg: number) => {
      for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
        for (let j = 0; j < 3; j++) {
          const frame = handFrame(side);
          const bone = bones.get(`${side}Hand${finger}${j + 1}`);
          if (!frame || !bone) continue;
          const axis = frame.f.clone().cross(frame.n).normalize();
          turnWorld(bone, new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(degs[j])));
        }
      }
      // Thumb: lay it alongside the index finger first, then fold it in toward the palm,
      // so it closes round the rim instead of sticking out of the hand.
      const frame = handFrame(side);
      const t1 = bones.get(`${side}HandThumb1`);
      const tip = bones.get(`${side}HandThumb4`) ?? bones.get(`${side}HandThumb3`);
      if (frame && t1 && tip) {
        const span = () => tip.getWorldPosition(new THREE.Vector3()).sub(t1.getWorldPosition(new THREE.Vector3()));
        const flat = span().addScaledVector(frame.n, -span().dot(frame.n)).normalize();
        const along = frame.f.clone().multiplyScalar(0.86).addScaledVector(frame.a, 0.5).normalize();
        turnWorld(t1, new THREE.Quaternion().setFromUnitVectors(flat, along));
        const fold = span().normalize().cross(frame.n).normalize();
        turnWorld(t1, new THREE.Quaternion().setFromAxisAngle(fold, THREE.MathUtils.degToRad(thumbDeg)));
        for (const j of [2, 3]) {
          const bone = bones.get(`${side}HandThumb${j}`);
          if (bone) turnWorld(bone, new THREE.Quaternion().setFromAxisAngle(fold, THREE.MathUtils.degToRad(thumbDeg * 0.7)));
        }
      }
    };

    // left hand: loose grip on the wheel
    curlFingers('Left', [40, 55, 35], 34);

    // right hand: palm turned to the face, fingers angled up across the back of the phone
    const grip = handFrame('Right');
    if (grip && head) {
      const headWorld = head.getWorldPosition(new THREE.Vector3());
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rootQuat);
      const n2 = headWorld.clone().addScaledVector(up, 0.05).sub(grip.origin).normalize();
      const a2 = up.clone().addScaledVector(n2, -up.dot(n2)).normalize();
      const f2 = n2.clone().cross(a2).normalize();
      // the hand is rolled a little so the wrist stays relaxed; the phone itself stays upright
      const roll = new THREE.Quaternion().setFromAxisAngle(n2, THREE.MathUtils.degToRad(-HAND_ROLL_DEG));
      const fHand = f2.clone().applyQuaternion(roll);
      const aHand = a2.clone().applyQuaternion(roll);
      const from = new THREE.Matrix4().makeBasis(grip.f, grip.a, grip.n);
      const to = new THREE.Matrix4().makeBasis(fHand, aHand, n2);
      turnWorld(grip.hand, new THREE.Quaternion().setFromRotationMatrix(to.multiply(from.transpose())));

      const phone = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(PHONE.w, PHONE.h, PHONE.d),
        new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.35, metalness: 0.6 })
      );
      this.screenMat = new THREE.MeshBasicMaterial({ color: 0xff7a29, toneMapped: false });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(PHONE.w - 0.008, PHONE.h - 0.01), this.screenMat);
      screen.position.z = PHONE.d / 2 + 0.0003;
      phone.add(body, screen);
      this.phone = phone;

      const held = handFrame('Right')!;
      const chainOf = (finger: string) =>
        [1, 2, 3, 4].map((j) => bones.get(`RightHand${finger}${j}`)).filter((b): b is THREE.Object3D => Boolean(b));
      const fingers = ['Index', 'Middle', 'Ring', 'Pinky'].map(chainOf);
      const thumb = chainOf('Thumb');

      // Contact is tested against the real skinned skin of the hand, not just the bones,
      // so the phone can never sink into the palm or a finger.
      const handBones = new Set<THREE.Object3D>([held.hand, ...fingers.flat(), ...thumb]);
      const probes: Array<{ mesh: THREE.SkinnedMesh; index: number; bones: THREE.Object3D[] }> = [];
      seated.traverse((o) => {
        if (!(o instanceof THREE.SkinnedMesh)) return;
        const skinIndex = o.geometry.getAttribute('skinIndex');
        const skinWeight = o.geometry.getAttribute('skinWeight');
        if (!skinIndex || !skinWeight) return;
        for (let i = 0; i < skinIndex.count; i += 2) {
          const owners: THREE.Object3D[] = [];
          for (let k = 0; k < 4; k++) {
            if (skinWeight.getComponent(i, k) < 0.25) continue;
            const bone = o.skeleton.bones[skinIndex.getComponent(i, k)];
            if (bone && handBones.has(bone)) owners.push(bone);
          }
          if (owners.length > 0) probes.push({ mesh: o, index: i, bones: owners });
        }
      });
      const half = new THREE.Vector3(PHONE.w / 2, PHONE.h / 2, PHONE.d / 2).addScalar(SKIN_GAP);
      const probe = new THREE.Vector3();
      /** true when skin driven by one of `only` (or any hand skin) is inside the phone */
      const touches = (only?: Set<THREE.Object3D>): boolean => {
        for (const p of probes) {
          if (only && !p.bones.some((b) => only.has(b))) continue;
          p.mesh.getVertexPosition(p.index, probe);
          phone.worldToLocal(p.mesh.localToWorld(probe));
          if (Math.abs(probe.x) < half.x && Math.abs(probe.y) < half.y && Math.abs(probe.z) < half.z) return true;
        }
        return false;
      };

      // The model's rest pose has relaxed, half-curled fingers: lay them flat first so the
      // phone can be set down on them, then let them close around it again.
      const curlAxis = held.f.clone().cross(held.n).normalize();
      for (const chain of fingers) {
        for (let j = 0; j < chain.length - 1; j++) {
          const seg = chain[j + 1].getWorldPosition(new THREE.Vector3()).sub(chain[j].getWorldPosition(new THREE.Vector3())).normalize();
          const rise = Math.asin(THREE.MathUtils.clamp(seg.dot(n2), -1, 1));
          turnWorld(chain[j], new THREE.Quaternion().setFromAxisAngle(curlAxis, -rise));
        }
      }

      // The phone lies in the cupped hand: far long edge under the fingertips, near edge
      // raised off the heel of the palm. Start close, then back it off until nothing overlaps.
      const mid2 = bones.get('RightHandMiddle2')!.getWorldPosition(new THREE.Vector3());
      const mid3 = bones.get('RightHandMiddle3')!.getWorldPosition(new THREE.Vector3());
      const reach = mid2.lerp(mid3, 0.5).sub(held.origin).dot(f2);
      // phone axes: x runs from the fingertips back to the wrist, y up its long side, z out of the screen
      phone.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(a2.clone().cross(n2), a2, n2));
      phone.rotateY(THREE.MathUtils.degToRad(-PHONE_TILT_DEG));
      const phoneX = new THREE.Vector3(1, 0, 0).applyQuaternion(phone.quaternion);
      phone.position
        .copy(held.origin)
        .addScaledVector(f2, reach)
        .addScaledVector(a2, 0.028)
        .addScaledVector(n2, 0.004)
        .addScaledVector(phoneX, PHONE.w / 2);
      carRoot.parent?.add(phone);
      phone.updateMatrixWorld(true);
      const notThumb = new Set<THREE.Object3D>([held.hand, ...fingers.flat()]);
      for (let i = 0; i < 40 && touches(notThumb); i++) {
        phone.position.addScaledVector(n2, 0.001);
        phone.updateMatrixWorld(true);
      }

      /** Close one joint until the skin below it meets the phone */
      const close = (chain: THREE.Object3D[], axis: THREE.Vector3, maxDeg: number) => {
        const only = new Set(chain);
        const step = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(2.5));
        const back = step.clone().invert();
        for (let deg = 0; deg < maxDeg; deg += 2.5) {
          turnWorld(chain[0], step);
          if (touches(only)) {
            turnWorld(chain[0], back);
            break;
          }
        }
      };

      for (const chain of fingers) {
        for (let j = 0; j < chain.length - 1; j++) close(chain.slice(j), curlAxis, j === 0 ? 50 : 95);
      }

      // thumb: reaches over the near edge and rests its pad on the screen
      if (thumb.length >= 3) {
        const thumbDir = () =>
          thumb[thumb.length - 1].getWorldPosition(new THREE.Vector3()).sub(thumb[0].getWorldPosition(new THREE.Vector3()));
        const flat = thumbDir().addScaledVector(n2, -thumbDir().dot(n2)).normalize();
        // angled across the glass like a thumb about to scroll, not standing up beside the phone
        const along = a2.clone().multiplyScalar(0.45).addScaledVector(f2, 0.89).normalize();
        turnWorld(thumb[0], new THREE.Quaternion().setFromUnitVectors(flat, along));
        const lift = thumbDir().normalize().cross(n2).normalize();
        const only = new Set(thumb);
        const liftStep = new THREE.Quaternion().setFromAxisAngle(lift, THREE.MathUtils.degToRad(3));
        turnWorld(thumb[0], new THREE.Quaternion().setFromAxisAngle(lift, THREE.MathUtils.degToRad(THUMB_LIFT_DEG)));
        for (let i = 0; i < 14 && touches(only); i++) turnWorld(thumb[0], liftStep);
        const press = lift.clone().negate();
        for (let j = 1; j < thumb.length - 1; j++) close(thumb.slice(j), press, 60);
      }

      held.hand.attach(phone);
    }

    // second pose for when the player speaks: phone comes up to the mouth, eyes off the screen
    const foreArm = bones.get('RightForeArm');
    if (foreArm) {
      this.foreArmBone = foreArm;
      this.foreArmRest.copy(foreArm.quaternion);
      this.rotateInRootSpace(foreArm, rootQuat, X, THREE.MathUtils.degToRad(-16));
      this.foreArmTalk.copy(foreArm.quaternion);
      foreArm.quaternion.copy(this.foreArmRest);
    }
    if (head) {
      this.rotateInRootSpace(head, rootQuat, X, THREE.MathUtils.degToRad(-13));
      this.rotateInRootSpace(head, rootQuat, Y, THREE.MathUtils.degToRad(9));
      this.headTalk.copy(head.quaternion);
      head.quaternion.copy(this.headRest);
    }

    this.seated = seated;
    source.visible = false;
  }

  public update(dt: number): void {
    this.time += dt;
    if (!this.seated) this.trySeatCharacter();
    this.set.update(dt, this.time);

    if (this.car) {
      this.car.getCockpitEyeWorldPosition(this.eye);
    } else {
      this.eye.copy(this.fallbackFocus).setY(1.6);
    }

    // idle life: breathing and a slow head drift
    const level = this.voiceLevel;
    if (this.spineBone) {
      const breathe = Math.sin(this.time * 1.5) * 0.012;
      this.spineBone.quaternion.copy(this.spineRest).multiply(
        this.tmpQuat.setFromAxisAngle(this.tmpAxisX, breathe)
      );
    }
    this.talkBlend += ((this.playerTalking ? 1 : 0) - this.talkBlend) * Math.min(1, dt * 7);
    const talk = this.talkBlend;
    if (this.foreArmBone) {
      this.foreArmBone.quaternion.copy(this.foreArmRest).slerp(this.foreArmTalk, talk);
    }
    if (this.headBone) {
      // listening: slow drift only, the head does not react to the caller's voice. talking: quick speech bobs
      const speech = (Math.sin(this.time * 11.3) * 0.022 + Math.sin(this.time * 6.1 + 1.3) * 0.028) * talk;
      const nod = Math.sin(this.time * 0.7) * 0.03 * (1 - talk) + speech;
      const turn = Math.sin(this.time * 0.31) * 0.05 * (1 - talk) + Math.sin(this.time * 2.3) * 0.04 * talk;
      this.tmpEuler.set(nod, turn, 0);
      this.headBone.quaternion
        .copy(this.headRest)
        .slerp(this.headTalk, talk)
        .multiply(this.tmpQuat.setFromEuler(this.tmpEuler));
    }
    if (this.phoneLight && this.phone) {
      // screen glow: sits out in front of the glass so it lights the face, not the knuckles
      this.phoneLight.position.set(0, 0.02, 0.2);
      this.phone.localToWorld(this.phoneLight.position);
      this.phoneLight.color.set(0xff9a55);
      this.phoneLight.intensity = 0.3 + level * 0.9;
    }
    if (this.screenMat) this.screenMat.color.set(0xff7a29).multiplyScalar(0.55 + level * 0.5);

    // camera: slow dolly per shot, hard cut to the next one
    this.shotTime += dt;
    let shot = SHOTS[this.shotIndex];
    if (this.shotTime >= shot.seconds) {
      this.shotTime = 0;
      this.shotIndex = (this.shotIndex + 1) % SHOTS.length;
      shot = SHOTS[this.shotIndex];
    }
    let t = this.shotTime / shot.seconds;
    if (this.signCut) {
      this.signCut.time += dt;
      if (this.signCut.time < this.signCut.shot.seconds) {
        shot = this.signCut.shot;
        t = this.signCut.time / shot.seconds;
      } else {
        // then the wide shot: the car under the gantry
        this.signCut = null;
        this.shotIndex = SIGN_SHOT;
        this.shotTime = 0;
        shot = SHOTS[SIGN_SHOT];
        t = 0;
      }
    }
    // dev aid: `window.__INTRO_SHOT__ = 2` holds one shot for framing checks
    const held = (window as unknown as { __INTRO_SHOT__?: number }).__INTRO_SHOT__;
    if (typeof held === 'number' && SHOTS[held]) {
      shot = SHOTS[held];
      t = 0.5;
    }
    // dev aid: `window.__INTRO_SHOT_DEF__ = { from, to, look, fov }` tries a framing without a rebuild
    const custom = (window as unknown as { __INTRO_SHOT_DEF__?: Shot }).__INTRO_SHOT_DEF__;
    if (custom?.from && custom.look) {
      shot = { ...custom, to: custom.to ?? custom.from, seconds: 1 };
      t = 0.5;
    }
    // dev aid: `window.__INTRO_CAM__ = [x, y, z, fov]` orbits the phone (offset in the phone's own frame: +z is in front of the screen)
    const orbit = (window as unknown as { __INTRO_CAM__?: number[] }).__INTRO_CAM__;
    const carQuat = this.car ? this.car.visuals.root.quaternion : this.tmpIdQuat;
    this.tmpA
      .set(
        THREE.MathUtils.lerp(shot.from[0], shot.to[0], t),
        THREE.MathUtils.lerp(shot.from[1], shot.to[1], t),
        THREE.MathUtils.lerp(shot.from[2], shot.to[2], t)
      )
      .applyQuaternion(carQuat)
      .add(this.eye);
    this.tmpB.set(shot.look[0], shot.look[1], shot.look[2]).applyQuaternion(carQuat).add(this.eye);
    let fov = shot.fov;
    if (orbit && this.phone) {
      this.phone.getWorldPosition(this.tmpB);
      this.tmpA.set(orbit[0], orbit[1], orbit[2]).applyQuaternion(this.phone.getWorldQuaternion(new THREE.Quaternion())).add(this.tmpB);
      fov = orbit[3] ?? 30;
    }
    if (this.exitTime !== null) {
      this.exitTime += dt;
      const k = Math.min(1, this.exitTime / EXIT_SECONDS);
      const lane = this.exitLane();
      const run = k * k * (3 - 2 * k) * 0.35 + k * k * k * 0.65; // slow roll-off, then flat out
      const z = THREE.MathUtils.lerp(3, 196, run);
      this.tmpA.set(lane, 1.25 + Math.sin(this.time * 31) * 0.012 * k, z);
      this.tmpB.set(lane, 1.7, z + 45);
      this.set.group.localToWorld(this.tmpA);
      this.set.group.localToWorld(this.tmpB);
      fov = THREE.MathUtils.lerp(48, 82, k * k);
    }
    this.camera.position.copy(this.tmpA);
    this.camera.lookAt(this.tmpB);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
    }
    this.centreInFreeArea();
    this.camera.updateProjectionMatrix();
    this.setShadowFocus(this.eye.x, this.eye.z);
  }

  public dispose(): void {
    this.disposed = true;
    if (this.phone) {
      this.phone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m.dispose();
        }
      });
      this.phone.removeFromParent();
      this.phone = null;
      this.screenMat = null;
    }
    if (this.seated) {
      this.seated.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
      });
      this.seated.removeFromParent();
      this.seated = null;
    }
    const source = this.getCharacterModel();
    if (source) source.visible = true;
    this.set.dispose();
    if (this.car && this.carHome) {
      this.car.teleportTo(this.carHome.x, this.carHome.y, this.carHome.z, this.carHome.yaw);
      this.car.updateVisuals(1);
    }
    if (this.phoneLight) {
      this.phoneLight.intensity = 0;
      this.phoneLight.color.copy(this.savedLightColor);
    }
    this.camera.fov = this.savedFov;
    this.camera.near = this.savedNear;
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /**
   * The phone panel covers the right part of the screen (the bottom part on a phone held upright):
   * slide the picture so what the camera looks at sits in the middle of the free area instead of
   * the middle of the screen, where the panel would half hide it.
   */
  private centreInFreeArea(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const cls = document.documentElement.classList;
    let dx = 0;
    let dy = 0;
    if (cls.contains('mobile-portrait')) dy = Math.min(h * 0.3, 0.6 * h * 0.5);
    else if (cls.contains('mobile-landscape')) dx = Math.min(330, w * 0.5) / 2;
    else dx = (304 + 26 + 20) / 2;
    if (dx === 0 && dy === 0) {
      this.camera.clearViewOffset();
      return;
    }
    // work in camera units (full width = aspect, full height = 1) so a canvas that is not the
    // whole window cannot distort the picture
    this.camera.setViewOffset(this.camera.aspect, 1, (dx / w) * this.camera.aspect, dy / h, this.camera.aspect, 1);
  }
}
