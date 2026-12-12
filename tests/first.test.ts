import { expect, it } from "vitest";
import { firstSail } from "../src/challenges/first";
import { ChallengeRun } from "../src/challenges/runner";
import type { Key } from "../src/sim/race";

it("waits for a turn, a centre tap and an eased sheet, with no clock or unearned star", () => {
  const run = new ChallengeRun(firstSail);
  function press(key: Key, duration: number) {
    run.input({ tick: run.state.tick, type: "down", key });
    for (let i = 0; i < duration; i++) run.step();
    run.input({ tick: run.state.tick, type: "up", key });
    run.step();
  }
  press("ArrowLeft", 600);
  expect(run.state.tick).toBe(0);
  press("ArrowRight", 600);
  expect(run.index).toBe(1);
  const heading = run.state.boat.heading;
  press("ArrowDown", 600);
  expect(run.state.boat.heading).toBe(heading);
  expect(run.stars).toBeNull();
  press("c", 0);
  expect(run.state.boat.steer).toBe(0);
  expect(run.state.boat.trimState).toBe("tight");
  expect(run.index).toBe(2);
  press("ArrowDown", 300);
  expect(run.state.boat.trimState).toBe("drawing");
  expect(run.stars).toBe(1);
});
