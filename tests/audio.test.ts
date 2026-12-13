import { describe, expect, it } from "vitest";
import { makeBoat } from "../src/sim/boat";
import { mixRace, snapshot } from "../src/audio/mix";
import { createRace, stepRace } from "../src/sim/race";

function rig() {
  const race = createRace();
  race.countdown = 0;
  Object.assign(race.boat, makeBoat(null, race.boat.course));
  const positions = [{ pan: -1, distance: 3 }, { pan: 1, distance: 24 }, { pan: 0, distance: 6 }];
  let prev = snapshot(race);
  function frame() {
    race.tick++;
    const mix = mixRace(race, prev, positions);
    prev = mix.next;
    return mix;
  }
  return { race, b: race.boat, frame };
}

describe("sailing sound", () => {
  it("adds boat velocity to the true wind-from vector in metres per second", () => {
    const { b, frame } = rig();
    b.speed = 2;
    b.heading = b.from;
    const up = frame();
    b.heading += 90;
    const across = frame();
    b.heading += 90;
    const down = frame();
    expect(up.levels.wind).toBeCloseTo(0.045 + 0.38 * ((9 * 1852 / 3600 + 2) / 7.5) ** 2);
    expect(up.levels.wind).toBeGreaterThan(across.levels.wind);
    expect(across.levels.wind).toBeGreaterThan(down.levels.wind);
    expect(up.windHz).toBeGreaterThan(down.windHz);
  });
  it("increases bow wash, wake and slap rate with speed; keeps a quiet bed when stopped", () => {
    function water(speed: number) {
      const { b, frame } = rig();
      b.speed = speed;
      let slaps = 0;
      for (let i = 0; i < 600; i++) slaps += frame().cues.filter(c => c.name === "hull-slap").length;
      return { levels: frame().levels, slaps };
    }
    const slow = water(0), fast = water(2.6);
    expect(slow.slaps).toBeGreaterThan(0);
    expect(slow.levels.lap).toBeGreaterThan(0);
    expect(fast.slaps).toBeGreaterThan(slow.slaps * 2);
    expect(fast.levels.wash).toBeGreaterThan(slow.levels.wash);
    expect(fast.levels.wake).toBeGreaterThan(slow.levels.wake);
  });
  it("separates luff, trim rustle and a single boom crossing through zero", () => {
    const { b, frame } = rig();
    expect(frame().levels.luff).toBe(0);
    b.trimState = "flapping";
    const loose = frame();
    expect(loose.levels.luff).toBeGreaterThan(0);
    expect(loose.cues.map(c => c.name)).toContain("cloth-rustle");
    b.trimState = "into wind";
    expect(frame().levels.luff).toBeGreaterThan(loose.levels.luff);
    b.boom = 0;
    expect(frame().cues).toEqual([]);
    b.boom = -0.2;
    expect(frame().cues.map(c => c.name)).toEqual(["boom-crack"]);
    expect(frame().cues).toEqual([]);
  });
  it("plays one louder crack at the crash tick even when a frame spans both gybes", () => {
    const { race, b, frame } = rig();
    race.tick = 50;
    race.log.push(
      { tick: 47, text: "Gybe!", signal: "gybe", gybeBoat: 0 },
      { tick: 48, text: "Gybe!", signal: "gybe", gybeBoat: 1 },
      { tick: 50, text: "Crash gybe!", signal: "crash-gybe", gybeBoat: 0 },
    );
    b.boom *= -1;
    const cracks = frame().cues.filter(cue => cue.name === "boom-crack");
    expect(cracks.map(cue => cue.tick)).toEqual([47, 50]);
    expect(cracks[1].strength).toBeGreaterThan(cracks[0].strength);
    expect(frame().cues).toEqual([]);
  });
  it("uses sheet travel for ratchet clicks, easing for rope run, and load for creak", () => {
    const { b, race, frame } = rig();
    b.sheet -= 0.02;
    expect(frame().cues).toEqual([]);
    b.sheet -= 0.02;
    expect(frame().cues.map(c => c.name)).toEqual(["block-click"]);
    race.held.add("ArrowUp");
    expect(frame().cues).toEqual([]);
    b.sheet += 0.01;
    b.sheetLoad = 0.55;
    const easing = frame();
    expect(easing.levels.rope).toBeGreaterThan(0);
    expect(easing.levels.creak).toBe(0);
    b.sheetLoad = 0.68;
    expect(frame().levels.creak).toBeGreaterThan(0);
  });
  it("plays distinct fittings, capsize, recovery and rival arrival cues on their edges", () => {
    const { race, b, frame } = rig();
    b.steer = 0.26;
    frame();
    b.steer = 0.42;
    b.boardRaised = true;
    race.rivals[1].finished = true;
    expect(frame().cues.map(c => c.name).sort()).toEqual(["board-clunk", "rival-pip", "tiller-creak"]);
    b.recover = 1.85;
    expect(frame().cues.map(c => c.name)).toEqual(["capsize-splash"]);
    expect(frame().levels.wake).toBeGreaterThan(0.5);
    b.recover = 0;
    b.boardRaised = false;
    expect(frame().cues.map(c => c.name)).toEqual(["afloat-splash", "board-clunk"]);
    expect(frame().cues).toEqual([]);
  });
  it("pans rivals and attenuates both their wash and their sails with distance", () => {
    const { race, b, frame } = rig();
    for (const boat of [b, ...race.rivals]) boat.trimState = "flapping";
    const { rivals: [near, far], levels } = frame();
    expect(near.pan).toBe(-1);
    expect(far.pan).toBe(1);
    for (const key of ["wash", "luff"] as const) {
      expect(near[key]).toBeGreaterThan(far[key]);
      expect(near[key]).toBeLessThan(levels[key]);
    }
  });
  it("retains countdown and Go ticks when frames span several sim steps", () => {
    const race = createRace();
    const positions = race.rivals.map(() => ({ distance: 0, pan: 0 }));
    let prev = snapshot(race);
    const pips: number[] = [], horns: number[] = [], crossings: number[] = [];
    for (let f = 0; f < 230; f++) {
      for (let i = 0; i < 8; i++) {
        const before = race.countdown;
        stepRace(race);
        if ([2, 1].some(s => before > s && race.countdown <= s)) crossings.push(race.tick);
      }
      const mix = mixRace(race, prev, positions);
      if (f === 0) {
        expect(mix.levels.luff).toBeGreaterThan(0);
        expect(mix.rivals[0].wash).toBeGreaterThan(0);
      }
      prev = mix.next;
      for (const c of mix.cues) {
        if (c.name === "countdown-pip") pips.push(c.tick);
        if (c.name === "start-horn") horns.push(c.tick);
      }
    }
    expect(pips).toEqual(crossings);
    expect(horns).toEqual([1800]);
  });
});
