import * as THREE from 'three';
import { NPC_WALK_SPEED_MAX, NPC_WALK_SPEED_MIN } from './npcConfig';
import { NpcAvatar } from './npcFactory';
import { PedestrianNetwork, WalkEdge } from './PedestrianNetwork';
import { DynamicObstacle } from './PedestrianWalker';

/* ------------------------------------------------------------------ reusable scratch math (zero GC) */

const _qRoot = new THREE.Quaternion();
const _qBone = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qTargetWorld = new THREE.Quaternion();
const _qTargetLocal = new THREE.Quaternion();
const _qAnim = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vAxis = new THREE.Vector3();

function wrapAngle(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Aims limb bone `boneName` toward `childName` along `dirLocal` expressed in `root`'s local frame
 * (+X = left, +Y = up, +Z = forward). Works identically across all 4 Munich NPC skeletons and Gavin.
 */
export function aimBoneInRootFrame(
  root: THREE.Object3D,
  bones: Map<string, THREE.Object3D>,
  boneName: string,
  childName: string,
  dirLocal: [number, number, number],
  weight = 1
): void {
  if (weight <= 0.001) return;
  const bone = bones.get(boneName);
  const child = bones.get(childName);
  if (!bone || !child || !bone.parent) return;

  root.getWorldQuaternion(_qRoot);
  _vDir.set(dirLocal[0], dirLocal[1], dirLocal[2]).normalize().applyQuaternion(_qRoot);

  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_vA);
  child.getWorldPosition(_vB).sub(_vA);
  if (_vB.lengthSq() < 1e-8) return;
  _vB.normalize();

  _qDelta.setFromUnitVectors(_vB, _vDir);
  bone.getWorldQuaternion(_qBone);
  _qTargetWorld.multiplyQuaternions(_qDelta, _qBone);
  bone.parent.getWorldQuaternion(_qParentInv).invert();
  _qTargetLocal.multiplyQuaternions(_qParentInv, _qTargetWorld);

  if (weight >= 0.999) {
    bone.quaternion.copy(_qTargetLocal);
  } else {
    _qAnim.copy(bone.quaternion);
    bone.quaternion.copy(_qAnim).slerp(_qTargetLocal, weight);
  }
  bone.updateWorldMatrix(false, true);
}

/**
 * Applies an additive rotation around `axisLocal` (in `root`'s frame: +X left/pitch, +Y up/yaw, +Z fwd/roll)
 * to `boneName`, blended by `weight`.
 */
export function rotateBoneInRootFrame(
  root: THREE.Object3D,
  bones: Map<string, THREE.Object3D>,
  boneName: string,
  axisLocal: [number, number, number],
  angleRad: number,
  weight = 1
): void {
  if (weight <= 0.001 || Math.abs(angleRad) < 1e-4) return;
  const bone = bones.get(boneName);
  if (!bone || !bone.parent) return;

  root.getWorldQuaternion(_qRoot);
  _vAxis.set(axisLocal[0], axisLocal[1], axisLocal[2]).normalize().applyQuaternion(_qRoot);
  _qDelta.setFromAxisAngle(_vAxis, angleRad * weight);

  bone.updateWorldMatrix(true, false);
  bone.getWorldQuaternion(_qBone);
  _qTargetWorld.multiplyQuaternions(_qDelta, _qBone);
  bone.parent.getWorldQuaternion(_qParentInv).invert();
  bone.quaternion.multiplyQuaternions(_qParentInv, _qTargetWorld);
  bone.updateWorldMatrix(false, true);
}

/* ------------------------------------------------------------------ seated / carjack bone poses */

/**
 * Poses any Munich Trachten NPC into a natural seated driving posture (legs bent forward,
 * spine slightly reclined against seatback, both hands on the steering wheel).
 * `steer` tilts the hands subtly with steering; `alarmWeight` (0..1) whips the head left
 * toward the driver's door and pulls arms slightly back in shock as the player opens the door.
 */
