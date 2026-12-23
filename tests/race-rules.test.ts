import { describe, expect, it } from "vitest";
import { mixRace, snapshot } from "../src/audio/mix";
import {
  courseHeading, coursePoint, coursePosition, lapCourse, makeBoat, rivalEntries, startLine, steerToHeading, TOP_MARK,
  type Boat,
} from "../src/sim/boat";
import { clubTarget, fleetInput, sailingHeading } from "../src/sim/pilot";
import {
  CLUB_RIVALS, COUNTDOWN_SECONDS, createRace, RACE_LIMIT, runScript, stepRace, TICK, TICK_RATE, type InputEvent, type RaceState,
} from "../src/sim/race";
import {
  advancePenalty, capsuleContact, giveWay, inMarkZone, isTacking, latchedInside, markDistance, markRoom, separate,
} from "../src/sim/rules";
import { createSeries, recordRace, restoreSeries, scoreRace, seriesStandings } from "../src/sim/series";
import clubScript from "./fixtures/club-script.json";

const gun = COUNTDOWN_SECONDS * TICK_RATE;
/** The race course's first mark, which every test here rounds first. */
const { along: markAlong, across: markAcross } = TOP_MARK;

function place(boat: Boat, along: number, across = 0, heading = courseHeading) {
  Object.assign(boat, coursePoint(along, across), { heading });
  return boat;
}

function separateFleet(race: RaceState) {
  race.rivals.forEach((boat, index) => place(boat, -12, (index - 1) * 7));
}

