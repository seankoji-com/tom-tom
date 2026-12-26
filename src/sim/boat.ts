// Sailing model ported from the 2D prototype (Tom-Tom-Harbour.html lines 256-483).
// The archived one-mark race retains its original polar for tests/parity.test.ts.
import { polarDrive } from "./polar";
import { bearingAway, moveRudder, slowBite } from "./helm";
import type { FleetBoat } from "./fleet";
import { approach, bearingTo, clamp, degrees, difference, distance, mix, radians, unit, wrap, type Point } from "./math";

/**
 * Live races, outings and wind lessons use the same response to breeze strength.
 * Archived recordings omit responsive to preserve their original timing.
 */
export interface Wind { speed: number; from: number; responsive?: boolean }
export const steadyWind = { speed: 9, from: 30 } as const;
export const courseHeading = 85;
const courseForward = unit(courseHeading);
const courseStarboard: Point = { x: courseForward.z, z: -courseForward.x };
export const startLine = { along: 12, halfWidth: 7.5 } as const;
export const waitingHeading = wrap(courseHeading - 90);
/** Where a boat waits for the start: queued across the course by lane, each row further back from the line. */
export const waitingPosition = (lane = -1.7, row = 0) => coursePoint(-ROW_SPACING * row, 3.6 + 1.32 * lane);
/** Metres between the rows a big fleet waits in behind the line. */
export const ROW_SPACING = 4.5;
/** The prototype's one turning mark. Its one-lap course is kept for the parity tests (PROTOTYPE_COURSE). */
export const markAlong = 36;
export const markAcross = 6.5;

/**
 * A turning mark: where it is on the course, and which way boats are sailing when they reach it. Every mark is
 * kept to starboard. The rounding is measured in the frame of that approach heading (fromMark).
 */
export interface CourseMark {
  name: string;
  along: number;
  across: number;
  /**
   * The prototype's marks: 1 when boats reach it sailing out from the line (along the course), −1 when sailing
   * back toward the line. Ignored when `approach` is given.
   */
  facing?: 1 | -1;
  /** The compass heading boats reach the mark on, for a mark off the course axis. */
  approach?: number;
}
/**
 * The marks of one lap in order, every one kept to starboard, and how many laps. A race starts through the
 * line, rounds the marks lap after lap, and on the last lap finishes back through the line after its first mark.
 */
export interface Course {
  /** Names the course for saved bests, ghosts and stars. Unset on the club course and the archived ones. */
  id?: string;
  marks: readonly CourseMark[];
  laps: number;
  /** Every kind of powerboat crosses the course at least once (the long river course). */
  allTraffic?: boolean;
  /** A learn race on it is sailed against the whole club fleet, not three rivals (the long river course). */
  fullFleet?: boolean;
  /** Finish after the entire last circuit instead of returning to mark one. */
  fullCircuit?: boolean;
  /** A finish line of its own, square to the leg home. Without one, boats finish back through the start line. */
  finish?: RaceLine;
}

/** A line between two buoys that boats sail across: where its middle is, which way they cross it, how long it is. */
export interface RaceLine {
  centre: Point;
  heading: number;
  halfWidth: number;
}

/** A position measured from a line: `past` metres beyond it the way boats cross it, `across` to their starboard. */
export function fromLine(line: RaceLine, point: Point) {
  const forward = unit(line.heading);
  const dx = point.x - line.centre.x, dz = point.z - line.centre.z;
  return { past: dx * forward.x + dz * forward.z, across: dx * forward.z - dz * forward.x };
}

/** The point `past` and `across` of a line, measured as in fromLine. */
export function linePoint(line: RaceLine, past: number, across = 0): Point {
  const forward = unit(line.heading);
  return { x: line.centre.x + forward.x * past + forward.z * across, z: line.centre.z + forward.z * past - forward.x * across };
}

/** A line's two buoys: on the port hand crossing it, then on the starboard hand. */
export const lineEnds = (line: RaceLine): [Point, Point] => [linePoint(line, 0, -line.halfWidth), linePoint(line, 0, line.halfWidth)];

/**
 * The buoy a course's own finish line adds to the water: its port-hand end. Its starboard-hand end is the start
 * line's committee-boat buoy. Null for a course that finishes through the start line.
 */
export const finishPin = (course: Course): Point | null => course.finish ? lineEnds(course.finish)[0] : null;

/** The line a course finishes through: its own, or the start line sailed back in across. */
export const finishLine = (course: Course): RaceLine =>
  course.finish ?? { centre: lineCentre(), heading: wrap(courseHeading + 180), halfWidth: startLine.halfWidth };
/** The 2D prototype's course: out round the one orange mark and back. Its rounding is the prototype's, unchanged. */
export const PROTOTYPE_COURSE: Course = { marks: [{ name: "orange mark", along: markAlong, across: markAcross, facing: 1 }], laps: 1 };

/** A mark placed by its sim position (metres east and north of the start), reached on `approach`. */
function riverMark(name: string, x: number, z: number, approach: number): CourseMark {
  return { name, ...coursePosition({ x, z }), approach };
}
/**
 * The river course, laid round the bend of the Lane Cove River off the club, where the channel dips south between
 * the reach running east-north-east and the reach running west-north-west. A lap goes clockwise: a beat up to the top mark east-north-east of the line, a
 * reach across to the reach mark, a run back past the line to the bottom mark in the bend, a reach out to the wing
 * mark, and a long beat back up to the top mark; the last lap ends with a reach home from the top mark. No leg
 * points within 15° of the breeze from 030° or of straight down it (tests/river-course.test.ts), and every mark
 * and leg keeps 80 m of open water to the banks (tests/environment.test.ts).
 */
export const TOP_MARK = riverMark("top mark", 65.1, 15.2, 75);
export const REACH_MARK = riverMark("reach mark", 85.1, -19.4, 150);
export const BOTTOM_MARK = riverMark("bottom mark", 29.4, -69.6, 228);
export const WING_MARK = riverMark("wing mark", -26.7, -9.4, 317);
export const RACE_MARKS: readonly CourseMark[] = [TOP_MARK, REACH_MARK, BOTTOM_MARK, WING_MARK];
/**
 * The upriver loop of the full river course: a clockwise circuit west of the club through the south reach,
 * round the upriver mark and back past the north mark to the top mark. Every mark and leg keeps 80 m of open
 * water to the banks and stays well clear of the moorings (tests/environment.test.ts).
 */
