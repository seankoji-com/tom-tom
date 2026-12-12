import { expect, it } from "vitest";
import { challenges, releaseHelm } from "../src/challenges/runner";
import { sail } from "./fixtures/challenge-sailor";

it("records releases at the paused tick for both applied and queued controls", () => {
  expect(releaseHelm(new Set(["ArrowDown", "w"]), [
    { tick: 10, type: "up", key: "w" }, { tick: 10, type: "down", key: "a" },
  ], 10)).toEqual([{ tick: 10, type: "up", key: "ArrowDown" }, { tick: 10, type: "up", key: "a" }]);
});

for (const challenge of challenges) {
  it(challenge.skill + " requires the skill and rewards a competent keyboard sailor", () => {
    const missed = sail(challenge, true).run;
    expect(missed.stars).toBe(0);
    const { run } = sail(challenge);
    expect(run.stars, JSON.stringify({ stage: run.index, line: run.line, pos: [run.state.boat.x, run.state.boat.z],
      time: run.state.tick / 60, target: run.target, heading: run.state.boat.heading })).toBeGreaterThanOrEqual(2);
    expect(run.state.tick).toBeLessThanOrEqual(90 * 60);
  });
}
