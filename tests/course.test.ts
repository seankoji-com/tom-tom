// The river course: laps round four orange marks laid round the river's bend, every mark kept to starboard,
// finishing back through the line after the last lap's top mark. The 2D prototype's one-mark course is kept
// for the parity tests (tests/parity.test.ts). Leg angles and the gusts are in tests/river-course.test.ts.
import { describe, expect, it } from "vitest";
import {
  BOTTOM_MARK, courseHeading, courseMark, coursePoint, coursePosition, fromLine, fromMark, headingTo, lapCourse, lineCentre, lineEnds,
  linePoint, makeBoat, markPoint, nearMark, PROTOTYPE_COURSE, RACE_MARKS, raceProgress, raceTarget, REACH_MARK, roundings, sailable,
  SPRINT, startLine, steerToHeading, TOP_MARK, updateBoat, WING_MARK, type Boat,
} from "../src/sim/boat";
import { bearingTo, difference, type Point } from "../src/sim/math";
import { coachingTip, legText } from "../src/hud";
import { clubTarget, raceGuide, sailingHeading } from "../src/sim/pilot";
import { CLUB_LAPS, createRace, LEARN_LAPS, stepRace, TICK } from "../src/sim/race";

describe("the yellow gate", () => {
  function home(across: number, along = startLine.along + 0.01) {
    const race = createRace({ gusts: false });
    race.countdown = 0;
    Object.assign(race.boat, coursePoint(along, across), { phase: 2, leg: 5, heading: 265, tack: "starboard", speed: 2 });
    return race;
  }

  it.each([0, 0.5])("scores one finish pushed across by a touching boat with %i s recovery", recover => {
    const race = home(0, startLine.along + 0.05);
    race.boat.recover = recover;
    Object.assign(race.rivals[0], coursePoint(startLine.along + 2.3, 0), { heading: 265 });
    stepRace(race);
    expect(coursePosition(race.boat).along).toBeLessThan(startLine.along);
    expect(race.mode).toBe("finished");
    expect(race.boat.finishTime).toBeGreaterThan(0);
    expect(race.boat.finishTime).toBeLessThanOrEqual(TICK);
    stepRace(race);
    expect(race.log.filter(e => e.text === "Finished!")).toHaveLength(1);
  });

  it("finishes before a capsize on the very same tick", () => {
    const race = home(0);
    Object.assign(race.boat, { spill: 0.68, heel: 55 });
    stepRace(race);
    expect(race.mode).toBe("finished");
    expect(race.boat.recover).toBe(0);
    expect(race.log.at(-1)?.text).toBe("Finished!");
  });

  it.each([-1, 1])("explains a miss past pin %i until a fresh, inbound crossing", side => {
    const race = home(side * (startLine.halfWidth + 0.1));
    stepRace(race);
    race.announcementTime = 0;
    expect(raceGuide(race).line).toBe("Return");
    expect(coachingTip(race)).toContain("Go back");
    Object.assign(race.boat, coursePoint(startLine.along - 0.01), { heading: 85 });
    stepRace(race);
    expect(race.boat.finished).toBe(false);
    expect(raceGuide(race).line).toBe("Return");
    Object.assign(race.boat, coursePoint(startLine.along + 0.01, side * 6), { heading: 265 });
    const aim = coursePosition(raceGuide(race).target);
    expect(aim.along).toBeCloseTo(startLine.along);
    expect(aim.across).toBeCloseTo(side * 6);
    stepRace(race);
    expect(race.mode).toBe("finished");
  });

  describe("the sprint's own finish line", () => {
    const finish = SPRINT.finish!;
    const bottom = markPoint(SPRINT.marks[2]);
    function sprintHome(at: Point, heading = finish.heading) {
      const race = createRace({ course: SPRINT, gusts: false });
      race.countdown = 0;
      Object.assign(race.boat, at, { phase: 2, leg: roundings(SPRINT), heading, tack: "starboard", speed: 2 });
      return race;
    }

    it("runs square to the leg home from the bottom mark, out from the start line's committee-boat buoy", () => {
      expect(Math.abs(difference(bearingTo(bottom.x, bottom.z, finish.centre), finish.heading))).toBeLessThan(2);
      const committee = coursePoint(startLine.along, startLine.halfWidth);
      const [, starboardEnd] = lineEnds(finish);
      expect(Math.hypot(starboardEnd.x - committee.x, starboardEnd.z - committee.z)).toBeLessThan(1e-9);
      // Back in across the start line, the leg home met the line at under 30°.
      expect(Math.abs(difference(bearingTo(bottom.x, bottom.z, lineCentre()), courseHeading + 180))).toBeGreaterThan(60);
    });

    it("finishes a boat sailing home between its buoys", () => {
      const race = sprintHome(linePoint(finish, -0.01, 2));
      stepRace(race);
      expect(race.mode).toBe("finished");
      expect(race.log.at(-1)?.text).toBe("Finished!");
    });

    it("sends back a boat that crosses outside its buoys", () => {
      const race = sprintHome(linePoint(finish, -0.01, -finish.halfWidth - 0.5));
      stepRace(race);
      expect(race.boat.finished).toBe(false);
      expect(race.log.at(-1)?.text).toBe("You missed the finish line. Cross between the two finish buoys.");
      race.announcementTime = 0;
      expect(raceGuide(race).line).toBe("Return");
      expect(coachingTip(race)).toContain("Go back");
    });

    it("does not finish a boat that sails back in across the start line", () => {
      const race = sprintHome(coursePoint(startLine.along + 0.01, 0), courseHeading + 180);
      stepRace(race);
      expect(race.boat.finished).toBe(false);
    });

    it("brings a rival home from the bottom mark across it", () => {
      const race = createRace({ course: SPRINT, gusts: false });
      race.countdown = 0;
      const rival = race.rivals[0];
      Object.assign(rival, nearMark(SPRINT.marks[2], 5, 4), { phase: 2, leg: roundings(SPRINT), heading: finish.heading, speed: 2 });
      while (!rival.finished && race.tick < 90 / TICK) stepRace(race);
      expect(rival.finished).toBe(true);
      expect(Math.abs(fromLine(finish, rival).across)).toBeLessThan(finish.halfWidth);
    });
  });

  it("calls the next mark on a mid-lap crossing instead of offering a finish", () => {
    const race = home(0);
    Object.assign(race.boat, { phase: 1, leg: 2 });
    stepRace(race);
    expect(raceGuide(race).line).toBe("");
    expect(coachingTip(race)).toContain("bottom mark");
    expect(race.mode).toBe("sailing");
  });
});

