import { bearingTo, difference, unit, wrap } from "../../src/sim/math";
import type { ChallengeRun } from "../../src/challenges/runner";
import { tackLesson } from "../../src/challenges/tack-lesson";
import { gybeLesson } from "../../src/challenges/gybe-lesson";
import { windLab } from "../../src/challenges/wind-lab";
import { breezy, lightAir, wave } from "../../src/challenges/balance";
import type { Challenge } from "../../src/challenges/course";
import type { Key } from "../../src/sim/race";
import { helm, tapper, toward, type LessonPlan } from "./lesson-sailor";

export const side = (run: ChallengeRun) => run.options.side;
export const from = (run: ChallengeRun) => run.state.boat.from;

/** A keyboard sailor who knows how to tack. `skip` leaves out one part of the skill. */
/** `gybe` reaches head to wind, then bears away and turns the stern through the wind instead of the bow. */
export function tacker(skip?: "cross" | "tack" | "gybe"): LessonPlan {
  const tap = tapper();
  return { keys(run) {
    const s = side(run), boat = run.state.boat;
    const newSide: Key = s > 0 ? "d" : "a";
    switch (run.index) {
      case 0: return helm(run, from(run), false);
      case 1: return helm(run, wrap(from(run) + s * 58));
      case 2: return skip === "tack" ? helm(run, wrap(from(run) + s * 58)) : helm(run, wrap(from(run) - s * 58));
      case 3: if (skip === "gybe") return [...helm(run, wrap(boat.heading + s * 45), false), ...tap(newSide)];
        return [...helm(run, wrap(from(run) - s * 58)), ...(skip === "cross" ? [] : tap(newSide))];
      default: {
        let course = toward(run);
        if (Math.abs(difference(course, boat.from)) < 52) course = wrap(boat.from - s * 55);
        return helm(run, course);
      }
    }
  } };
}

/** A keyboard sailor who knows how to gybe. `skip` leaves out one part of the skill. */
/**
 * `past` sheets in but never turns, sailing on past the buoy. `outside` comes level with the buoy two metres on
 * the wrong side of it, so the buoy is outside the turn, then gybes as usual. `late` brushes past the buoy and
 * holds the reach for two more seconds before gybing as usual. `feint` comes in a little outside the buoy, starts
 * to turn, settles back onto the reach for two seconds, then gybes.
 */
export function gyber(skip?: "sheet" | "cross" | "past" | "outside" | "late" | "feint"): LessonPlan {
  let held = 0, feint = 0;
  const tap = tapper();
  return { keys(run) {
    const s = side(run);
    const second = wrap(from(run) - s * 140);
    if (skip === "outside" && run.index <= 1) {
      const buoy = run.course.buoy!, inside = unit(wrap(from(run) + s * 140 + s * 90));
      const wrong = { x: buoy.x + inside.x * 2, z: buoy.z + inside.z * 2 };
      const boat = run.state.boat;
      return [...helm(run, bearingTo(boat.x, boat.z, wrong), false), ...(run.index === 1 ? ["ArrowUp" as Key] : [])];
    }
    if (skip === "feint" && run.index <= 2 && feint < 54 + 125) {
      const buoy = run.course.buoy!, reach = wrap(from(run) + s * 140), out = unit(wrap(reach - s * 90));
      const boat = run.state.boat;
      if (run.index === 0) return helm(run, bearingTo(boat.x, boat.z, { x: buoy.x + out.x * 1.8, z: buoy.z + out.z * 1.8 }), true);
      if (run.index === 1) return [...helm(run, reach, false), "ArrowUp"];
      feint++;
      return feint <= 54 ? [s > 0 ? "ArrowRight" : "ArrowLeft"] : helm(run, reach, false);
    }
    if (skip === "late" && run.index <= 2 && held < 120) {
      const buoy = run.course.buoy!, reach = wrap(from(run) + s * 140), along = unit(reach);
      const boat = run.state.boat;
      if (run.index === 0) return helm(run, bearingTo(boat.x, boat.z, { x: buoy.x + along.x * 2, z: buoy.z + along.z * 2 }), true);
      if (run.index === 2) held++;
      return [...helm(run, reach, false), "ArrowUp"];
    }
    if (skip === "past" && run.index >= 1) return [...helm(run, wrap(from(run) + s * 140), false), "ArrowUp"];
    switch (run.index) {
      case 0: return helm(run, toward(run));
      case 1: return [...helm(run, wrap(from(run) + s * 140), false), ...(skip === "sheet" ? [] : ["ArrowUp" as Key])];
      case 2: return helm(run, second, false);
      case 3: return [...helm(run, second, false), ...(skip === "cross" ? [] : tap(s > 0 ? "d" : "a"))];
      default: return helm(run, toward(run));
    }
  } };
}

/** Works through the wind lab: the wind to the bow, port, starboard and stern, stronger, lighter, then a turn. */
export function windTurner(): LessonPlan {
  return { keys(run) {
    const rel = difference(run.state.boat.from, run.state.boat.heading);
    const aim = (target: number): Key[] => {
      const d = difference(target, rel);
      return Math.abs(d) < 3 ? [] : [d > 0 ? "e" : "q"];
    };
    return [aim(0), aim(-90), aim(90), aim(180), ["x" as Key], ["z" as Key], ["ArrowRight" as Key]][run.index] ?? [];
  } };
}

/** Moves the sailor seat by seat as each balance lesson asks. */
export function balancer(challenge: Challenge): LessonPlan {
  const tap = tapper();
  return { keys(run) {
    const s = side(run);
    const course = challenge === lightAir ? 100 : challenge === breezy ? s * 60 : s * 165;
    const keys = helm(run, wrap(from(run) + course));
    let key: Key | null = null;
    if (challenge === lightAir) key = run.index === 0 ? (run.foreNotch > 0 ? "s" : null) : run.foreNotch < 3 ? "w" : null;
    if (challenge === breezy) {
      const high = s > 0 ? 1 : 3, low = s > 0 ? 3 : 1, want = run.index === 1 ? low : high;
      key = run.sideNotch === want ? null : run.sideNotch > want ? "a" : "d";
    }
    if (challenge === wave) key = run.index === 1 ? (run.foreNotch > 1 ? "s" : null) : run.index === 2 && run.foreNotch < 2 ? "w" : null;
    return [...keys, ...tap(key)];
  } };
}

export const competent = new Map<Challenge, () => LessonPlan>([
  [tackLesson, () => tacker()], [gybeLesson, () => gyber()], [windLab, windTurner],
  [lightAir, () => balancer(lightAir)], [breezy, () => balancer(breezy)], [wave, () => balancer(wave)],
]);
/** Sailors who leave out the skill each lesson teaches. */
export const careless = new Map<Challenge, () => LessonPlan>([
  [tackLesson, () => tacker("cross")], [gybeLesson, () => gyber("sheet")], [windLab, () => ({ keys: () => [] })],
  [lightAir, () => ({ keys: run => helm(run, wrap(from(run) + 100)) })],
  [breezy, () => ({ keys: run => helm(run, wrap(from(run) + side(run) * 60)) })],
  [wave, () => ({ keys: run => helm(run, wrap(from(run) + side(run) * 165)) })],
]);
