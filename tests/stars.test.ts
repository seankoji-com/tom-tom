import { describe, expect, it } from "vitest";
import { confettiBurst, stepPiece } from "../src/celebrate";
import { countdownText } from "../src/hud";
import { MomentLog, START_STAR_S, TRIM_STAR } from "../src/replay/moments";
import { Playback } from "../src/replay/playback";
import { coursePoint, startLine } from "../src/sim/boat";
import { createRace, runScript, stepRace, type InputEvent, type RaceState } from "../src/sim/race";
import { buoyContact } from "../src/sim/rules";
import script from "./fixtures/learn-script.json";

const events = script as InputEvent[];
const earned = (log: MomentLog, state: RaceState) => log.stars(state).filter(star => star.earned).map(star => star.id);

/** A race under way with every skill sailed well: the sail full, the boat flat, a start on the horn. */
function racing() {
  const state = createRace();
  const log = new MomentLog(state);
  state.countdown = 0;
  state.startTime = 0.5;
  state.boat.trimState = "drawing";
  state.boat.heel = 6;
  function sail(ticks: number) {
    for (let i = 0; i < ticks; i++) {
      state.tick++;
      log.observe(state);
    }
  }
  return { state, boat: state.boat, log, sail };
}

describe("skill stars", () => {
  it("gives the recorded learn race all three, with what was done in each note", () => {
    const live = runScript(events);
    const replay = new Playback(events);
    const log = new MomentLog(replay.state);
    while (replay.state.tick < live.tick) {
      replay.step();
      log.observe(replay.state);
    }
    const stars = log.stars(replay.state);
    expect(stars.map(star => [star.id, star.earned])).toEqual([["start", true], ["trim", true], ["handling", true]]);
    expect(stars[0].note).toMatch(/^Over the line \d\.\d s after the horn$/);
    expect(stars[1].note).toMatch(/^Sail full for \d+% of the race$/);
    expect(log.report()!.topSpeed.toFixed(1)).toBe("4.7");
  });
  it("gives none to a boat that never finishes, however full its sail", () => {
    // Nobody at the helm: the boat sits with a full sail and a flat hull, and goes nowhere near a mark.
    const idle = createRace();
    const log = new MomentLog(idle);
    for (let i = 0; i < 60 * 90; i++) {
      stepRace(idle);
      log.observe(idle);
    }
    expect(idle.boat.finished).toBe(false);
    expect(earned(log, idle)).toEqual([]);
    expect(log.stars(idle)[0].note).toBe("Cross between the yellow buoys to start");
  });
  it("judges the start on the horn, the sail on its share of the race, and handling on capsizes, buoys and heel", () => {
    const well = racing();
    well.sail(600);
    well.boat.finished = true;
    expect(earned(well.log, well.state)).toEqual(["start", "trim", "handling"]);

    const late = racing();
    late.state.startTime = START_STAR_S + 0.6;
    late.sail(600);
    late.boat.finished = true;
    expect(earned(late.log, late.state)).toEqual(["trim", "handling"]);
    expect(late.log.stars(late.state)[0].note).toBe("3.6 s after the horn. Aim for under 3 s");

    const luffing = racing();
    luffing.sail(Math.round(600 * TRIM_STAR) - 30);
    luffing.boat.trimState = "flapping";
    luffing.sail(600 - Math.round(600 * TRIM_STAR) + 30);
    luffing.boat.finished = true;
    expect(earned(luffing.log, luffing.state)).toEqual(["start", "handling"]);
    expect(luffing.log.stars(luffing.state)[1].note).toBe("Sail full 70%. Keep both telltales streaming for 75%");

    const swimmer = racing();
    swimmer.sail(300);
    swimmer.boat.recover = 1.85;
    swimmer.sail(10);
    swimmer.boat.recover = 0;
    swimmer.sail(600);
    swimmer.boat.finished = true;
    expect(earned(swimmer.log, swimmer.state)).toEqual(["start", "trim"]);
    expect(swimmer.log.stars(swimmer.state)[2].note).toBe("Capsized once. Ease the sheet when she tips");

    const bumper = racing();
    // A start pin leant on while waiting for the horn is forgiven, even if the hull is still on it at the horn.
    bumper.state.countdown = 2;
    bumper.boat.touchingBuoy = 0;
    bumper.sail(30);
    bumper.state.countdown = 0;
    bumper.sail(20);
    bumper.boat.touchingBuoy = undefined;
    bumper.sail(280);
    bumper.boat.finished = true;
    expect(earned(bumper.log, bumper.state)).toContain("handling");
    // One struck while racing is not. A rival's hull met on the same tick leaves its own knock as the last one.
    bumper.boat.finished = false;
    bumper.boat.touchingBuoy = 2;
    bumper.boat.impact = { tick: bumper.state.tick + 1, strength: 0.6, normal: { x: 1, z: 0 } };
    bumper.sail(40);
    bumper.boat.touchingBuoy = undefined;
    bumper.sail(260);
    bumper.boat.finished = true;
    expect(earned(bumper.log, bumper.state)).toEqual(["start", "trim"]);
    expect(bumper.log.stars(bumper.state)[2].note).toBe("Bumped a buoy once. Leave more room as you turn");

    // Shoved over the line on the tick she goes over: the finish does not hide the capsize.
    const pushed = racing();
    pushed.sail(600);
    pushed.boat.recover = 1.85;
    pushed.boat.finished = true;
    pushed.sail(5);
    expect(earned(pushed.log, pushed.state)).toEqual(["start", "trim"]);
    expect(pushed.log.stars(pushed.state)[2].note).toBe("Capsized once. Ease the sheet when she tips");

    // Clipping a pin on the finishing tick counts once, however long the finished boat rests against it.
    const clipped = racing();
    clipped.sail(600);
    clipped.boat.touchingBuoy = 1;
    clipped.boat.finished = true;
    clipped.sail(120);
    expect(earned(clipped.log, clipped.state)).toEqual(["start", "trim"]);
    expect(clipped.log.stars(clipped.state)[2].note).toBe("Bumped a buoy once. Leave more room as you turn");

    const heeled = racing();
    heeled.sail(300);
    heeled.boat.heel = -31;
    heeled.sail(300);
    heeled.boat.finished = true;
    expect(earned(heeled.log, heeled.state)).toEqual(["start", "trim"]);
    expect(heeled.log.stars(heeled.state)[2].note).toBe("Flat 50% of the race. Hike out to hold her level");

    // A near miss never shows the target itself: 84.9% flat and 74.9% full read as 84% and 74%.
    const close = racing();
    close.sail(749);
    close.boat.trimState = "flapping";
    close.sail(100);
    close.boat.heel = 25;
    close.sail(151);
    close.boat.finished = true;
    expect(earned(close.log, close.state)).toEqual(["start"]);
    expect(close.log.stars(close.state)[1].note).toBe("Sail full 74%. Keep both telltales streaming for 75%");
    expect(close.log.stars(close.state)[2].note).toBe("Flat 84% of the race. Hike out to hold her level");
  });
  it("withholds the handling star when a rival's push finishes the race on the tick Tom Tom capsizes", () => {
    const race = createRace({ gusts: false });
    race.countdown = 0;
    race.startTime = 0.5;
    const log = new MomentLog(race);
    // Just short of the line on the way home, about to go over, with a rival's bow against the transom.
    Object.assign(race.boat, coursePoint(startLine.along + 0.05, 0),
      { phase: 2, leg: 5, heading: 265, tack: "starboard", speed: 2, spill: 0.68, heel: 55 });
    Object.assign(race.rivals[0], coursePoint(startLine.along + 2.3, 0), { heading: 265 });
    stepRace(race);
    log.observe(race);
    expect(race.mode).toBe("finished");
    expect(race.boat.recover).toBeGreaterThan(0);
    const handling = log.stars(race)[2];
    expect(handling.earned).toBe(false);
    expect(handling.note).toBe("Capsized once. Ease the sheet when she tips");
  });
  it("withholds the handling star when Tom Tom clips a pin as she sails over the finish line", () => {
    const race = createRace({ gusts: false });
    race.countdown = 0;
    race.startTime = 0.5;
    race.rivals.forEach((rival, i) => Object.assign(rival, coursePoint(startLine.along + 60 + 6 * i, 0)));
    const log = new MomentLog(race);
    // A hair short of the line beside its pin, flat and sailing: this step crosses the line and meets the pin.
    Object.assign(race.boat, coursePoint(12.005, 6.032), { phase: 2, leg: 5, heading: 195, tack: "starboard", speed: 2 });
    const clear = race.buoys.every(buoy => buoyContact(race.boat, buoy, buoy.radius).depth <= 0);
    stepRace(race);
    log.observe(race);
    expect(clear).toBe(true);
    expect(race.boat.finished).toBe(true);
    // The sim flags the finish before it looks at the buoys, so it records no contact of its own.
    expect(race.boat.touchingBuoy).toBeUndefined();
    const handling = log.stars(race)[2];
    expect(handling.earned).toBe(false);
    expect(handling.note).toBe("Bumped a buoy once. Leave more room as you turn");
  });
  it("forgives a capsize in the last step before the horn, and counts one in the step after it", () => {
    function capsizeAt(tick: number) {
      const race = createRace({ gusts: false });
      const log = new MomentLog(race);
      race.tick = 1797;
      while (race.tick < 1802) {
        if (race.tick === tick - 1) Object.assign(race.boat, { spill: 0.68, heel: 55 });
        stepRace(race);
        log.observe(race);
        if (race.tick === tick) expect(race.boat.recover).toBeGreaterThan(0);
      }
      expect(race.countdown).toBe(0);
      return log.stars(race)[2].note;
    }
    // Tick 1800 is the step the horn ends: the boats move first, so that capsize was before the start.
    expect(capsizeAt(1800)).not.toMatch(/Capsized/);
    expect(capsizeAt(1801)).toBe("Capsized once. Ease the sheet when she tips");
  });
});

