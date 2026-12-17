// What counts as rounding a mark. Every mark is left to starboard: the boat passes with the buoy on her right and
// turns right round it. The textbook line through the three rounding gates is one way; a tight turn, a wide one and
// a boat that tacks in from beyond the buoy leave it to starboard just the same and must count too.
import { describe, expect, it } from "vitest";
import {
  checkRaceProgress, coursePosition, followMark, markReminder, lapCourse, makeBoat, nearMark, RACE_MARKS, SPRINT, TOP_MARK, type Boat, type CourseMark,
} from "../src/sim/boat";

type Track = [ahead: number, abeam: number][];

/** A boat racing on a leg of the river course, placed by the first point of the track it is about to sail. */
function racer(leg = 0, course = lapCourse(3)) {
  const boat = makeBoat(null, course);
  boat.phase = 1;
  boat.leg = leg;
  return boat;
}

/**
 * Sails the boat through points measured from the mark (metres past it, metres to its starboard side), four
 * centimetres a tick, about what a Sabot covers at 5 knots. Returns what the race said on the way.
 */
function sail(boat: Boat, mark: CourseMark, track: Track) {
  const said: string[] = [];
  let [ahead, abeam] = track[0];
  Object.assign(boat, nearMark(mark, ahead, abeam));
  for (const [toAhead, toAbeam] of track.slice(1)) {
    const steps = Math.ceil(Math.hypot(toAhead - ahead, toAbeam - abeam) / 0.04);
    for (let i = 1; i <= steps; i++) {
      const before = coursePosition(boat);
      Object.assign(boat, nearMark(mark, ahead + (toAhead - ahead) * i / steps, abeam + (toAbeam - abeam) * i / steps));
      const call = checkRaceProgress(boat, before, 1 / 60);
      if (call) said.push(call);
    }
    [ahead, abeam] = [toAhead, toAbeam];
  }
  return said;
}

/** A turn to starboard round the front of the mark at one distance, from abeam on its port side to abeam on the other. */
const turn = (radius: number): Track =>
  [-90, -60, -30, 0, 30, 60, 90].map(angle => [radius * Math.cos(angle * Math.PI / 180), radius * Math.sin(angle * Math.PI / 180)]);

