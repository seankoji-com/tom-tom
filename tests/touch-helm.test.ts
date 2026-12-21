import { describe, expect, it } from "vitest";
import { firstSail } from "../src/challenges/first";
import { ChallengeRun } from "../src/challenges/runner";
import { Keys } from "../src/gamepad";
import type { InputSink } from "../src/input";
import { flickRun, ropeTarget, SheetLoop, tillerTarget, TouchHelm } from "../src/touch-helm";
import { difference } from "../src/sim/math";
import { applyEvent, createRace, runScript, stepRace, type Assistance, type InputEvent, type RaceState } from "../src/sim/race";

/** The touch helm on a live race, with the page's analogue sink: one display frame reads the fingers, then the sim runs. */
function rig(assistance?: Assistance) {
  const race = createRace({ assistance });
  const log: InputEvent[] = [];
  const queue: InputEvent[] = [];
  const sink: InputSink = {
    tick: () => race.tick,
    push: (e) => { const event = e.type === "up" ? { ...e, analogue: true } : e; log.push(event); queue.push(event); },
    restart: () => {},
  };
  const helm = new TouchHelm();
  helm.span = 100;
  helm.travel = 200;
  const keys = new Keys(sink);
  return {
    race, log, helm, keys,
    frame(ticks = 1) {
      keys.set(helm.frame(race, race.tick, ticks, race.assistance === "fun"));
      for (let i = 0; i < ticks; i++) {
        while (queue.length && queue[0].tick <= race.tick) applyEvent(race, queue.shift()!);
        stepRace(race);
      }
    },
    run(frames: number) { for (let i = 0; i < frames; i++) this.frame(); },
  };
}

describe("touch tiller", () => {
  it("is a real tiller: pushed left it steers to starboard, pushed right to port", () => {
    expect(tillerTarget(0, -50, 100)).toBeCloseTo(0.5);
    expect(tillerTarget(0, 80, 100)).toBeCloseTo(-0.8);
    expect(tillerTarget(0, -500, 100)).toBe(1);
    expect(tillerTarget(0.4, 20, 100)).toBeCloseTo(0.2);
  });

  it("holds the rudder where the thumb puts it, turning the boat away from the tiller", () => {
    const r = rig("expert");
    const heading = r.race.boat.heading;
    r.helm.grabTiller(1, 300, r.race);
    r.helm.moveTiller(1, 250); // half way to the left
    r.run(60);
    expect(r.race.boat.steer).toBeGreaterThan(0.45);
    expect(r.race.boat.steer).toBeLessThan(0.56);
    // Held still: the rudder stays put without the keys chattering.
    const presses = r.log.length;
    r.run(60);
    expect(r.log.length).toBe(presses);
    expect(r.race.boat.steer).toBeGreaterThan(0.45);
    expect(difference(r.race.boat.heading, heading)).toBeGreaterThan(5);
  });

  it("springs back to the middle when let go, landing exactly on centre", () => {
    const r = rig("club");
    r.helm.grabTiller(1, 300, r.race);
    r.helm.moveTiller(1, 400); // full to the right: port rudder
    r.run(50);
    expect(r.race.boat.steer).toBe(-1);
    r.helm.releaseTiller(1);
    r.frame();
    // It swings back at the rudder's own rate rather than snapping.
    expect(r.race.boat.steer).toBeLessThan(-0.9);
    r.run(40);
    expect(r.race.boat.steer).toBe(0);
    expect(r.log.some((e) => e.type === "down" && e.key === "c")).toBe(true);
    expect(r.keys.held.size).toBe(0);
  });

  it("centres a small leftover angle the steering loop would leave alone", () => {
    const r = rig("expert");
    r.race.boat.steer = 0.05;
    r.helm.grabTiller(1, 300, r.race);
    r.helm.releaseTiller(1);
    r.run(6);
    expect(r.race.boat.steer).toBe(0);
    expect(r.keys.held.size).toBe(0);
  });

  it("lands on centre when frames run several ticks at a time", () => {
    for (const ticks of [2, 3, 4]) {
      const r = rig("expert");
      r.helm.grabTiller(1, 300, r.race);
      r.helm.moveTiller(1, 0);
      r.run(40);
      r.helm.releaseTiller(1);
      for (let i = 0; i < 20; i++) r.frame(ticks);
      expect(r.race.boat.steer).toBe(0);
      expect(r.keys.held.size).toBe(0);
    }
  });

  it("after a pause or a switch to another app, a tiller left at full lock still springs back", () => {
    const r = rig("club");
    r.helm.grabTiller(1, 300, r.race);
    r.helm.moveTiller(1, 0);
    r.run(40);
    expect(r.race.boat.steer).toBe(1);
    // What the page does on blur or pause: let go of every key and drop the fingers.
    r.keys.releaseAll();
    r.helm.drop();
    expect(r.helm.holdingTiller).toBe(false);
    r.helm.releaseTiller(1); // the lost finger's late pointerup changes nothing
    r.run(40);
    expect(r.race.boat.steer).toBe(0);
    expect(r.keys.held.size).toBe(0);
  });

  it("in a coached lesson, letting go centres at once, so the swing back never counts as a checkpoint turn", () => {
    const r = rig("expert");
    r.helm.grabTiller(1, 300, r.race);
    r.helm.moveTiller(1, 240);
    r.run(30);
    expect(r.race.boat.steer).toBeGreaterThan(0.5);
    r.helm.releaseTiller(1);
    const before = r.log.length;
    // Even while a checkpoint holds the clock (no ticks pass), only a centre press goes out.
    for (let i = 0; i < 3; i++) r.keys.set(r.helm.frame(r.race, r.race.tick, 0, false, false, true));
    const pressed = r.log.slice(before).filter((e) => e.type === "down").map((e) => e.key);
    expect(pressed).toEqual(["c"]);
  });

  it("takes a fresh grab from where the rudder is, so it never jumps", () => {
    const r = rig("expert");
    r.helm.grabTiller(1, 300, r.race);
    r.helm.moveTiller(1, 270);
    r.run(30);
    const steer = r.race.boat.steer;
    r.helm.releaseTiller(1);
    r.helm.grabTiller(2, 100, r.race);
    r.helm.moveTiller(2, 100);
    expect(r.helm.tillerGoal).toBeCloseTo(steer, 5);
  });
});

