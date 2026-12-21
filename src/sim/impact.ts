import type { Boat } from "./boat";
import { clamp, type Point } from "./math";
import { between, buoyContact, dot, velocity } from "./rules";

/** A scrape gives a small knock. A direct hit at sailing speed gives the full impulse. */
function force(closing: number) {
  return 0.38 + 0.62 * clamp(closing / 2.6, 0, 1);
}

export function hullImpact(a: Boat, b: Boat, normal: Point, tick: number, player: boolean) {
  const strength = force(dot(between(velocity(b), velocity(a)), normal));
  a.impact = { tick, normal, strength };
  b.impact = { tick, normal: { x: -normal.x, z: -normal.z }, strength,
    glareAt: player ? { x: a.x, z: a.z } : undefined };
  // Keep the race's established speed loss so recorded inputs still sail the same course.
  a.speed *= 0.88;
  b.speed *= 0.88;
}

/**
 * A Sabot runs into a rowing quad: same knock and speed check as bumping another Sabot, while the
 * 12 m quad keeps moving along its lane. `normal` points from the Sabot toward the quad.
 */
export function rowerImpact(boat: Boat, quadVelocity: Point, normal: Point, rower: number, tick: number) {
  const strength = force(dot(between(quadVelocity, velocity(boat)), normal));
  boat.impact = { tick, normal, strength, rower };
  boat.speed *= 0.88;
}

/**
 * A sailing boat runs into a wrecked hull. The wreck stays where it was thrown, so its crew, rig and splinters stay
 * put around it; only the sailing boat is knocked back, and it loses speed as it would hitting a mark.
 * `toWreck` points from the boat to the wreck.
 */
export function wreckImpact(boat: Boat, toWreck: Point, tick: number) {
  const strength = force(dot(velocity(boat), toWreck));
  boat.impact = { tick, normal: toWreck, strength };
  boat.speed *= 1 - 0.42 * strength;
}

/** Only strike once until the hull clears the buoy. Let the hull slide along the collar. */
export function checkBuoy(boat: Boat, at: Point, radius: number, index: number, tick: number, soft = false) {
  if (boat.finished || boat.recover > 0) return;
  if (Math.abs(boat.x - at.x) > 2.5 || Math.abs(boat.z - at.z) > 2.5) {
    if (boat.touchingBuoy === index) boat.touchingBuoy = undefined;
    return;
  }
  const { normal, depth } = buoyContact(boat, at, radius);
  if (depth < -0.15 && boat.touchingBuoy === index) boat.touchingBuoy = undefined;
  if (depth <= 0) return;
  if (boat.touchingBuoy !== index) {
    const strength = force(dot(velocity(boat), normal));
    boat.impact = { tick, normal, strength, buoy: index };
    boat.touchingBuoy = index;
    if (!soft) boat.speed *= 1 - 0.42 * strength;
  }
  if (soft) return;
  boat.x -= normal.x * depth;
  boat.z -= normal.z * depth;
}
