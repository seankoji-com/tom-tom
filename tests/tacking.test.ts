import { expect, it } from "vitest";
import { sheetForWind } from "../src/sim/boat";
import { difference } from "../src/sim/math";
import { createRace, stepRace, TICK } from "../src/sim/race";

function tack(direction: number, speed: number, physics?: 2) {
  const state = createRace({ physics, freeWind: 9, assistance: "fun" });
  const { boat, wind } = state;
  Object.assign(boat, { heading: wind.from - direction * 55, speed, sheet: sheetForWind(55) });
  state.held.add(direction > 0 ? "ArrowRight" : "ArrowLeft");
  let ticks = 0;
  for (let i = 0; i < 600; i++) {
    const angle = direction * difference(boat.heading, wind.from);
    if (angle > 43) return { seconds: ticks * TICK, speed: boat.speed };
    if (angle >= -43) ticks++;
    stepRace(state);
  }
  throw new Error("Failed to cross the wind");
}

it.each([-1, 1])("carries speed across the no-go zone in direction %i", direction => {
  const old = tack(direction, 1.6);
  const current = tack(direction, 1.6, 2);
  const slow = tack(direction, 0.2, 2);
  expect(current.speed).toBeGreaterThan(old.speed * 4);
  expect(current.seconds).toBeLessThan(2.3);
  expect(current.speed).toBeGreaterThan(0.85);
  expect(slow.seconds).toBeGreaterThan(4);
  expect(old.seconds).toBeGreaterThan(4);
});
