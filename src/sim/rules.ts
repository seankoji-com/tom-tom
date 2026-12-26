import { courseHeading, courseMark, coursePosition, markPoint, startLine, type Boat } from "./boat";
import { clamp, difference, unit, type Point } from "./math";

export const HULL_LENGTH = 2.4;
const radius = 0.6;
const spineHalf = HULL_LENGTH / 2 - radius;
export const MARK_ZONE = 3 * HULL_LENGTH;
export const CLOSE_HAULED = 50;
export const PENALTY_CLEARANCE = 2.8;

/** What the mark rules need of a boat: where it is and which mark it is sailing to (courseMark). */
type MarkBoat = Point & Pick<Boat, "course" | "leg">;
/** The mark that matters to a boat now, as a point. */
export const boatMark = (boat: MarkBoat) => markPoint(courseMark(boat));

export type Rule = 10 | 11 | 12 | 13 | 16 | 18;
export const ruleWords: Record<Rule, string> = {
  10: "Port tack keeps clear of starboard tack.",
  11: "The windward boat keeps clear of the leeward boat.",
  12: "The boat behind keeps clear of the boat ahead.",
  13: "Keep clear of other boats while you tack.",
  16: "Give the other boat room to keep clear when you change course.",
  18: "Give the inside boat room to round the mark.",
};

export type Hull = Pick<Boat, "x" | "z" | "heading">;
type RuleBoat = Hull & Pick<Boat, "from" | "tack" | "phase">;
type MarkRuleBoat = RuleBoat & Pick<Boat, "course" | "leg">;
export type GiveWay = { boat: 0 | 1; rule: Rule };
export type Penalty = { degrees: number; direction: -1 | 0 | 1; cleared: boolean };

export const dot = (a: Point, b: Point) => a.x * b.x + a.z * b.z;
export const between = (a: Point, b: Point): Point => ({ x: b.x - a.x, z: b.z - a.z });

export function velocity(boat: Pick<Boat, "heading" | "speed" | "leeway">): Point {
  const forward = unit(boat.heading);
  return {
    x: forward.x * boat.speed + forward.z * boat.leeway,
    z: forward.z * boat.speed - forward.x * boat.leeway,
  };
}

export function closestApproach(a: Boat, b: Boat, horizon: number) {
  const offset = between(a, b);
  const relative = between(velocity(a), velocity(b));
  const speedSquared = dot(relative, relative);
  const seconds = speedSquared > 1e-8 ? clamp(-dot(offset, relative) / speedSquared, 0, horizon) : 0;
  return { seconds, distance: Math.hypot(offset.x + relative.x * seconds, offset.z + relative.z * seconds) };
}

function extent(heading: number, axis: Point) {
  return radius + spineHalf * Math.abs(dot(unit(heading), axis));
}

/** Along-course limits of the whole hull, including when sailing diagonally across the line. */
export function lineSides(boat: Hull) {
  const centre = coursePosition(boat).along - startLine.along;
  const half = extent(boat.heading, unit(courseHeading));
  return { mostForward: centre + half, leastForward: centre - half };
}

/** Signed gap between a round buoy and the nearest part of the hull capsule. */
export function buoyContact(hull: Hull, at: Point, buoyRadius: number) {
  const bow = unit(hull.heading);
  const offset = between(hull, at);
  const along = clamp(dot(offset, bow), -spineHalf, spineHalf);
  const x = offset.x - along * bow.x, z = offset.z - along * bow.z;
  const distance = Math.hypot(x, z);
  const normal = distance > 1e-6 ? { x: x / distance, z: z / distance } : bow;
  return { normal, depth: radius + buoyRadius - distance };
}

/** Minimum translation axis for two capsule hulls, pointing from a toward b. */
export function capsuleContact(a: Hull, b: Hull, margin = 0): { normal: Point; depth: number } | null {
  const offset = between(a, b);
  if (dot(offset, offset) >= (HULL_LENGTH + 2 * margin) ** 2) return null;
  const aBow = unit(a.heading);
  const bBow = unit(b.heading);
  // The capsule difference is a rounded parallelogram. Check its edge normals and corner axes.
  const axes = [{ x: aBow.z, z: -aBow.x }, { x: bBow.z, z: -bBow.x }];
  for (const aEnd of [-spineHalf, spineHalf]) {
    for (const bEnd of [-spineHalf, spineHalf]) {
      axes.push({ x: offset.x + bBow.x * bEnd - aBow.x * aEnd, z: offset.z + bBow.z * bEnd - aBow.z * aEnd });
    }
  }
  let depth = Infinity;
  let normal = axes[0];
  for (const axis of axes) {
    const length = Math.hypot(axis.x, axis.z);
    if (length < 1e-9) continue;
    const n = { x: axis.x / length, z: axis.z / length };
    const along = dot(offset, n);
    const penetration = 2 * (radius + margin) + spineHalf * (Math.abs(dot(aBow, n)) + Math.abs(dot(bBow, n))) - Math.abs(along);
    if (penetration <= 0) return null;
    if (penetration < depth) {
      depth = penetration;
      normal = along < 0 ? { x: -n.x, z: -n.z } : n;
    }
  }
  return { normal, depth };
}

export function separate(a: Hull, b: Hull, contact: NonNullable<ReturnType<typeof capsuleContact>>) {
  const distance = contact.depth / 2 + 0.0001;
  a.x -= contact.normal.x * distance;
  a.z -= contact.normal.z * distance;
  b.x += contact.normal.x * distance;
  b.z += contact.normal.z * distance;
}