describe("start countdown", () => {
  it("counts the last five seconds, says GO! for a moment at the horn, and stays quiet otherwise", () => {
    const race = createRace();
    expect(countdownText(race)).toBe("");
    race.countdown = 5.4;
    expect(countdownText(race)).toBe("");
    race.countdown = 5;
    expect(countdownText(race)).toBe("5");
    race.countdown = 0.02;
    expect(countdownText(race)).toBe("1");
    race.countdown = 0;
    race.boat.time = 0.3;
    expect(countdownText(race)).toBe("GO!");
    // A boat over the line at the horn is being called back, not sent off.
    race.sailors[0].recalled = true;
    expect(countdownText(race)).toBe("");
    race.sailors[0].recalled = false;
    race.boat.time = 1.3;
    expect(countdownText(race)).toBe("");
    race.boat.time = 0.3;
    race.mode = "finished";
    expect(countdownText(race)).toBe("");
  });
});

describe("finish confetti", () => {
  /** A repeatable stand-in for Math.random. */
  function dice(seed = 7) {
    let value = seed;
    return () => (value = (value * 16807) % 2147483647) / 2147483647;
  }
  it("throws the same number of pieces from each lower corner, up and towards the middle", () => {
    const pieces = confettiBurst(1280, 720, 40, dice());
    expect(pieces).toHaveLength(80);
    const left = pieces.filter(piece => piece.x < 0), right = pieces.filter(piece => piece.x > 1280);
    expect(left).toHaveLength(40);
    expect(right).toHaveLength(40);
    for (const piece of pieces) {
      expect(piece.vy).toBeLessThan(0);
      expect(piece.y).toBeGreaterThan(720 * 0.7);
      expect(Math.sign(piece.vx)).toBe(piece.x < 0 ? 1 : -1);
    }
  });
  it("rises over the screen, falls back and leaves it within seven seconds", () => {
    const pieces = confettiBurst(1280, 720, 30, dice(11));
    let top = Infinity, steps = 0, alive = pieces;
    while (alive.length && steps < 60 * 8) {
      alive = alive.filter(piece => stepPiece(piece, 1 / 60, 720));
      for (const piece of alive) top = Math.min(top, piece.y);
      steps++;
    }
    expect(alive).toEqual([]);
    // High enough to cross the finish card, without the whole burst leaving the top of the screen.
    expect(top).toBeLessThan(720 * 0.35);
    expect(steps / 60).toBeGreaterThan(2);
    expect(steps / 60).toBeLessThanOrEqual(7.1);
  });
  it("throws shorter on a phone so the paper stays on the screen", () => {
    const widest = (width: number) => Math.max(...confettiBurst(width, 800, 30, dice(3)).map(piece => Math.abs(piece.vx)));
    expect(widest(390)).toBeLessThan(widest(1280) * 0.7);
  });
});
