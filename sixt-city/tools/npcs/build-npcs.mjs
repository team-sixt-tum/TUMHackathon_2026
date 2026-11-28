// Builds rigged (Mixamo skeleton), lightweight Munich NPC models from static humanoid GLBs:
//   node tools/npcs/build-npcs.mjs <raw_npcs_dir>
//
// Expects: NPCgirl1.glb, NPCgirl2.glb, NPCmiddleagedman.glb, npcman2.glb
// Output:  public/models/npcs/{npc-girl-1,npc-girl-2,npc-man-1,npc-man-2}.glb
//
// Pipeline (mirroring tools/police/build-police-walkers.mjs & build-police-officer.mjs):
// - Bake world transforms, orient +Z forward, normalize height (feet at y = 0, centered XZ)
// - Simplify heavy scans (e.g. NPCgirl1 193k -> ~22k tris) with meshoptimizer
// - Strip KHR_materials_unlit & convert spec-gloss -> metal-roughness PBR
// - Resize textures via macOS sips (1024 px body / 512 px detail)
// - Construct a Mixamo-compatible 23-bone skeleton matching each model's exact rest pose
//   (T-pose / A-pose), compute anatomically partitioned smooth skin weights & inverseBindMatrices
//   so Three.js SkeletonUtils.retargetClip plays public/models/character/mixamo_anims.glb cleanly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, metalRough, prune, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(here, '../../public/models/npcs');
const srcDir = process.argv[2];
if (!srcDir || !fs.existsSync(srcDir)) {
  console.error('usage: node tools/npcs/build-npcs.mjs <raw_npcs_dir>');
  process.exit(1);
}

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/* ------------------------------------------------------------------ 3D math helpers */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Distance from point p to segment [a, b], plus segment parameter t in [0, 1] */
function distToSeg(p, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 1e-8 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
  const proj = add(a, mul(ab, t));
  return { d: len(sub(p, proj)), t };
}

/** Column-major 4x4 matrix from orthonormal basis (X, Y, Z) and translation P */
function mat4FromBasis(X, Y, Z, P) {
  return [
    X[0], X[1], X[2], 0,
    Y[0], Y[1], Y[2], 0,
    Z[0], Z[1], Z[2], 0,
    P[0], P[1], P[2], 1,
  ];
}

/** Invert rigid-body 4x4 matrix (orthonormal 3x3 rotation + translation) */
function invertRigidMat4(m) {
  const r00 = m[0], r01 = m[4], r02 = m[8];
  const r10 = m[1], r11 = m[5], r12 = m[9];
  const r20 = m[2], r21 = m[6], r22 = m[10];
  const tx = m[12], ty = m[13], tz = m[14];
  const itx = -(r00 * tx + r10 * ty + r20 * tz);
  const ity = -(r01 * tx + r11 * ty + r21 * tz);
  const itz = -(r02 * tx + r12 * ty + r22 * tz);
  return [
    r00, r01, r02, 0,
    r10, r11, r12, 0,
    r20, r21, r22, 0,
    itx, ity, itz, 1,
  ];
}

