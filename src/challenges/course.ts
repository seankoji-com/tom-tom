import { makeBoat, sheetForWind, steadyWind, type Boat, type BoatInput } from "../sim/boat";
import { difference, unit, wrap, type Point } from "../sim/math";
import { between, dot } from "../sim/rules";
import type { RaceState } from "../sim/race";

export type Target = Point & {
  kind: "ball" | "cap" | "gate" | "buoy";
  name: string;
  heading: number;
  halfWidth?: number;
};
export interface Step {
  before: Point & { heading: number };
  input: BoatInput;
}
export interface Course {
  targets: Target[];
  buoy?: Point;
  hint(index: number): string;
  /** Evaluate this tick after boat physics. Return an outcome only on a scoring edge. */
  check(index: number, step: Step): { collect?: string; stars?: number; fail?: string } | undefined;
}
export interface Challenge {
  id: string;
  title: string;
  skill: string;
  brief: string;
  medals: string;
  seconds: number;
  wind?: number;
  rivals?: number;
  /** Hiking starts the sailor amidships. Other courses use the normal assisted hike. */
  manualWeight?: boolean;
  build(state: RaceState): Course;
}
export const origin = { x: 0, z: 0 };
export const heading = (off: number) => wrap(steadyWind.from + off);
export function offset(p: Point, degrees: number, length: number): Point {
  const u = unit(degrees);
  return { x: p.x + u.x * length, z: p.z + u.z * length };
}
export function launch(boat: Boat, at: Point, course: number, speed = 1.8) {
  const fresh = makeBoat(boat.entry);
  Object.assign(boat, fresh, at, { heading: course, speed, sheet: sheetForWind(Math.abs(difference(course, boat.from))),
    tack: difference(course, boat.from) >= 0 ? "port" : "starboard", wind: boat.wind });
}
export function gates(legs: readonly [number, number][], width = 2.8): Target[] {
  let p = origin;
  return legs.map(([off, length], i) => {
    const course = heading(off);
    p = offset(p, course, length);
    return { ...p, heading: course, halfWidth: width, kind: "gate", name: "Gate " + (i + 1) };
  });
}
/** Forward segment crossing, clipped to the gap between the two floating marks. */
export function crossed(before: Point, after: Point, gate: Target) {
  const normal = unit(gate.heading);
  const a = dot(between(gate, before), normal), b = dot(between(gate, after), normal);
  if (a >= 0 || b < 0) return false;
  const t = -a / (b - a);
  const hit = { x: before.x + (after.x - before.x) * t, z: before.z + (after.z - before.z) * t };
  return Math.abs(dot(between(gate, hit), unit(gate.heading + 90))) <= gate.halfWidth!;
}
export const timeStars = (tick: number, silver: number, gold: number) =>
  tick <= gold * 60 ? 3 : tick <= silver * 60 ? 2 : 1;
