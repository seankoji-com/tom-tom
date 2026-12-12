// The lap course: laps round the top mark (out past the line) and the bottom mark (behind it), every mark kept
// to starboard, finishing back through the line after the last lap's top mark. The 2D prototype's one-mark
// course is kept for the parity tests (tests/parity.test.ts).
import { describe, expect, it } from "vitest";
import {
  BOTTOM_MARK, courseMark, coursePoint, coursePosition, fromMark, lapCourse, makeBoat, nearMark, PROTOTYPE_COURSE, raceProgress, raceTarget,
  rivalInput, roundings, startLine, TOP_MARK, updateBoat, type Boat,
} from "../src/sim/boat";
import { coachingTip, legText } from "../src/hud";
import { raceGuide } from "../src/sim/pilot";
import { CLUB_LAPS, createRace, LEARN_LAPS, stepRace, TICK } from "../src/sim/race";

describe("the yellow gate", () => {
  function home(across: number, along = startLine.along + 0.01) {
    const race = createRace();
    race.countdown = 0;
    Object.assign(race.boat, coursePoint(along, across), { phase: 2, leg: 3, heading: 265, tack: "starboard", speed: 2 });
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

  it("calls the next mark on a mid-lap crossing instead of offering a finish", () => {
    const race = home(0);
    Object.assign(race.boat, { phase: 1, leg: 1 });
    stepRace(race);
    expect(raceGuide(race).line).toBe("");
    expect(coachingTip(race)).toContain("bottom mark");
    expect(race.mode).toBe("sailing");
  });
});

/** Sails a boat with the prototype's autopilot until `done`, collecting what it is told. */
function sail(boat: Boat, done: (boat: Boat) => boolean, seconds = 120) {
  const calls: string[] = [];
  for (let i = 0; i < seconds / TICK && !done(boat); i++) {
    const call = updateBoat(boat, rivalInput(boat), TICK);
    if (call) calls.push(call);
  }
  return calls;
}

/** A boat already racing on `leg`, placed where the autopilot starts that leg's approach to its mark. */
function racingOn(leg: number, laps = CLUB_LAPS) {
  const boat = makeBoat(null, lapCourse(laps));
  Object.assign(boat, { phase: 1, leg });
  const mark = courseMark(boat);
  Object.assign(boat, nearMark(mark, -14, -4), { heading: mark.facing === 1 ? 85 : 265 });
  return boat;
}

describe("lap course", () => {
  it("has 2 laps in a learn race and 3 in a club race, the prototype's one mark kept apart", () => {
    expect(createRace().boat.course.laps).toBe(LEARN_LAPS);
    expect(createRace({ startMode: "club" }).boat.course.laps).toBe(CLUB_LAPS);
    expect([LEARN_LAPS, CLUB_LAPS]).toEqual([2, 3]);
    // Every mark of every lap, but the last lap ends at its top mark: top, bottom, top … top.
    expect(roundings(lapCourse(2))).toBe(3);
    expect(roundings(lapCourse(3))).toBe(5);
    expect(roundings(PROTOTYPE_COURSE)).toBe(1);
    const boat = makeBoat(null, lapCourse(3));
    const order = [0, 1, 2, 3, 4, 5].map((leg) => courseMark({ ...boat, leg }).name);
    expect(order).toEqual(["top mark", "bottom mark", "top mark", "bottom mark", "top mark", "top mark"]);
  });

  it("puts the top mark further out than the prototype's and the bottom mark behind the line", () => {
    expect(TOP_MARK.along - startLine.along).toBeGreaterThan(PROTOTYPE_COURSE.marks[0].along - startLine.along);
    expect(BOTTOM_MARK.along).toBeLessThan(0);
    // Measured from a mark the way boats reach it: the top mark sailing out, the bottom mark sailing back.
    expect(fromMark(TOP_MARK, TOP_MARK.along + 2, TOP_MARK.across - 1)).toEqual({ ahead: 2, abeam: -1 });
    expect(fromMark(BOTTOM_MARK, BOTTOM_MARK.along - 2, BOTTOM_MARK.across + 1)).toEqual({ ahead: 2, abeam: -1 });
  });

  it("rounds the bottom mark to starboard sailing back, then calls the next lap", () => {
    const boat = racingOn(1);
    const calls = sail(boat, (b) => b.leg === 2);
    expect(boat.leg).toBe(2);
    expect(boat.phase).toBe(1);
    expect(calls).toContain("Turn to starboard round the mark.");
    expect(calls.at(-1)).toBe("Bottom mark rounded. Lap 2 of 3: out to the top mark again.");
    expect(courseMark(boat)).toBe(TOP_MARK);
  });

  it("goes from the top mark to the bottom mark on every lap but the last", () => {
    const boat = racingOn(0);
    expect(sail(boat, (b) => b.leg === 1).at(-1)).toBe("Top mark rounded. Back past the line to the bottom mark, and keep it to starboard.");
    const last = racingOn(4);
    expect(sail(last, (b) => b.leg === 5).at(-1)).toBe("Mark rounded. Finish through the start line.");
    expect(last.phase).toBe(2);
  });

  it("only warns about finishing early when crossing back before the top mark", () => {
    const toBottom = racingOn(1);
    Object.assign(toBottom, coursePoint(startLine.along + 1, 0), { heading: 265, speed: 2 });
    const quiet = sail(toBottom, (b) => b.x === Infinity, 2);
    expect(quiet).not.toContain("Round the orange mark before finishing.");
    const toTop = racingOn(0);
    Object.assign(toTop, coursePoint(startLine.along + 1, 0), { heading: 265, speed: 2 });
    expect(sail(toTop, (b) => b.x === Infinity, 2)).toContain("Round the orange mark before finishing.");
  });

  it("sails a whole learn course with the autopilot and finishes through the line", () => {
    const boat = makeBoat(null, lapCourse(LEARN_LAPS));
    const calls = sail(boat, (b) => b.finished, 400);
    expect(boat.finished).toBe(true);
    expect(calls.filter((call) => / rounded\./.test(call))).toEqual([
      "Top mark rounded. Back past the line to the bottom mark, and keep it to starboard.",
      "Bottom mark rounded. Lap 2 of 2: out to the top mark again.",
      "Mark rounded. Finish through the start line.",
    ]);
    expect(calls.at(-1)).toBe("Finished!");
  });

  it("places a boat a leg ahead in front, whatever its distance to its mark", () => {
    const behind = racingOn(1);
    const ahead = racingOn(2);
    Object.assign(behind, nearMark(BOTTOM_MARK, -1, -2), { roundStep: 2 });
    Object.assign(ahead, nearMark(TOP_MARK, -60, -8));
    expect(raceProgress(ahead)).toBeGreaterThan(raceProgress(behind));
    const home = racingOn(4);
    Object.assign(home, { phase: 2, leg: 5 });
    expect(raceProgress(home)).toBeGreaterThan(raceProgress(ahead));
    expect(raceProgress({ ...home, finished: true })).toBeGreaterThan(raceProgress(home));
  });

  it("aims rivals at the bottom mark's entrance from the side they reach it", () => {
    // The entrance is short of the bottom mark (sailing back) and on the boat's port side of it.
    const { along, across } = coursePosition(raceTarget(racingOn(1)));
    const seen = fromMark(BOTTOM_MARK, along, across);
    expect(seen.ahead).toBeLessThan(0);
    expect(seen.abeam).toBeLessThan(0);
  });

  // Review finding (LAPS-03): progress measured as distance to the mark fell while a boat sailed the arc round it,
  // so a close rival could take the place during a correct rounding.
  it("never loses progress while rounding a mark", () => {
    const boat = racingOn(1);
    let last = raceProgress(boat);
    let worst = 0;
    let roundingDrop = 0;
    for (let i = 0; i < 120 / TICK && boat.leg === 1; i++) {
      updateBoat(boat, rivalInput(boat), TICK);
      const now = raceProgress(boat);
      worst = Math.max(worst, last - now);
      if (boat.roundStep > 0 || (boat.leg as number) === 2) roundingDrop = Math.max(roundingDrop, last - now);
      last = now;
    }
    expect(boat.leg).toBe(2);
    expect(roundingDrop).toBe(0);
    expect(worst).toBeLessThan(0.002);
  });

  // Review finding (LAPS-01): righting put the boat 12 m before its next mark, so a capsize just after the bottom
  // mark carried Tom Tom most of a leg ahead (a learn race in 104 s instead of 133 s).
  it("rights a capsized boat where it went over, on the same leg, clear of the buoy", () => {
    const boat = racingOn(2);
    Object.assign(boat, nearMark(BOTTOM_MARK, 3, 5), { recover: TICK / 2, heading: 30 });
    const before = { x: boat.x, z: boat.z };
    expect(updateBoat(boat, { turn: 0, lean: 0 }, TICK)).toBe("Back afloat. Rejoin the race.");
    expect(Math.hypot(boat.x - before.x, boat.z - before.z)).toBeLessThan(1e-9);
    expect(boat.leg).toBe(2);
    expect(boat.heading).toBe(85);
    // Over right beside a buoy, it comes up clear of it.
    const close = racingOn(1);
    Object.assign(close, nearMark(BOTTOM_MARK, 0.5, -0.8), { recover: TICK / 2 });
    updateBoat(close, { turn: 0, lean: 0 }, TICK);
    const { along, across } = coursePosition(close);
    expect(Math.hypot(along - BOTTOM_MARK.along, across - BOTTOM_MARK.across)).toBeCloseTo(3, 6);
    expect(close.leg).toBe(1);
  });

  it("shows the next mark and the lap in the HUD", () => {
    const boat = racingOn(0);
    expect(legText(boat)).toBe("Top mark · lap 1/3");
    expect(legText({ ...boat, leg: 1 })).toBe("Bottom mark · lap 1/3");
    expect(legText({ ...boat, leg: 4 })).toBe("Top mark · lap 3/3");
    expect(legText({ ...boat, phase: 2, leg: 5 })).toBe("Finish line");
    expect(legText({ ...boat, phase: 0, leg: 0 })).toBe("Start line");
    expect(legText({ ...makeBoat(), phase: 1 })).toBe("Round orange mark");
  });
});
