import { describe, expect, it } from "vitest";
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

  it("leaves the sheet to the crew on Easy", () => {
    const r = rig("fun");
    r.helm.grabRope(1, 100, 0, r.race);
    r.helm.moveRope(1, 200, 300);
    r.run(20);
    expect(r.log.filter((e) => e.type === "down" && (e.key === "ArrowUp" || e.key === "ArrowDown"))).toEqual([]);
  });

  it("is a closed loop that stops on reaching the target and only restarts past a margin", () => {
    const loop = new SheetLoop();
    expect(loop.update(0.4, 0.6)).toBe(-1);
    expect(loop.update(0.4, 0.41)).toBe(-1);
    expect(loop.update(0.4, 0.398)).toBe(0);
    expect(loop.update(0.4, 0.41)).toBe(0);
    expect(loop.update(0.4, 0.43)).toBe(-1);
    expect(loop.update(0, 0.01)).toBe(-1);
    expect(loop.update(1, 0.99)).toBe(1);
    expect(loop.update(null, 0.5)).toBe(0);
  });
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