export function applySeatedDriverPose(
  avatar: NpcAvatar,
  steer = 0,
  headLookYaw = 0,
  alarmWeight = 0,
  weight = 1
): void {
  if (weight <= 0.001) return;
  const root = avatar.root;
  const bones = avatar.bones as Map<string, THREE.Object3D>;
  root.updateMatrixWorld(true);

  const s = THREE.MathUtils.clamp(steer, -0.6, 0.6);
  const alarm = THREE.MathUtils.clamp(alarmWeight, 0, 1);

  // Subtle recline against the seat back (leans slightly away/back when alarmed)
  rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], THREE.MathUtils.degToRad(-9 - alarm * 6), weight);
  rotateBoneInRootFrame(root, bones, 'Spine1', [1, 0, 0], THREE.MathUtils.degToRad(-4), weight);

  // Seated legs: thighs forward, knees bent down toward pedals
  aimBoneInRootFrame(root, bones, 'LeftUpLeg', 'LeftLeg', [0.09, -0.05, 1], weight);
  aimBoneInRootFrame(root, bones, 'RightUpLeg', 'RightLeg', [-0.09, -0.05, 1], weight);
  aimBoneInRootFrame(root, bones, 'LeftLeg', 'LeftFoot', [0.02, -0.82, 0.56], weight);
  aimBoneInRootFrame(root, bones, 'RightLeg', 'RightFoot', [-0.02, -0.82, 0.56], weight);

  // Hands gripping steering wheel (shift slightly with steer; recoil slightly when alarmed)
  const lLift = -0.44 - s * 0.22 + alarm * 0.22;
  const rLift = -0.44 + s * 0.22 + alarm * 0.14;
  aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [0.16 + alarm * 0.15, lLift, 0.86 - alarm * 0.25], weight);
  aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [-0.26, 0.16 + alarm * 0.35, 0.96 - alarm * 0.2], weight);
  aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.16, rLift, 0.86 - alarm * 0.12], weight);
  aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [0.26, 0.16 + alarm * 0.2, 0.96], weight);

  // Head looks ahead (or whips left toward the carjacker at the driver's window!)
  const yaw = headLookYaw + alarm * 1.02; // +Y yaw turns head toward +X (left / driver door)
  rotateBoneInRootFrame(root, bones, 'Neck', [0, 1, 0], yaw * 0.38, weight);
  rotateBoneInRootFrame(root, bones, 'Head', [0, 1, 0], yaw * 0.62, weight);
  rotateBoneInRootFrame(root, bones, 'Head', [1, 0, 0], THREE.MathUtils.degToRad(4 - alarm * 8), weight);
}

/**
 * Dynamic GTA "yanked out of the driver's seat" pose for pull progress `u` in [0, 1]:
 * blends from seated -> sprawling/flailing sideways out of the door -> catching balance on feet.
 */
export function applyYankedOutPose(avatar: NpcAvatar, u: number): void {
  const root = avatar.root;
  const bones = avatar.bones as Map<string, THREE.Object3D>;
  root.updateMatrixWorld(true);

  // Seated pose releases cleanly over the first half of the pull
  const seatedW = 1 - smoothstep(0.05, 0.58, u);
  if (seatedW > 0.01) {
    applySeatedDriverPose(avatar, 0, 0, 1, seatedW);
  }

  // Flail & torso whip peaks mid-pull (u ~ 0.45) and eases as feet plant near u = 1
  const flailW = Math.sin(Math.min(1, u) * Math.PI);
  if (flailW > 0.01) {
    // Lean back & twist away from the grab
    rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], -0.24 * flailW, 1);
    rotateBoneInRootFrame(root, bones, 'Spine1', [0, 0, 1], -0.18 * flailW, 1);
    rotateBoneInRootFrame(root, bones, 'Spine2', [0, 1, 0], 0.28 * flailW, 1);

    // Bent defensive elbows (never stiff straight arms) while stumbling clear of the door
    aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [0.58, -0.22, 0.56], flailW * 0.85);
    aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [0.22, 0.52, 0.78], flailW * 0.85);
    aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.56, -0.18, 0.62], flailW * 0.85);
    aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [-0.18, 0.48, 0.82], flailW * 0.85);

    // Legs step downward onto the street as they clear the door sill
    const legDownW = smoothstep(0.25, 0.85, u) * (1 - smoothstep(0.82, 1.0, u));
    if (legDownW > 0.01) {
      aimBoneInRootFrame(root, bones, 'LeftUpLeg', 'LeftLeg', [0.16, -0.82, 0.54], legDownW * 0.7);
      aimBoneInRootFrame(root, bones, 'RightUpLeg', 'RightLeg', [-0.14, -0.92, 0.36], legDownW * 0.7);
      aimBoneInRootFrame(root, bones, 'LeftLeg', 'LeftFoot', [0.08, -0.95, -0.25], legDownW * 0.65);
    }

    // Head whips toward the car/player
    rotateBoneInRootFrame(root, bones, 'Head', [0, 1, 0], 0.44 * flailW, 1);
  }
}

