import { expect, it } from "vitest";
import { roundings, SPRINT } from "../src/sim/boat";
import { createRace, stepRace, TICK } from "../src/sim/race";
import { fleetInput } from "../src/sim/pilot";
import { SLOPE, stepTraffic, washAt, type Pass } from "../src/sim/wash";
import { MomentLog } from "../src/replay/moments";
import { coachingTip } from "../src/hud";

it("teaches a small left turn to earn the first star instead of giving it for drifting straight", () => {
  for (const steer of [false, true]) {
    const state = createRace({ course: SPRINT });
    const tips = new Set<string>();
    while (state.tick < 50 / TICK && !state.pass?.seen) {
      const age = state.pass?.age ?? 0;
      state.held.clear();
      if (state.countdown <= 14 && state.countdown > 13.35) state.held.add("ArrowRight");
      if (state.boat.heading >= 85 && state.boat.heading < 180 && !age) state.held.add("c");
      if (steer && age > 5 && age < 5.18) state.held.add("ArrowLeft");
      if (steer && age > 5.85) state.held.add("c");
      stepRace(state);
      if (state.pass) tips.add(coachingTip(state));
    }
    expect([...tips].some(t => t.includes("little left"))).toBe(true);
    expect(state.pass?.seen).toBe(true);
    expect(state.cleanCrossings).toBe(steer ? 1 : 0);
    expect(coachingTip(state)).toContain(steer ? "Nice crossing" : "Next time");
  }
});

it("sails the sprint on keyboard inputs, crosses two wakes and finishes without repeating a mark", () => {
  const state = createRace({ course: SPRINT });
  const moments = new MomentLog(state);
  expect(roundings(SPRINT)).toBe(3);
  while (!state.boat.finished && state.tick < 180 / TICK) {
    const input = fleetInput(state, 0);
    state.held.clear();
    if (Math.abs(input.turn) > 0.2) state.held.add(input.turn > 0 ? "ArrowRight" : "ArrowLeft");
    if (input.sheet) state.held.add(input.sheet > 0 ? "ArrowDown" : "ArrowUp");
    if (input.lean) state.held.add(input.lean > 0 ? "d" : "a");
    stepRace(state);
    moments.observe(state);
  }
  expect(state.mode).toBe("finished");
  expect(state.rivals.every(b => b.phase === 2)).toBe(true);
  expect(state.cleanCrossings).toBe(2);
  expect(moments.list().map(m => m.label).filter(label => /mark|wash/.test(label))).toEqual([
    "Speedboat wash", "Top mark", "Reach mark", "Cruiser wash", "Bottom mark",
  ]);
});

it("only the trailing V rocks a boat, and turning its bow into a crest keeps more speed", () => {
  function cross(heading: number) {
    const race = createRace();
    race.countdown = 0;
    const pass: Pass = { x: 0, z: 3.5, heading: 0, stern: 3.5, age: 0, speed: 9,
      seen: false, clean: false, kind: "Speedboat", leg: 0 };
    race.pass = pass;
    Object.assign(race.boat, { x: SLOPE * 20 + 0.5, z: -20, heading, speed: 2 });
    expect(washAt(pass, { ...race.boat, z: 20 })).toBeNull();
    expect(washAt(pass, { ...race.boat, x: 30 })).toBeNull();
    expect(washAt(pass, { ...race.boat, z: -90 })).toBeNull();
    for (let i = 0; i < 6; i++) stepTraffic(race, TICK);
    return race.boat;
  }
  const bow = cross(250), beam = cross(160);
  expect(bow.speed).toBeGreaterThan(beam.speed);
  expect(Math.abs(beam.heel)).toBeGreaterThan(Math.abs(bow.heel) + 2);
  expect(Math.abs(bow.trimPitch!)).toBeGreaterThan(2);
});

it("keeps feedback readable for a late crossing after the speedboat disappears", () => {
  const race = createRace({ course: SPRINT });
  race.countdown = 0;
  race.boat.phase = 1;
  race.lastPass = 0;
  race.pass = { x: 20, z: 3.5, heading: 0, stern: 3.5, age: 13.43, speed: 9,
    seen: false, clean: false, kind: "Speedboat", leg: 0 };
  Object.assign(race.boat, { x: 20 + SLOPE * 20, z: -20, heading: 160, speed: 2, time: 20 });
  stepTraffic(race, TICK);
  expect(race.pass).toBeNull();
  race.boat.time += 3;
  expect(coachingTip(race)).toContain("Next time");
  race.boat.time += 1;
  expect(coachingTip(race)).not.toContain("Next time");
});

it("gives a late starter the same chance to meet the speedboat", () => {
  const state = createRace({ course: SPRINT });
  state.tick = 10000;
  state.countdown = 0;
  stepTraffic(state, TICK);
  expect(state.pass).toBeNull();
  state.boat.phase = 1;
  stepTraffic(state, TICK);
  expect(state.pass?.age).toBe(TICK);
  for (let i = 0; i < 20 / TICK; i++) stepTraffic(state, TICK);
  expect(state.pass).toBeNull();
  expect(state.boat.trimPitch).toBe(0);
});

it("varies new crossings once per leg and leaves more water ahead than legacy recordings", () => {
  function opening(trafficRoll?: number) {
    const state = createRace({ course: SPRINT, trafficRoll });
    state.countdown = 0;
    state.boat.phase = 1;
    stepTraffic(state, TICK);
    stepTraffic(state, TICK);
    return state;
  }
  const quiet = opening(.9);
  expect(quiet.pass).toBeNull();
  expect(quiet.lastPass).toBe(0);
  const old = opening().pass!, fresh = opening(.5).pass!;
  expect(fresh).toEqual(opening(.5).pass);
  expect(opening(-.5).pass).toEqual(fresh);
  expect(opening(1.5).pass).toEqual(fresh);
  expect(opening(-.125).pass).toBeNull();
  expect(Math.hypot(fresh.x - old.x, fresh.z - old.z)).toBeCloseTo(6);
});
