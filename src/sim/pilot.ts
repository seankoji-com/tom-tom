import {
  coursePoint, coursePosition, raceProgress, raceTarget, startLine, steerToHeading,
  type Boat, type BoatInput,
} from "./boat";
import { bearingTo, clamp, difference, unit, type Point } from "./math";
import type { RaceState } from "./race";
import { between, closestApproach, dot, giveWay, HULL_LENGTH, inMarkZone, PENALTY_CLEARANCE } from "./rules";

const closeHauled = 54;

export function sailingHeading(boat: Boat, target: Point) {
  const direct = bearingTo(boat.x, boat.z, target);
  const offWind = difference(direct, boat.from);
  if (Math.abs(offWind) >= closeHauled) return direct;
  // Keep the present tack until the target is near the opposite layline.
  const side = boat.tack === "port" ? 1 : -1;
  return boat.from + closeHauled * (offWind * side < -43 ? -side : side);
}

export function clubTarget(boat: Boat, recalled: boolean, countdown: number) {
  const { along, across } = coursePosition(boat);
  if (recalled || boat.phase === 0 && (countdown === 0 && along >= startLine.along ||
    Math.abs(across) > startLine.halfWidth - 0.25 && along > startLine.along - 3))
    return coursePoint(startLine.along - 5, boat.lane);
  if (boat.phase === 2 && along <= startLine.along)
    return coursePoint(startLine.along + 5, clamp(boat.lane + 3, -5.5, 5.5));
  return raceTarget(boat);
}

function windTactics(state: RaceState, index: number, fleet: RaceState["rivals"], target: Point, heading: number) {
  const boat = fleet[index];
  if (boat.phase === 0 || inMarkZone(boat) || Math.hypot(target.x - boat.x, target.z - boat.z) < 8) return heading;
  const crosswind = unit(boat.from + 90);
  const forward = unit(heading);
  if (boat.windShadow >= 0.2 && boat.shadowedBy !== null) {
    const side = Math.sign(dot(between(fleet[boat.shadowedBy], boat), crosswind)) ||
      Math.sign(dot(forward, crosswind)) || 1;
    return sailingHeading(boat, {
      x: boat.x + 4 * forward.x + side * 4 * crosswind.x,
      z: boat.z + 4 * forward.z + side * 4 * crosswind.z,
    });
  }
  // Stagger short covering attempts between rivals, and keep moving down the course.
  if ((state.tick + index * 137) % 600 >= 120) return heading;
  const upwind = unit(boat.from);
  const progress = raceProgress(boat);
  for (const other of fleet) {
    if (other === boat || other.finished || other.recover > 0 || other.phase !== boat.phase ||
        progress <= raceProgress(other) || Math.hypot(other.x - boat.x, other.z - boat.z) > 3 * HULL_LENGTH) continue;
    const cover = { x: other.x + 1.7 * HULL_LENGTH * upwind.x, z: other.z + 1.7 * HULL_LENGTH * upwind.z };
    const offset = between(boat, cover);
    if (dot(offset, forward) >= 1.5)
      return heading + clamp(difference(sailingHeading(boat, cover), heading), -20, 20);
  }
  return heading;
}

export function fleetInput(state: RaceState, index: number, fleet = [state.boat, ...state.rivals]): BoatInput {
  const boat = fleet[index];
  const sailor = state.sailors[index];
  if (sailor.penalty) {
    const direction = sailor.penalty.direction || 1;
    const blockingBoat = !sailor.penalty.cleared && fleet.find((other) => other !== boat && !other.finished &&
      Math.hypot(boat.x - other.x, boat.z - other.z) < PENALTY_CLEARANCE);
    if (blockingBoat) return steerToHeading(boat, sailingHeading(boat, {
      x: 2 * boat.x - blockingBoat.x, z: 2 * boat.z - blockingBoat.z,
    }));
    return { ...steerToHeading(boat, boat.heading + 60 * direction), turn: direction };
  }

  const launching = state.countdown <= 13 + (boat.entry?.pace ?? 1) * 2;
  let target = clubTarget(boat, sailor.recalled, state.countdown);

  let outside = false;
  let inside = false;
  let danger: { boat: Boat; seconds: number; rule: number } | undefined;
  let hold = false;
  for (const pair of state.encounters) {
    if (pair.a !== index && pair.b !== index) continue;
    const a = fleet[pair.a], b = fleet[pair.b];
    if (a.finished || b.finished) continue;
    const slot = index === pair.a ? 0 : 1;
    const otherIndex = slot === 0 ? pair.b : pair.a;
    const other = fleet[otherIndex];
    if (Math.hypot(other.x - boat.x, other.z - boat.z) > 11) continue;
    if (pair.inside !== undefined && pair.inside !== null) {
      inside ||= pair.inside === slot;
      outside ||= pair.inside !== slot;
    }
    const approach = closestApproach(boat, other, 2.6);
    if (approach.distance > 2.15 || approach.seconds === 0 && approach.distance > 1.65) continue;
    const ruling = giveWay(a, b, [state.sailors[pair.a].tacking, state.sailors[pair.b].tacking], pair.inside);
    if (ruling.boat === slot || sailor.recalled) {
      if (!danger || approach.seconds < danger.seconds) danger = { boat: other, seconds: approach.seconds, rule: ruling.rule };
    } else if (!state.sailors[otherIndex].penalty) hold = true;
  }

  if (boat.phase === 1 && (outside || inside)) {
    // The course rounds to starboard, so the outer lane is to port of the rounding track.
    const normal = unit(bearingTo(boat.x, boat.z, target) - 90);
    const room = outside ? 1.6 : -0.35;
    target = { x: target.x + normal.x * room, z: target.z + normal.z * room };
  }
  let heading = launching ? sailingHeading(boat, target) : boat.from;
  if (danger) {
    // Dip behind a crossing boat. With another boat alongside, steer away from its side.
    const other = danger.boat;
    if (danger.rule === 10 && Math.abs(difference(boat.heading, other.heading)) > 35) {
      const stern = unit(other.heading + 180);
      heading = sailingHeading(boat, { x: other.x + 4 * stern.x, z: other.z + 4 * stern.z });
    } else {
      const toOther = between(boat, other);
      const side = dot(toOther, unit(boat.heading + 90)) < 0 ? 1 : -1;
      heading = boat.heading + side * (danger.rule === 12 ? 32 : 46);
    }
  } else if (hold) heading = boat.heading;
  else if (state.startMode === "club" && launching && !sailor.recalled && !inside && !outside)
    heading = windTactics(state, index, fleet, target, heading);

  const input = steerToHeading(boat, heading);
  if (!launching && !danger) return { ...input, sheet: boat.sheet < 0.85 ? 1 : 0 };
  if (danger?.rule === 12) return { ...input, sheet: 1, fore: 0 };
  return input;
}
