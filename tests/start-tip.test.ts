// The start tip stops asking for a turn once the boat is on her way between the buoys.
import { describe, expect, it } from "vitest";
import { coachingTip } from "../src/hud";
import { courseHeading, SPRINT, startLine } from "../src/sim/boat";
import { createRace } from "../src/sim/race";
import { lineSides } from "../src/sim/rules";
import { unit } from "../src/sim/math";

/** A boat some way behind the middle of the line, pointing this far off the course across it. */
function approach(offCourse: number, speed: number, countdown: number) {
  const state = createRace({ physics: 6, assistance: "club", course: SPRINT });
  const ahead = unit(courseHeading), { boat } = state;
  // From where she is put to begin with, straight back or forward to eight metres short of the line.
  const shift = -lineSides(boat).mostForward - 8;
  Object.assign(boat, {
    x: boat.x + ahead.x * shift, z: boat.z + ahead.z * shift, heading: courseHeading + offCourse, speed, steer: 0, leeway: 0, settling: false,
  });
  state.countdown = countdown;
  return state;
}

describe("the start tip", () => {
  it("leaves a boat alone that will cross between the buoys in time", () => {
    expect(coachingTip(approach(12, 2, 4))).not.toMatch(/^Hold/);
  });

  it("asks for a turn from one that is pointing well away", () => {
    expect(coachingTip(approach(50, 2, 4))).toMatch(/^Hold ← to turn/);
  });

  it("asks for only a little more when she points at the line but would get there late", () => {
    expect(coachingTip(approach(12, 0.6, 2))).toMatch(/^Steer left a little/);
  });

  it("knows the line is wide enough for that to matter", () => {
    expect(startLine.halfWidth).toBeGreaterThan(5);
  });
});