/** Multiply two column-major 4x4 matrices */
function mulMat4(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** Extract unit quaternion [x, y, z, w] from upper-left 3x3 of column-major 4x4 matrix */
function mat4ToQuat(m) {
  const m00 = m[0], m01 = m[4], m02 = m[8];
  const m10 = m[1], m11 = m[5], m12 = m[9];
  const m20 = m[2], m21 = m[6], m22 = m[10];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

/** Build Mixamo-convention orthonormal basis with Y along `dirY`, X close to `hintX`, Z = X x Y */
function basisFromYHintX(dirY, hintX) {
  const Y = norm(dirY);
  // Orthogonalize hintX against Y
  const X = norm(sub(hintX, mul(Y, dot(hintX, Y))));
  const Z = norm(cross(X, Y));
  return [X, Y, Z];
}

/* ------------------------------------------------------------------ NPC definitions */

// Per-model calibrated anatomical joint landmarks (in normalized meters: feet y=0, +Z forward, +X left)
const SPECS = [
  {
    src: 'NPCgirl1.glb',
    out: 'npc-girl-1.glb',
    targetH: 1.70,
    flipZ: false,
    simplifyRatio: 0.12, // 193k -> ~23k tris
    splitGirl1Body: true,
    skirt: false,
    torsoHalfW: 0.16,
    armpitY: 1.24,
    crotchY: 0.65,
    joints: {
      Hips: [0, 0.87, -0.01],
      Spine: [0, 0.99, -0.01],
      Spine1: [0, 1.12, -0.01],
      Spine2: [0, 1.26, -0.02],
      Neck: [0, 1.42, -0.02],
      Head: [0, 1.49, -0.01],
      HeadTop_End: [0, 1.70, -0.01],
      LeftShoulder: [0.06, 1.38, -0.02],
      LeftArm: [0.18, 1.36, -0.03],
      LeftForeArm: [0.40, 1.31, -0.02],
      LeftHand: [0.58, 1.26, 0.02],
      LeftHandTip: [0.69, 1.24, 0.02],
      LeftUpLeg: [0.11, 0.83, -0.01],
      LeftLeg: [0.11, 0.45, -0.01],
      LeftFoot: [0.11, 0.09, -0.01],
      LeftToeBase: [0.11, 0.02, 0.12],
      LeftToeEnd: [0.11, 0.02, 0.19],
    },
  },
  {
    src: 'NPCgirl2.glb',
    out: 'npc-girl-2.glb',
    targetH: 1.72,
    flipZ: false,
    simplifyRatio: 1.0,
    splitGirl1Body: false,
    skirt: true,
    skirtBottomY: 0.61,
    torsoHalfW: 0.155,
    armpitY: 1.21,
    crotchY: 0.72,
    joints: {
      Hips: [0, 0.90, -0.01],
      Spine: [0, 1.02, -0.01],
      Spine1: [0, 1.15, -0.01],
      Spine2: [0, 1.28, -0.01],
      Neck: [0, 1.43, -0.01],
      Head: [0, 1.50, 0.00],
      HeadTop_End: [0, 1.72, 0.00],
      LeftShoulder: [0.06, 1.39, -0.01],
      LeftArm: [0.17, 1.35, -0.01],
      LeftForeArm: [0.34, 1.17, -0.02],
      LeftHand: [0.49, 1.00, -0.01],
      LeftHandTip: [0.58, 0.91, -0.01],
      LeftUpLeg: [0.09, 0.85, -0.01],
      LeftLeg: [0.09, 0.46, -0.01],
      LeftFoot: [0.09, 0.10, -0.01],
      LeftToeBase: [0.09, 0.02, 0.12],
      LeftToeEnd: [0.09, 0.02, 0.19],
    },
  },
  {
    src: 'NPCmiddleagedman.glb',
    out: 'npc-man-1.glb',
    targetH: 1.82,
    flipZ: false,
    simplifyRatio: 0.72, // 31k -> ~22k tris
    splitGirl1Body: false,
    skirt: false,
    torsoHalfW: 0.195,
    armpitY: 1.27,
    crotchY: 0.75,
    joints: {
      Hips: [0, 0.95, -0.03],
      Spine: [0, 1.08, -0.03],
      Spine1: [0, 1.22, -0.04],
      Spine2: [0, 1.36, -0.04],
      Neck: [0, 1.52, -0.03],
      Head: [0, 1.59, -0.02],
      HeadTop_End: [0, 1.82, -0.02],
      LeftShoulder: [0.07, 1.47, -0.04],
      LeftArm: [0.20, 1.41, -0.05],
      LeftForeArm: [0.35, 1.20, -0.06],
      LeftHand: [0.48, 0.98, -0.04],
      LeftHandTip: [0.58, 0.87, -0.02],
      LeftUpLeg: [0.115, 0.90, -0.03],
      LeftLeg: [0.115, 0.48, -0.03],
      LeftFoot: [0.115, 0.10, -0.03],
      LeftToeBase: [0.115, 0.02, 0.12],
      LeftToeEnd: [0.115, 0.02, 0.19],
    },
  },
  {
    src: 'npcman2.glb',
    out: 'npc-man-2.glb',
    targetH: 1.80,
    flipZ: true, // model faces -Z in source -> rotate 180 deg around Y
    simplifyRatio: 1.0,
    splitGirl1Body: false,
    skirt: false,
    torsoHalfW: 0.20,
    armpitY: 1.25,
    crotchY: 0.72,
    joints: {
      Hips: [0, 0.92, -0.01],
      Spine: [0, 1.05, -0.01],
      Spine1: [0, 1.19, -0.02],
      Spine2: [0, 1.33, -0.02],
      Neck: [0, 1.49, -0.01],
      Head: [0, 1.56, 0.00],
      HeadTop_End: [0, 1.80, 0.00],
      LeftShoulder: [0.07, 1.44, -0.02],
      LeftArm: [0.20, 1.38, -0.03],
      LeftForeArm: [0.35, 1.18, -0.04],
      LeftHand: [0.48, 0.96, -0.01],
      LeftHandTip: [0.57, 0.87, -0.01],
      LeftUpLeg: [0.115, 0.87, -0.01],
      LeftLeg: [0.115, 0.46, -0.01],
      LeftFoot: [0.115, 0.10, -0.01],
      LeftToeBase: [0.115, 0.02, 0.12],
      LeftToeEnd: [0.115, 0.02, 0.19],
    },
  },
];

/* ------------------------------------------------------------------ skeleton builder */

/**
 * Defines the 23 Mixamo joints, their parent, world position, and exact Mixamo-convention
 * world orthonormal basis [X, Y, Z] aligned to this model's rest pose.
 */
function buildSkeletonDef(spec) {
  const J = spec.joints;
  const mirror = (p) => [-p[0], p[1], p[2]];
  const P = {
    ...J,
    RightShoulder: mirror(J.LeftShoulder),
    RightArm: mirror(J.LeftArm),
    RightForeArm: mirror(J.LeftForeArm),
    RightHand: mirror(J.LeftHand),
    RightHandTip: mirror(J.LeftHandTip),
    RightUpLeg: mirror(J.LeftUpLeg),
    RightLeg: mirror(J.LeftLeg),
    RightFoot: mirror(J.LeftFoot),
    RightToeBase: mirror(J.LeftToeBase),
    RightToeEnd: mirror(J.LeftToeEnd),
  };

  // Joint list in parent-before-child topological order
  const defs = [
    { name: 'Hips', parent: null, pos: P.Hips, to: P.Spine, hintX: [1, 0, 0] },
    { name: 'Spine', parent: 'Hips', pos: P.Spine, to: P.Spine1, hintX: [1, 0, 0] },
    { name: 'Spine1', parent: 'Spine', pos: P.Spine1, to: P.Spine2, hintX: [1, 0, 0] },
    { name: 'Spine2', parent: 'Spine1', pos: P.Spine2, to: P.Neck, hintX: [1, 0, 0] },
    { name: 'Neck', parent: 'Spine2', pos: P.Neck, to: P.Head, hintX: [1, 0, 0] },
    { name: 'Head', parent: 'Neck', pos: P.Head, to: P.HeadTop_End, hintX: [1, 0, 0] },
    { name: 'HeadTop_End', parent: 'Head', pos: P.HeadTop_End, to: add(P.HeadTop_End, [0, 0.1, 0]), hintX: [1, 0, 0] },

    // Left arm: Mixamo convention has Y along arm (+X / -Y), X backward (0,0,-1)
    { name: 'LeftShoulder', parent: 'Spine2', pos: P.LeftShoulder, to: P.LeftArm, hintX: [0, 0, -1] },
    { name: 'LeftArm', parent: 'LeftShoulder', pos: P.LeftArm, to: P.LeftForeArm, hintX: [0, 0, -1] },
    { name: 'LeftForeArm', parent: 'LeftArm', pos: P.LeftForeArm, to: P.LeftHand, hintX: [0, 0, -1] },
    { name: 'LeftHand', parent: 'LeftForeArm', pos: P.LeftHand, to: P.LeftHandTip, hintX: [0, 0, -1] },

    // Right arm: Mixamo convention has Y along arm (-X / -Y), X forward (0,0,+1)
    { name: 'RightShoulder', parent: 'Spine2', pos: P.RightShoulder, to: P.RightArm, hintX: [0, 0, 1] },
    { name: 'RightArm', parent: 'RightShoulder', pos: P.RightArm, to: P.RightForeArm, hintX: [0, 0, 1] },
    { name: 'RightForeArm', parent: 'RightArm', pos: P.RightForeArm, to: P.RightHand, hintX: [0, 0, 1] },
    { name: 'RightHand', parent: 'RightForeArm', pos: P.RightHand, to: P.RightHandTip, hintX: [0, 0, 1] },

    // Legs: Mixamo convention has Y downward (0,-1,0), X right (-1,0,0), Z forward (0,0,1)
    { name: 'LeftUpLeg', parent: 'Hips', pos: P.LeftUpLeg, to: P.LeftLeg, hintX: [-1, 0, 0] },
    { name: 'LeftLeg', parent: 'LeftUpLeg', pos: P.LeftLeg, to: P.LeftFoot, hintX: [-1, 0, 0] },
    { name: 'LeftFoot', parent: 'LeftLeg', pos: P.LeftFoot, to: P.LeftToeBase, hintX: [-1, 0, 0] },
    { name: 'LeftToeBase', parent: 'LeftFoot', pos: P.LeftToeBase, to: P.LeftToeEnd, hintX: [-1, 0, 0] },

    { name: 'RightUpLeg', parent: 'Hips', pos: P.RightUpLeg, to: P.RightLeg, hintX: [-1, 0, 0] },
    { name: 'RightLeg', parent: 'RightUpLeg', pos: P.RightLeg, to: P.RightFoot, hintX: [-1, 0, 0] },
    { name: 'RightFoot', parent: 'RightLeg', pos: P.RightFoot, to: P.RightToeBase, hintX: [-1, 0, 0] },
    { name: 'RightToeBase', parent: 'RightFoot', pos: P.RightToeBase, to: P.RightToeEnd, hintX: [-1, 0, 0] },
  ];

  const byName = new Map();
  defs.forEach((d, idx) => {
    d.idx = idx;
    const [X, Y, Z] = basisFromYHintX(sub(d.to, d.pos), d.hintX);
    d.worldMat = mat4FromBasis(X, Y, Z, d.pos);
    d.invBind = invertRigidMat4(d.worldMat);
    byName.set(d.name, d);
  });

  // Compute local translation & rotation relative to parent
  for (const d of defs) {
    if (!d.parent) {
      d.localTrans = d.pos.slice();
      d.localQuat = mat4ToQuat(d.worldMat);
    } else {
      const p = byName.get(d.parent);
      const localMat = mulMat4(p.invBind, d.worldMat);
      d.localTrans = [localMat[12], localMat[13], localMat[14]];
      d.localQuat = mat4ToQuat(localMat);
    }
  }
  return { defs, byName, P };
}

/* ------------------------------------------------------------------ skinning weights */

/**
 * Anatomically partitioned smooth skin weights:
 * - Head/hair above neck top: locked cleanly to Head/Neck (no jaw distortion)
 * - Arms outside shoulder plane: strictly Left/Right arm chain (never pulls torso ribs!)
 * - Legs below crotch: strictly Left or Right leg chain (never glues thighs together!)
 * - Skirt region (if spec.skirt): smooth blend across midline between Hips & UpLegs
 */
function computeVertexWeights(v, spec, skel) {
  const { byName, P } = skel;
  const [x, y, z] = v;
  const idx = (name) => byName.get(name).idx;

  const accum = new Map();
  const addW = (name, w) => {
    if (w <= 1e-6) return;
    const id = idx(name);
    accum.set(id, (accum.get(id) || 0) + w);
  };

  // 1. Determine arm membership (left = +X, right = -X)
  const armStart = P.LeftArm;
  const armEnd = P.LeftHandTip;
  const armDir = norm(sub(armEnd, armStart));
  const absV = [Math.abs(x), y, z];
  const relArm = sub(absV, armStart);
  const alongArm = dot(relArm, armDir);
  const perpArm = len(sub(relArm, mul(armDir, Math.max(0, alongArm))));

  // A vertex belongs to an arm if it extends outside the torso AND tracks the arm axis
  const isArmSide = Math.abs(x) > spec.torsoHalfW - 0.03 && y > spec.armpitY - 0.50 && perpArm < 0.14 && alongArm > -0.06;
  // Extra guard: don't grab hips/skirt/legs below armpit when arm is high (T-pose) or near waist
  const armMask = isArmSide && (Math.abs(x) > spec.torsoHalfW + 0.02 || (y > spec.armpitY - 0.04 && alongArm > -0.02))
    ? smoothstep(spec.torsoHalfW - 0.025, spec.torsoHalfW + 0.045, Math.abs(x))
    : 0;

  if (armMask > 0) {
    const side = x >= 0 ? 'Left' : 'Right';
    const pSh = P[`${side}Shoulder`];
    const pAr = P[`${side}Arm`];
    const pFa = P[`${side}ForeArm`];
    const pHa = P[`${side}Hand`];
    const pTip = P[`${side}HandTip`];

    const segs = [
      [`${side}Shoulder`, pSh, pAr, 0.055],
      [`${side}Arm`, pAr, pFa, 0.065],
      [`${side}ForeArm`, pFa, pHa, 0.055],
      [`${side}Hand`, pHa, pTip, 0.05],
    ];
    let sum = 0;
    const ws = segs.map(([name, a, b, rad]) => {
      const { d } = distToSeg(v, a, b);
      const w = Math.exp(-((d / rad) ** 2) * 2.5);
      sum += w;
      return [name, w];
    });
    for (const [name, w] of ws) addW(name, (w / Math.max(1e-8, sum)) * armMask);
  }

  const bodyMask = 1 - armMask;
  if (bodyMask > 1e-5) {
    // 2. Head & Neck
    if (y >= P.Neck[1] - 0.04) {
      const headW = smoothstep(P.Neck[1] - 0.02, P.Head[1] + 0.02, y);
      const neckW = (1 - headW) * smoothstep(P.Spine2[1], P.Neck[1], y);
      const sp2W = Math.max(0, 1 - headW - neckW);
      addW('Head', headW * bodyMask);
      addW('Neck', neckW * bodyMask);
      addW('Spine2', sp2W * bodyMask);
    }
    // 3. Upper torso (above Hips)
    else if (y >= P.Hips[1] + 0.03) {
      const spineSegs = [
        ['Hips', P.Hips, P.Spine],
        ['Spine', P.Spine, P.Spine1],
        ['Spine1', P.Spine1, P.Spine2],
        ['Spine2', P.Spine2, P.Neck],
      ];
      let sum = 0;
      const ws = spineSegs.map(([name, a, b]) => {
        const midY = (a[1] + b[1]) * 0.5;
        const span = Math.max(0.06, Math.abs(b[1] - a[1]));
        const dy = Math.abs(y - midY) / span;
        const w = Math.exp(-dy * dy * 2.6);
        sum += w;
        return [name, w];
      });
      for (const [name, w] of ws) addW(name, (w / Math.max(1e-8, sum)) * bodyMask);
    }
    // 4. Pelvis / Skirt / Legs
    else {
      // Blend from Hips (above hip joint) down to legs (below crotch)
      const legFactor = 1 - smoothstep(spec.crotchY - 0.05, P.Hips[1] + 0.04, y);
      const hipsFactor = 1 - legFactor;
      addW('Hips', hipsFactor * bodyMask);

      if (legFactor > 1e-5) {
        // Skirt midline smoothing (for girl2's pleated skirt between skirtBottomY and Hips)
        const inSkirt = spec.skirt && y > (spec.skirtBottomY ?? 0.60);
        const sideMix = inSkirt
          ? smoothstep(-0.07, 0.07, x) // 0 = right, 1 = left
          : x >= 0 ? 1 : 0;

        const addLeg = (side, sideWeight) => {
          if (sideWeight <= 1e-5) return;
          const pUp = P[`${side}UpLeg`];
          const pKn = P[`${side}Leg`];
          const pFo = P[`${side}Foot`];
          const pTo = P[`${side}ToeBase`];
          const pTe = P[`${side}ToeEnd`];

          // Smooth vertical bands along the leg so knees and ankles bend cleanly
          if (y <= pFo[1] + 0.03) {
            // Foot vs ToeBase vs Lower Leg
            const toeW = smoothstep(pTo[2] - 0.04, pTo[2] + 0.03, z) * smoothstep(pFo[1] + 0.02, pTo[1] + 0.03, y);
            const ankleUpW = smoothstep(pFo[1] - 0.03, pFo[1] + 0.05, y);
            const footW = Math.max(0, 1 - toeW - ankleUpW);
            addW(`${side}ToeBase`, toeW * sideWeight * legFactor * bodyMask);
            addW(`${side}Foot`, footW * sideWeight * legFactor * bodyMask);
            addW(`${side}Leg`, ankleUpW * sideWeight * legFactor * bodyMask);
          } else {
            // Thigh vs Shin with smooth 8 cm blend around the knee
            const kneeBand = 0.055;
            const upW = smoothstep(pKn[1] - kneeBand, pKn[1] + kneeBand, y);
            const shinW = 1 - upW;
            // Gentle ankle blend near bottom of shin
            const footBleed = (1 - smoothstep(pFo[1], pFo[1] + 0.06, y)) * shinW;
            addW(`${side}UpLeg`, upW * sideWeight * legFactor * bodyMask);
            addW(`${side}Leg`, (shinW - footBleed) * sideWeight * legFactor * bodyMask);
            addW(`${side}Foot`, footBleed * sideWeight * legFactor * bodyMask);
          }
        };

        addLeg('Left', sideMix);
        addLeg('Right', 1 - sideMix);
      }
    }
  }

  // Keep top 4 influences, normalize to sum = 1
  const pairs = [...accum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (pairs.length === 0) pairs.push([idx('Hips'), 1]);
  const total = pairs.reduce((s, p) => s + p[1], 0) || 1;
  const joints = [0, 0, 0, 0];
  const weights = [0, 0, 0, 0];
  for (let i = 0; i < pairs.length; i++) {
    joints[i] = pairs[i][0];
    weights[i] = pairs[i][1] / total;
  }
  return { joints, weights };
}

/* ------------------------------------------------------------------ main builder */

/**
 * Pads pure-black (#000000) UV-atlas gutter pixels outward from neighboring colored pixels
 * on a 24/32-bit uncompressed BMP buffer so simplification & mipmaps never bleed black seams.
 */
function dilateBlackGuttersBmp(bmpBuf, passes = 10) {
  const dataOff = bmpBuf.readUInt32LE(10);
  const w = bmpBuf.readInt32LE(18);
  const hRaw = bmpBuf.readInt32LE(22);
  const h = Math.abs(hRaw);
  const bpp = bmpBuf.readUInt16LE(28);
  const bytesPerPx = bpp >> 3;
  if (bytesPerPx < 3 || w <= 0 || h <= 0) return;
  const stride = Math.ceil((w * bytesPerPx) / 4) * 4;

  const isBlack = (idx) => bmpBuf[idx] < 14 && bmpBuf[idx + 1] < 14 && bmpBuf[idx + 2] < 14;
  // Store RGB in a flat working copy
  let cur = new Uint8Array(w * h * 3);
  let valid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = dataOff + y * stride + x * bytesPerPx;
      const di = (y * w + x) * 3;
      cur[di] = bmpBuf[si];
      cur[di + 1] = bmpBuf[si + 1];
      cur[di + 2] = bmpBuf[si + 2];
      valid[y * w + x] = isBlack(si) ? 0 : 1;
    }
  }
  const next = new Uint8Array(cur.length);
  const nextValid = new Uint8Array(valid.length);
  for (let pass = 0; pass < passes; pass++) {
    next.set(cur);
    nextValid.set(valid);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (valid[p]) continue;
        let bSum = 0, gSum = 0, rSum = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
            const np = ny * w + nx;
            if (!valid[np]) continue;
            bSum += cur[np * 3];
            gSum += cur[np * 3 + 1];
            rSum += cur[np * 3 + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          next[p * 3] = Math.round(bSum / cnt);
          next[p * 3 + 1] = Math.round(gSum / cnt);
          next[p * 3 + 2] = Math.round(rSum / cnt);
          nextValid[p] = 1;
        }
      }
    }
    cur.set(next);
    valid.set(nextValid);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = dataOff + y * stride + x * bytesPerPx;
      const di = (y * w + x) * 3;
      bmpBuf[si] = cur[di];
      bmpBuf[si + 1] = cur[di + 1];
      bmpBuf[si + 2] = cur[di + 2];
    }
  }
}