export const SOUTH_MARK = riverMark("south mark", -110, -55, 276);
export const UPRIVER_MARK = riverMark("upriver mark", -220, 40, 311);
export const NORTH_MARK = riverMark("north mark", -110, 65, 77);
/**
 * The full river course: the top, reach and bottom marks of the club course, then a clockwise upriver loop
 * round the south, upriver and north marks back to the top mark, and the reach home through the start line.
 * About 800 m (~2× the club course). Every kind of powerboat crosses it, and the whole club fleet races it.
 */
export const RIVER_COURSE: Course = {
  id: "river-long-2", laps: 2, allTraffic: true, fullFleet: true,
  marks: [TOP_MARK, REACH_MARK, BOTTOM_MARK, SOUTH_MARK, UPRIVER_MARK, NORTH_MARK],
};
/**
 * A shorter triangle with a direct first reach, a downwind leg and a reach home. The leg home comes up from the
 * bottom mark at 315°, almost along the start line (which faces 085°), so the sprint finishes through a line of
 * its own: from the start line's committee-boat end to a finish buoy 15 m south-west of it, square to that leg.
 * More laps go back up from the bottom mark to the top mark, a beat, before the leg home.
 */
export const SPRINT: Course = {
  id: "sprint", laps: 1, fullCircuit: true,
  marks: [
    riverMark("top mark", 51, -2, 94),
    riverMark("reach mark", 75, -30, 139),
    riverMark("bottom mark", 43, -48, 241),
  ],
  finish: lineFromStarboardEnd(coursePoint(startLine.along, startLine.halfWidth), 315.5, startLine.halfWidth),
};

/** A line crossed on `heading` whose starboard-hand buoy is `end`. */
function lineFromStarboardEnd(end: Point, heading: number, halfWidth: number): RaceLine {
  const toPort = unit(heading - 90);
  return { centre: { x: end.x + toPort.x * halfWidth, z: end.z + toPort.z * halfWidth }, heading, halfWidth };
}
/** Laps the sprint can be sailed, and the number it starts on. */
export const SPRINT_LAPS = [1, 2, 3] as const;
export const DEFAULT_SPRINT_LAPS = 2;
const sprints = new Map<number, Course>([[1, SPRINT]]);
/** The sprint sailed `laps` times round, the same object each time it is asked for. */
export function sprintCourse(laps: number = DEFAULT_SPRINT_LAPS): Course {
  let course = sprints.get(laps);
  if (!course) sprints.set(laps, course = { ...SPRINT, id: `sprint-${laps}`, laps });
  return course;
}
/** True for the sprint, however many laps. */
export const isSprint = (course: Course) => course.marks === SPRINT.marks;
/**
 * The storage key for something saved per course (a best time, a ghost): the one-lap sprint and the club course
 * keep the keys they always had, and every other course its own, named after it.
 */
export const courseSave = (course: Course, sprint: string, other: string, prefix: string) =>
  course.id === SPRINT.id ? sprint : course.id ? prefix + course.id : other;
/** Laps of the river course. */
export const lapCourse = (laps: number): Course => ({ marks: RACE_MARKS, laps });
/** The middle of the start and finish line. */
export const lineCentre = (): Point => coursePoint(startLine.along, 0);

/** How many roundings a race has: every mark of every lap, except the marks after the first on the last lap. */
export const roundings = (course: Course) => course.laps * course.marks.length - (course.fullCircuit ? 0 : course.marks.length - 1);

/**
 * The mark that matters to a boat now: before the start, the first mark; while racing, the next one to round;
 * after the last rounding, the mark just rounded.
 */
export function courseMark(boat: Pick<Boat, "course" | "leg">): CourseMark {
  const { marks } = boat.course;
  return marks[Math.min(boat.leg, roundings(boat.course) - 1) % marks.length];
}

export const markPoint = (mark: CourseMark): Point => coursePoint(mark.along, mark.across);

/**
 * A position measured from a mark the way boats reach it: `ahead` past the mark in the direction they are
 * sailing, `abeam` to their starboard. A mark kept to starboard is passed with the boat at negative `abeam`.
 */
export function fromMark(mark: CourseMark, along: number, across: number) {
  const dAlong = along - mark.along, dAcross = across - mark.across;
  if (mark.approach === undefined) {
    // The prototype's arithmetic, exactly: tests/parity.test.ts replays its race to 1e-6.
    const facing = mark.facing ?? 1;
    return { ahead: facing * dAlong, abeam: facing * dAcross };
  }
  const { cos, sin } = markFrame(mark);
  return { ahead: cos * dAlong + sin * dAcross, abeam: cos * dAcross - sin * dAlong };
}

/** The course point `ahead` and `abeam` of a mark, measured as in fromMark. */
export function nearMark(mark: CourseMark, ahead: number, abeam: number) {
  if (mark.approach === undefined) {
    const facing = mark.facing ?? 1;
    return coursePoint(mark.along + facing * ahead, mark.across + facing * abeam);
  }
  const { cos, sin } = markFrame(mark);
  return coursePoint(mark.along + cos * ahead - sin * abeam, mark.across + sin * ahead + cos * abeam);
}

/** The approach heading measured clockwise from the course axis, as a rotation of along/across. */
function markFrame(mark: CourseMark) {
  const turn = radians((mark.approach ?? courseHeading) - courseHeading);
  return { cos: Math.cos(turn), sin: Math.sin(turn) };
}

/** True for a course of marks placed off the course axis (the river course), false for the prototype's. */
export const offAxis = (course: Course) => course.marks.some((mark) => mark.approach !== undefined);

/** The bow heading boats sail to reach a mark. */
export const headingTo = (mark: CourseMark) =>
  mark.approach ?? wrap(courseHeading + ((mark.facing ?? 1) === 1 ? 0 : 180));
