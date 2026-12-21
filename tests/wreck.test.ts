// Powerboats on the river: every kind comes past on the long course, and one that runs a Sabot down wrecks her.
import { describe, expect, it } from "vitest";
import { RIVER_COURSE, SPRINT, type Boat, type Course } from "../src/sim/boat";
import { unit } from "../src/sim/math";
import { capsuleContact } from "../src/sim/rules";
import { createRace, racePlace, stepRace, TICK, TICK_RATE, type Physics, type RaceState } from "../src/sim/race";
import { fleetInput } from "../src/sim/pilot";
import { climbing, RESCUE_SECONDS, runDown, splashdown, trafficPlan, WRECK_SECONDS, wreckAge, type Pass } from "../src/sim/wash";
import { MomentLog } from "../src/replay/moments";
import { coachingTip, countdownText } from "../src/hud";
import { ghostPlayback, loadBest, storeBest } from "../src/ghost/record";

/** Sails the player round on the keyboard, as the fleet's pilot would steer her. */
function sailPlayer(state: RaceState) {
  const input = fleetInput(state, 0);
  state.held.clear();
  if (Math.abs(input.turn) > 0.2) state.held.add(input.turn > 0 ? "ArrowRight" : "ArrowLeft");
  if (input.sheet) state.held.add(input.sheet > 0 ? "ArrowDown" : "ArrowUp");
  stepRace(state);
}

/** A powerboat bearing straight down on the player, `ahead` metres off her bow. */
function headOn(state: RaceState, kind: Pass["kind"] = "Speedboat", ahead = 6): Pass {
  const { boat } = state;
  const h = boat.heading * Math.PI / 180;
  return {
    kind, x: boat.x + Math.sin(h) * ahead, z: boat.z + Math.cos(h) * ahead, heading: (boat.heading + 180) % 360,
    speed: 9, leg: boat.leg, age: 3, stern: 3.5, seen: false, clean: false,
  };
}

/** A race past the start, sailing her first leg. */
function underway(course: Course = SPRINT, startMode: "learn" | "club" = "learn", physics?: Physics) {
  const state = createRace({ course, startMode, physics, trafficRoll: 0.5, wrecks: true });
  while (state.countdown > 0 || state.boat.phase === 0) sailPlayer(state);
  return state;
}

describe("powerboat traffic on the full river course", () => {
  it("restores the mark reminder ahead of routine coaching while a ferry is still in view", () => {
    const state = underway(SPRINT, "learn", 2);
    state.announcementTime = 0;
    state.boat.x = state.buoys[2].x - 3;
    state.boat.z = state.buoys[2].z;
    state.boat.markHitTime = state.boat.time;
    state.pass = headOn(state, "RiverCat");
    expect(coachingTip(state, "Sheet in")).toContain("RiverCat ferry!");
    state.pass.seen = true;
    expect(coachingTip(state, "Sheet in")).toContain("Round buoy 1 again");
  });

  it("plans a speedboat, a cruiser and the RiverCat for every race", () => {
    for (let roll = 0; roll < 1; roll += 0.05) {
      const kinds = new Set(trafficPlan(roll).map((pass) => pass.kind));
      expect([...kinds].sort()).toEqual(["Cruiser", "RiverCat", "Speedboat"]);
      for (const pass of trafficPlan(roll)) {
        expect(pass.leg).toBeLessThan(RIVER_COURSE.marks.length + 1);
        expect(pass.at).toBeGreaterThan(0);
        expect(pass.at).toBeLessThan(0.8);
      }
    }
  });

  it("brings every kind of powerboat past a sailor going round", () => {
    const state = createRace({ course: RIVER_COURSE, assistance: "club", physics: 2, trafficRoll: 0.41, wrecks: true });
    const seen = new Set<string>();
    while (!state.boat.finished && state.tick < 900 * TICK_RATE) {
      sailPlayer(state);
      if (state.pass) seen.add(state.pass.kind);
    }
    expect(state.boat.wreck).toBeUndefined();
    expect(state.boat.finishTime).not.toBeNull();
    expect([...seen].sort()).toEqual(["Cruiser", "RiverCat", "Speedboat"]);
  }, 30_000);
});

