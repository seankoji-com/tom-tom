// After the finish, boats sail on through the line and away up the river instead of stopping on it.
import { describe, expect, it } from "vitest";
import {
  coursePoint, finishLine, fromLine, RIVER_COURSE, SAIL_ON_DISTANCE, SAIL_ON_HEADING, sailOn, SPRINT, startLine, type Course,
} from "../src/sim/boat";
import { difference } from "../src/sim/math";
import { createRace, sailOnAfterRace, stepRace, TICK } from "../src/sim/race";

/** A race whose sailor is a metre short of her finish line, sailing for it at 2 m/s. */
function nearlyHome(runOut = false) {
  const race = createRace({ gusts: false, runOut });
  race.countdown = 0;
  const line = finishLine(race.boat.course);
  const at = { x: line.centre.x - Math.sin(line.heading * Math.PI / 180), z: line.centre.z - Math.cos(line.heading * Math.PI / 180) };
  Object.assign(race.boat, at, { phase: 2, leg: 99, heading: line.heading - 25, tack: "starboard", speed: 2 });
  return { race, line };
}

const fromFinish = (course: Course, boat: { x: number; z: number }) => {
  const { centre } = finishLine(course);
  return Math.hypot(boat.x - centre.x, boat.z - centre.z);
};

describe("sailing on after the finish", () => {
  it("carries the sailor through the line, onto the river's reach, and stops her well clear", () => {
    const { race } = nearlyHome();
    for (let i = 0; i < 120 && race.mode === "sailing"; i++) stepRace(race);
    expect(race.mode).toBe("finished");
    const finishTime = race.boat.finishTime;
    const { boat } = race;
    for (let i = 0; i < 400 / TICK; i++) sailOnAfterRace(race);
    expect(fromFinish(boat.course, boat)).toBeGreaterThan(SAIL_ON_DISTANCE - 5);
    expect(fromFinish(boat.course, boat)).toBeLessThan(SAIL_ON_DISTANCE + 10);
    expect(Math.abs(difference(boat.heading, SAIL_ON_HEADING))).toBeLessThan(0.5);
    expect(boat.speed).toBeLessThan(0.05);
    // The race and its result are left as they closed.
    expect(race.mode).toBe("finished");
    expect(boat.finishTime).toBe(finishTime);
  });

  it("rights a boat pushed over the line while capsized before she sails on", () => {
    const { race } = nearlyHome();
    for (let i = 0; i < 120 && race.mode === "sailing"; i++) stepRace(race);
    const { boat } = race;
    Object.assign(boat, { recover: 1, spill: 0.6, speed: 0.5, heel: 1.3 });
    const at = { x: boat.x, z: boat.z };
    for (let i = 0; i < 0.5 / TICK; i++) sailOnAfterRace(race);
    // Still on her side: she drifts no further.
    expect(boat.recover).toBeGreaterThan(0);
    expect(Math.hypot(boat.x - at.x, boat.z - at.z)).toBe(0);
    for (let i = 0; i < 3 / TICK; i++) sailOnAfterRace(race);
    expect(boat.recover).toBe(0);
    expect(boat.spill).toBe(0);
    expect(Math.abs(boat.heel)).toBeLessThan(0.01);
    expect(Math.hypot(boat.x - at.x, boat.z - at.z)).toBeGreaterThan(1);
  });

  it("keeps a finished sailor moving while the fleet is still racing home", () => {
    const { race, line } = nearlyHome(true);
    for (let i = 0; i < 120 && !race.boat.finished; i++) stepRace(race);
    expect(race.boat.finished).toBe(true);
    expect(race.mode).toBe("sailing");
    const tick = race.tick, time = race.boat.time, finishTime = race.boat.finishTime;
    const before = fromLine(line, race.boat).past;
    for (let i = 0; i < 10 / TICK; i++) stepRace(race);
    expect(fromLine(line, race.boat).past - before).toBeGreaterThan(15);
    // Her wake keeps trailing her; her finish time stays as it was.
    expect(race.boat.time).toBeCloseTo(time + (race.tick - tick) * TICK, 6);
    expect(race.boat.wake.at(-1)!.time).toBeGreaterThan(time + 9);
    expect(race.boat.finishTime).toBe(finishTime);
  });

  it("does not move a wrecked boat or a boat still racing", () => {
    const race = createRace({ gusts: false });
    Object.assign(race.boat, coursePoint(startLine.along + 5, 0));
    const at = { x: race.boat.x, z: race.boat.z };
    race.mode = "finished";
    sailOnAfterRace(race);
    expect({ x: race.boat.x, z: race.boat.z }).toEqual(at);
    race.boat.finished = true;
    race.boat.wreck = { tick: 0 } as never;
    sailOnAfterRace(race);
    expect({ x: race.boat.x, z: race.boat.z }).toEqual(at);
  });

  it.each([["river", RIVER_COURSE], ["sprint", SPRINT]] as const)("sails clear of the %s course's finish line", (_, course) => {
    const race = createRace({ course, gusts: false });
    const line = finishLine(course);
    Object.assign(race.boat, line.centre, { heading: line.heading + 40, speed: 2.5, finished: true });
    for (let i = 0; i < 300 / TICK; i++) sailOn(race.boat, TICK);
    expect(fromFinish(course, race.boat)).toBeGreaterThan(SAIL_ON_DISTANCE - 5);
    expect(fromLine(line, race.boat).past).toBeGreaterThan(100);
  });
});