describe("racing rules", () => {
  it("gives starboard tack right of way over port tack", () => {
    const port = makeBoat();
    const starboard = { ...port, heading: 335, tack: "starboard" } as const;
    expect(giveWay(port, starboard, [false, false])).toEqual({ boat: 0, rule: 10 });
    expect(giveWay(starboard, port, [false, false])).toEqual({ boat: 1, rule: 10 });
  });

  it("gives the leeward boat right of way when overlapped on the same tack", () => {
    const leeward = place(makeBoat(), 3, 1);
    const windward = place(makeBoat(), 3, -1);
    expect(giveWay(leeward, windward, [false, false])).toEqual({ boat: 1, rule: 11 });
  });

  it("makes a boat clear astern keep clear", () => {
    const ahead = place(makeBoat(), 3);
    const behind = place(makeBoat(), 0);
    expect(giveWay(ahead, behind, [false, false])).toEqual({ boat: 1, rule: 12 });
    expect(giveWay(behind, ahead, [false, false])).toEqual({ boat: 0, rule: 12 });
  });

  it("applies Rule 13 from head-to-wind until close hauled and excludes gybes", () => {
    expect(isTacking(31, 30.5, 30, false)).toBe(false);
    expect(isTacking(30.5, 29.5, 30, false)).toBe(true);
    expect(isTacking(342, 341, 30, true)).toBe(true);
    expect(isTacking(341, 339, 30, true)).toBe(false);
    expect(isTacking(209, 211, 30, false)).toBe(false);
    const port = makeBoat();
    const starboard = { ...port, heading: 29, tack: "starboard" } as const;
    expect(giveWay(port, starboard, [false, true])).toEqual({ boat: 1, rule: 13 });
  });

  it("gives the inside overlapped boat room within three hull lengths of the mark", () => {
    const race = createRace();
    race.countdown = 0;
    separateFleet(race);
    const outside = place(race.boat, markAlong - 4, markAcross - 3.4);
    const inside = place(race.rivals[0], markAlong - 4, markAcross - 2.4);
    outside.phase = inside.phase = 1;
    expect(inMarkZone(outside)).toBe(true);
    expect(inMarkZone({ ...outside, ...coursePoint(markAlong - 7.3, markAcross) })).toBe(false);
    expect(markRoom(outside, inside)).toBe(1);
    expect(markRoom(outside, { ...inside, ...coursePoint(markAlong - 8, markAcross - 2.4) })).toBeNull();
    stepRace(race);
    expect(race.log.find((entry) => entry.protest)?.protest).toEqual({ boat: 0, rule: 18 });
  });

  // Review finding (LAPS-02): room latched at the top mark stayed after the outside boat had rounded and was
  // sailing to the bottom mark, so it could be penalised under rule 18 at a mark it had left.
  it("drops mark-room once either boat has rounded and sails to the other mark", () => {
    const race = createRace({ startMode: "club" });
    race.tick = gun;
    race.countdown = 0;
    separateFleet(race);
    const outside = place(race.boat, markAlong - 4, markAcross - 3.4);
    const inside = place(race.rivals[0], markAlong - 4, markAcross - 2.4);
    outside.phase = inside.phase = 1;
    stepRace(race);
    const pair = race.encounters.find((encounter) => encounter.a === 0 && encounter.b === 1)!;
    expect(latchedInside(pair, outside, inside)).toBe(1);
    outside.leg = 1;
    expect(latchedInside(pair, outside, inside)).toBeNull();
    stepRace(race);
    expect(pair.inside).toBeNull();
    expect(pair.legs).toEqual([1, 0]);
  });

  it("penalises a right-of-way boat that turns into contact", () => {
    const race = createRace({ startMode: "club" });
    race.tick = gun;
    race.countdown = 0;
    separateFleet(race);
    const port = place(race.boat, 3);
    const starboard = place(race.rivals[0], 3, 0, 335);
    starboard.tack = "starboard";
    const [pair] = race.encounters;
    pair.approach = { tick: gun - 60, boats: [port, { ...starboard, ...coursePoint(3, 4), heading: 305 }] };
    stepRace(race);
    expect(race.log.find((entry) => entry.protest)?.protest).toEqual({ boat: 1, rule: 16 });
    expect(race.sailors[0].penalty).toBeNull();
    expect(race.sailors[1].penalty).not.toBeNull();
  });

  it("separates crossing and coincident capsules deterministically", () => {
    for (const heading of [0, 45, 90, 180]) {
      function bump() {
        const a = { x: 0, z: 0, heading: 0 };
        const b = { x: 0, z: 0, heading };
        const contact = capsuleContact(a, b);
        expect(contact).not.toBeNull();
        separate(a, b, contact!);
        expect(capsuleContact(a, b)).toBeNull();
        expect(a.x + b.x).toBeCloseTo(0);
        expect(a.z + b.z).toBeCloseTo(0);
        return [a, b];
      }
      expect(bump()).toEqual(bump());
    }
    const crossed = capsuleContact({ x: 0, z: 0, heading: 0 }, { x: 0.8, z: 0.8, heading: 45 });
    expect(crossed).not.toBeNull();
  });

  it("warns without charging a turn in Learn mode and avoids capsize on contact", () => {
    const race = createRace();
    race.countdown = 0;
    separateFleet(race);
    place(race.boat, 4);
    place(race.rivals[0], 4, 0, 335).tack = "starboard";
    const speed = race.boat.speed;
    stepRace(race);
    expect(race.log.find(({ protest }) => protest)?.text).toContain("Tom Tom gets a warning.");
    expect(race.boat.speed).toBeLessThan(speed);
    expect(race.boat.recover).toBe(0);
    expect(race.sailors[0].penalty).toBeNull();
    expect(capsuleContact(race.boat, race.rivals[0])).toBeNull();
  });

  it("blocks race progress until a complete turn and does not count back-and-forth helm", () => {
    expect(advancePenalty({ direction: 1, degrees: 195, cleared: true }, -190)).toEqual({ direction: 0, degrees: 5, cleared: true });
    expect(advancePenalty({ direction: -1, degrees: -359.5, cleared: true }, -0.5)).toBeNull();
    const race = createRace({ startMode: "club" });
    race.tick = gun;
    race.countdown = 0;
    separateFleet(race);
    place(race.boat, 4);
    place(race.rivals[0], 4, 0, 335).tack = "starboard";
    stepRace(race);
    expect(race.sailors[0].penalty).toEqual({ direction: 0, degrees: 0, cleared: false });
    separateFleet(race);
    place(race.boat, startLine.along - 1.201);
    stepRace(race);
    expect(race.boat.phase).toBe(0);
    race.held.add("ArrowRight");
    for (let i = 0; i < 60 * 22 && race.sailors[0].penalty; i++) stepRace(race);
    expect(race.sailors[0].penalty).toBeNull();
    expect(race.log.some(({ text }) => text.startsWith("Turn complete."))).toBe(true);
  });
});

