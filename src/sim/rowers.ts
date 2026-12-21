import { clamp, unit, type Point } from "./math";
import { between, dot, HULL_LENGTH, type Hull } from "./rules";

/** The two rowing quads' lanes: opposite halves of the same circuit. */
export const ROWING_LANES = [1, -1] as const;

const SABOT_RADIUS = 0.6;
const SABOT_SPINE = HULL_LENGTH / 2 - SABOT_RADIUS;
/** Quad scull shell (~12 m long, ~1.1 m wide across hull and riggers). */
export const SCULL_RADIUS = 0.55;
export const SCULL_SPINE = 6 - SCULL_RADIUS;
const BROAD_RADIUS = HULL_LENGTH / 2 + SCULL_SPINE + SCULL_RADIUS;

/** Follow opposite halves of one continuous circuit outside the race marks. */
export function rowingPose(time: number, lane: number): Hull {
  const angle = time * 0.04 + (lane * Math.PI) / 2;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  return { x: 30 + 105 * cos, z: -25 + 78 * sin, heading: (Math.atan2(-105 * sin, 78 * cos) * 180) / Math.PI };
}

/** Velocity of a rowing quad in sim metres per second, matching the derivative of rowingPose. */
export function rowingVelocity(time: number, lane: number): Point {
  const angle = time * 0.04 + (lane * Math.PI) / 2;
  return { x: -105 * 0.04 * Math.sin(angle), z: 78 * 0.04 * Math.cos(angle) };
}

/**
 * Minimum translation axis between a Sabot capsule and a rowing quad capsule, pointing from the
 * Sabot toward the quad, or null when separated.
 */
export function rowerContact(sabot: Hull, quad: Hull): { normal: Point; depth: number } | null {
  const offset = between(sabot, quad);
  if (dot(offset, offset) >= BROAD_RADIUS ** 2) return null;
  const sBow = unit(sabot.heading);
  const qBow = unit(quad.heading);
  const axes: Point[] = [{ x: sBow.z, z: -sBow.x }, { x: qBow.z, z: -qBow.x }];
  for (const sEnd of [-SABOT_SPINE, SABOT_SPINE]) {
    const sx = sBow.x * sEnd, sz = sBow.z * sEnd;
    const dx = offset.x - sx, dz = offset.z - sz;
    const along = clamp(dx * qBow.x + dz * qBow.z, -SCULL_SPINE, SCULL_SPINE);
    axes.push({ x: dx - qBow.x * along, z: dz - qBow.z * along });
  }
  for (const qEnd of [-SCULL_SPINE, SCULL_SPINE]) {
    const qx = offset.x + qBow.x * qEnd, qz = offset.z + qBow.z * qEnd;
    const along = clamp(qx * sBow.x + qz * sBow.z, -SABOT_SPINE, SABOT_SPINE);
    axes.push({ x: qx - sBow.x * along, z: qz - sBow.z * along });
  }
  let depth = Infinity;
  let normal = axes[0];
  for (const axis of axes) {
    const length = Math.hypot(axis.x, axis.z);
    if (length < 1e-9) continue;
    const n = { x: axis.x / length, z: axis.z / length };
    const along = dot(offset, n);
    const penetration =
      SABOT_RADIUS + SCULL_RADIUS +
      SABOT_SPINE * Math.abs(dot(sBow, n)) +
      SCULL_SPINE * Math.abs(dot(qBow, n)) -
      Math.abs(along);
    if (penetration <= 0) return null;
    if (penetration < depth) {
      depth = penetration;
      normal = along < 0 ? { x: -n.x, z: -n.z } : n;
    }
  }
  return { normal, depth };
}