describe("touch mainsheet", () => {
  it("pulling the rope down sheets in; pushing it up eases", () => {
    expect(ropeTarget(0.6, 100, 200)).toBeCloseTo(0.1);
    expect(ropeTarget(0.2, -60, 200)).toBeCloseTo(0.5);
    expect(ropeTarget(0.2, 900, 200)).toBe(0);
  });

  it("hauls the sheet to where the rope was pulled, then leaves it cleated", () => {
    const r = rig("expert");
    r.race.boat.sheet = 0.7;
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 160, 300); // 60 px of 200: 0.3 of the sheet
    r.run(120);
    expect(r.race.boat.sheet).toBeCloseTo(0.4, 1);
    expect(r.keys.held.has("ArrowUp")).toBe(false);
    r.helm.releaseRope(1, 2400);
    r.run(30);
    expect(r.helm.ropeGoal).toBeNull();
    const sheet = r.race.boat.sheet;
    r.run(60);
    expect(r.race.boat.sheet).toBe(sheet);
  });

  it("hand over hand: each pull adds to the last", () => {
    const r = rig("expert");
    r.race.boat.sheet = 0.9;
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 180, 300);
    r.helm.releaseRope(1, 2000);
    r.helm.grabRope(2, 100, 2100, r.race);
    r.helm.moveRope(2, 180, 2400);
    expect(r.helm.ropeGoal).toBeCloseTo(0.1, 5);
    r.run(400);
    expect(r.race.boat.sheet).toBeLessThan(0.13);
  });

  it("a flick up lets the sheet run; a slow lift just cleats it", () => {
    expect(flickRun(-0.2, 200)).toBe(0);
    expect(flickRun(-2, 200)).toBeGreaterThan(0.5);
    const r = rig("expert");
    r.race.boat.sheet = 0.2;
    r.helm.grabRope(1, 300, 0, r.race);
    r.helm.moveRope(1, 280, 40);
    r.helm.moveRope(1, 230, 70);
    r.helm.releaseRope(1, 80);
    expect(r.helm.ropeGoal).toBeGreaterThan(0.6);
    r.run(200);
    expect(r.race.boat.sheet).toBeGreaterThan(0.6);
  });

  it("a quick reversal before the next frame still reaches the new goal", () => {
    const r = rig("expert");
    r.race.boat.sheet = 0.5;
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 160, 200); // haul towards 0.2
    r.run(5);
    expect(r.keys.held.has("ArrowUp")).toBe(true);
    r.helm.moveRope(1, 40, 900); // then ease towards 0.8, slowly, and let go before the next frame
    r.helm.releaseRope(1, 1500);
    r.run(200);
    expect(r.race.boat.sheet).toBeGreaterThan(0.77);
    expect(r.race.boat.sheet).toBeLessThan(0.83);
    expect(r.helm.ropeGoal).toBeNull();
  });

  it("at a slow frame rate a released rope cleats instead of see-sawing across its goal", () => {
    const r = rig("expert");
    r.race.boat.sheet = 0;
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 95, 500); // ease to 0.025: less than one six-tick frame of easing
    r.helm.releaseRope(1, 1500);
    for (let i = 0; i < 30; i++) r.frame(6);
    expect(r.helm.ropeGoal).toBeNull();
    expect(r.keys.held.size).toBe(0);
    expect(r.log.filter((e) => e.type === "down").length).toBe(1);
  });

  it("at a slow frame rate a rope held still does not see-saw either", () => {
    const r = rig("expert");
    r.race.boat.sheet = 0;
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 95, 500);
    for (let i = 0; i < 30; i++) r.frame(6);
    expect(r.keys.held.size).toBe(0);
    expect(r.log.filter((e) => e.type === "down").length).toBe(1);
    // Let go and grab again: the rope cleated where the sheet stopped, so the next grab starts from there.
    r.helm.releaseRope(1, 2000);
    r.frame(6);
    expect(r.helm.ropeGoal).toBeNull();
    r.helm.grabRope(1, 100, 2100, r.race);
    r.helm.moveRope(1, 95, 2600); // the same small ease, again
    for (let i = 0; i < 30; i++) r.frame(6);
    expect(r.race.boat.sheet).toBeGreaterThan(0.05);
    // A deliberate pull still hauls.
    r.helm.moveRope(1, 140, 900);
    for (let i = 0; i < 30; i++) r.frame(6);
    expect(r.race.boat.sheet).toBe(0);
  });

  it("leaves the sheet to the crew on Easy", () => {
    const r = rig("fun");
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 200, 300);
    r.run(20);
    expect(r.log.filter((e) => e.type === "down" && (e.key === "ArrowUp" || e.key === "ArrowDown"))).toEqual([]);
  });

  it("is a closed loop that stops on reaching the target and only restarts when the target moves", () => {
    const loop = new SheetLoop();
    expect(loop.update(0.4, 0.6)).toBe(-1);
    expect(loop.update(0.4, 0.41)).toBe(-1);
    expect(loop.update(0.4, 0.398)).toBe(0);
    expect(loop.update(0.4, 0.41)).toBe(0);
    // Once stopped at a target it stays stopped until the thumb moves the target.
    expect(loop.update(0.4, 0.43)).toBe(0);
    expect(loop.update(0.41, 0.43)).toBe(-1);
    expect(loop.update(0, 0.01)).toBe(-1);
    expect(loop.update(1, 0.99)).toBe(1);
    expect(loop.update(null, 0.5)).toBe(0);
  });
});

