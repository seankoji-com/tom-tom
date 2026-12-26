import type { Boat } from "./boat";
import { clamp, difference } from "./math";

export type GybeSignal = "gybe" | "crash-gybe";
type GybeFrame = Pick<Boat, "boom" | "heading">;
const across = 0.2;
const hiked = 0.45;

export function onRun(heading: number, from: number) {
  return Math.abs(difference(heading, from)) >= 145;
}

/**
 * What a sailor answers for in a gybe, so a crash gybe is only ever something they could have prevented:
 * - `full`: sheet in and weight across as the boom comes over (sailing unassisted, and the gybe lesson).
 * - `sheet`: only the sheet, because the boat picks the seat (Normal and Hard, and the rival boats).
 * - `never`: nothing, because the crew trims the sheet (Easy).
 */
export type GybeRule = "full" | "sheet" | "never";

/**
 * How far in the sheet must be (0 in, 1 out) when the boom crosses, or it slams across. The full rule (the lesson,
 * where there is time to set up) wants it well in. In a race the sailor gets the warning as she comes onto the
 * run (src/hud.ts gybeWarning); hauling in this far takes about 0.4 s of the second or so a hard turn leaves her.
 */
export const GYBE_SHEET = { full: 0.55, sheet: 0.75 } as const;

/** The sheet limit a rule asks for; `never` asks for nothing. */
export const gybeSheetLimit = (rule: GybeRule) => rule === "never" ? Infinity : GYBE_SHEET[rule];

/**
 * Which rule a boat sails by in a race or free sail. From physics 4 a crash gybe is only one the sailor could have
 * prevented; races recorded before then keep the full rule, so they replay as sailed.
 */
export function gybeRuleFor(physics: number | undefined, assistance: string | undefined, rival: boolean): GybeRule {
  if ((physics ?? 0) < 4) return "full";
  if (rival) return "sheet";
  return assistance === "fun" ? "never" : assistance ? "sheet" : "full";
}

export function classifyGybe(before: GybeFrame, boat: Boat, lastBoomSide = Math.sign(before.boom),
  rule: GybeRule = "full"): GybeSignal | null {
  const leeward = Math.sign(boat.boom);
  const oldSide = Math.sign(before.boom) || lastBoomSide;
  if (!leeward || !oldSide || leeward === oldSide ||
      !onRun(before.heading, boat.from) || !onRun(boat.heading, boat.from)) return null;
  if (rule === "never") return "gybe";
  const sheeted = boat.sheet <= gybeSheetLimit(rule);
  return sheeted && (rule === "sheet" || -leeward * boat.weight >= across) ? "gybe" : "crash-gybe";
}

/**
 * Kick the hull to leeward. A heavy crash gybe (club races sailed before physics 4) knocks her much harder and
 * keeps the signed roll velocity in degrees/s; otherwise it is a short knock and a little speed lost.
 */
export function crashGybe(boat: Boat, before: GybeFrame, dt: number, club: boolean) {
  const leeward = Math.sign(boat.boom);
  const turn = clamp(Math.abs(difference(boat.heading, before.heading)) / (30 * dt), 0, 1);
  const force = (boat.wind / 7) * (0.24 + 0.76 * boat.sheet) * (0.72 + 0.28 * turn);
  const unbalanced = 1 - 0.65 * clamp(-leeward * boat.weight / hiked, 0, 1);
  kick(boat, leeward, force * unbalanced * (club ? 53 : 7), club ? 85 : 38);
  boat.speed *= 1 - clamp(force * (club ? 0.16 : 0.025), 0, 0.32);
  return club ? leeward * force * unbalanced * 255 : 0;
}

export function settleGybeRoll(boat: Boat, roll: number, dt: number) {
  const leeward = Math.sign(roll);
  if (Math.abs(roll) < 1 || -leeward * boat.weight >= hiked) return 0;
  kick(boat, leeward, Math.abs(roll) * dt, 85);
  return roll * Math.exp(-1.45 * dt);
}

/** Physics 6 crash gybe: the roll it starts with, degrees a second, the furthest it takes her and how fast it dies. */
export const LURCH = 210;
const LURCH_LIMIT = 34;
const LURCH_DECAY = 7;

/** The sail snaps over and takes speed with it. */
export function lurch(boat: Boat) {
  boat.speed *= 0.9;
}

/** Carries a lurch (signed degrees a second) on by a step, well short of a capsize, and returns what is left. */
export function settleLurch(boat: Boat, roll: number, dt: number) {
  if (Math.abs(roll) < 4) return 0;
  kick(boat, Math.sign(roll), Math.abs(roll) * dt, LURCH_LIMIT);
  return roll * Math.exp(-LURCH_DECAY * dt);
}

function kick(boat: Boat, leeward: number, degrees: number, limit: number) {
  boat.heel += leeward * clamp(degrees, 0, Math.max(0, limit - leeward * boat.heel));
}
