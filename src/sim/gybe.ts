import type { Boat } from "./boat";
import { clamp, difference } from "./math";

export type GybeSignal = "gybe" | "crash-gybe";
type GybeFrame = Pick<Boat, "boom" | "heading">;
const across = 0.2;
const hiked = 0.45;

export function onRun(heading: number, from: number) {
  return Math.abs(difference(heading, from)) >= 145;
}

export function classifyGybe(before: GybeFrame, boat: Boat, lastBoomSide = Math.sign(before.boom)): GybeSignal | null {
  const leeward = Math.sign(boat.boom);
  const oldSide = Math.sign(before.boom) || lastBoomSide;
  if (!leeward || !oldSide || leeward === oldSide ||
      !onRun(before.heading, boat.from) || !onRun(boat.heading, boat.from)) return null;
  return boat.sheet <= 0.55 && -leeward * boat.weight >= across ? "gybe" : "crash-gybe";
}

/** Kick the hull to leeward. Club also keeps the signed roll velocity in degrees/s. */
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

function kick(boat: Boat, leeward: number, degrees: number, limit: number) {
  boat.heel += leeward * clamp(degrees, 0, Math.max(0, limit - leeward * boat.heel));
}
