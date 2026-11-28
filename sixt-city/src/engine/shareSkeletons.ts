import * as THREE from 'three';

/**
 * GLTFLoader (and SkeletonUtils.clone) give every SkinnedMesh of a character its own Skeleton,
 * even when all of them are bound to the same bones. three.js then recomputes the bone matrices
 * and uploads a bone texture once per mesh per frame (a rigged officer: 8-11 times). Meshes whose
 * skeletons use exactly the same bones with the same inverse bind matrices get one shared
 * Skeleton instead: identical pose, computed and uploaded once. Returns the skeletons dropped.
 */
export function shareSkeletons(root: THREE.Object3D): number {
  const kept: THREE.Skeleton[] = [];
  let dropped = 0;
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    const s = mesh.skeleton;
    const same = kept.find((k) => k !== s && sameBinding(k, s));
    if (same) {
      mesh.skeleton = same;
      s.dispose();
      dropped++;
    } else if (!kept.includes(s)) {
      kept.push(s);
    }
  });
  return dropped;
}

function sameBinding(a: THREE.Skeleton, b: THREE.Skeleton): boolean {
  if (a.bones.length !== b.bones.length) return false;
  for (let i = 0; i < a.bones.length; i++) {
    if (a.bones[i] !== b.bones[i]) return false;
    const x = a.boneInverses[i].elements;
    const y = b.boneInverses[i].elements;
    for (let j = 0; j < 16; j++) if (Math.abs(x[j] - y[j]) > 1e-6) return false;
  }
  return true;
}