describe("run down by a powerboat", () => {
  it("knows a hull inside the powerboat's from one clear of it", () => {
    const pass = { kind: "Cruiser", x: 0, z: 0, heading: 90 } as Pass;
    expect(runDown(pass, { x: 3, z: 0.5, heading: 0 })).toBe(true);
    // Alongside: her topsides against the cruiser's, 1.45 m out from its middle, or a little clear of them.
    expect(runDown(pass, { x: 0, z: 1.85, heading: 90 })).toBe(true);
    expect(runDown(pass, { x: 0, z: 2.2, heading: 90 })).toBe(false);
    expect(runDown(pass, { x: 7, z: 0, heading: 0 })).toBe(false);
  });

  it("throws the Sabot, ends her race a few seconds later and scores her last", () => {
    const state = underway();
    state.pass = headOn(state);
    const at = { x: state.boat.x, z: state.boat.z };
    for (let i = 0; i < 30 && !state.boat.wreck; i++) stepRace(state);
    const { boat } = state;
    expect(boat.wreck?.kind).toBe("Speedboat");
    expect(boat.finished).toBe(true);
    expect(boat.finishTime).toBeNull();
    expect(state.log.at(-1)).toMatchObject({ signal: "wreck", gybeBoat: 0 });
    expect(state.announcement).toMatch(/^CRASH! A speedboat ran you down/);
    expect(countdownText(state)).toBe("CRASH!");
    expect(coachingTip(state)).toMatch(/^CRASH!/);
    // Thrown well clear, and no keys steer her now.
    const struck = { x: boat.x, z: boat.z };
    for (let i = 0; i < 2 * TICK_RATE; i++) stepRace(state);
    expect(Math.hypot(boat.x - struck.x, boat.z - struck.z)).toBeGreaterThan(3);
    expect(Math.hypot(at.x - boat.x, at.z - boat.z)).toBeGreaterThan(3);
    expect(state.mode).toBe("sailing");
    while (state.mode === "sailing" && wreckAge(state, boat)! < WRECK_SECONDS + 1) stepRace(state);
    expect(state.mode).toBe("finished");
    expect(wreckAge(state, boat)).toBeCloseTo(WRECK_SECONDS, 1);
    expect(racePlace(state)).toBe(state.rivals.length + 1);
    const log = new MomentLog(state);
    expect(log.stars(state).some((star) => star.earned)).toBe(false);
  });

  it("lets the rest of a club fleet race on, and scores the wrecked sailor DNF", () => {
    const state = underway(undefined, "club");
    state.pass = headOn(state, "RiverCat", 12);
    for (let i = 0; i < 60 && !state.boat.wreck; i++) stepRace(state);
    expect(state.boat.wreck?.kind).toBe("RiverCat");
    for (let i = 0; i < (WRECK_SECONDS + 2) * TICK_RATE; i++) stepRace(state);
    expect(state.mode).toBe("sailing");
    expect(state.rivals.some((rival) => !rival.finished)).toBe(true);
    while (state.mode === "sailing" && state.tick < 1200 * TICK_RATE) stepRace(state);
    expect(state.series!.results.at(-1)![0]).toBeNull();
  });

  it("wrecks a rival without stealing the helm or counting a DNF as first", () => {
    const state = underway(SPRINT, "club", 2);
    const rival = state.rivals[0];
    rival.x = state.boat.x + 18;
    rival.z = state.boat.z;
    state.pass = { ...headOn(state), x: rival.x, z: rival.z };
    state.held.add("ArrowLeft");
    const at = { x: rival.x, z: rival.z };
    for (let i = 0; i < 60; i++) stepRace(state);
    expect(rival.wreck?.kind).toBe("Speedboat");
    expect(rival.finished).toBe(true);
    expect(rival.finishTime).toBeNull();
    expect(Math.hypot(rival.x - at.x, rival.z - at.z)).toBeGreaterThan(2);
    expect(state.log.filter(e => e.signal === "wreck").map(e => e.gybeBoat)).toEqual([1]);
    expect(state.held.has("ArrowLeft")).toBe(true);
    expect(state.boat.finished).toBe(false);
    expect(countdownText(state)).toBe("");
    const place = racePlace(state);
    state.rivals.shift();
    expect(racePlace(state)).toBe(place);
  });

  it("preserves the player-only collision rule for old recordings", () => {
    const state = underway();
    const rival = state.rivals[0];
    state.pass = { ...headOn(state), x: rival.x, z: rival.z };
    for (let i = 0; i < 20; i++) stepRace(state);
    expect(rival.wreck).toBeUndefined();
  });

  it("leaves races and ghosts sailed before wrecks as they were: the powerboat passes through", () => {
    const state = createRace({ course: SPRINT, trafficRoll: 0.5 });
    while (state.countdown > 0 || state.boat.phase === 0) sailPlayer(state);
    state.pass = headOn(state);
    for (let i = 0; i < 60; i++) stepRace(state);
    expect(state.boat.wreck).toBeUndefined();
    expect(state.boat.finished).toBe(false);
    // A ghost keeps whether it was sailed with wrecks.
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const events = [{ tick: 1, type: "down" as const, key: "ArrowUp" as const }];
    storeBest(null, { finishTime: 99, events, wrecks: true }, storage, "ghost");
    expect(loadBest(storage, "ghost")?.wrecks).toBe(true);
    storeBest(null, { finishTime: 98, events }, storage, "old");
    expect(loadBest(storage, "old")?.wrecks).toBeUndefined();
    storeBest(null, { finishTime: 97, events, wrecks: true, physics: 2 }, storage, "new");
    expect(ghostPlayback(loadBest(storage, "new")!).state.boat.carrySpeed).toBe(true);
    expect(ghostPlayback(loadBest(storage, "ghost")!).state.boat.carrySpeed).toBe(false);
    // Ghosts raced with solid wrecks keep that version, so they replay as they were sailed.
    storeBest(null, { finishTime: 96, events, wrecks: true, physics: 3 }, storage, "solid");
    expect(loadBest(storage, "solid")?.physics).toBe(3);
    expect(ghostPlayback(loadBest(storage, "solid")!).state.physics).toBe(3);
  });

  it("plays a club wreck out even when every other boat is already home", () => {
    const state = underway(undefined, "club");
    for (const rival of state.rivals) {
      rival.finished = true;
      rival.finishTime = 60;
    }
    state.pass = headOn(state);
    for (let i = 0; i < 60 && !state.boat.wreck; i++) stepRace(state);
    expect(state.boat.wreck).toBeDefined();
    for (let i = 0; i < (WRECK_SECONDS - 0.2) * TICK_RATE; i++) stepRace(state);
    expect(state.mode).toBe("sailing");
    for (let i = 0; i < 0.5 * TICK_RATE; i++) stepRace(state);
    expect(state.mode).toBe("finished");
  });

  it("holds the free-sail reset until the club RIB has taken everyone away", () => {
    const state = createRace({ assistance: "fun", freeWind: 9, wrecks: true });
    state.pass = headOn(state, "RiverCat", 12);
    for (let i = 0; i < 60 && !state.boat.wreck; i++) stepRace(state);
    expect(state.boat.wreck?.kind).toBe("RiverCat");
    for (let i = 0; i < RESCUE_SECONDS * TICK_RATE - 1; i++) stepRace(state);
    expect(state.boat.finished).toBe(true);
    expect(coachingTip(state)).toContain("safely aboard");
    stepRace(state);
    expect(state.boat.wreck).toBeUndefined();
    expect(state.boat.finished).toBe(false);
  });

  it("gives a free sailor a new boat once the wreck has played out", () => {
    const state = createRace({ assistance: "fun", freeWind: 9, wrecks: true });
    for (let i = 0; i < 10; i++) stepRace(state);
    state.pass = headOn(state, "Cruiser", 5);
    for (let i = 0; i < 30 && !state.boat.wreck; i++) stepRace(state);
    expect(state.boat.wreck).toBeDefined();
    for (let i = 0; i < (WRECK_SECONDS + 0.5) / TICK; i++) stepRace(state);
    expect(state.boat.wreck).toBeUndefined();
    expect(state.boat.finished).toBe(false);
    expect(state.mode).toBe("sailing");
  });
});

