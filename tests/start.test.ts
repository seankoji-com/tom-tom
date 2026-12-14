import { expect, it } from "vitest";
import { coachingTip } from "../src/hud";
import { courseHeading, SPRINT } from "../src/sim/boat";
import { difference } from "../src/sim/math";
import { lineSides } from "../src/sim/rules";
import { createRace, stepRace, TICK_RATE } from "../src/sim/race";
import { MomentLog } from "../src/replay/moments";

it.each(["learn", "club"] as const)("lines the %s fleet up side-on and waits for the sailor to steer", startMode => {
  const race = createRace({ startMode });
  expect(race.countdown).toBe(15);
  for (const boat of [race.boat, ...race.rivals]) {
    expect(difference(courseHeading, boat.heading)).toBe(90);
    expect(lineSides(boat).mostForward).toBeLessThan(0);
  }
  while (race.tick < 15 * TICK_RATE) stepRace(race);
  expect(race.boat.time).toBe(0);
  expect(race.countdown).toBe(0);
  expect(race.boat.phase).toBe(0);
  expect(race.sailors[0].recalled).toBe(false);
  expect(race.pass).toBeNull();
});

function launch(secondsLeft: number) {
  const state = createRace({ course: SPRINT });
  const log = new MomentLog(state);
  const tips = new Set<string>();
  while (state.tick < 36 * TICK_RATE && state.startTime === null) {
    state.held.clear();
    if (state.countdown <= secondsLeft && state.countdown > secondsLeft - .65) state.held.add("ArrowRight");
    if (state.boat.heading >= 85 && state.boat.heading < 180) state.held.add("c");
    stepRace(state);
    log.observe(state);
    tips.add(coachingTip(state));
  }
  return { state, log, tips: [...tips].join(" ") };
}

it("times the bow at the horn, rewards a close start and measures the cost of waiting", () => {
  const { state, log, tips } = launch(14);
  expect(state.startTime).toBeGreaterThan(0);
  expect(state.startTime).toBeLessThan(1);
  expect(tips).toMatch(/14 seconds.*Hold →.*Tap Space.*Nice start!/);
  expect(log.list().map(m => m.label)).toEqual(["Start"]);
  expect(log.list()[0].note).toContain(state.startTime!.toFixed(1) + " s after the horn");
  expect(launch(10).state.startTime).toBeGreaterThan(4);
});

it("recalls an early Learn boat and withholds the first mark and wash", () => {
  const { state, tips } = launch(15);
  expect(tips).toMatch(/Too soon!.*Over the line!.*Over early!/);
  expect(state.sailors[0].recalled).toBe(true);
  expect(state.startTime).toBeNull();
  expect(state.boat.phase).toBe(0);
  expect(state.pass).toBeNull();
});
