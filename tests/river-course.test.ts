// The river course's legs against each race's breeze, and the gust and lull patches the races sail in.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lineCentre, markPoint, RACE_MARKS, steadyWind } from "../src/sim/boat";
import { ChallengeRun, lessons } from "../src/challenges/runner";
import { GUST_RANGE, GUST_TILE, gustFactor, gustField } from "../src/sim/gusts";
import { bearingTo, difference, type Point } from "../src/sim/math";
import { createRace, runScript, stepRace, type InputEvent } from "../src/sim/race";
import { createSeries, recordRace, SERIES_WINDS, type SeriesState } from "../src/sim/series";

const learnScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8")) as InputEvent[];

/** Every leg sailed in a race: the start line to the top mark, round the lap, and the top mark home. */
function legs(): { name: string; from: Point; to: Point }[] {
  const points = [lineCentre(), ...RACE_MARKS.map(markPoint), markPoint(RACE_MARKS[0]), lineCentre()];
  const names = ["start", ...RACE_MARKS.map((mark) => mark.name), RACE_MARKS[0].name, "finish"];
  return points.slice(1).map((to, i) => ({ name: `${names[i]} → ${names[i + 1]}`, from: points[i], to }));
}

/** The wind of every race there is: the learn race and each club race of a series. */
function raceWinds() {
  let series: SeriesState = createSeries();
  const winds = [{ race: "learn", ...createRace().wind }];
  for (let i = 0; i < SERIES_WINDS.length; i++) {
    winds.push({ race: `club ${i + 1}`, ...createRace({ startMode: "club", series }).wind });
    series = recordRace(series, Array(6).fill(100));
  }
  return winds;
}

describe("river course legs", () => {
  it.each(raceWinds())("keeps every leg at least 15° off the wind's axis in the $race race", ({ from }) => {
    for (const leg of legs()) {
      const offWind = Math.abs(difference(bearingTo(leg.from.x, leg.from.z, leg.to), from));
      expect(offWind, `${leg.name} from ${from}°`).toBeGreaterThanOrEqual(15);
      expect(180 - offWind, `${leg.name} from ${from}°`).toBeGreaterThanOrEqual(15);
    }
  });

  it("mixes beats that need a tack with reaches and a run", () => {
    const offWinds = legs().map((leg) => Math.abs(difference(bearingTo(leg.from.x, leg.from.z, leg.to), steadyWind.from)));
    // Closer than a Sabot sails (about 50°): the boat has to tack up the leg.
    expect(offWinds.filter((off) => off < 50).length).toBeGreaterThanOrEqual(2);
    expect(offWinds.some((off) => off > 60 && off < 130)).toBe(true);
    expect(offWinds.some((off) => off >= 150)).toBe(true);
  });

  it("is two to three times the old course's length", () => {
    const length = legs().reduce((sum, leg) => sum + Math.hypot(leg.to.x - leg.from.x, leg.to.z - leg.from.z), 0);
    // The old two-lap learn course: 36 m out, then 58 m back and out, then 36 m home.
    expect(length / (36 + 58 + 58 + 36)).toBeGreaterThan(2);
    expect(length / (36 + 58 + 58 + 36)).toBeLessThan(3);
  });
});

describe("gusts and lulls", () => {
  const field = gustField(3, steadyWind);

  it("is the same for the same seed, and different for another", () => {
    const again = gustField(3, steadyWind);
    const other = gustField(4, steadyWind);
    let differs = false;
    for (let x = -60; x <= 120; x += 7) {
      for (let z = -80; z <= 40; z += 7) {
        expect(gustFactor(again, x, z, 42.5)).toBe(gustFactor(field, x, z, 42.5));
        differs ||= gustFactor(other, x, z, 42.5) !== gustFactor(field, x, z, 42.5);
      }
    }
    expect(differs).toBe(true);
  });

  it("stays within the gust range and has both gusts and lulls on the course", () => {
    let low = Infinity, high = -Infinity;
    for (let t = 0; t <= 600; t += 60) {
      for (let x = -40; x <= 100; x += 2) {
        for (let z = -80; z <= 30; z += 2) {
          const factor = gustFactor(field, x, z, t);
          low = Math.min(low, factor);
          high = Math.max(high, factor);
        }
      }
    }
    expect(low).toBeGreaterThanOrEqual(1 - GUST_RANGE);
    expect(high).toBeLessThanOrEqual(1 + GUST_RANGE);
    expect(low).toBeLessThan(0.85);
    expect(high).toBeGreaterThan(1.15);
    expect(gustFactor(null, 10, 10, 10)).toBe(1);
  });

  it("drifts slowly downwind", () => {
    // Over 10 s the whole pattern moves downwind (toward 210°) at well under a boat's speed: the breeze 10 s later
    // matches the breeze now, carried downwind, far better than it matches the breeze left where it was.
    const drift = Math.hypot(field.drift.x, field.drift.z);
    expect(drift).toBeGreaterThan(0.3);
    expect(drift).toBeLessThan(1.2);
    expect(Math.abs(difference(bearingTo(0, 0, field.drift), steadyWind.from + 180))).toBeLessThan(1e-6);
    let carried = 0, stayed = 0;
    for (let x = 0; x < GUST_TILE; x += 3) {
      for (let z = 0; z < GUST_TILE; z += 3) {
        const now = gustFactor(field, x, z, 100);
        carried += Math.abs(gustFactor(field, x + field.drift.x * 10, z + field.drift.z * 10, 110) - now);
        stayed += Math.abs(gustFactor(field, x, z, 110) - now);
      }
    }
    expect(carried).toBeLessThan(stayed * 0.25);
  });

  it("changes the breeze each boat sails in during a race, the same way every time", () => {
    const first = runScript(learnScript);
    const second = runScript(learnScript);
    expect(second.boat.finishTime).toBe(first.boat.finishTime);
    expect(second.log).toEqual(first.log);
    expect([second.boat.x, second.boat.z]).toEqual([first.boat.x, first.boat.z]);
    // Sampled through the race, Tom Tom's breeze is sometimes above and sometimes below the race wind.
    const race = createRace();
    const seen = new Set<string>();
    for (let tick = 0; tick < 60 * 200; tick++) {
      stepRace(race);
      if (race.boat.wind > race.wind.speed + 0.3) seen.add("gust");
      if (race.boat.wind < race.wind.speed - 0.3) seen.add("lull");
    }
    expect([...seen].sort()).toEqual(["gust", "lull"]);
    // Without patches the breeze is the race wind everywhere.
    const steady = createRace({ gusts: false });
    for (let tick = 0; tick < 600; tick++) stepRace(steady);
    expect(steady.boat.wind).toBe(steady.wind.speed);
  });

  it("gives each club race of a series its own patches, and lessons none", () => {
    const series = createSeries(5);
    const one = createRace({ startMode: "club", series });
    const two = createRace({ startMode: "club", series: recordRace(series, Array(6).fill(100)) });
    expect(one.gusts?.seed).not.toBe(two.gusts?.seed);
    expect(createRace({ startMode: "club", series }).gusts?.seed).toBe(one.gusts?.seed);
    for (const lesson of lessons) {
      const run = new ChallengeRun(lesson);
      expect(run.state.gusts).toBeNull();
      for (let i = 0; i < 120; i++) run.step();
      expect(run.state.boat.wind).toBe(run.state.wind.speed);
    }
  });
});