/**
 * Procedural bone overlay for the player character (Gavin) during vehicle entry & GTA carjacking:
 * - 'openDoor': reaches left hand to the driver's door handle, grips it, and pulls the door smoothly open
 * - 'reach': leans toward the open cabin, both arms reaching forward with bent elbows to grab the driver
 * - 'yank': twists torso and pulls both bent arms powerfully back toward chest/hip (no stiff T-pose)
 * - 'climb': ducks head & bends knees smoothly while sliding into the driver's seat and pulling door shut
 */
export function applyPlayerCarjackPose(
  root: THREE.Object3D,
  bones: Map<string, THREE.Object3D>,
  phase: 'openDoor' | 'reach' | 'yank' | 'climb',
  phaseT: number
): void {
  const t = THREE.MathUtils.clamp(phaseT, 0, 1);
  root.updateMatrixWorld(true);

  if (phase === 'openDoor') {
    // 0.00 -> 0.28: reach left hand (+X side, toward A-pillar/handle) forward onto the door handle
    // 0.28 -> 1.00: pull handle outward & slightly left as the 3D door swings open from 0° -> 62°
    const reachIn = smoothstep(0, 0.28, t);
    const pullOpen = smoothstep(0.26, 0.96, t);
    const settle = 1 - smoothstep(0.90, 1.0, t) * 0.25;
    const w = reachIn * settle;
    if (w <= 0.01) return;

    // Slight forward lean to grip handle, then lean slightly back & open chest as door swings out
    const spinePitch = THREE.MathUtils.lerp(0.14, -0.04, pullOpen);
    const spineTwist = THREE.MathUtils.lerp(0.10, -0.26, pullOpen);
    rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], spinePitch * w, 1);
    rotateBoneInRootFrame(root, bones, 'Spine1', [0, 1, 0], spineTwist * w, 1);
    rotateBoneInRootFrame(root, bones, 'Head', [0, 1, 0], 0.14 * pullOpen * w, 1);

    // Left arm grips door handle and sweeps outward along the opening door arc
    const lArmX = THREE.MathUtils.lerp(0.16, 0.56, pullOpen);
    const lArmY = THREE.MathUtils.lerp(-0.28, -0.24, pullOpen);
    const lArmZ = THREE.MathUtils.lerp(0.94, 0.44, pullOpen);
    const lForeX = THREE.MathUtils.lerp(-0.14, 0.22, pullOpen);
    const lForeY = THREE.MathUtils.lerp(-0.08, 0.14, pullOpen);
    const lForeZ = THREE.MathUtils.lerp(0.98, 0.88, pullOpen);
    aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [lArmX, lArmY, lArmZ], w);
    aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [lForeX, lForeY, lForeZ], w);

    // Right arm relaxes naturally slightly back for athletic balance
    aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.26, -0.92, 0.18 - pullOpen * 0.16], w * 0.55);
    aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [-0.14, -0.68, 0.55], w * 0.45);
    return;
  }

  if (phase === 'reach') {
    const w = smoothstep(0, 0.75, t);
    rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], 0.24 * w, 1);
    rotateBoneInRootFrame(root, bones, 'Spine1', [1, 0, 0], 0.14 * w, 1);
    aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [0.22, -0.24, 0.94], w);
    aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [-0.26, 0.14, 0.95], w);
    aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.22, -0.22, 0.94], w);
    aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [0.26, 0.16, 0.95], w);
    return;
  }

  if (phase === 'yank') {
    // Two-handed jacket-grab yank: bent elbows pull decisively back past Gavin's right/left hip
    const pull = smoothstep(0, 0.72, t);
    const release = 1 - smoothstep(0.76, 1.0, t);
    const w = release;
    if (w <= 0.01) return;

    // Lean back & twist torso as Gavin hauls the driver out past him
    const pitch = THREE.MathUtils.lerp(0.24, -0.16, pull);
    const twist = THREE.MathUtils.lerp(0.0, 0.52, pull);
    rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], pitch * w, 1);
    rotateBoneInRootFrame(root, bones, 'Spine1', [0, 1, 0], twist * w, 1);

    // Keep upper arms close to body with strongly bent pulling forearms (natural athletic yank!)
    const lArmX = THREE.MathUtils.lerp(0.22, 0.42, pull);
    const lArmY = THREE.MathUtils.lerp(-0.24, -0.42, pull);
    const lArmZ = THREE.MathUtils.lerp(0.94, 0.22, pull);
    const lForeX = THREE.MathUtils.lerp(-0.26, -0.15, pull);
    const lForeY = THREE.MathUtils.lerp(0.14, 0.36, pull);
    const lForeZ = THREE.MathUtils.lerp(0.95, 0.78, pull);

    const rArmX = THREE.MathUtils.lerp(-0.22, -0.34, pull);
    const rArmY = THREE.MathUtils.lerp(-0.22, -0.45, pull);
    const rArmZ = THREE.MathUtils.lerp(0.94, 0.18, pull);
    const rForeX = THREE.MathUtils.lerp(0.26, 0.18, pull);
    const rForeY = THREE.MathUtils.lerp(0.16, 0.32, pull);
    const rForeZ = THREE.MathUtils.lerp(0.95, 0.80, pull);

    aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [lArmX, lArmY, lArmZ], w);
    aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [lForeX, lForeY, lForeZ], w);
    aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [rArmX, rArmY, rArmZ], w);
    aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [rForeX, rForeY, rForeZ], w);
    return;
  }

  // 'climb': duck head and crouch smoothly as Gavin gets into the driver's seat and pulls door shut
  const duck = smoothstep(0.08, 0.65, t);
  const shutPull = smoothstep(0.58, 0.94, t);
  rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], (0.34 - shutPull * 0.14) * duck, 1);
  rotateBoneInRootFrame(root, bones, 'Spine1', [1, 0, 0], (0.22 - shutPull * 0.10) * duck, 1);
  rotateBoneInRootFrame(root, bones, 'Head', [1, 0, 0], (0.18 - shutPull * 0.10) * duck, 1);
  aimBoneInRootFrame(root, bones, 'LeftUpLeg', 'LeftLeg', [0.15, -0.45, 0.88], duck * 0.78);
  aimBoneInRootFrame(root, bones, 'RightUpLeg', 'RightLeg', [-0.12, -0.52, 0.84], duck * 0.72);
  aimBoneInRootFrame(root, bones, 'LeftLeg', 'LeftFoot', [0.05, -0.88, 0.46], duck * 0.7);
  aimBoneInRootFrame(root, bones, 'RightLeg', 'RightFoot', [-0.05, -0.88, 0.46], duck * 0.7);
  // Left arm reaches slightly out toward the door handle and pulls it inward as the door swings shut
  const closeArmX = THREE.MathUtils.lerp(0.46, 0.16, shutPull);
  const closeArmZ = THREE.MathUtils.lerp(0.62, 0.86, shutPull);
  aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [closeArmX, -0.34, closeArmZ], duck * 0.82);
  aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [-0.18, 0.08, 0.94], duck * 0.72);
  aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.22, -0.4, 0.88], duck * 0.75);
}

