import * as THREE from 'three';

/**
 * three.js walks the whole scene graph every frame in updateMatrixWorld, even below nodes whose
 * matrices never change (frozen city, the hidden originals of baked parked cars). On slow CPUs
 * that walk alone is ~13 % of the frame. A node marked here is skipped together with its whole
 * subtree; its world matrices stay as they were when it was marked.
 *
 * Safety: if children are added to or removed from a marked node, the mark is dropped and the
 * normal update resumes (deeper additions must not happen below a marked node).
 */
const KEY = '__staticN';

const proto = THREE.Object3D.prototype as THREE.Object3D & { __staticPatched?: boolean };
if (!proto.__staticPatched) {
  proto.__staticPatched = true;
  const original = proto.updateMatrixWorld;
  proto.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    const n = this.userData[KEY];
    if (n !== undefined) {
      if (n === this.children.length) return;
      delete this.userData[KEY];
    }
    original.call(this, force);
  };
}

/** Compute the subtree's world matrices once more and skip it from now on */
export function markStaticSubtree(root: THREE.Object3D): void {
  delete root.userData[KEY];
  root.updateMatrixWorld(true);
  root.userData[KEY] = root.children.length;
}

/** Back to normal per-frame updates (e.g. a baked car wakes up) */
export function unmarkStaticSubtree(root: THREE.Object3D): void {
  delete root.userData[KEY];
}
