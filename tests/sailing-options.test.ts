import { expect, test } from "vitest";
import { applyEvent, createRace, stepRace, TICK_RATE, type InputEvent } from "../src/sim/race";
import { markPoint } from "../src/sim/boat";
import { ghostPlayback, loadBest, storeBest } from "../src/ghost/record";

test("Easy leaves sheet and balance to the crew", () => {
  const sail = (...keys: ("a" | "d" | "w" | "s" | "ArrowUp" | "ArrowDown")[]) => {
    const state = createRace({ assistance: "fun", freeWind: 9 });
    for (const key of keys) applyEvent(state, { type: "down", tick: 0, key });
    for (let i = 0; i < 45; i++) stepRace(state);
    return state.boat;
  };
  expect(sail("ArrowUp").sheet).toBe(sail().sheet);
  expect(sail("ArrowDown").sheet).toBe(sail().sheet);
  expect(sail("a").weight).toBe(sail("d").weight);
  expect(sail("s").fore).toBe(sail("w").fore);
});

test("the helm straightens on release at every difficulty", () => {
  for (const assistance of ["fun", "club", "expert"] as const) {
    const race = createRace({ assistance });
    applyEvent(race, { type: "down", tick: 0, key: "ArrowRight" });
    for (let i = 0; i < 20; i++) stepRace(race);
    const angle = race.boat.steer;
    expect(angle).toBeGreaterThan(0);
    applyEvent(race, { type: "up", tick: 20, key: "ArrowRight" });
    stepRace(race);
    expect(race.boat.steer).toBe(0);
  }
});

test("only Hard has patches and gradual shifts, including after a difficulty change", () => {
  const race = createRace({ assistance: "club", freeWind: 9 });
  const from = race.wind.from;
  expect(race.gusts).toBeNull();
  for (let i = 0; i < 120; i++) stepRace(race);
  expect(race.boat.from).toBe(from);
  applyEvent(race, { type: "assist", tick: race.tick, assistance: "expert" });
  expect(race.gusts).toEqual(createRace({ assistance: "expert" }).gusts);
  expect(race.gusts).not.toBeNull();
  stepRace(race);
  expect(race.boat.from).not.toBe(from);
  expect(Math.abs(race.boat.from - from)).toBeLessThanOrEqual(6);
  applyEvent(race, { type: "assist", tick: race.tick, assistance: "fun" });
  stepRace(race);
  expect(race.boat.from).toBe(from);
  expect(race.gusts).toBeNull();
});

test("a partial stick holds its target until a centre event", () => {
  const race = createRace({ assistance: "club" });
  race.boat.steer = .25;
  applyEvent(race, { type: "up", tick: 0, key: "ArrowRight", analogue: true });
  stepRace(race);
  expect(race.boat.steer).toBe(.25);
  applyEvent(race, { type: "down", tick: 1, key: "c" });
  stepRace(race);
  expect(race.boat.steer).toBe(0);
});

test("highlights count a sustained pass once and reset a trim streak on capsize", () => {
  const state = createRace({ assistance: "club" });
  const { boat, rivals, highlights } = state;
  Object.assign(boat, { phase: 1, trimState: "drawing", heel: 0 });
  Object.assign(rivals[0], { phase: 2 });
  const sample = () => { state.tick += 12; highlights!.observe(state); };
  sample();
  boat.leg = 2;
  rivals[0].phase = 1;
  sample();
  expect(highlights!.passes.size).toBe(0);
  for (let i = 0; i < 30; i++) sample();
  expect(highlights!.passes.size).toBe(1);
  boat.recover = 1;
  sample();
  boat.recover = 0;
  for (let i = 0; i < 30; i++) sample();
  expect(highlights!.streak).toBe(false);
  for (let i = 0; i < 21; i++) sample();
  expect(highlights!.streak).toBe(true);
});

test("ghost repeats assisted sailing through mid-race changes", () => {
  const events: InputEvent[] = [
    { type: "down", tick: 0, key: "ArrowRight" }, { type: "up", tick: 184, key: "ArrowRight" },
    { type: "assist", tick: 210, assistance: "fun" }, { type: "assist", tick: 500, assistance: "expert" },
  ];
  const live = createRace({ assistance: "club" });
  const storage = new Map<string, string>();
  const store = { getItem: (k:string) => storage.get(k) ?? null, setItem: (k:string,v:string) => { storage.set(k,v); } };
  storeBest(null, { events, assistance: "club", finishTime: 200, buoyContacts: true }, store);
  const ghost = ghostPlayback(loadBest(store)!);
  while (live.tick < 600) {
    for (const e of events) if (e.tick === live.tick) applyEvent(live, e);
    stepRace(live);
  }
  ghost.seek(600);
  expect(ghost.state.boat).toEqual(live.boat);
  expect(ghost.state.assistance).toBe("expert");
});

test("free sailing has no gun, rivals, score or time limit, and finds each buoy once", () => {
  const state = createRace({ assistance: "fun", freeWind: 9 });
  expect(state.rivals).toHaveLength(0);
  expect(state.countdown).toBe(0);
  for (const mark of [...state.boat.course.marks].reverse()) {
    Object.assign(state.boat, markPoint(mark));
    stepRace(state);
    stepRace(state);
  }
  expect(state.outing?.visited).toEqual([3,2,1,0]);
  while (state.tick < TICK_RATE * 4) stepRace(state);
  expect(state.pass?.kind).toBe("Speedboat");
  state.tick = TICK_RATE * 950;
  stepRace(state);
  expect(state.mode).toBe("sailing");
  expect(state.boat.finishTime).toBeNull();
  expect(state.series).toBeNull();
});

test("the optional slalom needs three forward crossings before the cap", () => {
  const race = createRace({ assistance: "fun", freeWind: 9 });
  const outing = race.outing!;
  Object.assign(race.boat, { x: 72, z: -14 });
  stepRace(race);
  expect(outing.index).toBe(0);
  for (const { heading, x, z } of outing.course.targets) {
    Object.assign(race.boat, { heading, x, z, speed: 2 });
    stepRace(race);
  }
  expect(outing.index).toBe(4);
  expect(race.mode).toBe("sailing");
});

test("under the same trim a fresh breeze drives and heels the boat more", () => {
  const sail = (freeWind: number) => {
    const race = createRace({ assistance: "club", freeWind, gusts: false });
    for (let i = 0; i < 120; i++) stepRace(race);
    return race.boat;
  };
  const light = sail(5), fresh = sail(14);
  expect(fresh.speed).toBeGreaterThan(light.speed);
  expect(Math.abs(fresh.windHeel!)).toBeGreaterThan(Math.abs(light.windHeel!));
});