/** The bow heading boats sail home to the finish after rounding a mark. */
export const headingFrom = (mark: CourseMark, course?: Course) =>
  mark.approach === undefined ? wrap(courseHeading + ((mark.facing ?? 1) === 1 ? 180 : 0))
    : bearingTo(...xz(markPoint(mark)), course ? finishLine(course).centre : lineCentre());
const xz = (point: Point) => [point.x, point.z] as const;

/** A heading the boat can sail: one pointing closer than `closest` to the wind is turned out to close-hauled. */
export function sailable(heading: number, from: number, closest = 50) {
  const off = difference(heading, from);
  return Math.abs(off) >= closest ? wrap(heading) : wrap(from + (off < 0 ? -closest : closest));
}

export interface RivalEntry {
  /** Sail number, as painted on the sail. */
  number: string;
  /** Main colour for the boat model (until per-boat liveries land, the sail colour). */
  colour: string;
  lane: number;
  /** Which row it waits in behind the line, 0 the front (a big fleet's start). */
  row?: number;
  pace: number;
  /** Boat name from the club fleet list, when the entry is a real club boat. */
  name?: string;
  /** Full club roster entry, including livery art direction. */
  fleet?: FleetBoat;
}

/**
 * The prototype's three rival slots (start lane, pace). The parity tests compare these against
 * the 2D prototype, so they stay as they are; races put real club boats into them (src/sim/race.ts).
 */
export const rivalEntries: readonly RivalEntry[] = [
  { number: "7102", colour: "#246986", lane: -5.8, pace: 0.87 },
  { number: "7128", colour: "#ba5742", lane: 2.7, pace: 0.95 },
  { number: "7164", colour: "#597e51", lane: 4.8, pace: 1.01 },
];

export type Tack = "port" | "starboard";
export type TrimState = "drawing" | "into wind" | "flapping" | "tight";
/** 0 = before start, 1 = sailing to the next mark, 2 = returning to finish after the last rounding. */
export type Phase = 0 | 1 | 2;

export interface WakePoint {
  x: number;
  z: number;
  direction: Point;
  time: number;
  power: number;
}

export interface Boat {
  /** Most recent contact, in fixed simulation ticks. Normal points towards the object struck. */
  impact?: { tick: number; strength: number; normal: Point; buoy?: number; rower?: number; glareAt?: Point };
  touchingBuoy?: number;
  touchingRower?: number;
  x: number;
  z: number;
  heading: number;
  /** Rudder command, −1 (port) … 1 (starboard). Holds when input is released. */
  steer: number;
  /** Sailor athwartships position, −1 port … 1 starboard. */
  weight: number;
  /** Sailor fore/aft position, −1 aft … 1 forward. */
  fore: number;
  /** Heel in game degrees; positive = to starboard. */
  heel: number;
  /** Heel the sail alone pushes for, degrees (sign as `heel`); the sailor's weight adds HEEL_PER_WEIGHT per unit. */
  windHeel?: number;
  /** Extra bow-down trim in degrees from a passing wave. */
  trimPitch?: number;
  speed: number;
  time: number;
  phase: Phase;
  roundStep: number;
  /**
   * How far round her next mark the boat has come, in radians, measured in the mark's frame (fromMark) and counted
   * up as she goes round the way that leaves it to starboard. It starts a leg below zero and reaches zero on the
   * line straight ahead of the mark, so above zero she has passed the mark with it on her right. Going round the
   * wrong way counts down, and has to be unwound first. Unset until the first step of a leg.
   */
  markAngle?: number;
  /** She touched her next mark: the rounding does not count until she is back on its approach side. */
  markScraped?: boolean;
  /** Stays set until the sailor completes a clean rounding. */
  markHitTime?: number;
  /** Old recordings depend on the original drag and helm. */
  carrySpeed?: boolean;
  /** Physics 6 rudder (src/sim/helm.ts): more bite when slow, and it eases back to the middle instead of snapping. */
  helm6?: boolean;
  /** Physics 7: she bears away more readily (bearingAway). */
  helm7?: boolean;
  /** The held steering key is a real key, not a stick or tiller, so the rudder builds up the longer it is held. */
  keyHelm?: boolean;
  /** Let go, and on the way back to the middle. */
  centring?: boolean;
  /** Turning up to the start course under a held key, where the rudder eases off (src/sim/helm.ts latchCourse). */
  settling?: boolean;
  /** The course this boat is sailing. Not in the 2D prototype, which had only its one-mark course. */
  course: Course;
  /** Marks rounded so far. */
  leg: number;
  lane: number;
  entry: RivalEntry | null;
  playerName?: string;
  finishTime: number | null;
  wind: number;
  from: number;
  /** Mainsheet eased fraction, 0 = hard in, 1 = fully eased. */
  sheet: number;
  sheetLoad: number;
  /** Boom angle in radians from the centreline, signed to leeward. */
  boom: number;
  trimState: TrimState;
  tack: Tack;
  boardRaised: boolean;
  /** Centreboard raised fraction, 0 down … 1 up. */
  board: number;
  leeway: number;
  drive: number;
  spill: number;
  recover: number;
  finished: boolean;
  /**
   * Run down by a powerboat (src/sim/wash.ts): the tick it struck, what hit her, and the way she was thrown. A
   * wrecked boat is out of the race: `finished` is set with no finish time, and she drifts where she was thrown.
   */
  wreck?: { tick: number; kind: string; push: Point; spin: number };
  wake: WakePoint[];
  wakeClock: number;
}

export interface BoatInput {
  /** Rudder rate, −1 … 1. */
  turn: number;
  /** Weight athwartships target, −1 … 1; 0 means "default windward hike". */
  lean: number;
  fore?: number;
  /** −1 sheet in, 1 ease. */
  sheet?: number;
  center?: boolean;
  /** Keep the hull level while waiting with a luffing sail. */
  neutral?: boolean;
}

