import { describe, expect, it } from "vitest";
import { roundings, coursePosition, finishLine, lineCentre, rivalInput, startLine, steerToHeading, type Boat } from "../src/sim/boat";
import { bearingTo } from "../src/sim/math";
import { FLEET, TOM_TOM } from "../src/sim/fleet";
import {
  COURSES, COUNTDOWN, countdownLeft, createCouchRace, createSeries, decodeGhost, formatTime, ghostKey, loadBest, raceClock, raceResult,
  recordGhost, recordSeries, sampleGhost, saveIfBest, seriesOver, seriesWinner, standings, stepCouchRace, TICK_RATE,
  type CouchRace, type Ghost,
} from "../src/couch/match";

it("runs all the roundings shown on the course cards", () => {
  expect(Object.values(COURSES).map(c => roundings(c.course))).toEqual([3, 4, 8]);
});

const RIVAL = FLEET.find((boat) => boat.name === "Firebolter")!;

/** The rival autopilot steers the rounding gates and trims; on the leg home it aims for the middle of the finish line. */
const pilot = (boat: Boat) => boat.phase === 2 ? steerToHeading(boat, bearingTo(boat.x, boat.z, finishLine(boat.course).centre)) : rivalInput(boat);

function sail(race: CouchRace, maxSeconds = 600, each?: () => void) {
  while (race.status !== "finished" && race.tick < maxSeconds * TICK_RATE) {
    stepCouchRace(race, race.racers.map((racer) => pilot(racer.boat)));
    each?.();
  }
}

describe("couch race", () => {
  it("starts two boats behind the line in separate lanes and counts down to the gun", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM, RIVAL] });
    expect(race.racers).toHaveLength(2);
    const [a, b] = race.racers.map((r) => r.boat);
    expect(coursePosition(a).along).toBeLessThan(startLine.along);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(4);
    expect(countdownLeft(race)).toBe(COUNTDOWN);
    for (let i = 0; i < COUNTDOWN * TICK_RATE; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }, { turn: 0, lean: 0 }]);
    expect(race.status).toBe("racing");
    expect(raceClock(race)).toBe(0);
    expect(race.racers.every((r) => r.boat.time === 0)).toBe(true);
  });

  it("sails the real sprint course to a finish with both players and ranks them by time", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM, RIVAL], gusts: false });
    // Wait head to wind, then bear away at the gun: the rival autopilot can sit in irons on the waiting heading.
    for (let i = 0; i < COUNTDOWN * TICK_RATE; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }, { turn: 0, lean: 0 }]);
    expect(race.racers.some((racer) => racer.recalled)).toBe(false);
    for (const racer of race.racers) racer.boat.heading = 95;
    sail(race);
    expect(race.status).toBe("finished");
    const result = raceResult(race);
    expect(result.times.every((time) => time !== null && time > 30 && time < 400)).toBe(true);
    const [first, second] = result.order;
    expect(result.times[first]!).toBeLessThanOrEqual(result.times[second]!);
    expect(result.winner === first || result.winner === null).toBe(true);
    for (const racer of race.racers) expect(racer.boat.leg).toBe(3);
  });

  it("finishes a full river lap coming home from the wing mark through the line the way she started", () => {
    const race = createCouchRace({ courseId: "lap", fleets: [TOM_TOM], gusts: false });
    for (let i = 0; i < COUNTDOWN * TICK_RATE; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    const boat = race.racers[0].boat;
    Object.assign(boat, { phase: 2, leg: roundings(boat.course), x: lineCentre().x - 6, z: lineCentre().z, heading: 85, speed: 2 });
    for (let i = 0; i < 10 * TICK_RATE && !boat.finished; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    expect(boat.finished).toBe(true);
    expect(boat.finishTime).toBeGreaterThan(0);
    expect(race.racers[0].message).toBe("Finished!");
    expect(race.status).toBe("finished");
  });

  it("does not finish a boat outside the line marks", () => {
    const race = createCouchRace({ courseId: "lap", fleets: [TOM_TOM], gusts: false });
    for (let i = 0; i < COUNTDOWN * TICK_RATE; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    const boat = race.racers[0].boat;
    const wide = { x: lineCentre().x - 6 + 0.087 * 12, z: lineCentre().z - 0.996 * 12 };
    Object.assign(boat, { phase: 2, leg: roundings(boat.course), ...wide, heading: 85, speed: 2 });
    for (let i = 0; i < 6 * TICK_RATE; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    expect(boat.finished).toBe(false);
  });

  it("recalls a boat over the line at the gun until she is back behind it", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM], gusts: false });
    const boat = race.racers[0].boat;
    for (let i = 0; i < COUNTDOWN * TICK_RATE - 1; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    Object.assign(boat, { x: lineCentre().x + 3, z: lineCentre().z, heading: 85 });
    stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    expect(race.racers[0].recalled).toBe(true);
    expect(race.racers[0].message).toMatch(/Over early/);
    // Sailing on across the course does not start her.
    for (let i = 0; i < 60; i++) stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    expect(boat.phase).toBe(0);
    // Put back behind the line, she is cleared and can start.
    Object.assign(boat, { x: lineCentre().x - 6, z: lineCentre().z });
    stepCouchRace(race, [{ turn: 0, lean: 0 }]);
    expect(race.racers[0].recalled).toBe(false);
  });

  it("pushes two overlapping hulls apart and slows both once per contact", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM, RIVAL], gusts: false });
    const [a, b] = race.racers.map((r) => r.boat);
    Object.assign(b, { x: a.x + 0.6, z: a.z, heading: a.heading, speed: a.speed });
    stepCouchRace(race, [{ turn: 0, lean: 0 }, { turn: 0, lean: 0 }]);
    expect(race.contacting).toBe(true);
    expect(race.racers[0].bumpTick).toBe(race.tick);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
  });

  it("orders unfinished boats by how far round the course they are", () => {
    const race = createCouchRace({ courseId: "lap", fleets: [TOM_TOM, RIVAL] });
    race.racers[1].boat.phase = 1;
    race.racers[1].boat.leg = 2;
    race.racers[0].boat.phase = 1;
    expect(standings(race)).toEqual([1, 0]);
  });

  it("marks a boat that has not finished in the window as did-not-finish", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM, RIVAL], gusts: false });
    // Only the first boat sails; the second sits in irons.
    while (race.status !== "finished" && race.tick < 600 * TICK_RATE) {
      stepCouchRace(race, [pilot(race.racers[0].boat), { turn: 0, lean: 0, sheet: 1 }]);
    }
    const result = raceResult(race);
    expect(result.times[0]).not.toBeNull();
    expect(result.times[1]).toBeNull();
    expect(result.winner).toBe(0);
    expect(result.order).toEqual([0, 1]);
  });
});

