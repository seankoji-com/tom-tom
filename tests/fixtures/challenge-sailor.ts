import { steerToHeading } from "../../src/sim/boat";
import { bearingTo, distance } from "../../src/sim/math";
import { ChallengeRun } from "../../src/challenges/runner";
import { offset, type Challenge } from "../../src/challenges/course";
import type { InputEvent, Key } from "../../src/sim/race";

/** A keyboard sailor: emits only key edges, never writes a boat or a score. */
export function sail(challenge: Challenge, ignore = false) {
  const run = new ChallengeRun(challenge);
  const held = new Set<Key>(), events: InputEvent[] = [];
  let stop = false, previous = 0;
  while (run.stars === null) {
    const { boat, tick } = run.state, t = run.target;
    let course = t ? bearingTo(boat.x, boat.z, t) : boat.from + 90;
    if (challenge.id === "brakes" && !ignore) {
      if (run.index !== previous) stop = false;
      // Leave room to coast upwind after putting the helm over.
      const approach = offset(t, boat.from + 180, 4.5);
      course = bearingTo(boat.x, boat.z, approach);
      if (distance(boat.x, boat.z, approach) < 4) stop = true;
      if (stop) course = boat.from;
    }
    if (challenge.id === "brakes" && ignore) course = t.heading;
    if (challenge.id === "irons" && ignore) course = boat.from;
    if (challenge.id === "tacks" && ignore) course = boat.from + 59;
    if (challenge.id === "rules") course = boat.from + 60;
    const cmd = steerToHeading(boat, course);
    const next = new Set<Key>();
    if (cmd.turn > 0.11) next.add("ArrowRight");
    if (cmd.turn < -0.11) next.add("ArrowLeft");
    if (challenge.id === "rules" && !ignore && distance(boat.x, boat.z, t) > 3) cmd.sheet = 1;
    if (challenge.id !== "points" || !ignore) {
      if ((cmd.sheet ?? 0) > 0) next.add("ArrowDown");
      if ((cmd.sheet ?? 0) < 0) next.add("ArrowUp");
    }
    // Hold A to hike out flat on port tack.
    if (challenge.id === "hiking" && !ignore) next.add("a");
    for (const key of new Set([...held, ...next])) {
      if (held.has(key) === next.has(key)) continue;
      const event: InputEvent = { tick, type: next.has(key) ? "down" : "up", key };
      events.push(event);
      run.input(event);
    }
    held.clear();
    for (const key of next) held.add(key);
    previous = run.index;
    run.step();
  }
  return { run, events };
}