export function coursePoint(along: number, across = 0): Point {
  return {
    x: courseForward.x * along + courseStarboard.x * across,
    z: courseForward.z * along + courseStarboard.z * across,
  };
}

export function coursePosition(boat: Point) {
  return {
    along: boat.x * courseForward.x + boat.z * courseForward.z,
    across: boat.x * courseStarboard.x + boat.z * courseStarboard.z,
  };
}

export function windwardSide(boat: Pick<Boat, "tack">) {
  return boat.tack === "port" ? -1 : 1;
}

export function sheetForWind(offWind: number) {
  return clamp(0.14 + (offWind - 45) * 0.0083, 0.09, 0.96);
}

export const boomAngle = (sheet: number) => radians(9 + sheet * 74);

export function makeBoat(entry: RivalEntry | null = null, course: Course = PROTOTYPE_COURSE): Boat {
  const lane = entry?.lane ?? -1.7;
  const origin = coursePoint(entry ? 0.6 : 0, lane);
  const opening = courseHeading - steadyWind.from;
  return {
    ...origin, heading: courseHeading, steer: 0, weight: -0.42, fore: 0,
    heel: 0, speed: 1.75, time: 0, phase: 0, roundStep: 0, course, leg: 0, lane, entry, finishTime: null,
    wind: steadyWind.speed, from: steadyWind.from,
    sheet: sheetForWind(opening), sheetLoad: 0.32, boom: boomAngle(sheetForWind(opening)), trimState: "drawing",
    tack: "port", boardRaised: false, board: 0, leeway: 0,
    drive: 0.8, spill: 0, recover: 0, finished: false, wake: [], wakeClock: 0,
  };
}

export function markReminder(boat: Boat) {
  if (boat.markHitTime === undefined || boat.phase !== 1 || boat.finished || boat.recover > 0) return "";
  const number = boat.leg % boat.course.marks.length + 1;
  return boat.markScraped ? `Go back and round buoy ${number} again.`
    : `Round buoy ${number} again. Keep it on your right.`;
}

export function raceTarget(boat: Boat): Point {
  if (boat.phase === 0) return coursePoint(startLine.along + 2, boat.lane);
  if (boat.phase === 2) {
    const spread = clamp(boat.lane + 3, -5.5, 5.5);
    return boat.course.finish ? linePoint(boat.course.finish, 2, spread) : coursePoint(startLine.along - 2, spread);
  }
  const offset = boat.entry ? boat.lane * 0.1 : 0;
  const mark = courseMark(boat);
  if (boat.roundStep === 0) return nearMark(mark, -3, -3.6 + offset);
  if (boat.roundStep === 1) return nearMark(mark, 4.4, -2.6 + offset);
  return nearMark(mark, 5, 4 + offset);
}

/** What a boat is told when it has rounded a mark and has another to go. */
function nextMarkCall(boat: Boat) {
  const { marks, laps } = boat.course;
  const next = courseMark(boat);
  const rounded = capitalised(marks[(boat.leg - 1) % marks.length].name);
  const lap = Math.floor(boat.leg / marks.length) + 1;
  if (next === marks[0]) return `${rounded} rounded. Lap ${lap} of ${laps}: up to the ${next.name} again.`;
  return `${rounded} rounded. On to the ${next.name}, and keep it to starboard.`;
}

export const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);

const FULL_TURN = 2 * Math.PI;

/**
 * Follows the boat round her next mark by her bearing from it, a little each step, so it is known which way she
 * went however tight or wide she turns and whichever way she came in. Call it every tick of the race, including
 * the ones where rounding is not scored (a penalty turn, righting after a capsize): the bearing is only unwrapped
 * correctly while it moves less than half a turn between calls. A boat that touches the mark has to start the
 * rounding again: she is not counted round it until she is back on the approach side, and the gates start over.
 * Returns true on the step that she touches it having got any way round. The fleet's rivals are not followed: their
 * pilots steer the gates and are scored by them alone, as they always were.
 */
export function followMark(boat: Boat): boolean {
  if (boat.entry || boat.phase !== 1 || boat.finished) return false;
  const mark = courseMark(boat);
  const after = coursePosition(boat);
  const { ahead, abeam } = fromMark(mark, after.along, after.across);
  const distance = Math.hypot(ahead, abeam);
  const bearing = Math.atan2(abeam, ahead);
  const touching = distance < 1.15 || (boat.touchingBuoy !== undefined && boat.touchingBuoy === 2 + boat.course.marks.indexOf(mark));
  if (boat.markScraped && !touching && ahead < 0) {
    boat.markScraped = false;
    boat.markAngle = undefined;
  }
  if (boat.markAngle === undefined) boat.markAngle = bearing > 0 ? bearing - FULL_TURN : bearing;
  else boat.markAngle += bearing - boat.markAngle - FULL_TURN * Math.round((bearing - boat.markAngle) / FULL_TURN);
  if (touching && !boat.markScraped) {
    const progressed = boat.roundStep > 0 || boat.markAngle > 0;
    boat.markScraped = true;
    boat.markHitTime = boat.time;
    boat.roundStep = 0;
    return progressed;
  }
  return false;
}

