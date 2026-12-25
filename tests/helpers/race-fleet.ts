import { expect, it } from "vitest";
import { courseHeading, coursePoint, steerToHeading, type Boat } from "../../src/sim/boat";
import { fleetInput } from "../../src/sim/pilot";
import { createRace, stepRace, TICK_RATE } from "../../src/sim/race";
import { markDistance } from "../../src/sim/rules";
import { createSeries } from "../../src/sim/series";

export function place(boat: Boat, along: number, across = 0, heading = courseHeading) {
  Object.assign(boat, coursePoint(along, across), { heading });
  return boat;
}

/**
 * Whole-fleet races, the slowest of the racing rules tests. Vitest runs files side by side but the tests in
 * one file in turn, so the seeds are shared out over the race-fleet-*.test.ts files.
 */
export function everyBoatRoundsEveryMark(cases: (readonly ["club" | "learn", number])[]) {
  // One case per series seed, so the time limit covers one race and a slow CI runner cannot use it up across thirty.
  it.each(cases)("gets every boat round every mark of every lap in %s mode, series seed %i", (startMode, seed) => {
    const race = createRace({ startMode, series: createSeries(seed) });
    const fleet = [race.boat, ...race.rivals];
    // Let the fleet race up front. Tom Tom's finish ends Learn and starts the 150 s Club cutoff.
    const club = startMode === "club";
    place(race.boat, -8, club ? 16.5 : 2.2, race.wind.from);
    race.boat.speed = 0.16;
    const launchTick = TICK_RATE * (club ? 140 : 60);
    let closest = Infinity;
    while (race.mode === "sailing" && race.tick < TICK_RATE * 700) {
      const input = race.tick < launchTick
        ? steerToHeading(race.boat, race.wind.from)
        : fleetInput(race, 0, fleet);
      race.held.clear();
      if (input.turn > 0.2) race.held.add("ArrowRight");
      if (input.turn < -0.2) race.held.add("ArrowLeft");
      if ((input.sheet ?? 0) < 0) race.held.add("ArrowUp");
      if ((input.sheet ?? 0) > 0) race.held.add("ArrowDown");
      if (input.lean < 0) race.held.add("a");
      if (input.lean > 0) race.held.add("d");
      stepRace(race);
      for (const rival of race.rivals) {
        if (rival.phase > 0) closest = Math.min(closest, markDistance(rival));
      }
    }
    // Every boat gets round every mark of every lap. A slow one may still be on the run to the line when
    // the club finish window closes, but none is left circling a mark.
    const stuck = fleet.filter((boat) => !boat.finished && boat.phase !== 2).map((boat) => boat.entry?.name ?? "Tom Tom");
    expect(stuck, `series seed ${seed}`).toEqual([]);
    if (!club) expect(race.boat.finished, "Tom Tom finishes the learn race").toBe(true);
    expect(closest, `mark clearance for series seed ${seed}`).toBeGreaterThan(1.15);
  }, 30_000);
}

/** Club races for `count` series seeds from `first`. */
export const clubSeeds = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => ["club", first + index] as const);
