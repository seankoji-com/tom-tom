// What the sailor is in the middle of. Everything on the screen that gives an order asks here first, so that no two of them
// ask for different things half way through a tack or a gybe.
import { boomAngle, sheetForWind, type Boat } from "../sim/boat";
import { gybeRuleFor, gybeSheetLimit, onRun } from "../sim/gybe";
import { difference } from "../sim/math";
import type { RaceState } from "../sim/race";

/** Degrees either side of the wind in which a sail gives no drive, and the closest a Sabot is sailed to it. */
const NO_GO = 43, CLOSE_HAULED = 54;
/** The boom is over once it lies this far out on the new side, radians, or most of the way to where the sheet lets it. */
const OVER = 0.26;
/** Rudder, of 1, that counts as turning rather than holding a course. */
const TURNING = 0.15;

/**
 * Head to wind or nearly: the heading to turn to, or null when she is sailing. The way she is already turning, so a tack is
 * carried through; with the rudder let go, the short way out.
 */
export function wayOut({ heading, from, steer }: Pick<Boat, "heading" | "from" | "steer">): number | null {
  const off = difference(heading, from);
  if (Math.abs(off) >= NO_GO) return null;
  const way = Math.abs(steer) > TURNING ? Math.sign(steer) : Math.sign(off) || 1;
  return from + way * CLOSE_HAULED;
}

/** Whether she is being turned through the wind right now, as opposed to lying stopped in it. */
export const tacking = (boat: Pick<Boat, "heading" | "from" | "steer">) => wayOut(boat) !== null && Math.abs(boat.steer) > TURNING;

/**
 * Turning the stern through the wind on a run, until the boom is seen to be over: `sheet in` while the sheet is too far out
 * for it to cross gently, then `hold`. Null at any other time, and on Easy, whose crew has the sheet. With the boom out on
 * the new side the ordinary trim is right again: she eases as she comes up.
 */
export function gybing({ assistance, physics, boat }: Pick<RaceState, "assistance" | "physics" | "boat">): "sheet in" | "hold" | null {
  if (assistance === "fun" || boat.finished || boat.wreck || boat.recover > 0 || !onRun(boat.heading, boat.from)) return null;
  const off = difference(boat.heading, boat.from);
  // The wind crosses the stern first and the boom follows it: for that moment she is still in the gybe, whatever the rudder.
  const crossing = boat.boom * Math.sign(off) < Math.min(OVER, 0.6 * boomAngle(boat.sheet));
  if (!crossing && boat.steer * Math.sign(off) <= TURNING) return null;
  return boat.sheet > gybeSheetLimit(gybeRuleFor(physics, assistance, false)) ? "sheet in" : "hold";
}

/**
 * Where the sheet is right, 0 hard in to 1 eased: about sailForWind's flapping and overtrim thresholds. Through a gybe it is
 * held in for the boom, not trimmed for speed. The keyboard's gauge and the touch rope both mark this.
 */
export function trimBand(state: Pick<RaceState, "assistance" | "physics" | "boat">) {
  if (gybing(state)) return { start: 0, end: gybeSheetLimit(gybeRuleFor(state.physics, state.assistance, false)) };
  const ideal = sheetForWind(Math.abs(difference(state.boat.heading, state.boat.from)));
  return { start: Math.max(0, ideal - 0.08 - 0.24 * 0.33), end: Math.min(1, ideal + 0.035 + 0.28 * 0.34) };
}

/** The word beside the end of the boom on a touch screen, or null when there is nothing to do there. */
export function boomWord(state: Pick<RaceState, "assistance" | "physics" | "boat">) {
  const { boat } = state, gybe = gybing(state);
  if (gybe) return gybe === "hold" ? "Hold it in" : "Sheet in";
  // Half way through a tack the steering cue says to keep turning: "away" could be taken for back.
  if (boat.trimState === "drawing" || tacking(boat)) return null;
  return boat.trimState === "into wind" ? "Turn away" : boat.trimState === "tight" ? "Ease" : "Sheet in";
}
