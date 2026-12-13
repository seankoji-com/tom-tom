import { expect, it } from "vitest";
import { minimapLayout } from "../src/minimap";
import { createRace } from "../src/sim/race";

it("keeps off-course rivals, the player and the course inside the minimap margins", () => {
  const race = createRace();
  Object.assign(race.boat, { x: 24, z: 60 });
  Object.assign(race.rivals[0], { x: -62, z: -6 });
  Object.assign(race.rivals[1], { x: 122, z: -22 });
  Object.assign(race.rivals[2], { x: 40, z: -102 });
  const { marks, pins, active, x, y } = minimapLayout(race);
  expect(active).toEqual(race.rivals);
  for (const point of [...marks, ...pins, race.boat, ...race.rivals]) {
    expect(Math.abs(x(point) - 100)).toBeLessThanOrEqual(80);
    expect(Math.abs(y(point) - 80)).toBeLessThanOrEqual(60);
  }
});

it("drops a finished rival from both the fleet and the map bounds", () => {
  const race = createRace();
  const rival = race.rivals[0];
  const before = minimapLayout(race);
  Object.assign(rival, { x: 200, z: -200, finished: true });
  const after = minimapLayout(race);
  expect(after.active).not.toContain(rival);
  expect(after.x(race.boat)).toBeCloseTo(before.x(race.boat));
  expect(after.y(race.boat)).toBeCloseTo(before.y(race.boat));
});