describe("club starts and series", () => {
  it("sails during the countdown and emits the start signals and sounds on their exact ticks", () => {
    const race = createRace({ startMode: "club" });
    const positions = race.rivals.map(() => ({ pan: 0, distance: 5 }));
    const mixBefore = snapshot(race);
    const start = race.boat.x;
    expect(race.flags).toEqual({ class: true, preparatory: false, recall: false });
    for (let i = 0; i < 5 * TICK_RATE; i++) stepRace(race);
    expect(race.boat.x).not.toBe(start);
    expect(race.boat.phase).toBe(0);
    expect(race.countdown).toBe(10);
    expect(race.flags.preparatory).toBe(true);
    while (race.tick < 10 * TICK_RATE) stepRace(race);
    expect(race.countdown).toBe(5);
    expect(race.flags.preparatory).toBe(false);
    while (race.tick < gun - 1) stepRace(race);
    place(race.boat, startLine.along + 1);
    stepRace(race);
    expect(race.countdown).toBe(0);
    expect(race.boat.time).toBe(0);
    expect(race.flags.class).toBe(false);
    expect(race.log.filter(({ signal, gybeBoat }) => signal && gybeBoat === undefined)
      .map(({ signal, tick }) => [signal, tick])).toEqual([
      ["warning", 0], ["preparatory", 300], ["one-minute", 600], ["start", 900], ["recall", 900],
    ]);
    const mix = mixRace(race, mixBefore, positions);
    expect(mix.cues.filter(({ name }) => name.endsWith("horn")).map(({ name, tick }) => [name, tick])).toEqual([
      ["warning-horn", 0], ["preparatory-horn", 300], ["one-minute-horn", 600], ["start-horn", 900], ["recall-horn", 900],
    ]);
    expect(mix.cues.some(({ name }) => name === "countdown-pip")).toBe(false);
  });

  it("recalls the whole hull over the line extension and clears X only once all are back", () => {
    const race = createRace({ startMode: "club" });
    race.tick = gun - 1;
    race.countdown = TICK;
    separateFleet(race);
    place(race.boat, startLine.along - 0.7, 10);
    place(race.rivals[0], startLine.along + 3, -9);
    stepRace(race);
    expect(race.sailors.slice(0, 2).map(({ recalled }) => recalled)).toEqual([true, true]);
    expect(race.flags.recall).toBe(true);
    stepRace(race);
    expect(race.boat.phase).toBe(0);
    place(race.boat, startLine.along - 1.3, 10);
    stepRace(race);
    expect(race.sailors[0].recalled).toBe(false);
    expect(race.flags.recall).toBe(true);
    place(race.rivals[0], startLine.along - 2, -9);
    place(race.boat, startLine.along - 1.201);
    stepRace(race);
    expect(race.flags.recall).toBe(false);
    expect(race.boat.phase).toBe(1);
  });

  it("keeps the current tack until the opposite layline and sails clear of irons", () => {
    const boat = place(makeBoat(), 0);
    expect(sailingHeading(boat, { x: 5, z: Math.sqrt(75) })).toBe(84);
    expect(sailingHeading(boat, { x: -3, z: 10 })).toBe(-24);
  });

  it("guides a boat back to the mark side if it crossed the finish during a penalty", () => {
    const boat = place(makeBoat(), startLine.along - 1);
    boat.phase = 2;
    expect(coursePosition(clubTarget(boat, false, 0)).along).toBeGreaterThan(startLine.along);
    // Heading out, it keeps going until it has room to turn back; then it heads for the finish.
    place(boat, startLine.along + 1);
    expect(coursePosition(clubTarget(boat, false, 0)).along).toBeGreaterThan(startLine.along);
    place(boat, startLine.along + 6);
    expect(coursePosition(clubTarget(boat, false, 0)).along).toBeLessThan(startLine.along);
    place(boat, startLine.along + 1, 0, courseHeading + 180);
    expect(coursePosition(clubTarget(boat, false, 0)).along).toBeLessThan(startLine.along);
  });

  it("scores DNF and race ties, then breaks series ties by best scores and the last race", () => {
    expect(scoreRace([12, 12, null, 16])).toEqual([1.5, 1.5, 5, 3]);
    let series = recordRace(createSeries(), [20, 10, 30, 30]);
    series = recordRace(series, [10, 20, null, null]);
    const standings = seriesStandings(series);
    expect(standings.map(({ boat, place, total }) => [boat, place, total])).toEqual([
      [0, 1, 3], [1, 2, 3], [2, 3, 8.5], [3, 3, 8.5],
    ]);
    const bestScores = seriesStandings({ results: [[10, 20, 30], [30, 20, 10]] });
    expect(bestScores.map(({ boat, total }) => [boat, total])).toEqual([[2, 4], [0, 4], [1, 4]]);
  });

  it("records three races, builds the steady wind, and restores saved results", () => {
    let series = createSeries();
    for (let i = 0; i < 3; i++) {
      const race = createRace({ startMode: "club", series });
      expect(race.raceNumber).toBe(i + 1);
      expect(race.wind).toEqual({ from: 30, speed: 7 + i * 2 });
      expect([race.boat, ...race.rivals].every(({ wind }) => wind === 7 + i * 2)).toBe(true);
      race.tick = gun + RACE_LIMIT * TICK_RATE - 1;
      race.countdown = 0;
      stepRace(race);
      expect(race.mode).toBe("finished");
      series = race.series!;
      expect(series.results[i]).toEqual(Array(CLUB_RIVALS + 1).fill(null));
    }
    expect(restoreSeries(JSON.parse(JSON.stringify(series)), CLUB_RIVALS + 1)).toEqual(series);
    expect(restoreSeries({ results: [[10, 12, "DNF", 20, 21, 22]] }, CLUB_RIVALS + 1)).toEqual(createSeries());
    // A finished series rolls over to a new one with the next line-up of club boats.
    const next = createRace({ startMode: "club", series });
    expect(next.raceNumber).toBe(1);
    expect(next.series?.seed).toBe((series.seed ?? 1) + 1);
  });

  // One case per series seed, so the time limit covers one race and a slow CI runner cannot use it up across thirty.
  it.each([
    ...Array.from({ length: 30 }, (_, index) => ["club", index + 1] as const),
    ["learn", 1] as const,
  ])("gets every boat round every mark of every lap in %s mode, series seed %i", (startMode, seed) => {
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

  it.each(["in irons", "with a penalty"] as const)("recovers %s beside the mark", situation => {
    // One lap: round the top mark and finish, within the 90 s this allows.
    const race = createRace({ startMode: "club", course: lapCourse(1) });
    race.tick = gun;
    race.countdown = 0;
    const [rival, ...others] = race.rivals;
    for (const other of [race.boat, ...others]) other.finished = true;
    if (situation === "with a penalty") {
      place(rival, markAlong - 2, markAcross - 2.5, 110);
      rival.speed = 2.1;
      rival.roundStep = 1;
      race.sailors[1].penalty = { direction: 0, degrees: 0, cleared: false };
    } else {
      place(rival, markAlong - 4.5, markAcross - 1, race.wind.from);
      rival.speed = 0.16;
    }
    rival.phase = 1;

    let closest = markDistance(rival);
    while (race.mode === "sailing" && race.tick < gun + 90 * TICK_RATE) {
      stepRace(race);
      closest = Math.min(closest, markDistance(rival));
    }
    expect(closest).toBeGreaterThan(1.15);
    expect(race.sailors[1].penalty).toBeNull();
    expect(rival.finished).toBe(true);
  });

  it("races the same club boats all series, real names from the club list, a new line-up next series", () => {
    let series = createSeries();
    const lineUp = (race: ReturnType<typeof createRace>) => race.rivals.map((rival) => rival.entry?.name);
    const first = createRace({ startMode: "club", series });
    expect(first.rivals).toHaveLength(CLUB_RIVALS);
    expect(lineUp(first).every((name) => typeof name === "string" && name !== "Tom Tom")).toBe(true);
    for (let i = 0; i < 3; i++) {
      const race = createRace({ startMode: "club", series });
      expect(lineUp(race)).toEqual(lineUp(first));
      race.tick = gun + RACE_LIMIT * TICK_RATE - 1;
      race.countdown = 0;
      stepRace(race);
      series = race.series!;
    }
    expect(lineUp(createRace({ startMode: "club", series }))).not.toEqual(lineUp(first));
    // Learn races keep the prototype's three slots (lane, pace) with club boats in them.
    const learn = createRace();
    expect(learn.rivals.map((rival) => [rival.lane, rival.entry?.pace])).toEqual(
      rivalEntries.map((slot) => [slot.lane, slot.pace]));
    expect(learn.rivals.every((rival) => rival.entry?.name)).toBe(true);
  });

  it("replays an OCS return, rival penalty and the whole six-boat fleet finishing deterministically", () => {
    const options = { startMode: "club" } as const;
    const race = runScript(clubScript as InputEvent[], 60 * 600, options);
    expect(race.mode).toBe("finished");
    expect(race.boat.finished).toBe(true);
    expect(race.log.some(({ signal }) => signal === "recall")).toBe(true);
    expect(race.log.some(({ protest }) => protest && protest.boat > 0)).toBe(true);
    expect(race.sailors.every(({ penalty }) => penalty === null)).toBe(true);
    expect(race.boat.finishTime).toBeCloseTo(384.479330, 5);
    expect(race.rivals).toHaveLength(CLUB_RIVALS);
    expect(race.rivals.every((boat) => boat.finished)).toBe(true);
    expect(runScript(clubScript as InputEvent[], 60 * 600, options)).toEqual(race);
  }, 30_000);
});
