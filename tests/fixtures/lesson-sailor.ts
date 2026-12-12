import { steerToHeading } from "../../src/sim/boat";
import { bearingTo, difference } from "../../src/sim/math";
import { ChallengeRun } from "../../src/challenges/runner";
import type { Challenge, LessonOptions } from "../../src/challenges/course";
import type { InputEvent, Key } from "../../src/sim/race";

export interface LessonPlan {
  /** Keys to hold this tick. Keys only: the plan never writes the boat or the score. */
  keys(run: ChallengeRun): Key[];
}

/**
 * Sails a coached lesson with key edges, as a child on a keyboard would. Returns the run, the recorded events,
 * and how many ticks the lesson spent paused at a checkpoint (guided runs only).
 */
export function sailLesson(challenge: Challenge, plan: LessonPlan, options: Partial<LessonOptions> = {}, limit = 60 * 120) {
  const run = new ChallengeRun(challenge, [], undefined, options);
  const held = new Set<Key>(), events: InputEvent[] = [];
  let calls = 0, paused = 0;
  while (run.stars === null && calls++ < limit) {
    const next = new Set(plan.keys(run));
    for (const key of new Set([...held, ...next])) {
      if (held.has(key) === next.has(key)) continue;
      const event: InputEvent = { tick: run.state.tick, type: next.has(key) ? "down" : "up", key };
      events.push(event);
      run.input(event);
    }
    held.clear();
    for (const key of next) held.add(key);
    // A child reading the question answers it; the sailor here always knows the answer.
    const question = run.question;
    if (question) run.predict(question.answer);
    const tick = run.state.tick;
    run.step();
    if (run.state.tick === tick) paused++;
  }
  return { run, events, paused };
}

/** Steer toward a heading with ← →, and (unless told not to) trim the sheet with ↑ ↓. */
export function helm(run: ChallengeRun, course: number, trim = true): Key[] {
  const cmd = steerToHeading(run.state.boat, course);
  const keys: Key[] = [];
  if (cmd.turn > 0.11) keys.push("ArrowRight");
  if (cmd.turn < -0.11) keys.push("ArrowLeft");
  if (trim && (cmd.sheet ?? 0) > 0) keys.push("ArrowDown");
  if (trim && (cmd.sheet ?? 0) < 0) keys.push("ArrowUp");
  return keys;
}

/** A tap: the key goes down on one tick and up on the next. */
export function tapper() {
  let last: Key | null = null;
  return (key: Key | null): Key[] => {
    if (key && last !== key) { last = key; return [key]; }
    last = null;
    return [];
  };
}

export const toward = (run: ChallengeRun) => {
  const goal = run.goal, boat = run.state.boat;
  return goal ? bearingTo(boat.x, boat.z, goal) : boat.heading;
};
export const offWind = (run: ChallengeRun) => Math.abs(difference(run.state.boat.heading, run.state.boat.from));