/* ------------------------------------------------------------------ angry & calming gestures */

/**
 * Applies unmistakable GTA-style angry body language onto a Mixamo NPC skeleton AFTER mixer.update:
 * Cycles smoothly between:
 *   0. "WTF?!" both arms thrown up & out with exasperated head shake
 *   1. Angry fist-shake (right arm raised high pumping emphatically)
 *   2. Furious pointing & shouting directly at the stolen car
 */
export function applyAngryGesturePose(avatar: NpcAvatar, time: number, intensity: number): void {
  const w = THREE.MathUtils.clamp(intensity, 0, 1);
  if (w <= 0.005) return;

  const root = avatar.root;
  const bones = avatar.bones as Map<string, THREE.Object3D>;
  root.updateMatrixWorld(true);

  // Cycle through 3 distinct expressive gestures (~2.3 s each) with smooth crossfades
  const cyclePeriod = 2.35;
  const phase = (time / cyclePeriod) % 3;
  const gest0 = Math.max(0, 1 - Math.abs(phase - 0.5) * 1.45); // WTF hands up
  const gest1 = Math.max(0, 1 - Math.abs(phase - 1.5) * 1.45); // Fist shake
  const gest2 = Math.max(0, 1 - Math.abs(phase - 2.5) * 1.45); // Angry pointing
  const normSum = gest0 + gest1 + gest2;
  const g0 = normSum > 1e-4 ? gest0 / normSum : 1;
  const g1 = normSum > 1e-4 ? gest1 / normSum : 0;
  const g2 = normSum > 1e-4 ? gest2 / normSum : 0;

  // Aggressive forward lean + shouting torso bob
  const shoutBob = Math.sin(time * 9.5) * 0.045;
  rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], (0.14 + shoutBob) * w, 1);
  rotateBoneInRootFrame(root, bones, 'Spine2', [0, 1, 0], Math.sin(time * 3.8) * 0.14 * w, 1);

  // Animated head shake & angry glare
  const headShake = Math.sin(time * 10.5) * 0.24 * (0.4 + 0.6 * g0) + Math.sin(time * 5.2) * 0.10;
  const headNod = Math.sin(time * 8.4) * 0.11 * (g1 + g2);
  rotateBoneInRootFrame(root, bones, 'Neck', [0, 1, 0], headShake * 0.35 * w, 1);
  rotateBoneInRootFrame(root, bones, 'Head', [0, 1, 0], headShake * 0.65 * w, 1);
  rotateBoneInRootFrame(root, bones, 'Head', [1, 0, 0], (-0.06 + headNod) * w, 1);

  // Blend target limb directions across the 3 gestures for buttery smooth transitions
  const pump = Math.sin(time * 14.0);
  const jab = Math.sin(time * 11.5);
  const wtfSway = Math.sin(time * 7.2);

  // Right arm (upper + forearm)
  const rArmX = g0 * -0.78 + g1 * (-0.36 + pump * 0.08) + g2 * -0.18;
  const rArmY = g0 * (0.18 + wtfSway * 0.14) + g1 * (0.68 + pump * 0.22) + g2 * (0.28 + jab * 0.12);
  const rArmZ = g0 * 0.58 + g1 * 0.56 + g2 * 0.94;

  const rForeX = g0 * (-0.65 - wtfSway * 0.12) + g1 * -0.18 + g2 * -0.06;
  const rForeY = g0 * (0.68 + wtfSway * 0.16) + g1 * (0.94 + pump * 0.18) + g2 * (0.18 + jab * 0.16);
  const rForeZ = g0 * 0.42 + g1 * (0.38 + pump * 0.18) + g2 * 0.98;

  // Left arm (upper + forearm)
  const lArmX = g0 * 0.78 + g1 * 0.44 + g2 * 0.62;
  const lArmY = g0 * (0.20 - wtfSway * 0.14) + g1 * -0.58 + g2 * (-0.12 - jab * 0.10);
  const lArmZ = g0 * 0.58 + g1 * 0.35 + g2 * 0.68;

  const lForeX = g0 * (0.65 + wtfSway * 0.12) + g1 * -0.35 + g2 * 0.45;
  const lForeY = g0 * (0.68 - wtfSway * 0.16) + g1 * -0.25 + g2 * (0.35 - jab * 0.12);
  const lForeZ = g0 * 0.42 + g1 * 0.55 + g2 * 0.75;

  aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [rArmX, rArmY, rArmZ], w * 0.92);
  aimBoneInRootFrame(root, bones, 'RightForeArm', 'RightHand', [rForeX, rForeY, rForeZ], w * 0.92);
  aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [lArmX, lArmY, lArmZ], w * 0.88);
  aimBoneInRootFrame(root, bones, 'LeftForeArm', 'LeftHand', [lForeX, lForeY, lForeZ], w * 0.88);
}

