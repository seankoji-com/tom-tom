import {
  courseHeading, courseMark, coursePoint, coursePosition, fromLine, fromMark, linePoint, headingTo, nearMark, raceProgress, raceTarget, startLine,
  steerToHeading, waitingHeading, type Boat, type BoatInput,
} from "./boat";
import { bearingTo, clamp, difference, radians, unit, type Point } from "./math";
import { rivalStyle } from "./fleet";
import { castsShadows, type RaceState } from "./race";
import {
  between, boatMark, closestApproach, dot, giveWay, HULL_LENGTH, latchedInside, markDistance, needsPenaltyMarkClearance,
  lineSides, PENALTY_CLEARANCE,
} from "./rules";

const closeHauled = 54;

export function sailingHeading(boat: Boat, target: Point) {
  const direct = bearingTo(boat.x, boat.z, target);
  const offWind = difference(direct, boat.from);
  if (Math.abs(offWind) >= closeHauled) return direct;
  // Keep the present tack until the target is near the opposite layline.
  const side = boat.tack === "port" ? 1 : -1;
  return boat.from + closeHauled * (offWind * side < -43 ? -side : side);
}

/** Where a point is from the boat's mark, measured the way boats reach that mark (fromMark). */
function seenFromMark(boat: Boat, point: Point) {
  const { along, across } = coursePosition(point);
  return fromMark(courseMark(boat), along, across);
}

function roundingTarget(boat: Boat) {
  const target = raceTarget(boat);
  const mark = courseMark(boat);
  const { ahead, abeam } = seenFromMark(boat, boat);
  const track = seenFromMark(boat, target).abeam;
  if (boat.roundStep === 0) {
    // If we overshot the entrance, come back on the same side of the buoy.
    if (ahead > 0 || ahead >= -4 && abeam > track) return nearMark(mark, -8, abeam > 0 ? 4 : track - 1);
    const offWind = difference(bearingTo(boat.x, boat.z, target), boat.from);
    // Only near the mark: further out a river beat is sailed on the tacks (sailingHeading).
    const nearEntrance = mark.approach === undefined || markDistance(boat) < 15;
    if (mark.facing !== -1 && nearEntrance && Math.abs(offWind) < closeHauled && abeam > track + 0.15) {
      // Beating up to a mark from its starboard side, the layline into the entrance runs nearly parallel to the
      // approach. Build speed across it on a reach toward the entrance's side, then tack back into the entrance.
      const port = unit(headingTo(mark) - 90);
      const left = unit(boat.from - 76), right = unit(boat.from + 76);
      const reach = dot(left, port) >= dot(right, port) ? left : right;
      return { x: boat.x + 9 * reach.x, z: boat.z + 9 * reach.z };
    }
  } else if (boat.roundStep === 1 && abeam > 0 && ahead < 3.5) {
    // A penalty can leave us on the wrong side. Cross back beyond the buoy.
    return nearMark(mark, 6.5, 3.5);
  } else if (boat.roundStep === 2) {
    // Carry the turn beyond the buoy by about a turning radius at racing speed.
    return nearMark(mark, 6, track);
  }
  return target;
}

function keepClearOfMark(boat: Boat, heading: number) {
  if (boat.phase === 0 || markDistance(boat) > 5) return heading;
  const toMark = between(boat, boatMark(boat));
  const ahead = dot(toMark, unit(boat.heading));
  const abeam = dot(toMark, unit(boat.heading + 90));
  // At full speed the boat needs several metres to turn. Start bearing away before the
  // buoy is in reach, including when avoiding another boat overrides the rounding target.
  if (ahead <= 0 || ahead > 2.25 + 1.35 * boat.speed || Math.abs(abeam) >= 1.9) return heading;
  const turn = abeam > 0 ? -1 : 1;
  if (difference(heading, boat.heading) * turn >= 45) return heading;
  const escape = boat.heading + turn * 65;
  return Math.abs(difference(escape, boat.from)) >= closeHauled ? escape : boat.from + turn * 65;
}

export function clubTarget(boat: Boat, recalled: boolean, countdown: number) {
  const { along, across } = coursePosition(boat);
  if (recalled || boat.phase === 0 && (countdown === 0 && along >= startLine.along ||
    Math.abs(across) > startLine.halfWidth - 0.25 && along > startLine.along - 3))
    return coursePoint(startLine.along - 5, boat.lane);
  if (boat.phase === 2) {
    // Back on the course side of the line after missing it (or crossing during a penalty), sail on out until
    // there is room to turn: turning back any sooner swings the boat wide, outside the line's end, again and again.
    const { finish } = boat.course;
    if (finish) {
      const { past } = fromLine(finish, boat);
      const goingBack = Math.abs(difference(boat.heading, finish.heading + 180)) < 70;
      if (past >= 0 || past > -5 && goingBack) return linePoint(finish, -8, clamp(boat.lane + 3, -3, 3));
    } else {
      const goingOut = Math.abs(difference(boat.heading, courseHeading)) < 70;
      if (along <= startLine.along || along < startLine.along + 5 && goingOut)
        return coursePoint(startLine.along + 8, clamp(boat.lane + 3, -3, 3));
    }
  }
  if (boat.phase === 1) return roundingTarget(boat);
  return raceTarget(boat);
}

