import { expect, it } from "vitest";
import { launch } from "../src/challenges/course";
import { points } from "../src/challenges/points";
import { ChallengeRun } from "../src/challenges/runner";
import { MomentLog } from "../src/replay/moments";
import { createRace } from "../src/sim/race";

it("waits for the player's boom crossing and ignores other sailors on the same tick", () => {
  const state = createRace();
  const log = new MomentLog(state);
  state.countdown = 0;
  state.boat.heading = state.boat.from + 179;
  state.boat.tack = state.boat.tack === "port" ? "starboard" : "port";
  state.tick = 1;
  log.observe(state);
  expect(log.list()).toEqual([]);
  state.tick++;
  state.log.push({ tick: 2, text: "", signal: "crash-gybe", gybeBoat: 0 },
    { tick: 2, text: "", signal: "gybe", gybeBoat: 1 });
  log.observe(state);
  state.tick++;
  state.log.push({ tick: 3, text: "", signal: "gybe", gybeBoat: 0 });
  log.observe(state);
  expect(log.list().map(m => m.label)).toEqual(["Crash gybe", "Clean gybe"]);
  expect(log.list()[0].note).toMatch(/Sheet in.*weight across/);
});

it.each(["boundary", "timeout"])("names the missed ball and required course on %s", cause => {
  const run = new ChallengeRun(points);
  run.index = 2;
  if (cause === "boundary") run.state.boat.x += 1000;
  else run.state.tick = points.seconds * 60 - 1;
  run.step();
  expect(run.stars).toBe(0);
  expect(run.line).toContain(cause === "boundary" ? "off course" : "Time's up");
  expect(run.line).toMatch(/ball 3.*full sail.*Beam reach/);
});

it("awards the final ball even on the timeout tick", () => {
  const run = new ChallengeRun(points);
  run.index = 5;
  launch(run.state.boat, run.target, run.target.heading);
  run.state.tick = points.seconds * 60 - 1;
  run.step();
  expect(run.stars).toBe(1);
  expect(run.index).toBe(6);
});