/**
 * Calming-down sigh / resigned head-shake & shoulder drop (progress `u` in [0, 1]).
 */
export function applyCalmingPose(avatar: NpcAvatar, u: number, angryEndTime: number): void {
  const root = avatar.root;
  const bones = avatar.bones as Map<string, THREE.Object3D>;

  // First 45%: angry arms ease smoothly back down
  const angerFade = 1 - smoothstep(0.0, 0.48, u);
  if (angerFade > 0.01) {
    applyAngryGesturePose(avatar, angryEndTime + u * 0.5, angerFade);
  }

  // Middle: resigned slow head shake ("unbelievable...") + brief tired shrug
  const resignW = Math.sin(THREE.MathUtils.clamp((u - 0.18) / 0.72, 0, 1) * Math.PI);
  if (resignW > 0.01) {
    root.updateMatrixWorld(true);
    const slowShake = Math.sin(u * Math.PI * 3.0) * 0.28 * resignW;
    rotateBoneInRootFrame(root, bones, 'Head', [0, 1, 0], slowShake, 1);
    rotateBoneInRootFrame(root, bones, 'Head', [1, 0, 0], 0.10 * resignW, 1);
    // Subtle shoulder rise & exhale drop
    const shrug = Math.sin(THREE.MathUtils.clamp((u - 0.2) / 0.45, 0, 1) * Math.PI);
    if (shrug > 0.01) {
      rotateBoneInRootFrame(root, bones, 'LeftShoulder', [0, 0, 1], -0.14 * shrug, 1);
      rotateBoneInRootFrame(root, bones, 'RightShoulder', [0, 0, 1], 0.14 * shrug, 1);
    }
  }
}

