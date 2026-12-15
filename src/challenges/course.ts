import {
  boomAngle, makeBoat, sheetForWind, steadyWind, windwardSide, type Boat, type BoatInput, type Seats,
} from "../sim/boat";
import { difference, unit, wrap, type Point } from "../sim/math";
import { between, dot } from "../sim/rules";
import type { Key, RaceState } from "../sim/race";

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
/** What a coached lesson step sees of the player's controls this tick. */
export interface Controls {
  input: BoatInput;
  /** Keys pressed down on this tick. */
  pressed: ReadonlySet<Key>;
  held: ReadonlySet<Key>;
}
/** One checkpoint of a coached lesson. */
export interface LessonStep {
  /** Short name for the HUD. */
  name: string;
  /** The coach's instruction. Shown in guided runs only; runs on your own show the name. */
  line: string;
  /** The key to light up on the control panel while this step is shown, if any. */
  key?: Key;
  /** Guided runs hold the boat still while this returns true: the lesson pauses at a checkpoint. */
  wait?(controls: Controls): boolean;
  /** The camera this step is best seen from, until the player picks one. */
  view?: "overhead" | "close";
  /** An optional question asked (guided runs only) before the step, with the answer that turns out true. */
  predict?: { question: string; options: [string, string]; answer: 0 | 1 };
}
export interface Course {
  targets: Target[];
  buoy?: Point;
  /** More orange buoys, for lessons with a second mark. */
  buoys?: Point[];
  hint(index: number): string;
  /** Evaluate this tick after boat physics. Return an outcome only on a scoring edge. */
  check(index: number, step: Step): Outcome | undefined;
  /** Coached lessons: one checkpoint per step, in order, with no clock. */
  steps?: LessonStep[];
  /** Where the guide points during a lesson step, if anywhere. */
  goal?(index: number): Point | undefined;
  /** Lessons may adjust the controls before physics (the wind lab turns the wind, for example). */
  drive?(index: number, controls: Controls, dt: number): BoatInput;
  /** The seats `drive` leaves the weight keys, when it overrides them; the wind clock's balance goal is one of these. */
  seats?(seats: Seats): Seats;
  /** Which way is up in the overhead view: the wind's source, or the bow. */
  overheadUp?: "wind" | "heading";
  /** Lessons with no destination bring the boat back to `at` when it strays `radius` metres from it. */
  roam?: { at: Point; radius: number };
}
export interface Outcome {
  collect?: string;
  stars?: number;
  fail?: string;
  /** The lesson put the boat back at a start: sit the sailor on its windward side again. */
  relaunch?: boolean;
}
export interface LessonOptions {
  /** 1 starts on port tack (wind over the port side), −1 on starboard: the mirror image. */
  side: 1 | -1;
  guided: boolean;
}
/**
 * How a coached lesson reads the weight keys. `seat`: A and D move the sailor to that side, where they stay
 * (holding the key hikes out). `spots`: holding W/A/S/D (or any two-key corner) picks one of the nine spots;
 * releasing all keys sits in the middle.
 */
export type WeightControl = "seat" | "spots";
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
  /** A coached lesson: untimed, no ladder stars, guided or on your own, and (if `mirror`) from either tack. */
  coached?: { mirror: boolean; weight?: WeightControl; done: string; group?: string };
  build(state: RaceState, options: LessonOptions): Course;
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
  // Seat the sailor and set the boom for this heading, so a mirrored start isn't drawn on the other tack's side.
  boat.weight = windwardSide(boat) * 0.42;
  boat.boom = Math.sign(difference(course, boat.from)) * boomAngle(boat.sheet);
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