export function checkRaceProgress(boat: Boat, before: { along: number; across: number }, dt: number): string {
  const after = coursePosition(boat);
  const { finish } = boat.course;
  if (finish && boat.phase === 2) {
    const from = fromLine(finish, coursePoint(before.along, before.across)), to = fromLine(finish, boat);
    if (from.past < 0 && to.past >= 0) {
      const fraction = -from.past / (to.past - from.past);
      if (Math.abs(mix(from.across, to.across, fraction)) > finish.halfWidth)
        return "You missed the finish line. Cross between the two finish buoys.";
      boat.finished = true;
      boat.finishTime = boat.time - dt * (1 - fraction);
      return "Finished!";
    }
    return "";
  }
  const crossedOut = before.along < startLine.along && after.along >= startLine.along;
  const crossedIn = before.along > startLine.along && after.along <= startLine.along;
  if (crossedOut || crossedIn) {
    const fraction = (startLine.along - before.along) / (after.along - before.along);
    const within = Math.abs(mix(before.across, after.across, fraction)) <= startLine.halfWidth;
    if (!within && ((boat.phase === 0 && crossedOut) || (boat.phase === 2 && crossedIn))) {
      return "You missed the line. Cross between the two line marks.";
    }
    if (within && boat.phase === 0 && crossedOut) {
      boat.phase = 1;
      return boat.course.marks.length > 1
        ? "Started! Keep every orange mark to starboard."
        : "Started! Keep the orange mark to starboard.";
    }
    // Only the mark before the finish (the first of a lap) must come first; crossing on other legs is part of the lap.
    if (within && boat.phase === 1 && crossedIn && courseMark(boat) === boat.course.marks[0]) return "Round the orange mark before finishing.";
    if (within && boat.phase === 2 && crossedIn) {
      boat.finished = true;
      boat.finishTime = boat.time - dt * (1 - fraction);
      return "Finished!";
    }
  }
  if (boat.phase !== 1) return "";
  // The prototype's rounding, measured from the mark the way boats reach it (fromMark).
  const mark = courseMark(boat);
  const { ahead, abeam } = fromMark(mark, after.along, after.across);
  const markDistance = Math.hypot(ahead, abeam);
  const near = markDistance < 10;
  const free = !boat.entry;
  if (followMark(boat)) return "Keep clear of the mark and round it again.";
  if (!free && boat.roundStep > 0 && markDistance < 1.15) {
    boat.roundStep = 0;
    return "Keep clear of the mark and round it again.";
  }
  // The three gates are the prototype's rounding, and the line the fleet's pilots steer. A sailor who leaves the
  // mark to starboard any other way has rounded it too: she is past the line ahead of the mark, having gone round
  // the right way, and as clear to its far side as the last gate asks. A boat that went round it the wrong way is
  // not through the gates until she has unwound that, whichever side she is on now. A turn of about 180° (home
  // from the last top mark) need never take her that far to its starboard side: once she has come round past its
  // starboard beam she has rounded it, however close she stays or whichever way she then heads.
  const unwound = !free || boat.markAngle! > -Math.PI;
  const gates = unwound && near && boat.roundStep === 2 && ahead > 1.6 && abeam > 1.7;
  // A boat through the first two gates that swings wide of the last one is left to it while she is still coming
  // back in toward the mark, so a rounding the gates would score is scored on the same tick as before when she
  // goes straight on; one that swings out and then turns back in is scored by the gate, later, as it always was.
  const from = fromMark(mark, before.along, before.across);
  const comingIn = boat.roundStep === 2 && ahead > 1.6 && markDistance < Math.hypot(from.ahead, from.abeam);
  const round = free && !boat.markScraped && boat.markAngle! > 0 && (abeam > 1.7 || boat.markAngle! > Math.PI / 2) && !comingIn;
  if (unwound && near && boat.roundStep === 0 && ahead >= -5 && ahead <= 0 && abeam < -1.45) {
    boat.roundStep = 1;
  } else if (near && boat.roundStep === 1 && ahead > 2.5 && abeam < 0.6) {
    boat.roundStep = 2;
    return "Turn to starboard round the mark.";
  } else if (gates || round) {
    boat.markAngle = undefined;
    boat.markScraped = false;
    boat.markHitTime = undefined;
    boat.leg += 1;
    if (boat.leg >= roundings(boat.course)) {
      boat.phase = 2;
      return boat.course.finish ? "Mark rounded. Sail home through the finish line." : "Mark rounded. Finish through the start line.";
    }
    boat.roundStep = 0;
    return nextMarkCall(boat);
  }
  return "";
}

/**
 * Race progress used for placings: 0–1 before the start, then one unit for each leg to a mark (1 + leg … 2 + leg),
 * one for the leg home after the last rounding, and that plus one once finished. On a leg it is how far the boat
 * has come along the line from where the leg began toward the mark, up to 0.34; each step of the rounding then
 * adds a fixed amount, so following the arc round the buoy never loses ground.
 */
export function raceProgress(boat: Boat) {
  const total = roundings(boat.course);
  if (boat.wreck) return -1;
  if (boat.finished) return 2 + total;
  const { along } = coursePosition(boat);
  if (boat.phase === 0) return clamp(along / startLine.along, -0.4, 0.98);
  const mark = courseMark(boat);
  if (boat.phase === 1) {
    const { marks } = boat.course;
    const from = boat.leg === 0 ? coursePoint(startLine.along, 0) : markPoint(marks[(boat.leg - 1) % marks.length]);
    if (boat.roundStep > 0) return 1 + boat.leg + 0.34 + boat.roundStep * 0.22;
    const to = markPoint(mark);
    const leg = Math.max(1, distance(from.x, from.z, to));
    const covered = clamp(((boat.x - from.x) * (to.x - from.x) + (boat.z - from.z) * (to.z - from.z)) / (leg * leg), 0, 1);
    return 1 + boat.leg + 0.34 * covered;
  }
  if (offAxis(boat.course)) {
    // Home from the last mark: how far along the line from the mark to the middle of the finish.
    const from = markPoint(mark), to = finishLine(boat.course).centre;
    const leg = Math.max(1, distance(from.x, from.z, to));
    return 1 + total + 0.98 * clamp(((boat.x - from.x) * (to.x - from.x) + (boat.z - from.z) * (to.z - from.z)) / (leg * leg), 0, 1);
  }
  return 1 + total + 0.98 * clamp((mark.along + 5 - along) / (mark.along + 5 - startLine.along), 0, 1);
}

/**
 * How far a boat has strayed from where it should be sailing. On the prototype's course, its distance from its
 * race target, as the prototype measured it. On the river course, whose legs are longer than the prototype's
 * whole course, its distance from the leg it is sailing.
 */