function resizeTextures(root, forceJpeg = false, padBlackGutters = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'npc-tex-'));
  for (const [i, tex] of root.listTextures().entries()) {
    const img = tex.getImage();
    if (!img || img.length === 0) continue;
    const isPng = tex.getMimeType() === 'image/png';
    const inFile = path.join(tmp, `${i}.${isPng ? 'png' : 'jpg'}`);
    fs.writeFileSync(inFile, Buffer.from(img));
    const info = execFileSync('sips', ['-g', 'hasAlpha', '-g', 'pixelWidth', inFile], { encoding: 'utf8' });
    const hasAlpha = !forceJpeg && /hasAlpha: yes/.test(info);
    const width = Number((info.match(/pixelWidth: (\d+)/) || [])[1] || 512);
    const max = String(Math.min(width, width >= 1024 ? 1024 : 512));
    const outFile = path.join(tmp, `${i}-out.${hasAlpha ? 'png' : 'jpg'}`);
    if (padBlackGutters) {
      const bmpFile = path.join(tmp, `${i}.bmp`);
      execFileSync('sips', ['-Z', max, '-s', 'format', 'bmp', inFile, '--out', bmpFile], { stdio: 'ignore' });
      const bmpBuf = fs.readFileSync(bmpFile);
      dilateBlackGuttersBmp(bmpBuf, 12);
      fs.writeFileSync(bmpFile, bmpBuf);
      execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', bmpFile, '--out', outFile], { stdio: 'ignore' });
    } else {
      const args = hasAlpha
        ? ['-Z', max, inFile, '--out', outFile]
        : ['-Z', max, '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', inFile, '--out', outFile];
      execFileSync('sips', args, { stdio: 'ignore' });
    }
    tex.setImage(new Uint8Array(fs.readFileSync(outFile))).setMimeType(hasAlpha ? 'image/png' : 'image/jpeg');
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

/**
 * Splits NPCgirl1's combined body primitive into 4 semantic primitives (skin, top, bottom, shoes)
 * based on normalized 3D vertex coordinates so runtime Munich outfits can recolor top, bottom,
 * and shoes cleanly without touching skin or hair.
 */
function splitGirl1Primitive(doc, prim, baseMat) {
  const posAcc = prim.getAttribute('POSITION');
  const normAcc = prim.getAttribute('NORMAL');
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const idxAcc = prim.getIndices();
  const triCount = idxAcc ? idxAcc.getCount() / 3 : posAcc.getCount() / 3;

  const buckets = {
    npc_girl1_shoes: [],
    npc_girl1_skin: [],
    npc_girl1_bottom: [],
    npc_girl1_top: [],
  };

  const p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0];
  for (let t = 0; t < triCount; t++) {
    const i0 = idxAcc ? idxAcc.getScalar(t * 3) : t * 3;
    const i1 = idxAcc ? idxAcc.getScalar(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAcc ? idxAcc.getScalar(t * 3 + 2) : t * 3 + 2;
    posAcc.getElement(i0, p0);
    posAcc.getElement(i1, p1);
    posAcc.getElement(i2, p2);
    const cx = (p0[0] + p1[0] + p2[0]) / 3;
    const cy = (p0[1] + p1[1] + p2[1]) / 3;
    let bucket;
    if (cy < 0.205) bucket = 'npc_girl1_shoes';
    else if (cy < 0.645) bucket = 'npc_girl1_skin';
    else if (cy < 1.032) bucket = 'npc_girl1_bottom';
    else if (cy < 1.062) bucket = 'npc_girl1_skin';
    else if (cy >= 1.425 || Math.abs(cx) >= 0.555) bucket = 'npc_girl1_skin';
    else bucket = 'npc_girl1_top';
    buckets[bucket].push(i0, i1, i2);
  }

  const buf = doc.getRoot().listBuffers()[0];
  const outPrims = [];
  for (const [matName, tris] of Object.entries(buckets)) {
    if (tris.length === 0) continue;
    // Remap used vertices densely
    const remap = new Map();
    const newIdx = new Uint32Array(tris.length);
    let next = 0;
    for (let k = 0; k < tris.length; k++) {
      const old = tris[k];
      let ni = remap.get(old);
      if (ni === undefined) {
        ni = next++;
        remap.set(old, ni);
      }
      newIdx[k] = ni;
    }
    const posArr = new Float32Array(next * 3);
    const normArr = normAcc ? new Float32Array(next * 3) : null;
    const uvArr = uvAcc ? new Float32Array(next * 2) : null;
    const tmp3 = [0, 0, 0], tmp2 = [0, 0];
    for (const [old, ni] of remap) {
      posAcc.getElement(old, tmp3);
      posArr[ni * 3] = tmp3[0]; posArr[ni * 3 + 1] = tmp3[1]; posArr[ni * 3 + 2] = tmp3[2];
      if (normAcc) {
        normAcc.getElement(old, tmp3);
        normArr[ni * 3] = tmp3[0]; normArr[ni * 3 + 1] = tmp3[1]; normArr[ni * 3 + 2] = tmp3[2];
      }
      if (uvAcc) {
        uvAcc.getElement(old, tmp2);
        uvArr[ni * 2] = tmp2[0]; uvArr[ni * 2 + 1] = tmp2[1];
      }
    }
    const mat = baseMat.clone().setName(matName);
    const np = doc.createPrimitive()
      .setMaterial(mat)
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(newIdx).setBuffer(buf))
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(posArr).setBuffer(buf));
    if (normArr) np.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normArr).setBuffer(buf));
    if (uvArr) np.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvArr).setBuffer(buf));
    outPrims.push(np);
  }
  return outPrims;
}

