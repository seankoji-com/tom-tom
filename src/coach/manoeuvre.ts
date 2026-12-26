// What the sailor is in the middle of. Everything on the screen that gives an order asks here first, so that no two of them
// ask for different things half way through a tack or a gybe.
import type { Boat } from "../sim/boat";
import { gybeRuleFor, gybeSheetLimit, onRun } from "../sim/gybe";
import { difference } from "../sim/math";
import type { RaceState } from "../sim/race";

/** Degrees either side of the wind in which a sail gives no drive, and the closest a Sabot is sailed to it. */
const NO_GO = 43, CLOSE_HAULED = 54;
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

/**
 * Turning the stern through the wind on a run, before the boom has come over: `sheet in` while the sheet is too far out for
 * the boom to cross gently, then `hold`. Null at any other time, and on Easy, whose crew has the sheet. Once the wind is on
 * the other side the ordinary trim is right again: she eases as she comes up.
 */
export function gybing({ assistance, physics, boat }: Pick<RaceState, "assistance" | "physics" | "boat">): "sheet in" | "hold" | null {
  if (assistance === "fun" || boat.finished || boat.wreck || boat.recover > 0 || !onRun(boat.heading, boat.from)) return null;
  const off = difference(boat.heading, boat.from);
  if (boat.steer * Math.sign(off) <= TURNING) return null;
  return boat.sheet > gybeSheetLimit(gybeRuleFor(physics, assistance, false)) ? "sheet in" : "hold";
}