describe("First Sail by touch", () => {
  /** The lesson's coach, fed by the touch helm as the page does: a display frame, then one sim step per tick. */
  function lesson() {
    const run = new ChallengeRun(firstSail);
    const sink: InputSink = {
      tick: () => run.state.tick,
      push: (e) => run.input(e.type === "up" ? { ...e, analogue: true } : e),
      restart: () => {},
    };
    const helm = new TouchHelm();
    const keys = new Keys(sink);
    let last = run.state.tick;
    const frame = () => {
      const tick = run.state.tick;
      keys.set(helm.frame(run.state, tick, Math.max(0, tick - last), false, true));
      last = tick;
      run.step();
    };
    const until = (done: () => boolean, frames = 3000) => {
      for (let i = 0; i < frames && !done(); i++) frame();
      return done();
    };
    return { run, helm, until };
  }

  for (const push of [30, 200]) {
    it(`is completed with the tiller pushed ${push < 100 ? "part" : "all"} of the way and the rope`, () => {
      const { run, helm, until } = lesson();
      helm.grabTiller(1, 300, run.state);
      helm.moveTiller(1, 300 - push); // tiller left: turn to starboard
      expect(until(() => run.index === 1)).toBe(true);
      helm.releaseTiller(1);
      expect(until(() => run.index === 2, 60)).toBe(true);
      expect(run.state.boat.steer).toBe(0);
      helm.grabRope(2, 100, 0, run.state);
      helm.moveRope(2, -60, 2000); // push the rope up to ease
      helm.releaseRope(2, 3000);
      expect(until(() => run.stars !== null)).toBe(true);
      expect(run.stars).toBe(1);
    });
  }
});

it("touch helm races replay exactly from their recorded key events", () => {
  const sail = (r: ReturnType<typeof rig>) => {
    r.helm.grabTiller(1, 300, r.race);
    r.helm.grabRope(2, 100, 0, r.race);
    for (let f = 0; f < 600; f++) {
      r.helm.moveTiller(1, 300 + Math.sin(f / 50) * 70);
      if (f < 200) r.helm.moveRope(2, 100 + f * 0.4, f * 16);
      if (f === 200) r.helm.releaseRope(2, f * 16 + 200);
      if (f === 450) r.helm.releaseTiller(1);
      r.frame();
    }
  };
  const a = rig("expert"), b = rig("expert");
  sail(a); sail(b);
  expect(a.log).toEqual(b.log);
  expect(a.log.length).toBeGreaterThan(20);
  const replay: RaceState = runScript(a.log, a.race.tick, { assistance: "expert" });
  expect(replay.boat.steer).toBeCloseTo(a.race.boat.steer, 10);
  expect(replay.boat.sheet).toBeCloseTo(a.race.boat.sheet, 10);
  expect(replay.boat.heading).toBeCloseTo(a.race.boat.heading, 10);
  expect(replay.boat.x).toBeCloseTo(a.race.boat.x, 10);
});