async function buildNpc(spec) {
  const srcPath = path.join(srcDir, spec.src);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing source GLB: ${srcPath}`);
  }
  const srcDoc = await io.read(srcPath);
  const srcRoot = srcDoc.getRoot();

  // Strip animations, unlit, and convert spec-gloss to metal-roughness
  for (const a of srcRoot.listAnimations()) a.dispose();
  for (const ext of srcRoot.listExtensionsUsed()) {
    if (ext.extensionName === 'KHR_materials_unlit') ext.dispose();
  }
  await srcDoc.transform(metalRough());

  // 1. Measure overall world bounding box
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const node of srcRoot.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        let x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
        let y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
        let z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
        if (spec.flipZ) { x = -x; z = -z; }
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const scale = spec.targetH / Math.max(1e-4, maxY - minY);

  // 2. Bake normalized world positions & normals into primitives, compact, weld & simplify
  const bakedPrims = [];
  for (const node of srcRoot.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      compactPrimitive(prim);
      const pos = prim.getAttribute('POSITION');
      const nrm = prim.getAttribute('NORMAL');
      const v = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v);
        let x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
        let y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
        let z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
        if (spec.flipZ) { x = -x; z = -z; }
        pos.setElement(i, [(x - cx) * scale, (y - minY) * scale, (z - cz) * scale]);
      }
      if (nrm) {
        for (let i = 0; i < nrm.getCount(); i++) {
          nrm.getElement(i, v);
          let nx = m[0] * v[0] + m[4] * v[1] + m[8] * v[2];
          let ny = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
          let nz = m[2] * v[0] + m[6] * v[1] + m[10] * v[2];
          if (spec.flipZ) { nx = -nx; nz = -nz; }
          const l = Math.hypot(nx, ny, nz) || 1;
          nrm.setElement(i, [nx / l, ny / l, nz / l]);
        }
      }
      bakedPrims.push(prim);
    }
  }
  if (spec.simplifyRatio < 0.99) {
    // Weld closely matching vertices; keep UV borders locked on body, allow stronger reduction on hair
    await srcDoc.transform(weld({ tolerance: 0.001 }));
    for (const prim of bakedPrims) {
      const matName = prim.getMaterial()?.getName() || '';
      const isGirl1Hair = spec.splitGirl1Body && matName === 'modddif_material_0.003';
      simplifyPrimitive(prim, {
        simplifier: MeshoptSimplifier,
        ratio: isGirl1Hair ? 0.14 : spec.simplifyRatio,
        error: isGirl1Hair ? 0.08 : spec.splitGirl1Body ? 0.045 : 0.015,
        lockBorder: !isGirl1Hair,
      });
    }
  }

  // 3. Create clean output scene with flattened mesh + Mixamo skeleton
  const skel = buildSkeletonDef(spec);
  const root = srcRoot;
  const buf = root.listBuffers()[0];

  // Clear old scene graph nodes (keep meshes/materials/textures in doc until pruned)
  const scene = root.getDefaultScene() || root.listScenes()[0];
  for (const child of scene.listChildren()) scene.removeChild(child);
  for (const n of root.listNodes()) n.dispose();

  // Normalize material PBR properties (no metallic plastic sheen, no glow)
  for (const mat of root.listMaterials()) {
    mat.setRoughnessFactor(Math.max(0.72, mat.getRoughnessFactor()));
    mat.setMetallicFactor(Math.min(0.08, mat.getMetallicFactor()));
    mat.setEmissiveTexture(null).setEmissiveFactor([0, 0, 0]);
    mat.setDoubleSided(true);
  }

  // Build final mesh primitives (splitting NPCgirl1 body if needed, sharing semantic materials)
  const finalMesh = srcDoc.createMesh('NpcBody');
  const sharedMats = new Map();
  for (const prim of bakedPrims) {
    const matName = prim.getMaterial()?.getName() || '';
    if (spec.splitGirl1Body && matName === 'modddif_material_0.011') {
      const split = splitGirl1Primitive(srcDoc, prim, prim.getMaterial());
      for (const sp of split) {
        const mn = sp.getMaterial().getName();
        if (sharedMats.has(mn)) {
          sp.getMaterial().dispose();
          sp.setMaterial(sharedMats.get(mn));
        } else {
          sharedMats.set(mn, sp.getMaterial());
        }
        finalMesh.addPrimitive(sp);
      }
    } else {
      finalMesh.addPrimitive(prim);
    }
  }

  // Remove old meshes so prune cleans them up
  for (const m of root.listMeshes()) {
    if (m !== finalMesh) m.dispose();
  }

  // 4. Compute JOINTS_0 & WEIGHTS_0 for every primitive in finalMesh
  for (const prim of finalMesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const count = pos.getCount();
    const jArr = new Uint16Array(count * 4);
    const wArr = new Float32Array(count * 4);
    const v = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      pos.getElement(i, v);
      const { joints, weights } = computeVertexWeights(v, spec, skel);
      jArr[i * 4] = joints[0]; jArr[i * 4 + 1] = joints[1]; jArr[i * 4 + 2] = joints[2]; jArr[i * 4 + 3] = joints[3];
      wArr[i * 4] = weights[0]; wArr[i * 4 + 1] = weights[1]; wArr[i * 4 + 2] = weights[2]; wArr[i * 4 + 3] = weights[3];
    }
    prim.setAttribute('JOINTS_0', srcDoc.createAccessor().setType('VEC4').setArray(jArr).setBuffer(buf));
    prim.setAttribute('WEIGHTS_0', srcDoc.createAccessor().setType('VEC4').setArray(wArr).setBuffer(buf));
  }

  // 5. Build joint nodes & glTF Skin with exact inverseBindMatrices
  const rootJoint = srcDoc.createNode('_rootJoint');
  const jointNodes = new Map();
  const skin = srcDoc.createSkin('NpcSkeleton');
  const ibmArr = new Float32Array(skel.defs.length * 16);

  for (const d of skel.defs) {
    const jNode = srcDoc.createNode(`mixamorig:${d.name}`)
      .setTranslation(d.localTrans)
      .setRotation(d.localQuat);
    jointNodes.set(d.name, jNode);
    if (!d.parent) rootJoint.addChild(jNode);
    else jointNodes.get(d.parent).addChild(jNode);
    skin.addJoint(jNode);
    ibmArr.set(d.invBind, d.idx * 16);
  }
  skin.setSkeleton(rootJoint);
  skin.setInverseBindMatrices(srcDoc.createAccessor().setType('MAT4').setArray(ibmArr).setBuffer(buf));

  const meshNode = srcDoc.createNode('NpcMesh').setMesh(finalMesh).setSkin(skin);
  const container = srcDoc.createNode('NpcRoot');
  container.addChild(rootJoint);
  container.addChild(meshNode);
  scene.addChild(container);

  // Deduplicate textures/accessors (keep distinct semantic material names intact!) & prune
  await srcDoc.transform(dedup({ propertyTypes: [PropertyType.TEXTURE, PropertyType.ACCESSOR] }), prune());
  resizeTextures(root, spec.splitGirl1Body, spec.splitGirl1Body);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, spec.out);
  await io.write(outPath, srcDoc);

  let tris = 0;
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
    }
  }
  const mats = root.listMaterials().map((m) => m.getName()).join(', ');
  console.log(
    `${spec.out}: ${Math.round(tris)} tris, ${skin.listJoints().length} joints, ${(fs.statSync(outPath).size / 1e6).toFixed(2)} MB | mats: [${mats}]`
  );
}

for (const spec of SPECS) {
  await buildNpc(spec);
}
