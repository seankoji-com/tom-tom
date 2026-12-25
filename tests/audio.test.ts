import { describe, expect, it } from "vitest";
import { makeBoat } from "../src/sim/boat";
import { COUNTDOWN_PIPS, gustComing, mixRace, snapshot, type Rowers } from "../src/audio/mix";
import type { Pass } from "../src/sim/wash";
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
  it("fills the sail with a soft crack only after a good flog", () => {
    const { b, frame } = rig();
    b.trimState = "flapping";
    for (let i = 0; i < 40; i++) frame();
    b.trimState = "drawing";
    expect(frame().cues.map(c => c.name)).toContain("sail-fill");
    b.trimState = "flapping";
    for (let i = 0; i < 10; i++) frame();
    b.trimState = "drawing";
    expect(frame().cues.map(c => c.name)).not.toContain("sail-fill");
  });
  it("flogs harder the closer she points to the wind, or the further the sheet is out", () => {
    const { b, frame } = rig();
    const luff = (off: number, trim: "into wind" | "flapping", sheet: number) => {
      Object.assign(b, { heading: b.from + off, trimState: trim, sheet });
      return frame().levels.luff;
    };
    expect(luff(5, "into wind", 0.2)).toBeGreaterThan(luff(40, "into wind", 0.2));
    expect(luff(90, "flapping", 1)).toBeGreaterThan(luff(90, "flapping", 0.6));
  });
  it("hums only with the rudder held hard over at speed", () => {
    const { b, frame } = rig();
    const hum = (steer: number, speed: number) => {
      Object.assign(b, { steer, speed });
      return frame().levels.hum;
    };
    expect(hum(1, 2.4)).toBeGreaterThan(0.15);
    expect(hum(-1, 2.4)).toBeGreaterThan(0.15);
    expect(hum(0.4, 2.4)).toBe(0);
    expect(hum(1, 1)).toBe(0);
  });
  it("lets a gust be heard before it arrives", () => {
    const { race, frame } = rig();
    race.gusts = createRace().gusts;
    expect(race.gusts).toBeTruthy();
    while (gustComing(race) < 0.08 && race.tick < 60 * 600) race.tick += 30;
    expect(gustComing(race)).toBeGreaterThan(0.08);
    expect(frame().levels.gust).toBeGreaterThan(0.1);
    race.gusts = null;
    expect(frame().levels.gust).toBe(0);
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
        if (COUNTDOWN_PIPS.some(s => before > s && race.countdown <= s)) crossings.push(race.tick);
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
    // Ten seconds to go, then each of the last five: 15 s of start sequence at 60 ticks a second.
    expect(pips).toEqual([300, 600, 660, 720, 780, 840]);
    expect(horns).toEqual([900]);
  });
  it.each([1, 2, 3, 5, 7, 9])("puts each countdown pip on its own tick at %i sim steps a frame", steps => {
    // Frames of three steps reach tick 300 from 297, where the seconds left are not a whole number of ticks
    // in floating point; the pip must still land on 300, not 301.
    const race = createRace();
    const positions = race.rivals.map(() => ({ distance: 0, pan: 0 }));
    let prev = snapshot(race);
    const pips: number[] = [];
    while (race.tick < 910) {
      for (let i = 0; i < steps; i++) stepRace(race);
      const mix = mixRace(race, prev, positions);
      prev = mix.next;
      for (const c of mix.cues) if (c.name === "countdown-pip") pips.push(c.tick);
    }
    expect(pips).toEqual([300, 600, 660, 720, 780, 840]);
  });
  it("rewards a rounding, a sharp start and a bow-first wash crossing, each once", () => {
    const { race, frame } = rig();
    const names = () => frame().cues.map(c => c.name).filter(name => name.endsWith("chime"));
    race.log.push({ tick: race.tick + 1, text: "Top mark rounded. On to the reach mark, and keep it to starboard." });
    expect(names()).toEqual(["mark-chime"]);
    race.log.push({ tick: race.tick + 1, text: "Mark rounded. Finish through the start line." });
    expect(names()).toEqual(["mark-chime"]);
    // A start more than a second after the horn is a start, not a star.
    race.startTime = 2.4;
    race.log.push({ tick: race.tick + 1, text: "Started! Keep every orange mark to starboard." });
    expect(names()).toEqual([]);
    race.startTime = 0.4;
    race.log.push({ tick: race.tick + 1, text: "Started! Keep every orange mark to starboard." });
    expect(names()).toEqual(["star-chime"]);
    race.cleanCrossings++;
    expect(names()).toEqual(["star-chime"]);
    expect(names()).toEqual([]);
  });
  it("follows the finish horn with the long fanfare for a win and the short one otherwise", () => {
    function finish(beaten: boolean) {
      const { race, b, frame } = rig();
      b.finished = true;
      b.finishTime = 100;
      if (beaten) Object.assign(race.rivals[0], { finished: true, finishTime: 90 });
      race.log.push({ tick: race.tick + 1, text: "Finished!" });
      return frame().cues.map(c => c.name).filter(name => name.startsWith("f"));
    }
    expect(finish(false)).toEqual(["finish-horn", "fanfare-win"]);
    expect(finish(true)).toEqual(["finish-horn", "fanfare"]);
  });
  it("hears a powerboat's engine from its own side, louder as it nears and silent with no boat passing", () => {
    const { race, frame } = rig();
    const positions = race.rivals.map(() => ({ pan: 0, distance: 40 }));
    const mix = (distance: number, pan = 0.5) => mixRace(race, snapshot(race), positions, 0, 0, { distance, pan });
    expect(frame().levels.motor).toBe(0);
    expect(mix(20).levels.motor).toBe(0);
    race.pass = { kind: "Speedboat", x: 0, z: 0, leg: 0, heading: 0, speed: 9, stern: 3.5, age: 1, seen: false, clean: false };
    const far = mix(60), near = mix(12, -0.5);
    expect(far.levels.motor).toBeGreaterThan(0);
    expect(near.levels.motor).toBeGreaterThan(far.levels.motor * 3);
    expect(far.motorPan).toBeGreaterThan(0);
    expect(near.motorPan).toBeLessThan(0);
    // Without a position to hear it from, the engine stays off.
    expect(frame().levels.motor).toBe(0);
    race.pass.kind = "RiverCat";
    expect(mix(12).motorHz).toBeLessThan(near.motorHz);
    expect(mix(12).levels.motor).toBeLessThan(near.levels.motor);
  });
  describe("warnings to Sabots in the way", () => {
    /** A race with the rivals sent well away, and a way to hear frames with a powerboat or rowers about. */
    function water() {
      const race = createRace();
      race.countdown = 0;
      race.rivals.forEach((rival, i) => { rival.x = race.boat.x + 500 + 10 * i; rival.z = race.boat.z + 500; });
      const positions = race.rivals.map(() => ({ pan: 0, distance: 400 }));
      let prev = snapshot(race);
      const listen = (rowers: Rowers[] = []) => {
        race.tick++;
        const mix = mixRace(race, prev, positions, 0, 0, race.pass ? { distance: 30, pan: -0.6 } : null, rowers);
        prev = mix.next;
        return mix.cues.filter((c) => c.name.endsWith("-horn") && !c.name.startsWith("start") || c.name === "rowers-shout");
      };
      return { race, b: race.boat, listen };
    }
    /** A powerboat heading east with her bow `ahead` metres short of the point (x, z), `across` metres to its side. */
    function bearingDown(kind: Pass["kind"], x: number, z: number, ahead: number, across = 0): Pass {
      const stern = { Speedboat: 3.5, Cruiser: 4.5, RiverCat: 9.5 }[kind];
      return { kind, x: x - stern - ahead, z: z + across, heading: 90, speed: 8, leg: 0, age: 1, stern, seen: false, clean: false };
    }

    it("has each powerboat sound her own horn at a Sabot ahead, then again only after a pause", () => {
      for (const [kind, name, every] of [["Speedboat", "speedboat-horn", 3], ["Cruiser", "cruiser-horn", 4], ["RiverCat", "rivercat-horn", 6]] as const) {
        const { race, b, listen } = water();
        race.pass = bearingDown(kind, b.x, b.z, 10);
        const first = listen();
        expect(first.map((c) => c.name)).toEqual([name]);
        // Heard from the side the powerboat is on.
        expect(first[0].pan).toBeLessThan(0);
        let again = 0;
        for (let i = 1; i <= every * 60 && !again; i++) if (listen().length) again = i;
        expect(again).toBe(every * 60);
      }
    });

    it("lets the next powerboat warn at once, however recently the last one sounded", () => {
      const { race, b, listen } = water();
      race.pass = bearingDown("Cruiser", b.x, b.z, 10);
      expect(listen().map((c) => c.name)).toEqual(["cruiser-horn"]);
      race.pass = bearingDown("RiverCat", b.x, b.z, 10);
      expect(listen().map((c) => c.name)).toEqual(["rivercat-horn"]);
    });

    it("keeps quiet for a Sabot abeam, astern or wrecked, but warns a rival in the way", () => {
      const { race, b, listen } = water();
      race.pass = bearingDown("RiverCat", b.x, b.z, 10, 8);
      expect(listen()).toEqual([]);
      race.pass = bearingDown("RiverCat", b.x, b.z, -25);
      expect(listen()).toEqual([]);
      race.pass = bearingDown("RiverCat", b.x, b.z, 45);
      expect(listen()).toEqual([]);
      race.pass = bearingDown("RiverCat", b.x, b.z, 10);
      b.wreck = { tick: 0, kind: "Speedboat", push: { x: 1, z: 0 }, spin: 0 };
      expect(listen()).toEqual([]);
      const rival = race.rivals[0];
      race.pass = bearingDown("RiverCat", rival.x, rival.z, 6);
      expect(listen().map((c) => c.name)).toEqual(["rivercat-horn"]);
    });

    it("has a rowing crew shout at a Sabot just ahead of their bow, not one astern", () => {
      const { b, listen } = water();
      const crew = (ahead: number): Rowers => ({ x: b.x - 6 - ahead, z: b.z, heading: 90, distance: 12, pan: 0.4 });
      expect(listen([crew(-8)])).toEqual([]);
      const shout = listen([crew(4)]);
      expect(shout.map((c) => c.name)).toEqual(["rowers-shout"]);
      expect(shout[0].pan).toBeGreaterThan(0);
      // Not again straight away, however long the Sabot stays in their way.
      for (let i = 0; i < 4 * 60 - 1; i++) expect(listen([crew(4)])).toEqual([]);
      expect(listen([crew(4)]).map((c) => c.name)).toEqual(["rowers-shout"]);
    });
  });

  it("calls a gull at most once in a nine-second window, the same way on every run", () => {
    function calls(step: number) {
      const race = createRace();
      const positions = race.rivals.map(() => ({ distance: 30, pan: 0 }));
      let prev = snapshot(race);
      const ticks: number[] = [];
      while (race.tick < 60 * 180) {
        race.tick += step;
        const mix = mixRace(race, prev, positions);
        prev = mix.next;
        for (const cue of mix.cues) if (cue.name === "gull") ticks.push(Math.floor(cue.tick / 540));
      }
      return ticks;
    }
    const windows = calls(1);
    expect(windows.length).toBeGreaterThan(3);
    expect(windows.length).toBeLessThan(14);
    expect(new Set(windows).size).toBe(windows.length);
    // A slow screen that steps eight ticks a frame hears the same gulls.
    expect(calls(8)).toEqual(windows);
    // None once the race is over.
    const over = createRace();
    over.mode = "finished";
    over.tick = 539;
    const before = snapshot(over);
    over.tick = 60 * 600;
    expect(mixRace(over, before, over.rivals.map(() => ({ distance: 30, pan: 0 }))).cues.filter(c => c.name === "gull")).toEqual([]);
  });
});
