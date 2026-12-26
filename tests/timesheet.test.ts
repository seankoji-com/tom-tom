// The race time sheet and the season pointscore shown after a race.
import { describe, expect, it } from "vitest";
import { lapCourse, RIVER_COURSE, sprintCourse } from "../src/sim/boat";
import { createRace, stepRace, TICK_RATE } from "../src/sim/race";
import { courseName, elapsedText, POINTSCORE, scoreRace, seasonTable, sheetRows, wonBy, type SheetRow } from "../src/timesheet";

const row = (boat: string, elapsed: number | null, place: number | null, mine = false): SheetRow =>
  ({ sail: "70" + boat.length, boat, elapsed, place, mine });

describe("race time sheet", () => {
  it("lists every boat, first home first, the sailor's own marked, and the boats still out as sailing until the race closes", () => {
    const state = createRace({ course: sprintCourse(1), runOut: true, trafficRoll: 0.2 });
    state.boat.finished = true;
    state.boat.finishTime = 150;
    state.rivals[0].finished = true;
    state.rivals[0].finishTime = 140;
    const rows = sheetRows(state);
    expect(rows.map((r) => r.place)).toEqual([1, 2, null, null]);
    expect(rows[1]).toMatchObject({ mine: true, sail: "7000", boat: "Tom Tom", elapsed: 150 });
    expect(rows[0].boat).toBe(state.rivals[0].entry!.name);
    expect(rows[2].note).toBe("Still sailing");
    // The race closes with her still out: she did not finish it.
    state.mode = "finished";
    expect(sheetRows(state)[2]).toMatchObject({ place: null, elapsed: null, note: undefined });
  });

  it("runs the fleet home after the sailor finishes, so they all have times", () => {
    const state = createRace({ course: sprintCourse(1), runOut: true });
    while (state.tick < 300 * TICK_RATE && !state.rivals.every((rival) => rival.finished)) stepRace(state);
    // The sailor never left the start, so the race has not ended for her; the rivals are home.
    expect(state.rivals.every((rival) => rival.finishTime !== null)).toBe(true);
    const old = createRace({ course: sprintCourse(1) });
    old.boat.finished = true;
    old.boat.finishTime = 1;
    old.countdown = 0;
    old.tick = 20 * TICK_RATE;
    stepRace(old);
    expect(old.mode).toBe("finished");
    const kept = createRace({ course: sprintCourse(1), runOut: true });
    kept.boat.finished = true;
    kept.boat.finishTime = 1;
    kept.countdown = 0;
    kept.tick = 20 * TICK_RATE;
    stepRace(kept);
    expect(kept.mode).toBe("sailing");
  });

  it("keeps the race open from the sailor's finish until the last of the fleet is home", () => {
    const state = createRace({ course: sprintCourse(1), runOut: true });
    // Stand the sailor in as home the moment the first rival finishes.
    while (!state.rivals.some((rival) => rival.finished) && state.tick < 400 * TICK_RATE) stepRace(state);
    expect(state.rivals.some((rival) => rival.finished)).toBe(true);
    state.boat.finished = true;
    state.boat.finishTime = state.rivals.find((rival) => rival.finished)!.finishTime! + 0.5;
    stepRace(state);
    expect(state.mode).toBe("sailing");
    while (state.mode === "sailing" && state.tick < 600 * TICK_RATE) stepRace(state);
    expect(state.mode).toBe("finished");
    expect(state.rivals.every((rival) => rival.finishTime !== null)).toBe(true);
    expect(sheetRows(state).every((row) => row.place !== null)).toBe(true);
  });

  it("says who won by how much, as the club's sheet does", () => {
    expect(wonBy([row("A", 1929, 1), row("B", 1955, 2), row("C", 1984, 3)])).toBe("Won by 0m 26s with 0m 29s between 2nd & 3rd");
    expect(wonBy([row("A", 100, 1)])).toBe("");
    expect(elapsedText(1929)).toBe("0:32:09");
  });

  it("names the courses", () => {
    expect(courseName(sprintCourse(1))).toBe("Sprint");
    expect(courseName(sprintCourse(3))).toBe("Sprint ×3");
    expect(courseName(RIVER_COURSE)).toBe("Full river");
    expect(courseName({ ...RIVER_COURSE, id: "river-long" })).toBe("Full river");
    expect(RIVER_COURSE.id).toBe("river-long-2");
    expect(courseName(lapCourse(2))).toBe("River laps");
    expect(courseName(lapCourse(2), true)).toBe("Club course");
  });
});

describe("season pointscore", () => {
  it("scores each place on the club's scale, keeps the sailor's boat apart and ranks by points", () => {
    let season = { races: 0, boats: {} };
    season = scoreRace(season, [row("Viper", 100, 1), row("Tom Tom", 110, 2, true), row("Luigi", null, null)]);
    season = scoreRace(season, [row("Tom Tom", 95, 1, true), row("Luigi", 99, 2), row("Viper", 120, 3)]);
    expect(season.races).toBe(2);
    const table = seasonTable(season);
    expect(table.map((entry) => [entry.boat, entry.points, entry.wins, entry.races])).toEqual([
      ["Tom Tom", POINTSCORE[1] + POINTSCORE[0], 1, 2],
      ["Viper", POINTSCORE[0] + POINTSCORE[2], 1, 2],
      ["Luigi", POINTSCORE[1], 0, 2],
    ]);
    expect(table[0].mine).toBe(true);
  });

  it("gives points down to 15th and none after", () => {
    const fleet = Array.from({ length: 16 }, (_, i) => ({ sail: String(7100 + i), boat: "Boat " + i, mine: false, elapsed: 100 + i, place: i + 1 }));
    const table = seasonTable(scoreRace({ races: 0, boats: {} }, fleet));
    expect(table.map((entry) => entry.points)).toEqual([...POINTSCORE, 0]);
  });
});