/* ------------------------------------------------------------------ post-carjack NPC state machine */

export type EjectedPhase = 'stumble' | 'angry' | 'calming' | 'rejoining';

export interface EjectedTarget {
  x: number;
  z: number;
  speedMs: number;
}

export interface EjectedStepOutput {
  x: number;
  z: number;
  yaw: number;
  /** Signed Mixamo walk clip speed (< 0 = backward steps, 0 = idle, > 0 = forward walk) */
  gaitSpeed: number;
  phase: EjectedPhase;
  /** Non-null when the NPC should play an angry vocal outburst this frame */
  shoutNow: boolean;
  /** Non-null on the exact frame the NPC reaches the sidewalk and is ready to become a normal PedestrianWalker */
  joinedSpot: { edge: WalkEdge; fraction: number } | null;
}

/**
 * Self-contained post-carjack behavioral controller for a Trachten NPC pulled out of a car:
 *   stumble (0.55 s) -> angry (6.5–8.5 s) -> calming (2.2 s) -> rejoining sidewalk -> normal passant
 */
export class EjectedDriverBehavior {
  public phase: EjectedPhase = 'stumble';
  public phaseTime = 0;
  public x: number;
  public z: number;
  public yaw: number;

  private velX: number;
  private velZ: number;
  private readonly angryDuration: number;
  private farFromCarTimer = 0;
  private chaseTimer = 0;
  private shoutedAgain = false;
  private angryEndTime = 0;
  private readonly cruiseSpeed: number;
  private rejoinTarget: { edge: WalkEdge; fraction: number; x: number; z: number } | null = null;
  private speed = 0;

  constructor(
    startX: number,
    startZ: number,
    startYaw: number,
    pushVelX: number,
    pushVelZ: number,
    rng: () => number
  ) {
    this.x = startX;
    this.z = startZ;
    this.yaw = startYaw;
    this.velX = pushVelX;
    this.velZ = pushVelZ;
    this.angryDuration = 6.5 + rng() * 2.0;
    this.cruiseSpeed = NPC_WALK_SPEED_MIN + rng() * (NPC_WALK_SPEED_MAX - NPC_WALK_SPEED_MIN);
  }