export function strayDistance(boat: Boat) {
  const target = raceTarget(boat);
  if (boat.phase === 0 || !offAxis(boat.course)) return distance(boat.x, boat.z, target);
  const { marks } = boat.course;
  const mark = courseMark(boat);
  const from = boat.phase === 2 ? markPoint(mark)
    : boat.leg === 0 ? lineCentre() : markPoint(marks[(boat.leg - 1) % marks.length]);
  const to = boat.phase === 2 ? finishLine(boat.course).centre : markPoint(mark);
  const dx = to.x - from.x, dz = to.z - from.z;
  const t = clamp(((boat.x - from.x) * dx + (boat.z - from.z) * dz) / Math.max(1e-9, dx * dx + dz * dz), 0, 1);
  return Math.min(distance(boat.x, boat.z, target), Math.hypot(boat.x - from.x - t * dx, boat.z - from.z - t * dz));
}

export function tackForWind(from: number, heading: number, current: Tack): Tack {
  // Wait until the wind has crossed decisively, including across the stern.
  const side = Math.sin(radians(difference(from, heading)));
  return Math.abs(side) < 0.18 ? current : side < 0 ? "port" : "starboard";
}

export function moveSheet(boat: Boat, command: number, dt: number) {
  const rate = command < 0 ? 0.64 / (1 + 1.8 * boat.sheetLoad) : 0.5 + boat.sheetLoad * 0.34;
  boat.sheet = clamp(boat.sheet + command * rate * dt, 0, 1);
}

export function sailForWind(boat: Boat, offWind: number, wind: { speed: number }, dt: number,
  pointOfSail = polarDrive(offWind, wind.speed)) {
  const trimError = boat.sheet - sheetForWind(offWind);
  const eased = clamp((trimError - 0.035) / 0.34, 0, 1);
  const overtrimmed = clamp((-trimError - 0.08) / 0.33, 0, 1);
  const drive = pointOfSail * (1 - 0.88 * eased) * (1 - 0.54 * overtrimmed);
  const pressure = pointOfSail * (1 - 0.96 * eased) * (1 + 0.32 * overtrimmed);
  const load = clamp(pressure * (wind.speed / 13.2) ** 1.7 * (1.13 - 0.35 * boat.sheet), 0, 1);
  boat.sheetLoad = approach(boat.sheetLoad, load, 4.3, dt);
  boat.trimState = offWind < 43 ? "into wind" : eased > 0.28 ? "flapping" : overtrimmed > 0.24 ? "tight" : "drawing";
  return { drive, pressure };
}

/**
 * The heading a boat is set on after a capsize or after straying too far (rightBoat, resetToCourse): along its
 * leg, or, if it went over part-way round a mark, the way it was pointing.
 */
export function resetHeading(boat: Pick<Boat, "phase" | "course" | "leg" | "roundStep" | "heading"> & Partial<Pick<Boat, "from">>) {
  if (boat.phase === 0) return courseHeading;
  if (boat.phase === 1 && boat.roundStep > 0) return boat.heading;
  const mark = courseMark(boat);
  const heading = boat.phase === 2 ? headingFrom(mark, boat.course) : headingTo(mark);
  // A river leg can lead up into the wind: set the boat close-hauled toward it rather than in irons.
  return offAxis(boat.course) && boat.from !== undefined ? sailable(heading, boat.from) : heading;
}

/** How far from a buoy a righted boat is put, so it comes up clear of it. */
const RIGHTED_CLEAR = 3;

/**
 * Brings a capsized boat upright where it went over, keeping its leg, clear of any buoy. (The prototype put it
 * back before its mark, which on the lap course could carry it most of a leg ahead.)
 */
export function rightBoat(boat: Boat) {
  for (const mark of boat.course.marks) {
    const at = markPoint(mark);
    const dx = boat.x - at.x;
    const dz = boat.z - at.z;
    const gap = Math.hypot(dx, dz);
    if (gap >= RIGHTED_CLEAR) continue;
    boat.x = at.x + (gap > 1e-6 ? (dx / gap) * RIGHTED_CLEAR : RIGHTED_CLEAR);
    boat.z = at.z + (gap > 1e-6 ? (dz / gap) * RIGHTED_CLEAR : 0);
  }
  settle(boat);
}

/** Puts a boat that strayed far from its course back on it, before its next mark (or behind the line). */
export function resetToCourse(boat: Boat) {
  const mark = courseMark(boat);
  if (boat.phase === 1) boat.roundStep = 0;
  // She is lifted back before her mark, so her turn round it starts again from there.
  boat.markAngle = undefined;
  boat.markScraped = false;
  const home = finishLine(boat.course).centre, at = markPoint(mark);
  const reset =
    boat.phase === 0
      ? coursePoint(0, boat.lane)
      : boat.phase === 2
        ? offAxis(boat.course)
          ? { x: at.x + (home.x - at.x) * 0.1, z: at.z + (home.z - at.z) * 0.1 }
          : nearMark(mark, -2, 4)
        : nearMark(mark, -12, -3.6);
  boat.x = reset.x;
  boat.z = reset.z;
  settle(boat);
}

/** Sets a righted or replaced boat sailing on its reset heading, trimmed, flat and slow. */
function settle(boat: Boat) {
  boat.heading = resetHeading(boat);
  boat.speed = 1.25;
  boat.tack = tackForWind(boat.from, boat.heading, boat.tack);
  boat.weight = windwardSide(boat) * 0.42;
  boat.fore = 0;
  boat.heel = 0;
  boat.steer = 0;
  boat.sheet = sheetForWind(Math.abs(difference(boat.from, boat.heading)));
  boat.sheetLoad = 0.25;
  boat.boom = Math.sign(difference(boat.heading, boat.from)) * boomAngle(boat.sheet);
  boat.trimState = "drawing";
  boat.leeway = 0;
  boat.wake.length = 0;
}

/**
 * Ideal fore-and-aft position. Slow boats want the sailor forward to lift the
 * transom clear; fast ones want the weight aft to keep the bow up.
 */
export const FORE_SPOT = 0.45;
export function idealFore(speed: number) {
  return mix(0.36, -0.23, clamp((speed - 1.7) / 1.25, 0, 1));
}

export function trimDrag(fore: number, speed: number) {
  return 1 - 0.16 * Math.max(0, Math.abs(fore - idealFore(speed)) - 0.25);
}