describe("rounding a mark", () => {
  it("counts the textbook line through the three gates", () => {
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-12, -3], [4.4, -2.6], [5, 4], [-2, 8]]);
    expect(boat.leg).toBe(1);
    expect(said).toEqual(["Turn to starboard round the mark.", "Top mark rounded. On to the reach mark, and keep it to starboard."]);
  });

  it.each([2, 3, 6, 9, 14, 25])("counts a turn round the buoy %i m off, tight or wide", radius => {
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-15, -radius], ...turn(radius), [-6, radius + 2]]);
    expect(boat.leg).toBe(1);
    expect(said.at(-1)).toBe("Top mark rounded. On to the reach mark, and keep it to starboard.");
    expect(said.filter(call => call.includes("rounded"))).toHaveLength(1);
  });

  it("counts a boat that sails past the buoy's level out to port, tacks and comes back round it", () => {
    // Beating to the top mark on the other tack, she crosses well short of it, stands on too far, and tacks.
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-20, 8], [-18, -22], [7, -20], [5, 4], [0, 9]]);
    expect(boat.leg).toBe(1);
    expect(said.at(-1)).toBe("Top mark rounded. On to the reach mark, and keep it to starboard.");
  });

  it("counts every mark of the river course and the sprint, turned tightly", () => {
    for (const [course, marks] of [[lapCourse(3), RACE_MARKS], [SPRINT, SPRINT.marks]] as const) {
      marks.forEach((mark, leg) => {
        const boat = racer(leg, course);
        sail(boat, mark, [[-15, -2.2], ...turn(2.2), [-6, 4]]);
        expect(boat.leg, `${mark.name}, leg ${leg}`).toBe(leg + 1);
      });
    }
  });

  it.each<[string, Track]>([
    ["straight back down its starboard side", [[-6, 1.5], [-25, 1.5]]],
    ["back across behind it", [[-3, 1.5], [-25, -4]]],
    ["wide, back behind it", [[-25, -6]]],
  ])("counts the last top mark when she turns home %s", (_, home) => {
    // Home from the last lap's top mark is a turn of about 180°: she need never get far to the buoy's starboard side.
    const boat = racer(0, lapCourse(1));
    const radius = home.length === 1 ? 6 : 1.5;
    const said = sail(boat, TOP_MARK, [[-15, -radius], ...turn(radius), ...home]);
    expect(boat.phase).toBe(2);
    expect(said).toContain("Mark rounded. Finish through the start line.");
  });

  it("does not count a boat that turns back short of the buoy", () => {
    const boat = racer(0, lapCourse(1));
    sail(boat, TOP_MARK, [[-15, -2], [-1, -2], [-1, 1.5], [-25, 1.5]]);
    expect(boat.phase).toBe(1);
  });

  it("counts a boat that passes the first two gates, then swings wide of the last and sails on", () => {
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-12, -3], [4.4, -2.6], [11, -1], [13, 3], [8, 14], [-6, 16]]);
    expect(said[0]).toBe("Turn to starboard round the mark.");
    expect(boat.leg).toBe(1);
  });

  it("scores a wide swing that comes back inside the last gate there, as it always has", () => {
    // The fleet's pilots carry their turn about 10 m past the buoy and come back in: the gate scores it, at 10 m.
    const boat = racer();
    sail(boat, TOP_MARK, [[-12, -3], [4.4, -2.6], [10.8, 0], [10.05, 1.75]]);
    expect(boat.leg).toBe(0);
    sail(boat, TOP_MARK, [[10.05, 1.75], [9.6, 2.6]]);
    expect(boat.leg).toBe(1);
  });

  it("does not count a buoy passed on the wrong side", () => {
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-12, 3], [4, 3], [5, -4], [-3, -9], [-14, -9]]);
    expect(boat.leg).toBe(0);
    expect(said.filter(call => call.includes("rounded"))).toEqual([]);
  });

  it("counts a boat that crosses the buoy's bow to starboard, and not one that never gets past it", () => {
    // Out past the buoy on its port side and across its bow to the starboard side completes the rounding.
    const boat = racer();
    sail(boat, TOP_MARK, [[-12, -12], [9, -12], [9, 6], [9, -12]]);
    expect(boat.leg).toBe(1);
    // But a boat that never gets past the buoy has not rounded it, however far she strays to its starboard side.
    const short = racer();
    sail(short, TOP_MARK, [[-12, -6], [-3, -6], [-3, 9], [-12, 9]]);
    expect(short.leg).toBe(0);
  });

  it("makes a boat that passed the wrong side unwind before the right way round counts", () => {
    const boat = racer();
    // Wrong side first: out along the buoy's starboard side and across its bow to port.
    sail(boat, TOP_MARK, [[-12, 12], [12, 12], [12, -12]]);
    expect(boat.leg).toBe(0);
    // Straight back across the bow only undoes the mistake.
    sail(boat, TOP_MARK, [[12, -12], [12, 12]]);
    expect(boat.leg).toBe(0);
    // Back behind the buoy and round it properly, wide of the gates: now it counts.
    sail(boat, TOP_MARK, [[12, 12], [-12, 12], [-12, -12], ...turn(12), [-6, 14]]);
    expect(boat.leg).toBe(1);
  });

  it("does not let the gates score a boat that is still a turn the wrong way round", () => {
    // Round the wrong way, back behind the buoy on its port side, then straight through the three gates.
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-12, 3], [12, 3], [12, -3], [-3, -3], [4.4, -2.6], [5, 4]]);
    expect(boat.leg).toBe(0);
    expect(said.filter(call => call.includes("rounded"))).toEqual([]);
  });

  it("follows a boat's turn through ticks where the race does not score it", () => {
    // A penalty turn or righting skips the check; the bearing is still followed, so the wrong-way pass is not lost.
    const boat = racer();
    const track: Track = [[16, -9], [0, -18], [-18, 0], [0, 18], [16, 9]];
    Object.assign(boat, nearMark(TOP_MARK, ...track[0]));
    followMark(boat);
    for (const [i, [ahead, abeam]] of track.slice(1).entries()) {
      const [fromAhead, fromAbeam] = track[i];
      for (let step = 1; step <= 120; step++) {
        Object.assign(boat, nearMark(TOP_MARK, fromAhead + (ahead - fromAhead) * step / 120, fromAbeam + (abeam - fromAbeam) * step / 120));
        followMark(boat);
      }
    }
    expect(boat.markAngle!).toBeLessThan(-5);
  });

  it("does not count a pass that touched the buoy until she has come round again", () => {
    const boat = racer();
    const topBuoy = 2 + boat.course.marks.indexOf(TOP_MARK);
    sail(boat, TOP_MARK, [[-12, -3], [-1.5, -1.6]]);
    boat.touchingBuoy = topBuoy;
    const said = sail(boat, TOP_MARK, [[-1.5, -1.6], [1.2, 1.2], [1.1, 1.8], [3, 4]]);
    expect(said).toContain("Keep clear of the mark and round it again.");
    expect(boat.leg).toBe(0);
    expect(markReminder(boat)).toBe("Go back and round buoy 1 again.");
    boat.touchingBuoy = undefined;
    sail(boat, TOP_MARK, [[3, 4], [-6, 6], [-6, -4]]);
    expect(markReminder(boat)).toContain("Keep it on your right");
    sail(boat, TOP_MARK, [[-6, -4], ...turn(4), [-6, 6]]);
    expect(markReminder(boat)).toBe("");
    expect(boat.leg).toBe(1);
  });

  it("starts the gates over when she touches the buoy on a tick the race does not score", () => {
    // A Club penalty turn skips the scoring, but not the touch.
    const boat = racer();
    sail(boat, TOP_MARK, [[-12, -3], [3.5, -2.6]]);
    expect(boat.roundStep).toBe(2);
    boat.touchingBuoy = 2 + boat.course.marks.indexOf(TOP_MARK);
    Object.assign(boat, nearMark(TOP_MARK, 1.45, -0.12));
    followMark(boat);
    boat.touchingBuoy = undefined;
    expect(boat.roundStep).toBe(0);
    sail(boat, TOP_MARK, [[2.45, 1.8], [3, 4]]);
    expect(boat.leg).toBe(0);
  });

  it("leaves the fleet's rivals to the gates alone, as they always were", () => {
    // A rival's pilot steers the gates; a wide turn the gates do not see is not scored for her, and she is not followed.
    const rival = racer();
    rival.entry = {} as Boat["entry"];
    sail(rival, TOP_MARK, [[-15, -14], ...turn(14), [-6, 16]]);
    expect(rival.leg).toBe(0);
    expect(rival.markAngle).toBeUndefined();
  });

  it("counts a clean wide rounding after backing out of a scrape, with no turn owed from the first try", () => {
    const boat = racer();
    sail(boat, TOP_MARK, [[-12, -3], [1, -1], [-8, -3], [-8, -14], [-6, -14]]);
    expect(boat.leg).toBe(0);
    sail(boat, TOP_MARK, [[-6, -14], ...turn(14), [-6, 16]]);
    expect(boat.leg).toBe(1);
  });

  it("still sends a boat that scrapes the buoy round again", () => {
    const boat = racer();
    const said = sail(boat, TOP_MARK, [[-12, -3], [1, -1], [3, 0], [3, 4], [-6, 6]]);
    expect(said).toContain("Keep clear of the mark and round it again.");
    expect(boat.leg).toBe(0);
    // Once more round the buoy, clear of it this time.
    sail(boat, TOP_MARK, [[-6, 6], [-6, -4], ...turn(4), [-6, 6]]);
    expect(boat.leg).toBe(1);
  });
});
