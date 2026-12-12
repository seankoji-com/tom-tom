// Two-bone reach used for the sailor's arms and legs, and the frame helpers that turn
// solved joint positions into bone rotations. Pure maths: no scene objects, no allocation per call.
import { Matrix4, Quaternion, Vector3 } from "three";

const along = new Vector3();
const side = new Vector3();
const m = new Matrix4();
const mRest = new Matrix4();
const bx = new Vector3();
const by = new Vector3();
const bz = new Vector3();

/**
 * Places the middle joint (elbow, knee) of a two-bone limb.
 * @param root shoulder or hip
 * @param target where the end joint (wrist, ankle) should be
 * @param pole rough direction the middle joint bends toward; need not be unit or perpendicular
 * @param mid receives the middle joint
 * @param end receives the end joint: the target, or the nearest point the limb can reach
 * @param normal receives the axis the limb bends about. It comes from the pole, not from the solved joints,
 *   so it stays defined, and keeps the limb from twisting, when the limb is straight
 * @returns true when the target was within reach
 */
export function solveTwoBone(
  root: Vector3, target: Vector3, pole: Vector3, l1: number, l2: number, mid: Vector3, end: Vector3, normal?: Vector3,
) {
  along.copy(target).sub(root);
  const wanted = along.length();
  const longest = l1 + l2 - 1e-4;
  const shortest = Math.abs(l1 - l2) + 1e-4;
  const d = Math.min(longest, Math.max(shortest, wanted));
  if (wanted < 1e-6) along.set(0, -1, 0);
  else along.multiplyScalar(1 / wanted);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  side.copy(pole).addScaledVector(along, -pole.dot(along));
  if (side.lengthSq() < 1e-10) {
    // Pole along the limb: pick any perpendicular.
    side.set(1, 0, 0).addScaledVector(along, -along.x);
    if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(along, -along.z);
  }
  side.normalize();
  mid.copy(root).addScaledVector(along, a).addScaledVector(side, h);
  end.copy(root).addScaledVector(along, d);
  // The way (mid − root) × (end − mid) points when the limb is bent.
  normal?.crossVectors(side, along);
  return wanted <= longest && wanted >= shortest;
}

/** Orthonormal frame with `primary` as its first axis and `normal`, squared off, as its second. */
function frame(primary: Vector3, normal: Vector3, out: Matrix4) {
  bx.copy(primary).normalize();
  by.copy(normal).addScaledVector(bx, -normal.dot(bx));
  if (by.lengthSq() < 1e-10) {
    by.set(0, 1, 0).addScaledVector(bx, -bx.y);
    if (by.lengthSq() < 1e-6) by.set(1, 0, 0).addScaledVector(bx, -bx.x);
  }
  by.normalize();
  bz.crossVectors(bx, by);
  return out.makeBasis(bx, by, bz);
}

/**
 * Rotation that carries a rest-pose pair of directions onto a posed pair: `restDir` onto `dir`,
 * with `restNormal` turned as near to `normal` as that allows. Used with a limb's bone direction
 * and its hinge axis, so the elbow or knee bends about its own axis and the limb does not twist.
 */
export function aimRotation(restDir: Vector3, restNormal: Vector3, dir: Vector3, normal: Vector3, out: Quaternion) {
  frame(restDir, restNormal, mRest);
  frame(dir, normal, m);
  // Both are rotations, so the inverse of the rest frame is its transpose.
  m.multiply(mRest.transpose());
  return out.setFromRotationMatrix(m);
}

/** Rotation whose +Z looks along `forward` and whose +Y is as near to `up` as that allows (the rig's body axes). */
export function lookRotation(forward: Vector3, up: Vector3, out: Quaternion) {
  bz.copy(forward).normalize();
  by.copy(up).addScaledVector(bz, -up.dot(bz));
  if (by.lengthSq() < 1e-10) by.set(0, 1, 0).addScaledVector(bz, -bz.y);
  by.normalize();
  bx.crossVectors(by, bz);
  return out.setFromRotationMatrix(m.makeBasis(bx, by, bz));
}

/** Rotation whose +Y runs along `up` and whose +Z is as near to `forward` as that allows. */
export function uprightRotation(up: Vector3, forward: Vector3, out: Quaternion) {
  by.copy(up).normalize();
  bz.copy(forward).addScaledVector(by, -forward.dot(by));
  if (bz.lengthSq() < 1e-10) bz.set(0, 0, 1).addScaledVector(by, -by.z);
  bz.normalize();
  bx.crossVectors(by, bz);
  return out.setFromRotationMatrix(m.makeBasis(bx, by, bz));
}