/** Turns the first rival into a wreck, long since thrown and lying still, `ahead` metres off `sailor`'s bow. */
function wreckAhead(state: RaceState, sailor: Boat, ahead: number, across = 0) {
  const wreck = state.rivals[0];
  const bow = unit(sailor.heading), starboard = unit(sailor.heading + 90);
  Object.assign(wreck, {
    x: sailor.x + bow.x * ahead + starboard.x * across, z: sailor.z + bow.z * ahead + starboard.z * across,
    heading: sailor.heading + 90, speed: 0, leeway: 0, finished: true, finishTime: null,
    wreck: { tick: state.tick - 20 * TICK_RATE, kind: "Speedboat", push: { x: 1, z: 0 }, spin: 220 },
  });
  return wreck;
}

describe("a wrecked Sabot in the way", () => {
  it("stops a boat that sails into it, which bumps off rather than through", () => {
    const state = underway(SPRINT, "club", 3);
    // Clear the rest of the fleet away so only the wreck is near.
    state.rivals.slice(1).forEach((rival, i) => { rival.x = state.boat.x - 60 - 5 * i; rival.z = state.boat.z - 60; });
    const wreck = wreckAhead(state, state.boat, 5);
    const at = { x: wreck.x, z: wreck.z };
    const start = state.tick;
    const speed = state.boat.speed;
    expect(speed).toBeGreaterThan(0.8);
    let overlap = 0;
    for (let i = 0; i < 6 * TICK_RATE; i++) {
      state.held.clear();
      stepRace(state);
      overlap = Math.max(overlap, capsuleContact(state.boat, wreck)?.depth ?? 0);
    }
    expect(state.boat.impact?.tick).toBeGreaterThan(start);
    expect(state.boat.impact?.buoy).toBeUndefined();
    expect(state.log.some((e) => e.tick > start && e.text.includes("Steer around the wreck"))).toBe(true);
    // Never more than a step's travel inside her, and the wreck stays where she was thrown.
    expect(overlap).toBeLessThan(0.01);
    expect(Math.hypot(wreck.x - at.x, wreck.z - at.z)).toBeLessThan(0.01);
    // Out of the race, she still scores no penalty turns for anyone.
    expect(state.sailors[0].penalty).toBeNull();
  });

  it("is still sailed through by boats that have finished", () => {
    const state = underway(SPRINT, "club", 3);
    const wreck = wreckAhead(state, state.boat, 0.3);
    state.boat.finished = true;
    const at = { x: state.boat.x, z: state.boat.z };
    stepRace(state);
    expect(capsuleContact(state.boat, wreck)).not.toBeNull();
    expect(Math.hypot(state.boat.x - at.x, state.boat.z - at.z)).toBeLessThan(0.2);
  });

  it("is steered round by the rivals", () => {
    const state = underway(SPRINT, "club", 3);
    const rival = state.rivals[1];
    state.rivals.slice(2).forEach((other, i) => { other.x = rival.x - 60 - 5 * i; other.z = rival.z - 60; });
    state.boat.x = rival.x + 60;
    const bow = unit(rival.heading);
    const wreck = wreckAhead(state, rival, 4.5, 0.2);
    const start = state.tick;
    let closest = Infinity;
    for (let i = 0; i < 6 * TICK_RATE; i++) {
      stepRace(state);
      closest = Math.min(closest, Math.hypot(rival.x - wreck.x, rival.z - wreck.z));
    }
    expect(rival.impact === undefined || rival.impact.tick <= start).toBe(true);
    expect(closest).toBeGreaterThan(1.2);
    // Round it and on her way, not stopped short or turned away: past it, with the wreck astern, and sailing.
    expect((rival.x - wreck.x) * bow.x + (rival.z - wreck.z) * bow.z).toBeGreaterThan(1);
    const now = unit(rival.heading);
    expect((wreck.x - rival.x) * now.x + (wreck.z - rival.z) * now.z).toBeLessThan(0);
    expect(rival.speed).toBeGreaterThan(1);
  });

  it("is left astern once passed, not turned back to", () => {
    // The same race twice, alone on the water but for one rival: once with a wreck just astern of her, once without.
    const sail = (wreck: boolean) => {
      const state = underway(SPRINT, "club", 3);
      const rival = state.rivals[1];
      state.rivals.slice(2).forEach((other, i) => { other.x = rival.x - 60 - 5 * i; other.z = rival.z - 60; });
      state.boat.x = rival.x + 60;
      if (wreck) wreckAhead(state, rival, -2.5);
      else Object.assign(state.rivals[0], { x: rival.x + 80, z: rival.z + 80 });
      const headings = [];
      for (let i = 0; i < 2 * TICK_RATE; i++) {
        stepRace(state);
        headings.push(rival.heading);
      }
      return headings;
    };
    const passed = sail(true), clear = sail(false);
    const worst = Math.max(...passed.map((heading, i) => Math.abs(heading - clear[i])));
    expect(worst).toBeLessThan(0.5);
  });

  it("is sailed through, as before, in races recorded at physics version 2", () => {
    const state = underway(SPRINT, "club", 2);
    state.rivals.slice(1).forEach((rival, i) => { rival.x = state.boat.x - 60 - 5 * i; rival.z = state.boat.z - 60; });
    const wreck = wreckAhead(state, state.boat, 5);
    const start = state.tick;
    let overlap = 0;
    for (let i = 0; i < 6 * TICK_RATE; i++) {
      state.held.clear();
      stepRace(state);
      overlap = Math.max(overlap, capsuleContact(state.boat, wreck)?.depth ?? 0);
    }
    expect(overlap).toBeGreaterThan(0.5);
    expect(state.boat.impact === undefined || state.boat.impact.tick <= start).toBe(true);
  });
});

describe("the crew of a wreck", () => {
  it("swims back to the upturned hull and sits on it while the wreck plays out", () => {
    for (const crew of [false, true]) {
      const landed = splashdown(crew);
      // Treading water where she came up, then swimming hard, then treading again beside the hull.
      expect(climbing(landed, crew)).toEqual({ swim: 0, climb: 0, stroke: 0 });
      const halfway = climbing(landed + 1.05, crew);
      expect(halfway.swim).toBeGreaterThan(0.3);
      expect(halfway.stroke).toBe(1);
      expect(halfway.climb).toBe(0);
      expect(climbing(landed + 1.8, crew).stroke).toBeCloseTo(0);
      expect(climbing(landed + 3, crew)).toMatchObject({ swim: 1, climb: 1 });
    }
    // The helm is up before a speedboat's wreck ends the race; the crew follows just after.
    expect(climbing(WRECK_SECONDS, false).climb).toBe(1);
    expect(climbing(WRECK_SECONDS, true).climb).toBeGreaterThan(0.5);
    // Still there long after, until rescued.
    expect(climbing(600, true)).toMatchObject({ swim: 1, climb: 1 });
  });
});
