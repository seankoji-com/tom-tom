// Physics 6: how the rudder answers, and how a boat waits for the start. Races recorded at earlier versions never
// come here, so they replay as sailed.
import { startLine, coursePoint, courseHeading, boomAngle, type Boat } from "./boat";
import { clamp, difference } from "./math";

/** Rudder a key asks for the moment it goes down, so a tap is a small, sure correction. */
export const KEY_KICK = 0.25;
/** How fast the rudder comes back to the middle once let go, per second: full lock in a fifth of a second. */
export const HELM_RETURN = 5;

/**
 * Rudder travel per second while a steering key is held: slow at first, quickening the longer it is held (full
 * lock in about three quarters of a second), and quick when it is being brought back from the other side.
 */
export const keyHelmRate = (steer: number, turn: number) => steer * turn < 0 ? 4 : 0.5 + 1.2 * Math.abs(steer);

/** Where a settling turn ends: a little below the course, where she still has plenty of drive. */
// (A function: boat.ts and this file import each other, so its course is not there yet when this module loads.)
export const settleHeading = () => courseHeading + 6;
/** Degrees short of that over which a held key eases the rudder to the middle. */
const SETTLE = 22;

/**
 * Before the start a learner's key turns her up onto the start course and no further, so holding it too long
 * cannot stall her: a press that turns toward the course settles on it. Press again to go higher.
 */
export function latchCourse(boat: Boat, turn: number, learner: boolean) {
  boat.settling = learner && boat.phase === 0 && difference(settleHeading(), boat.heading) * turn > 3;
}

/** One step of the rudder. `turn` is the held keys (−1 … 1), `centre` a centre key held down. */
export function moveRudder(boat: Boat, turn: number, centre: boolean, dt: number) {
  if (centre || boat.centring && !turn) {
    const step = HELM_RETURN * dt;
    boat.steer = Math.abs(boat.steer) <= step ? 0 : boat.steer - Math.sign(boat.steer) * step;
    if (!boat.steer) boat.centring = false;
    return;
  }
  boat.centring = false;
  // A stick or the touch tiller asks for an angle, so its keys move the rudder at the steady rate its loop expects.
  const rate = boat.keyHelm ? keyHelmRate(boat.steer, turn) : 1.9;
  boat.steer = clamp(boat.steer + turn * rate * dt, -1, 1);
  if (boat.settling && turn) {
    const most = clamp(difference(settleHeading(), boat.heading) * turn / SETTLE, 0, 1);
    if (boat.steer * turn > most) boat.steer = turn * most;
  }
}

/** Extra turn rate, degrees a second at full rudder, so a slow boat still answers. Gone by about 3 knots. */
export function slowBite(speed: number) {
  const t = clamp((speed - 0.3) / 1.3, 0, 1);
  return 9 * (1 - t * t * (3 - 2 * t));
}

/**
 * Physics 7: extra turn rate, degrees a second at full rudder, while she turns away from the wind. A sail pulls the
 * bow up toward the wind, so she bears away best with the sheet eased, as a sailor is taught to do it.
 */
export function bearingAway(boat: Boat, offWind: number, apparent: number) {
  if (boat.steer * apparent >= 0) return 0;
  return 13 * clamp((offWind - 45) / 30, 0, 1) * (0.45 + 0.55 * clamp(boat.sheet / 0.45, 0, 1)) * clamp(boat.speed / 1.2, 0, 1);
}

/**
 * The start: every boat is already sailing, on a reach below the course, so the sailor only has to turn up toward
 * the line and the sail stays full all the way. An untouched boat sails on past the outer end of the line.
 */
export const START_HEADING = 115;
/** Metres behind the start line the front row is at fifteen seconds to go. */
export const START_BACK = 30.5;
/** A small fleet's rivals wait further up, or their easier pace would leave them all behind the sailor. */
export const RIVAL_BACK = 21;
/**
 * A full fleet waits in rows, all of them clear ahead of the sailor: level with her, its hulls would lean on hers
 * and carry an untouched boat over the line.
 */
export const FLEET_BACK = 20;
export const FLEET_ROW_SPACING = 3.5;
/** About 1.8 knots. */
export const START_SPEED = 0.92;
const START_SHEET = 0.3;

/** Where a boat in `lane` (and `row`, 0 the front) is at fifteen seconds to go. */
export const startPosition = (lane = -1.7, row = 0, back = START_BACK) =>
  coursePoint(startLine.along - back - FLEET_ROW_SPACING * row, 1.32 * lane - 1.2);

/** Puts a boat in its start pose, drawing on port tack in a breeze from `from`. */
export function setStartPose(boat: Boat, from: number, lane: number, row?: number) {
  const at = startPosition(lane, row, !boat.entry ? START_BACK : row === undefined ? RIVAL_BACK : FLEET_BACK);
  Object.assign(boat, at, {
    heading: START_HEADING, speed: START_SPEED, tack: "port", weight: -0.42, sheet: START_SHEET,
    boom: Math.sign(difference(START_HEADING, from)) * boomAngle(START_SHEET), trimState: "drawing",
    sheetLoad: 0.25, drive: 0.6,
  } satisfies Partial<Boat>);
}