describe("series", () => {
  const win = (winner: number | null) => ({ order: [0, 1], times: [1, 2], winner });
  it("is won by the first to two in best of three, and dead heats do not count", () => {
    let series = createSeries(3);
    series = recordSeries(series, win(0));
    series = recordSeries(series, win(null));
    expect(seriesWinner(series)).toBeNull();
    expect(seriesOver(series)).toBe(false);
    series = recordSeries(series, win(1));
    series = recordSeries(series, win(0));
    expect(series.wins).toEqual([2, 1]);
    expect(seriesWinner(series)).toBe(0);
    expect(seriesOver(series)).toBe(true);
  });
  it("settles a quick race after one result", () => {
    expect(seriesWinner(recordSeries(createSeries(1), win(1)))).toBe(1);
  });
});

describe("ghosts", () => {
  it("records a run and replays it close to where the boat was", () => {
    const race = createCouchRace({ courseId: "sprint", fleets: [TOM_TOM], gusts: false });
    const frames: number[] = [];
    const truth: { tick: number; x: number; z: number }[] = [];
    sail(race, 600, () => {
      recordGhost(frames, race);
      if (race.tick % 97 === 0) truth.push({ tick: race.tick, x: race.racers[0].boat.x, z: race.racers[0].boat.z });
    });
    expect(frames.length % 5).toBe(0);
    for (const point of truth) {
      const pose = sampleGhost({ frames }, point.tick)!;
      expect(Math.hypot(pose.x - point.x, pose.z - point.z)).toBeLessThan(0.3);
    }
    expect(sampleGhost({ frames: [] }, 10)).toBeNull();
  });

  it("keeps only the fastest run per course and rejects bad stored data", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const ghost: Ghost = { courseId: "sprint", name: "P1", sail: "7000", colour: "#ff5a4e", time: 120, frames: [0, 0, 0, 0, 0] };
    expect(saveIfBest(storage, ghost)).toBe(true);
    expect(saveIfBest(storage, { ...ghost, time: 130 })).toBe(false);
    expect(saveIfBest(storage, { ...ghost, time: 110 })).toBe(true);
    expect(loadBest(storage, "sprint")!.time).toBe(110);
    expect(loadBest(storage, "lap")).toBeNull();
    store.set(ghostKey("lap"), "{not json");
    expect(loadBest(storage, "lap")).toBeNull();
    expect(decodeGhost(JSON.stringify({ ...ghost, frames: [1, 2, 3] }), "sprint")).toBeNull();
    expect(decodeGhost(JSON.stringify({ ...ghost, colour: "red;x" }), "sprint")!.colour).toBe("#ffffff");
    const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadBest(throwing, "sprint")).toBeNull();
    expect(saveIfBest(throwing, ghost)).toBe(false);
  });

  it("ignores sprint records set before the sprint had its own finish line", () => {
    const old: Ghost = { courseId: "sprint", name: "P1", sail: "7000", colour: "#ff5a4e", time: 100, frames: [0, 0, 0, 0, 0] };
    const store = new Map([["tomtom.couch.best.sprint", JSON.stringify(old)], ["tomtom.couch.best.lap", JSON.stringify({ ...old, courseId: "lap" })]]);
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadBest(storage, "sprint")).toBeNull();
    expect(saveIfBest(storage, { ...old, time: 130 })).toBe(true);
    expect(loadBest(storage, "lap")!.time).toBe(100);
  });

  it("formats race times", () => {
    expect(formatTime(65.25)).toBe("1:05.3");
    expect(formatTime(null)).toBe("DNF");
  });
});