/** The pilot aims beyond the line. Show the sailor where to cross the line
 * itself, and don't ask for a last-second turn if already sailing through it. */
export function raceGuide({ boat, sailors, countdown }: RaceState) {
  const target = clubTarget(boat, sailors[0].recalled, countdown);
  if (boat.phase === 1) return { target, line: "" };
  const finishing = boat.phase === 2;
  const { finish } = boat.course;
  if (finishing && finish) {
    // The same, measured across the course's own finish line.
    if (fromLine(finish, target).past < 0) return { target, line: "Return" };
    const { past, across } = fromLine(finish, boat);
    const forward = unit(finish.heading), heading = unit(boat.heading);
    const closing = heading.x * forward.x + heading.z * forward.z;
    const distance = -past / closing;
    const intercept = across + distance * (heading.x * forward.z - heading.z * forward.x);
    const onTrack = closing > 0 && distance > 0 && distance < 12 && Math.abs(intercept) < finish.halfWidth - 0.65;
    return { target: linePoint(finish, 0, onTrack ? intercept : fromLine(finish, target).across), line: "Finish" };
  }
  const intent = coursePosition(target);
  if (finishing ? intent.along > startLine.along : intent.along < startLine.along)
    return { target, line: "Return" };
  const { along, across } = coursePosition(boat);
  const heading = coursePosition(unit(boat.heading));
  const distance = (startLine.along - along) / heading.along;
  const intercept = across + distance * heading.across;
  const onTrack = distance > 0 && distance < 12 && Math.abs(intercept) < startLine.halfWidth - 0.65;
  return {
    target: coursePoint(startLine.along, onTrack ? intercept : intent.across),
    line: finishing ? "Finish" : "Start",
  };
}