export function heelEfficiency(heel: number) {
  return 1 - 0.55 * clamp((Math.abs(heel) - 13) / 40, 0, 1);
}

/** Degrees of heel one unit of sailor weight (a full hike) gives. */
export const HEEL_PER_WEIGHT = 33;
/** Weight to windward of the race's resting seat: where the sailor sits with neither A nor D held. */
export const SEATED_HIKE = 0.42;

export const experimentalHandling = new WeakMap<Boat, { acceleration: number; drag: number; helm: number; spill: number }>();

/** The seats the weight keys reach: athwartships (`side`, as `weight`) and fore-and-aft (`fore`). */
export interface Seats { side: readonly number[]; fore: readonly number[] }

/** The race's nine seats: either side deck hiked out, or the resting seat to windward; aft, middle or forward. */
export function raceSeats(boat: Pick<Boat, "tack">, foreScale = FORE_SPOT): Seats {
  return { side: [-1, windwardSide(boat) * SEATED_HIKE, 1], fore: [-foreScale, 0, foreScale] };
}

/**
 * The best of the reachable seats right now: the side seat that leaves the least heel, and the fore-and-aft
 * seat nearest the ideal trim. The boat can only be as flat as that seat makes it, so that seat is the goal.
 */
export function bestSeat(boat: Pick<Boat, "heel" | "weight" | "speed" | "windHeel">, seats: Seats) {
  const windHeel = boat.windHeel ?? boat.heel - boat.weight * HEEL_PER_WEIGHT;
  const heelAt = (weight: number) => windHeel + weight * HEEL_PER_WEIGHT;
  const target = idealFore(boat.speed);
  const nearest = (values: readonly number[], score: (v: number) => number) =>
    values.reduce((best, v) => score(v) < score(best) ? v : best);
  const weight = nearest(seats.side, (w) => Math.abs(heelAt(w)));
  const fore = nearest(seats.fore, (f) => Math.abs(f - target));
  return { weight, fore, heel: heelAt(weight), idealFore: target };
}

/** Advances one boat by dt seconds. Returns an announcement, or "" when nothing happened. */
export function updateBoat(
  boat: Boat, input: BoatInput, dt: number, wind: Wind = steadyWind, trackProgress = true, freeSail = false,
): string {
  if (boat.finished) return "";
  boat.time += dt;
  if (boat.recover > 0) {
    boat.recover -= dt;
    boat.speed = approach(boat.speed, 0.2, 3, dt);
    if (boat.recover <= 0) {
      rightBoat(boat);
      boat.spill = 0;
      return "Back afloat. Rejoin the race.";
    }
    return "";
  }
  boat.wind = wind.speed;
  boat.from = wind.from;
  if (boat.helm6) moveRudder(boat, input.turn, !!input.center, dt);
  else if (input.center) boat.steer = 0;
  else boat.steer = clamp(boat.steer + input.turn * 1.9 * dt, -1, 1);
  boat.weight = approach(boat.weight, input.lean || windwardSide(boat) * SEATED_HIKE, 3.4, dt);
  boat.fore = approach(boat.fore, input.fore ?? 0, 3.0, dt);
  moveSheet(boat, input.sheet ?? 0, dt);
  boat.board = approach(boat.board, Number(boat.boardRaised), 4.8, dt);
  const apparent = difference(boat.from, boat.heading);
  const offWind = Math.abs(apparent);
  // Only the archived one-mark race follows the original drive law.
  // Lessons reuse its layout but manage their own progress.
  const legacy = trackProgress && boat.course === PROTOTYPE_COURSE
    ? clamp((offWind - 40) / 32, 0, 1) * (1 - 0.38 * clamp((offWind - 104) / 76, 0, 1))
    : undefined;
  const sail = sailForWind(boat, offWind, wind, dt, legacy);
  const leeward = apparent < 0 ? 1 : -1;
  boat.boom = approach(boat.boom, leeward * boomAngle(boat.sheet), boat.sheetLoad < 0.15 ? 2.4 : 4.8, dt);
  // Preserve the old scale for existing ghosts.
  const strength = wind.responsive ? clamp(wind.speed / steadyWind.speed, 0.3, 1.8) : 1;
  const windHeel = leeward * sail.pressure * 15 * (wind.responsive ? strength ** 1.5 : 1);
  const neutral = input.neutral && !input.lean;
  // Held head to wind before the start the sailor keeps her flat, wherever they sit.
  boat.windHeel = neutral ? -boat.weight * HEEL_PER_WEIGHT : windHeel;
  const heelTarget = neutral ? 0 : windHeel + boat.weight * HEEL_PER_WEIGHT;
  boat.heel = approach(boat.heel, heelTarget, 2.4, dt);
  boat.drive = sail.drive * heelEfficiency(boat.heel);
  const lessDrag = 0.25 * boat.board * clamp((offWind - 110) / 50, 0, 1);
  const targetSpeed = 0.16 + boat.drive * (2.35 + lessDrag) * trimDrag(boat.fore, boat.speed) * (boat.entry?.pace ?? 1) *
    (wind.responsive ? strength ** 0.5 : 1);
  // Carry way while turning through the wind. Blend out on a reach or with the helm
  // straight, so sitting head to wind still stalls and small corrections stay precise.
  const turning = boat.carrySpeed
    ? clamp((65 - offWind) / 22, 0, 1) * Math.abs(boat.steer) : 0;
  const response = boat.drive > 0.15 ? 1.18 : 0.72;
  const drag = targetSpeed < boat.speed ? mix(response, 0.245, turning) : response;
  const tuning = experimentalHandling.get(boat);
  const rate = tuning ? drag * (targetSpeed < boat.speed ? tuning.drag : tuning.acceleration) : drag;
  boat.speed = approach(boat.speed, targetSpeed, rate, dt);
  // A nearly stopped boat still turns slowly, so an inexperienced sailor can recover from a stall.
  const rudderRate = 12 + 27 * clamp(boat.speed / 2.6, 0, 1) + (boat.helm6 ? slowBite(boat.speed) : 0)
    + (boat.helm7 ? bearingAway(boat, offWind, apparent) : 0)
    + turning * 23 * clamp((boat.speed - 0.3) / 0.9, 0, 1);
  // Physics 6: until she has started, a centred tiller holds her course. Weather helm would otherwise bring an
  // untouched boat round onto the line by herself.
  const weatherHelm = boat.helm6 && boat.phase === 0 ? 0 : boat.heel * 0.12;
  boat.heading = wrap(boat.heading + (boat.steer * rudderRate * (tuning?.helm ?? 1) - weatherHelm) * dt);
  boat.tack = tackForWind(boat.from, boat.heading, boat.tack);
  const direction = unit(boat.heading);
  const lateralPressure = Math.abs(Math.sin(radians(apparent))) * sail.pressure;
  boat.leeway = approach(boat.leeway, ((leeward * boat.board * lateralPressure * wind.speed) / 13.2) * 0.92, 2.3, dt);
  const velocity = {
    x: direction.x * boat.speed + direction.z * boat.leeway,
    z: direction.z * boat.speed - direction.x * boat.leeway,
  };
  const before = coursePosition(boat);
  boat.x += velocity.x * dt;
  boat.z += velocity.z * dt;
  trailWake(boat, direction, velocity, dt);
  const progress = trackProgress ? checkRaceProgress(boat, before, dt) : "";
  if (progress) return progress;
  boat.spill = Math.abs(boat.heel) > (tuning?.spill ?? 48) ? boat.spill + dt : Math.max(0, boat.spill - dt * 2);
  if (boat.spill > 0.68) {
    boat.recover = 1.85;
    return `${boat.playerName ?? "Tom Tom"} capsized. Righting the dinghy…`;
  }
  if (freeSail ? Math.hypot(boat.x, boat.z) > 155 : strayDistance(boat) > 100) {
    resetToCourse(boat);
    return "Back on the course.";
  }
  return "";
}

