import { describe, expect, it } from "vitest";
import { bearingTo, difference, wrap } from "../src/sim/math";
import { ChallengeRun, lessons } from "../src/challenges/runner";
import { tackLesson } from "../src/challenges/tack-lesson";
import { gybeLesson } from "../src/challenges/gybe-lesson";
import { windLab } from "../src/challenges/wind-lab";
import { breezy, lightAir, wave, WAVE } from "../src/challenges/balance";
import type { Key } from "../src/sim/race";
import { helm, offWind, sailLesson, toward } from "./fixtures/lesson-sailor";
import { careless, competent, from, gyber, side, tacker, windTurner, balancer } from "./fixtures/lesson-plans";

const sides = [1, -1] as const;

describe("coached lessons", () => {
  it("lists every lesson once, outside the star ladder", () => {
    expect(lessons.map(l => l.id)).toEqual(["tack-lesson", "wind-lab", "gybe-lesson", "balance-light", "balance-breeze", "balance-wave"]);
    for (const lesson of lessons) expect(lesson.seconds).toBe(Infinity);
  });

  for (const lesson of lessons) {
    const mirrors = lesson.coached!.mirror ? sides : [1] as const;
    for (const s of mirrors) for (const guided of [true, false]) {
      it(`${lesson.title}: a sailor who uses the skill finishes (${s > 0 ? "port" : "starboard"} tack, ${guided ? "guided" : "on your own"})`, () => {
        const { run, paused } = sailLesson(lesson, competent.get(lesson)!(), { side: s, guided });
        const boat = run.state.boat;
        expect(run.stars, JSON.stringify({ step: run.index, line: run.line, hint: run.course.hint(run.index), x: boat.x, z: boat.z,
          heading: boat.heading, from: boat.from, heel: boat.heel, fore: boat.fore, weight: boat.weight, speed: boat.speed,
          sheet: boat.sheet, tick: run.state.tick })).toBe(1);
        expect(run.index).toBe(run.course.steps!.length);
        if (!guided) expect(paused).toBe(0);
      });
    }
    it(`${lesson.title}: leaving out the skill never finishes`, () => {
      for (const s of mirrors) {
        const { run } = sailLesson(lesson, careless.get(lesson)!(), { side: s, guided: false }, 60 * 60);
        expect(run.stars ?? 0).toBe(0);
      }
    });
  }

  it("mirrors the tack and gybe lessons onto the other tack", () => {
    for (const lesson of [tackLesson, gybeLesson]) {
      const port = new ChallengeRun(lesson, [], undefined, { side: 1 });
      const starboard = new ChallengeRun(lesson, [], undefined, { side: -1 });
      expect(port.state.boat.tack).toBe("port");
      expect(starboard.state.boat.tack).toBe("starboard");
      expect(difference(port.state.boat.heading, port.state.boat.from)).toBeCloseTo(-difference(starboard.state.boat.heading, starboard.state.boat.from), 6);
      // The mirror is drawn mirrored from the first frame: boom to leeward, sailor to windward.
      expect(starboard.state.boat.boom).toBeCloseTo(-port.state.boat.boom, 6);
      expect(starboard.state.boat.weight).toBeCloseTo(-port.state.boat.weight, 6);
      expect(Math.sign(port.state.boat.weight)).toBe(-1);
      expect(Math.sign(port.state.boat.boom)).toBe(1);
    }
  });

  it("tack lesson: turning the stern through the wind is a gybe, not a tack, and never reaches the buoy", () => {
    for (const s of sides) for (const guided of [true, false]) {
      const { run } = sailLesson(tackLesson, tacker("gybe"), { side: s, guided }, 60 * 90);
      expect(run.stars).toBe(0);
      expect(run.line).toContain("That was a gybe");
    }
  });

  it("gybe lesson: a gybe with the buoy on the outside of the turn does not count as rounding it", () => {
    for (const s of sides) for (const guided of [true, false]) {
      const { run } = sailLesson(gybeLesson, gyber("outside"), { side: s, guided }, 60 * 90);
      expect(run.stars).toBe(0);
      expect(run.line).toMatch(/outside of your turn|outside your turn|didn't go round|before you turned/);
    }
  });

  it("gybe lesson: turning only after sailing on past the buoy does not count as rounding it", () => {
    for (const s of sides) {
      const { run } = sailLesson(gybeLesson, gyber("late"), { side: s, guided: false }, 60 * 90);
      expect(run.stars).toBe(0);
      expect(run.line).toMatch(/past the buoy before you turned|without gybing/);
    }
  });

  it("gybe lesson: starting a turn, settling back on the reach and gybing late does not count", () => {
    for (const s of sides) for (const guided of [true, false]) {
      const { run } = sailLesson(gybeLesson, gyber("feint"), { side: s, guided }, 60 * 90);
      expect(run.stars).toBe(0);
      expect(run.line).toMatch(/past the buoy before you (turned|gybed)|without gybing|outside your turn/);
    }
  });

  it("gybe lesson: sailing on past the buoy without gybing fails", () => {
    for (const s of sides) {
      const { run } = sailLesson(gybeLesson, gyber("past"), { side: s, guided: false }, 60 * 90);
      expect(run.stars).toBe(0);
      expect(run.line).toContain("past the buoy");
    }
  });

  it("tack lesson: the buoy sits off to one side of dead upwind, on the first tack's side", () => {
    for (const s of sides) {
      const run = new ChallengeRun(tackLesson, [], undefined, { side: s, guided: false });
      const { boat } = run.state;
      const off = difference(bearingTo(boat.x, boat.z, run.course.goal!(1)!), boat.from);
      expect(Math.abs(off)).toBeGreaterThan(12);
      expect(Math.abs(off)).toBeLessThan(30);
      expect(Math.sign(off)).toBe(Math.sign(difference(boat.heading, boat.from)));
    }
  });

  it.each(sides)("holding the indicated arrow completes the luff demonstration on side %i", side => {
    const run = new ChallengeRun(tackLesson, [], undefined, { guided: true, side });
    run.input({ tick: 0, type: "down", key: side > 0 ? "ArrowLeft" : "ArrowRight" });
    for (let i = 0; i < 240 && run.index === 0; i++) run.step();
    expect(run.index).toBe(1);
    expect(run.line).toMatch(/flap/);
  });

  it("tack lesson: pointing into the wind luffs the sail and slows the boat before the real attempt", () => {
    const run = new ChallengeRun(tackLesson, [], undefined, { guided: false });
    let slowest = Infinity;
    run.input({ tick: 0, type: "down", key: "ArrowLeft" });
    while (run.index === 0 && run.state.tick < 600) {
      if (run.state.boat.trimState === "into wind") slowest = Math.min(slowest, run.state.boat.speed);
      if (offWind(run) < 2 && run.state.held.has("ArrowLeft")) {
        run.input({ tick: run.state.tick, type: "up", key: "ArrowLeft" });
        run.input({ tick: run.state.tick, type: "down", key: "c" });
      }
      run.step();
    }
    expect(run.index).toBe(1);
    expect(slowest).toBeLessThan(1.1);
    expect(run.line).toMatch(/flap/);
    // The real attempt starts afresh with speed in hand.
    expect(run.state.boat.speed).toBeGreaterThan(1.1);
  });

  it("guided lessons hold the boat at a checkpoint until the named control is used", () => {
    for (const lesson of [tackLesson, lightAir]) {
      const run = sailLesson(lesson, { keys: () => [] }, { guided: true }, 300).run;
      expect(run.state.tick).toBe(0);
      expect(run.stepInfo?.key).toBe(lesson === tackLesson ? "ArrowLeft" : "s");
      const free = sailLesson(lesson, { keys: () => [] }, { guided: false }, 300).run;
      expect(free.state.tick).toBe(300);
    }
  });

  it("guided gybe holds at the stern-to-wind checkpoint until the helm bears away", () => {
    const run = sailLesson(gybeLesson, { keys: r => r.index === 0 ? helm(r, toward(r)) : r.index === 1 ? ["ArrowUp"] : [] },
      { guided: true }, 60 * 40).run;
    expect(run.index).toBe(2);
    expect(run.stepInfo?.key).toBe("ArrowRight");
  });

  it("wind lab asks for a prediction first in guided runs, and never in replays", () => {
    const run = new ChallengeRun(windLab, [], undefined, { guided: true });
    expect(run.question?.answer).toBe(1);
    run.step();
    expect(run.state.tick).toBe(0);
    run.predict(null);
    run.step();
    expect(run.state.tick).toBe(1);
    expect(new ChallengeRun(windLab, [{ tick: 0, type: "down", key: "e" }], undefined, { guided: true }).question).toBeUndefined();
  });

  it("gybe lesson: a gybe with the sheet out is a crash gybe and ends the attempt", () => {
    const { run } = sailLesson(gybeLesson, { keys: r => helm(r, wrap(from(r) - side(r) * 140), false) }, { guided: false });
    expect(run.stars).toBe(0);
    expect(run.line).toMatch(/Crash gybe! The sheet was out/);
  });

  it("gybe lesson: staying on the old side as the boom crosses is a crash gybe", () => {
    const { run } = sailLesson(gybeLesson, gyber("cross"), { guided: false });
    expect(run.stars).toBe(0);
    expect(run.line).toMatch(/old side/);
  });

  it("wind lab: turning the wind leaves its strength and the boat's heading alone, and the reverse", () => {
    const hold = (keys: Key[], ticks: number) => {
      let n = 0;
      return sailLesson(windLab, { keys: () => n++ < ticks ? keys : [] }, { guided: false }, ticks).run;
    };
    const turned = hold(["e"], 60);
    expect(turned.state.wind.speed).toBe(9);
    expect(turned.state.boat.heading).toBeCloseTo(wrap(30 + 90), 6);
    expect(difference(turned.state.wind.from, 30)).toBeCloseTo(35, 0);
    // Strength is locked until its step: pressing Z or X there changes nothing.
    const pressed = hold(["x"], 60);
    expect(pressed.state.wind.speed).toBe(9);
    expect(pressed.state.wind.from).toBe(30);
    expect(pressed.course.hint(0)).toMatch(/Q and E/);
  });

  it("wind lab: a stronger wind from the same direction drives the boat faster, and a lighter one slower", () => {
    const { run } = sailLesson(windLab, windTurner(), { guided: false });
    expect(run.stars).toBe(1);
    expect(run.state.wind.speed).toBeLessThanOrEqual(5);
  });

  it("breezy upwind: weight on the high side flattens the boat; on the low side it heels more", () => {
    const heelWith = (key: Key | null) => {
      const run = sailLesson(breezy, { keys: r => [...helm(r, wrap(from(r) + 70)), ...(key ? [key] : [])] },
        { guided: false }, 60 * 2).run;
      return run.state.boat.heel;
    };
    const middle = heelWith(null), high = heelWith("a"), low = heelWith("d");
    expect(middle).toBeGreaterThan(15);
    expect(Math.abs(high)).toBeLessThan(middle - 10);
    expect(low).toBeGreaterThan(middle + 10);
  });

  it("downwind wave: weight forward buries the bow, weight aft keeps it up and surfs", () => {
    const ride = (key: Key | null) => {
      let peakPitch = 0, peakSpeed = 0;
      sailLesson(wave, { keys(r) {
        if (r.state.tick > WAVE.first) {
          peakPitch = Math.max(peakPitch, r.state.boat.trimPitch ?? 0);
          peakSpeed = Math.max(peakSpeed, r.state.boat.speed);
        }
        return [...helm(r, wrap(from(r) + 165)), ...(key ? [key] : [])];
      } }, { guided: false }, WAVE.first + WAVE.lift);
      return { peakPitch, peakSpeed };
    };
    const forward = ride(null), aft = ride("s");
    expect(forward.peakPitch).toBeGreaterThan(aft.peakPitch * 3);
    expect(aft.peakSpeed).toBeGreaterThan(forward.peakSpeed);
  });

  it("light air: the stern dragging slows the boat; forward is faster", () => {
    const { run } = sailLesson(lightAir, balancer(lightAir), { guided: false });
    expect(run.line).toMatch(/up from/);
  });

  it("replays a recorded lesson to the same finish", () => {
    for (const lesson of lessons) {
      const live = sailLesson(lesson, competent.get(lesson)!(), { guided: false });
      const replay = new ChallengeRun(lesson, live.events, undefined, { guided: false, side: 1 });
      while (replay.stars === null && replay.state.tick < live.run.state.tick + 5) replay.step();
      expect(replay.stars).toBe(1);
      expect(replay.state.tick).toBe(live.run.state.tick);
      expect(offWind(replay)).toBeCloseTo(offWind(live.run), 9);
    }
  });
});