function windTactics(state: RaceState, index: number, fleet: RaceState["rivals"], target: Point, heading: number) {
  const boat = fleet[index];
  if (boat.phase === 0 || boat.phase === 1 && markDistance(boat) < 12 ||
      Math.abs(difference(boat.heading, boat.from)) < 43 ||
      Math.hypot(target.x - boat.x, target.z - boat.z) < 8) return heading;
  const crosswind = unit(boat.from + 90);
  const forward = unit(heading);
  const style = state.assistance && boat.entry?.fleet ? rivalStyle(boat.entry.fleet) : undefined;
  if (boat.windShadow >= (style?.shadow ?? .2) && boat.shadowedBy !== null) {
    const side = Math.sign(dot(between(fleet[boat.shadowedBy], boat), crosswind)) ||
      Math.sign(dot(forward, crosswind)) || 1;
    return sailingHeading(boat, {
      x: boat.x + 4 * forward.x + side * 4 * crosswind.x,
      z: boat.z + 4 * forward.z + side * 4 * crosswind.z,
    });
  }
  // Only club rivals set out to cover another boat. In other races they do no more than look for clear air.
  if (state.startMode !== "club") return heading;
  // Stagger short covering attempts between rivals, and keep moving down the course.
  if ((state.tick + index * 137) % 600 >= (style?.coverTicks ?? 120)) return heading;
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

/** Whether a boat at her present pace would reach the start line before the horn. Eased, she still carries way. */
function early(boat: Boat, countdown: number) {
  const closing = boat.speed * Math.cos(radians(difference(boat.heading, courseHeading)));
  return -lineSides(boat).mostForward < closing * (countdown + 0.6 - (1 - (boat.entry?.pace ?? 1)) * 3);
}

export function fleetInput(state: RaceState, index: number, fleet = [state.boat, ...state.rivals]): BoatInput {
  const boat = fleet[index];
  const sailor = state.sailors[index];
  if (sailor.penalty) {
    const direction = sailor.penalty.direction || 1;
    if (index > 0 && !sailor.penalty.cleared && needsPenaltyMarkClearance(boat)) {
      const mark = boatMark(boat);
      const exit = sailingHeading(boat, { x: 2 * boat.x - mark.x, z: 2 * boat.z - mark.z });
      return steerToHeading(boat, keepClearOfMark(boat, exit));
    }
    const blockingBoat = !sailor.penalty.cleared && fleet.find((other) => other !== boat && !other.finished &&
      Math.hypot(boat.x - other.x, boat.z - other.z) < PENALTY_CLEARANCE);
    if (blockingBoat) return steerToHeading(boat, sailingHeading(boat, {
      x: 2 * boat.x - blockingBoat.x, z: 2 * boat.z - blockingBoat.z,
    }));
    return { ...steerToHeading(boat, boat.heading + 60 * direction), turn: direction };
  }

  // Delay fast boats and those at the left pin so the fleet reaches the line together.
  // From physics 6 every boat is sailing already, and holds back from the line by easing her sheet instead.
  const rolling = (state.physics ?? 0) >= 6;
  const launching = rolling || state.countdown <= 15 - Math.max(0, -boat.lane - 2) * .65 + (1 - (boat.entry?.pace ?? 1)) * 6;
  let target = clubTarget(boat, sailor.recalled, state.countdown);

  let outside = false;
  let inside = false;
  let danger: { boat: Boat; seconds: number; rule: number } | undefined;
  let hold = false;
  for (const pair of state.encounters) {
    if (pair.a !== index && pair.b !== index) continue;
    const a = fleet[pair.a], b = fleet[pair.b];
    const wreck = index === pair.a ? b : a;
    if ((state.physics ?? 0) >= 3 && wreck.wreck && !boat.finished && Math.hypot(wreck.x - boat.x, wreck.z - boat.z) < 11) {
      // A wrecked hull gives no way: steer round it like any boat we must keep clear of.
      const approach = closestApproach(boat, { ...wreck, speed: 0, leeway: 0 }, 4);
      // Clear of both hulls, whichever way the wreck lies: half of each length, and a little room. Only while still
      // closing on it: a wreck already passed (closest now, at zero seconds) is left astern, not turned back to.
      if (approach.seconds > 0 && approach.distance < 3.2 && (!danger || approach.seconds < danger.seconds))
        danger = { boat: wreck, seconds: approach.seconds, rule: 0 };
      continue;
    }
    if (a.finished || b.finished) continue;
    const slot = index === pair.a ? 0 : 1;
    const otherIndex = slot === 0 ? pair.b : pair.a;
    const other = fleet[otherIndex];
    if (Math.hypot(other.x - boat.x, other.z - boat.z) > 11) continue;
    // Room latched at a mark one of them has since rounded no longer counts (the race loop redoes it after this).
    const room = latchedInside(pair, a, b);
    if (room !== null) {
      inside ||= room === slot;
      outside ||= room !== slot;
    }
    const approach = closestApproach(boat, other, 2.6);
    // Physics 6 gives a rival a little more room, so fewer of them end up hull against hull.
    const room2 = rolling ? 0.35 : 0;
    if (approach.distance > 2.15 + room2 || approach.seconds === 0 && approach.distance > 1.65 + room2) continue;
    const ruling = giveWay(a, b, [state.sailors[pair.a].tacking, state.sailors[pair.b].tacking], room);
    if (ruling.boat === slot || sailor.recalled || state.sailors[otherIndex].penalty?.cleared) {
      if (!danger || approach.seconds < danger.seconds) danger = { boat: other, seconds: approach.seconds, rule: ruling.rule };
    } else if (!state.sailors[otherIndex].penalty) hold = true;
  }

  if (boat.phase === 1 && (outside || inside)) {
    // The course rounds to starboard, so the outer lane is to port of the rounding track.
    const normal = unit(bearingTo(boat.x, boat.z, target) - 90);
    const room = outside ? 1.6 : -0.35;
    target = { x: target.x + normal.x * room, z: target.z + normal.z * room };
  }
  let heading = launching ? sailingHeading(boat, target) : waitingHeading;
  if (launching && state.countdown > 0 && boat.tack === "starboard") heading = courseHeading;
  if (danger) {
    // Dip behind a crossing boat. With another boat alongside, steer away from its side.
    const other = danger.boat;
    if (other.wreck) {
      // Pass a wreck on her own leeward side: bearing away keeps her sailing, where luffing round could stall her.
      // Aim off it by enough to clear both hulls whichever way the wreck lies.
      const leeward = dot(unit(boat.heading + 90), unit(boat.from + 180)) >= 0 ? 1 : -1;
      const gap = Math.hypot(other.x - boat.x, other.z - boat.z);
      heading = bearingTo(boat.x, boat.z, other) + leeward * Math.asin(Math.min(1, 3 / gap)) * 180 / Math.PI;
    } else if (danger.rule === 10 && Math.abs(difference(boat.heading, other.heading)) > 35) {
      const stern = unit(other.heading + 180);
      heading = sailingHeading(boat, { x: other.x + 4 * stern.x, z: other.z + 4 * stern.z });
    } else {
      const toOther = between(boat, other);
      const side = dot(toOther, unit(boat.heading + 90)) < 0 ? 1 : -1;
      heading = boat.heading + side * (danger.rule === 12 ? 32 : 46);
    }
  } else if (hold && Math.abs(difference(boat.heading, boat.from)) >= 43) heading = boat.heading;
  else if (castsShadows(state) && launching && !sailor.recalled && !inside && !outside)
    heading = windTactics(state, index, fleet, target, heading);

  const input = steerToHeading(boat, keepClearOfMark(boat, heading));
  if (!launching && !danger) return { ...input, sheet: 0 };
  if (danger?.rule === 12) return { ...input, sheet: 1, fore: 0 };
  if (rolling && state.countdown > 0 && !sailor.recalled && early(boat, state.countdown)) return { ...input, sheet: 1 };
  return input;
}