export function isTacking(before: number, after: number, from: number, wasTacking: boolean) {
  const old = difference(before, from);
  const next = difference(after, from);
  const passedHeadToWind = (old < 0 && next >= 0 || old > 0 && next <= 0) && Math.abs(old - next) < 15;
  return (passedHeadToWind || wasTacking) && Math.abs(next) < CLOSE_HAULED;
}

function overlap(a: Hull, b: Hull) {
  const offset = between(a, b);
  const aAxis = unit(a.heading);
  const bAxis = unit(b.heading);
  const clearBehindA = dot(offset, aAxis) < -extent(a.heading, aAxis) - extent(b.heading, aAxis);
  const clearBehindB = -dot(offset, bAxis) < -extent(b.heading, bAxis) - extent(a.heading, bAxis);
  return { overlapped: !clearBehindA && !clearBehindB, astern: clearBehindA ? 1 : 0 } as const;
}

/**
 * Latch the inside boat when the first boat of a pair reaches the mark zone. Only boats rounding the same mark
 * owe each other room there: a boat on another leg, or a lap ahead at the other mark, is just another boat.
 */
export function markRoom(a: MarkRuleBoat, b: MarkRuleBoat): 0 | 1 | null {
  if (a.phase !== 1 || b.phase !== 1 || a.tack !== b.tack || !overlap(a, b).overlapped) return null;
  const mark = boatMark(a);
  const other = boatMark(b);
  if (Math.hypot(mark.x - other.x, mark.z - other.z) > 1e-6) return null;
  if (Math.abs(difference(a.heading, b.heading)) >= 90) return null;
  const offset = between(a, b);
  const heading = a.heading + difference(b.heading, a.heading) / 2;
  const across = unit(heading + 90);
  const markSide = dot(between(a, mark), across) + dot(between(b, mark), across);
  const inside = dot(offset, across) * markSide;
  return Math.abs(inside) < 0.01 ? null : inside > 0 ? 1 : 0;
}

/** A pair's latched mark-room (markRoom), and the legs the two boats were on when it was latched. */
export interface MarkRoomLatch {
  inside: 0 | 1 | null | undefined;
  legs?: readonly [number, number];
}

/**
 * The inside boat of a pair, if room was latched while both were on the legs they are on now. Once either has
 * rounded and is sailing to another mark, room at the old one no longer applies, even before the latch is redone.
 */
export function latchedInside(latch: MarkRoomLatch, a: Pick<Boat, "leg">, b: Pick<Boat, "leg">) {
  return latch.legs && latch.legs[0] === a.leg && latch.legs[1] === b.leg ? latch.inside ?? null : null;
}

/** How far a boat is from the mark that matters to it now (courseMark). */
export function markDistance(boat: MarkBoat) {
  const mark = boatMark(boat);
  return Math.hypot(boat.x - mark.x, boat.z - mark.z);
}

export function inMarkZone(boat: MarkRuleBoat) {
  return boat.phase === 1 && markDistance(boat) <= MARK_ZONE;
}

/** Leave enough water for a full penalty turn without swinging back across the mark. */
export function needsPenaltyMarkClearance(boat: Hull & Pick<Boat, "phase" | "course" | "leg"> & Partial<Pick<Boat, "from">>) {
  if (boat.phase === 0) return false;
  const distance = markDistance(boat);
  const toMark = between(boat, boatMark(boat));
  if (distance < MARK_ZONE || distance < MARK_ZONE + HULL_LENGTH && dot(toMark, unit(boat.heading)) > 0) return true;
  // A turning boat drifts downwind: with the mark downwind (a river course's run to the bottom mark), leave more.
  return boat.from !== undefined && distance < MARK_ZONE + 2.5 * HULL_LENGTH && dot(toMark, unit(boat.from + 180)) > 0;
}

export function giveWay(
  a: RuleBoat, b: RuleBoat, tacking: readonly [boolean, boolean],
  inside: 0 | 1 | null = null, courseChange: 0 | 1 | null = null,
): GiveWay {
  if (tacking[0] && tacking[1]) {
    const onPortSide = dot(between(a, b), unit(a.heading - 90));
    return { boat: Math.abs(onPortSide) < 0.01 ? overlap(a, b).astern : onPortSide > 0 ? 1 : 0, rule: 13 };
  }
  if (tacking[0] || tacking[1]) return { boat: tacking[0] ? 0 : 1, rule: 13 };
  if (inside !== null) return { boat: inside === 0 ? 1 : 0, rule: 18 };
  let ruling: GiveWay;
  if (a.tack !== b.tack) ruling = { boat: a.tack === "port" ? 0 : 1, rule: 10 };
  else {
    const position = overlap(a, b);
    ruling = position.overlapped
      ? { boat: dot(between(a, b), unit(a.from)) > 0 ? 1 : 0, rule: 11 }
      : { boat: position.astern, rule: 12 };
  }
  return courseChange !== null && courseChange !== ruling.boat ? { boat: courseChange, rule: 16 } : ruling;
}

export function advancePenalty(penalty: Penalty, headingChange: number): Penalty | null {
  const degrees = penalty.degrees + headingChange;
  const direction = Math.abs(degrees) < 10 ? 0 : degrees < 0 ? -1 : 1;
  if (direction * degrees >= 360 - 1e-8) return null;
  return { ...penalty, degrees, direction };
}