/** Drops a wake point behind the transom every 0.11 s while she has way on, and lets points older than 4 s go. */
export function trailWake(boat: Boat, direction: Point, velocity: Point, dt: number) {
  boat.wakeClock += dt;
  if (boat.wakeClock >= 0.11 && boat.speed > 0.4) {
    boat.wakeClock = 0;
    const track = unit(degrees(Math.atan2(velocity.x, velocity.z)));
    boat.wake.push({
      x: boat.x - direction.x * 1.2, z: boat.z - direction.z * 1.2, direction: track, time: boat.time, power: boat.speed,
    });
  }
  while (boat.wake.length && boat.time - boat.wake[0].time > 4) boat.wake.shift();
}

/** How far from the middle of her finish line a boat sails on before she slows to a stop, well short of the bank. */
export const SAIL_ON_DISTANCE = 320;
/**
 * The way finished boats sail off: up the reach running west-north-west past the club, toward the upriver mark.
 * Both finish lines are crossed heading west or north-west, so a boat bears only a little onto it.
 */
export const SAIL_ON_HEADING = 284;
/** The easy pace, in m/s (about 3.5 kn), she settles to once she has finished. */
const SAIL_ON_PACE = 1.8;

/**
 * A finished boat sails on through her finish line and away up the river, as boats do, instead of stopping on
 * it. She eases onto SAIL_ON_HEADING, which has open water well past SAIL_ON_DISTANCE from every finish line
 * (tests/environment.test.ts), settles to a cruise, and slows to a stop once she is clear. Nothing is scored now:
 * a finished boat is out of every collision, wind shadow, wash and placing, and keeps her finish time.
 */
export function sailOn(boat: Boat, dt: number) {
  const { centre } = finishLine(boat.course);
  boat.time += dt;
  // Pushed over the line while capsized: she comes upright where she is before sailing on.
  if (boat.recover > 0) {
    boat.recover = Math.max(0, boat.recover - dt);
    boat.speed = approach(boat.speed, 0, 3, dt);
    if (boat.recover > 0) return;
    // Upright and trimmed, as rightBoat leaves her, but on the heading she has.
    boat.spill = 0;
    boat.heel = 0;
    boat.sheet = sheetForWind(Math.abs(difference(boat.from, boat.heading)));
    boat.boom = Math.sign(difference(boat.heading, boat.from)) * boomAngle(boat.sheet);
    boat.trimState = "drawing";
  }
  boat.steer = approach(boat.steer, 0, 3, dt);
  boat.heading = wrap(boat.heading + clamp(difference(SAIL_ON_HEADING, boat.heading), -6 * dt, 6 * dt));
  const clear = distance(boat.x, boat.z, centre) >= SAIL_ON_DISTANCE;
  boat.speed = approach(boat.speed, clear ? 0 : SAIL_ON_PACE, clear ? 0.5 : 0.35, dt);
  boat.leeway = approach(boat.leeway, 0, 2.3, dt);
  boat.heel = approach(boat.heel, 0, 0.8, dt);
  const direction = unit(boat.heading);
  const velocity = { x: direction.x * boat.speed, z: direction.z * boat.speed };
  boat.x += velocity.x * dt;
  boat.z += velocity.z * dt;
  trailWake(boat, direction, velocity, dt);
}

/** Simple autopilot for rival dinghies: steer to the next race target and trim to the wind. */
export function rivalInput(boat: Boat): BoatInput {
  return steerToHeading(boat, bearingTo(boat.x, boat.z, raceTarget(boat)));
}

export function steerToHeading(boat: Boat, heading: number): BoatInput {
  const error = difference(heading, boat.heading);
  const desiredRudder = clamp(error * 0.082, -0.92, 0.92);
  const trim = sheetForWind(Math.abs(difference(boat.from, boat.heading))) - boat.sheet;
  return {
    turn: clamp((desiredRudder - boat.steer) * 8, -1, 1),
    lean: boat.heel > 19 ? -1 : boat.heel < -19 ? 1 : 0,
    fore: clamp((2.12 - boat.speed) * 0.45, -0.3, 0.38),
    sheet: Math.abs(trim) > 0.024 ? Math.sign(trim) : 0,
  };
}