  public step(
    dt: number,
    target: EjectedTarget | null,
    net: PedestrianNetwork | null,
    obstacles: DynamicObstacle[]
  ): EjectedStepOutput {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    this.phaseTime += clampedDt;

    let gaitSpeed = 0;
    let shoutNow = false;
    let joinedSpot: { edge: WalkEdge; fraction: number } | null = null;

    if (this.phase === 'stumble') {
      // Decelerate outward stumble with crisp reverse footsteps while turning to face the car
      const prevX = this.x;
      const prevZ = this.z;
      const nextX = this.x + this.velX * clampedDt;
      const nextZ = this.z + this.velZ * clampedDt;
      const clearOfBuilding = !net || net.input.isClearOfBuildings(nextX, nextZ, 0.45);
      if (clearOfBuilding) {
        this.x = nextX;
        this.z = nextZ;
      } else {
        this.velX *= 0.2;
        this.velZ *= 0.2;
      }
      const drag = Math.exp(-3.8 * clampedDt);
      this.velX *= drag;
      this.velZ *= drag;

      if (target) {
        const wantYaw = Math.atan2(target.x - this.x, target.z - this.z);
        const dy = wrapAngle(wantYaw - this.yaw);
        this.yaw = wrapAngle(this.yaw + dy * Math.min(1, 8.0 * clampedDt));
      }

      const stepSpeed = clampedDt > 1e-5 ? Math.hypot(this.x - prevX, this.z - prevZ) / clampedDt : 0;
      gaitSpeed = stepSpeed > 0.14 ? -Math.min(2.2, Math.max(0.8, stepSpeed * 1.15)) : 0;

      if (this.phaseTime >= 0.55) {
        this.phase = 'angry';
        this.phaseTime = 0;
      }
    } else if (this.phase === 'angry') {
      let targetSpeed = 0;
      if (target) {
        const dx = target.x - this.x;
        const dz = target.z - this.z;
        const dist = Math.hypot(dx, dz);
        const wantYaw = Math.atan2(dx, dz);
        const dy = wrapAngle(wantYaw - this.yaw);
        this.yaw = wrapAngle(this.yaw + dy * Math.min(1, 7.5 * clampedDt));

        // Track if the stolen car drove far away (no need to yell at an empty street forever)
        if (dist > 22) {
          this.farFromCarTimer += clampedDt;
        } else {
          this.farFromCarTimer = 0;
        }

        // Storm up close to the driver's window if stopped nearby, or briefly jog after it as it pulls away
        if (dist > 2.35 && dist < 11.5) {
          if (target.speedMs < 2.2) {
            targetSpeed = 1.55;
          } else if (this.chaseTimer < 2.2) {
            this.chaseTimer += clampedDt;
            targetSpeed = 2.4;
          }
        } else if (dist < 1.85 && dist > 1e-4) {
          // Maintain safe clearance outside the car's door so the NPC never clips inside
          const push = (1.85 - dist) * Math.min(1, 8 * clampedDt);
          const nx = -dx / dist;
          const nz = -dz / dist;
          const cx = this.x + nx * push;
          const cz = this.z + nz * push;
          if (!net || net.input.isClearOfBuildings(cx, cz, 0.45)) {
            this.x = cx;
            this.z = cz;
          }
        }

        // Second angry vocal shout mid-rant if still within earshot
        if (!this.shoutedAgain && this.phaseTime >= 2.5 && dist < 19) {
          this.shoutedAgain = true;
          shoutNow = true;
        }
      }

      // Smoothly integrate angry pacing speed
      const accel = targetSpeed > this.speed ? 4.5 : 6.0;
      this.speed += THREE.MathUtils.clamp(targetSpeed - this.speed, -accel * clampedDt, accel * clampedDt);
      if (this.speed > 0.08) {
        const fx = Math.sin(this.yaw);
        const fz = Math.cos(this.yaw);
        const nx = this.x + fx * this.speed * clampedDt;
        const nz = this.z + fz * this.speed * clampedDt;
        const blockedByCar = target && Math.hypot(nx - target.x, nz - target.z) < 2.15;
        const blockedByBldg = net && !net.input.isClearOfBuildings(nx, nz, 0.5);
        if (!blockedByCar && !blockedByBldg) {
          this.x = nx;
          this.z = nz;
          gaitSpeed = this.speed;
        } else {
          this.speed = 0;
        }
      }

      if (this.phaseTime >= this.angryDuration || this.farFromCarTimer >= 2.6) {
        this.angryEndTime = this.phaseTime;
        this.phase = 'calming';
        this.phaseTime = 0;
        this.speed = 0;
      }
    } else if (this.phase === 'calming') {
      // Slow down, calm down, then glance toward the nearest sidewalk before walking away
      this.speed = Math.max(0, this.speed - 5 * clampedDt);
      if (!this.rejoinTarget && net) {
        this.rejoinTarget = net.findNearestWalkableSpot(this.x, this.z);
      }
      if (this.phaseTime > 1.35 && this.rejoinTarget) {
        const wantYaw = Math.atan2(this.rejoinTarget.x - this.x, this.rejoinTarget.z - this.z);
        const dy = wrapAngle(wantYaw - this.yaw);
        this.yaw = wrapAngle(this.yaw + dy * Math.min(1, 3.2 * clampedDt));
      }
      if (this.phaseTime >= 2.2) {
        this.phase = 'rejoining';
        this.phaseTime = 0;
      }
    } else if (this.phase === 'rejoining') {
      if (!this.rejoinTarget && net) {
        this.rejoinTarget = net.findNearestWalkableSpot(this.x, this.z);
      }
      if (!this.rejoinTarget) {
        // No network available: just stand calmly
        gaitSpeed = 0;
      } else {
        const dx = this.rejoinTarget.x - this.x;
        const dz = this.rejoinTarget.z - this.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.65 || this.phaseTime > 14.0) {
          joinedSpot = { edge: this.rejoinTarget.edge, fraction: this.rejoinTarget.fraction };
        } else {
          const wantYaw = Math.atan2(dx, dz);
          const dy = wrapAngle(wantYaw - this.yaw);
          const maxTurn = 3.6 * clampedDt;
          this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(dy, -maxTurn, maxTurn));

          // Yield politely if a moving/parked car is directly in our path to the sidewalk
          const fx = Math.sin(this.yaw);
          const fz = Math.cos(this.yaw);
          let targetSpeed = this.cruiseSpeed;
          for (let i = 0; i < obstacles.length; i++) {
            const o = obstacles[i];
            if (!o.isVehicle) continue;
            const rx = o.x - this.x;
            const rz = o.z - this.z;
            const d2 = rx * rx + rz * rz;
            if (d2 > 16) continue;
            const along = rx * fx + rz * fz;
            const side = Math.abs(rx * -fz + rz * fx);
            if (along > 0.2 && along < o.r + 1.1 && side < o.r + 0.35) {
              // Step slightly around the car instead of freezing forever
              const sideSign = rx * -fz + rz * fx >= 0 ? -1 : 1;
              this.yaw = wrapAngle(this.yaw + sideSign * 2.2 * clampedDt);
              targetSpeed = this.cruiseSpeed * 0.55;
              break;
            }
          }

          const accel = targetSpeed > this.speed ? 2.2 : 3.8;
          this.speed += THREE.MathUtils.clamp(targetSpeed - this.speed, -accel * clampedDt, accel * clampedDt);

          const stepLen = Math.min(dist, this.speed * clampedDt);
          const nx = this.x + Math.sin(this.yaw) * stepLen;
          const nz = this.z + Math.cos(this.yaw) * stepLen;
          if (!net || net.input.isClearOfBuildings(nx, nz, 0.42)) {
            this.x = nx;
            this.z = nz;
            gaitSpeed = this.speed;
          } else {
            // Reached edge next to building -> join the sidewalk edge cleanly
            joinedSpot = { edge: this.rejoinTarget.edge, fraction: this.rejoinTarget.fraction };
          }
        }
      }
    }

    return {
      x: this.x,
      z: this.z,
      yaw: this.yaw,
      gaitSpeed,
      phase: this.phase,
      shoutNow,
      joinedSpot,
    };
  }

  /** Applies the matching upper-body bone overlay for the current emotional phase AFTER mixer.update */
  public applyBonePose(avatar: NpcAvatar): void {
    if (this.phase === 'stumble') {
      const k = 1 - smoothstep(0.15, 0.55, this.phaseTime);
      if (k > 0.01) {
        const root = avatar.root;
        const bones = avatar.bones as Map<string, THREE.Object3D>;
        root.updateMatrixWorld(true);
        rotateBoneInRootFrame(root, bones, 'Spine', [1, 0, 0], -0.18 * k, 1);
        aimBoneInRootFrame(root, bones, 'LeftArm', 'LeftForeArm', [0.65, -0.1, 0.72], k * 0.75);
        aimBoneInRootFrame(root, bones, 'RightArm', 'RightForeArm', [-0.65, -0.1, 0.72], k * 0.75);
      }
    } else if (this.phase === 'angry') {
      const rampIn = smoothstep(0.0, 0.28, this.phaseTime);
      applyAngryGesturePose(avatar, this.phaseTime, rampIn);
    } else if (this.phase === 'calming') {
      applyCalmingPose(avatar, THREE.MathUtils.clamp(this.phaseTime / 2.2, 0, 1), this.angryEndTime);
    }
  }
}