/**
 * Sails one boat alone until `done`, collecting what it is told: the club pilot's targets, sailed on the tacks
 * where they lie upwind (the prototype's autopilot steers straight at its target and cannot beat).
 */
function sail(boat: Boat, done: (boat: Boat) => boolean, seconds = 200) {
  const calls: string[] = [];
  for (let i = 0; i < seconds / TICK && !done(boat); i++) {
    const call = updateBoat(boat, steerToHeading(boat, sailingHeading(boat, clubTarget(boat, false, 0))), TICK);
    if (call) calls.push(call);
  }
  return calls;
}

/** A boat already racing on `leg`, placed where the pilot starts that leg's approach to its mark. */
function racingOn(leg: number, laps = CLUB_LAPS) {
  const boat = makeBoat(null, lapCourse(laps));
  Object.assign(boat, { phase: 1, leg });
  const mark = courseMark(boat);
  Object.assign(boat, nearMark(mark, -14, -4), { heading: sailable(headingTo(mark), boat.from) });
  return boat;
}

describe("river course", () => {
  it("has 2 laps of four marks in learn and club races, the prototype's one mark kept apart", () => {
    expect(createRace().boat.course.laps).toBe(LEARN_LAPS);
    expect(createRace({ startMode: "club" }).boat.course.laps).toBe(CLUB_LAPS);
    expect([LEARN_LAPS, CLUB_LAPS]).toEqual([2, 2]);
    expect(RACE_MARKS).toEqual([TOP_MARK, REACH_MARK, BOTTOM_MARK, WING_MARK]);
    // Every mark of every lap, but the last lap ends at its top mark.
    expect(roundings(lapCourse(2))).toBe(5);
    expect(roundings(PROTOTYPE_COURSE)).toBe(1);
    const boat = makeBoat(null, lapCourse(2));
    const order = [0, 1, 2, 3, 4, 5].map((leg) => courseMark({ ...boat, leg }).name);
    expect(order).toEqual(["top mark", "reach mark", "bottom mark", "wing mark", "top mark", "top mark"]);
  });

  it("measures each mark from the heading boats reach it on", () => {
    for (const mark of RACE_MARKS) {
      const { along, across } = coursePosition(nearMark(mark, 2, -1));
      const seen = fromMark(mark, along, across);
      expect(seen.ahead).toBeCloseTo(2, 9);
      expect(seen.abeam).toBeCloseTo(-1, 9);
      // Two metres ahead lies along the approach heading.
      const at = markPoint(mark), ahead = nearMark(mark, 2, 0);
      expect(Math.atan2(ahead.x - at.x, ahead.z - at.z) * 180 / Math.PI).toBeCloseTo(((headingTo(mark) + 180) % 360) - 180, 6);
    }
  });

  it("rounds the wing mark to starboard, then calls the next lap", () => {
    const boat = racingOn(3);
    const calls = sail(boat, (b) => b.leg === 4);
    expect(boat.leg).toBe(4);
    expect(boat.phase).toBe(1);
    expect(calls).toContain("Turn to starboard round the mark.");
    expect(calls.at(-1)).toBe("Wing mark rounded. Lap 2 of 2: up to the top mark again.");
    expect(courseMark(boat)).toBe(TOP_MARK);
  });

  it.each([0, 1, 2])("rounds mark %i and names the next", (leg) => {
    const boat = racingOn(leg);
    const next = RACE_MARKS[leg + 1].name;
    const rounded = RACE_MARKS[leg].name;
    expect(sail(boat, (b) => b.leg === leg + 1).at(-1))
      .toBe(`${rounded[0].toUpperCase() + rounded.slice(1)} rounded. On to the ${next}, and keep it to starboard.`);
  });

  it("sends boats home after the last lap's top mark", () => {
    const last = racingOn(4);
    expect(sail(last, (b) => b.leg === 5).at(-1)).toBe("Mark rounded. Finish through the start line.");
    expect(last.phase).toBe(2);
  });

  it("only warns about finishing early when crossing back before the top mark", () => {
    const toBottom = racingOn(2);
    Object.assign(toBottom, coursePoint(startLine.along + 1, 0), { heading: 265, speed: 2 });
    const quiet = sail(toBottom, (b) => b.x === Infinity, 2);
    expect(quiet).not.toContain("Round the orange mark before finishing.");
    const toTop = racingOn(0);
    Object.assign(toTop, coursePoint(startLine.along + 1, 0), { heading: 265, speed: 2 });
    expect(sail(toTop, (b) => b.x === Infinity, 2)).toContain("Round the orange mark before finishing.");
  });

  it("sails a whole learn course alone and finishes through the line", () => {
    const boat = makeBoat(null, lapCourse(LEARN_LAPS));
    const calls = sail(boat, (b) => b.finished, 600);
    expect(boat.finished).toBe(true);
    expect(calls.filter((call) => / rounded\./.test(call))).toEqual([
      "Top mark rounded. On to the reach mark, and keep it to starboard.",
      "Reach mark rounded. On to the bottom mark, and keep it to starboard.",
      "Bottom mark rounded. On to the wing mark, and keep it to starboard.",
      "Wing mark rounded. Lap 2 of 2: up to the top mark again.",
      "Mark rounded. Finish through the start line.",
    ]);
    expect(calls).not.toContain("Back on the course.");
    expect(calls.at(-1)).toBe("Finished!");
  });

  it("does not put a boat back while it sails a long leg, only once it strays far from it", () => {
    // 95 m short of the top mark on the beat from the wing mark: further than the prototype's 100 m limit allows
    // from its target once tacking out, but on the leg.
    const beat = racingOn(4);
    Object.assign(beat, nearMark(TOP_MARK, -95, -30), { heading: 80 });
    expect(updateBoat(beat, { turn: 0, lean: 0 }, TICK)).not.toBe("Back on the course.");
    const lost = racingOn(4);
    Object.assign(lost, nearMark(TOP_MARK, -60, -110));
    expect(updateBoat(lost, { turn: 0, lean: 0 }, TICK)).toBe("Back on the course.");
  });

  it("places a boat a leg ahead in front, whatever its distance to its mark", () => {
    const behind = racingOn(1);
    const ahead = racingOn(2);
    Object.assign(behind, nearMark(REACH_MARK, -1, -2), { roundStep: 2 });
    Object.assign(ahead, nearMark(BOTTOM_MARK, -60, -8));
    expect(raceProgress(ahead)).toBeGreaterThan(raceProgress(behind));
    const home = racingOn(4);
    Object.assign(home, { phase: 2, leg: 5 });
    expect(raceProgress(home)).toBeGreaterThan(raceProgress(ahead));
    expect(raceProgress({ ...home, finished: true })).toBeGreaterThan(raceProgress(home));
  });

  it("aims rivals at every mark's entrance from the side they reach it", () => {
    // The entrance is short of the mark and on the boat's port side of it.
    RACE_MARKS.forEach((mark, leg) => {
      const { along, across } = coursePosition(raceTarget(racingOn(leg)));
      const seen = fromMark(mark, along, across);
      expect(seen.ahead).toBeLessThan(0);
      expect(seen.abeam).toBeLessThan(0);
    });
  });

  // Review finding (LAPS-03): progress measured as distance to the mark fell while a boat sailed the arc round it,
  // so a close rival could take the place during a correct rounding.
  it.each([1, 2])("never loses progress while rounding mark %i", (leg) => {
    const boat = racingOn(leg);
    let last = raceProgress(boat);
    let roundingDrop = 0;
    for (let i = 0; i < 120 / TICK && boat.leg === leg; i++) {
      updateBoat(boat, steerToHeading(boat, sailingHeading(boat, clubTarget(boat, false, 0))), TICK);
      const now = raceProgress(boat);
      if (boat.roundStep > 0 || boat.leg === leg + 1) roundingDrop = Math.max(roundingDrop, last - now);
      last = now;
    }
    expect(boat.leg).toBe(leg + 1);
    expect(roundingDrop).toBe(0);
  });

  // Review finding (LAPS-01): righting put the boat 12 m before its next mark, so a capsize just after a mark
  // carried Tom Tom most of a leg ahead.
  it("rights a capsized boat where it went over, on the same leg, clear of the buoy, able to sail", () => {
    const boat = racingOn(2);
    Object.assign(boat, nearMark(BOTTOM_MARK, -20, 5), { recover: TICK / 2, heading: 30 });
    const before = { x: boat.x, z: boat.z };
    expect(updateBoat(boat, { turn: 0, lean: 0 }, TICK)).toBe("Back afloat. Rejoin the race.");
    expect(Math.hypot(boat.x - before.x, boat.z - before.z)).toBeLessThan(1e-9);
    expect(boat.leg).toBe(2);
    expect(boat.heading).toBe(headingTo(BOTTOM_MARK));
    // On a beat it comes up close-hauled, not head to wind.
    const beating = racingOn(4);
    Object.assign(beating, { recover: TICK / 2 });
    updateBoat(beating, { turn: 0, lean: 0 }, TICK);
    expect(beating.heading).toBeCloseTo(beating.from + 50, 9);
    // Over right beside a buoy, it comes up clear of it.
    const close = racingOn(1);
    Object.assign(close, nearMark(REACH_MARK, 0.5, -0.8), { recover: TICK / 2 });
    updateBoat(close, { turn: 0, lean: 0 }, TICK);
    const at = markPoint(REACH_MARK);
    expect(Math.hypot(close.x - at.x, close.z - at.z)).toBeCloseTo(3, 6);
    expect(close.leg).toBe(1);
  });

  it("shows the next buoy number and name in the HUD", () => {
    const boat = racingOn(0);
    expect(legText(boat)).toBe("1 · Top mark");
    expect(legText({ ...boat, leg: 1 })).toBe("2 · Reach mark");
    expect(legText({ ...boat, leg: 3 })).toBe("4 · Wing mark");
    expect(legText({ ...boat, leg: 4 })).toBe("1 · Top mark");
    expect(legText({ ...boat, phase: 2, leg: 5 })).toBe("Finish line");
    expect(legText({ ...boat, phase: 0, leg: 0 })).toBe("Start line");
    expect(legText({ ...makeBoat(), phase: 1 })).toBe("Round orange mark");
  });
});
