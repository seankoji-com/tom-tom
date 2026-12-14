import { expect, it } from "vitest";
import { Playback } from "../src/replay/playback";
import { MomentLog } from "../src/replay/moments";
import { ghostPlayback, loadBest, storeBest } from "../src/ghost/record";
import { createRace, runScript, stepRace, type InputEvent } from "../src/sim/race";
// A learn race round the laps; tests/fixtures/reference-script.json is the prototype's one-mark race, for parity.
import script from "./fixtures/learn-script.json";
import clubScript from "./fixtures/club-script.json";

it("measures speed and sail fill between the gun and the player's finish", () => {
  const state = createRace();
  const log = new MomentLog(state);
  state.boat.speed = 10;
  log.observe(state);
  expect(log.summary()).toBe("");
  state.countdown = 0;
  state.boat.speed = 2;
  state.boat.trimState = "drawing";
  log.observe(state);
  state.boat.trimState = "flapping";
  log.observe(state);
  state.boat.finished = true;
  state.boat.speed = 8;
  log.observe(state);
  expect(log.summary()).toContain("Top speed 3.9 kn · Sail full 50%");
});

const events = script as InputEvent[];
it("seeks both ways and reproduces the live finish and every announced event", () => {
  const live = runScript(events);
  const replay = new Playback(events);
  const log = new MomentLog(replay.state);
  while (replay.state.tick < live.tick) { replay.step(); log.observe(replay.state); }
  const moments = log.list();
  expect(moments.map(m => m.label)).toEqual(expect.arrayContaining(["Start", "Top mark", "Bottom mark", "Biggest speed loss"]));
  // Every rounding of the two laps: round the four marks, then the top mark again before the finish.
  expect(moments.filter(m => m.label.endsWith(" mark")).map(m => m.label)).toEqual(["Top mark", "Reach mark", "Bottom mark", "Wing mark", "Top mark"]);
  for (const moment of moments.reverse()) {
    replay.seek(moment.tick);
    expect(replay.state).toEqual(runScript(events, moment.tick));
  }
  replay.seek(live.tick);
  expect(replay.state.boat.finishTime).toBeCloseTo(live.boat.finishTime!, 10);
  expect(replay.state.log).toEqual(live.log);
}, 30_000);

it("replays a club race as a club race, not a learn race", () => {
  const club = clubScript as InputEvent[];
  const options = { startMode: "club" as const };
  const live = runScript(club, 60 * 600, options);
  const replay = new Playback(club, options);
  replay.seek(live.tick);
  expect(replay.state.startMode).toBe("club");
  expect(replay.state.boat.finishTime).toBeCloseTo(live.boat.finishTime!, 10);
  // Seeking backwards rebuilds with the same options.
  replay.seek(10);
  expect(replay.state.startMode).toBe("club");
  // Without the options the same inputs make a different (learn) race.
  expect(new Playback(club).state.startMode).toBe("learn");
});

it("times moments on the race clock and ignores the settle after the gun", () => {
  const replay = new Playback(events);
  const log = new MomentLog(replay.state);
  while (replay.state.mode === "sailing" && replay.state.tick < 60 * 600) { replay.step(); log.observe(replay.state); }
  expect(replay.state.mode).toBe("finished");
  const go = replay.state.log.find(entry => entry.text.startsWith("Go!"))!;
  expect(log.goTick).toBe(go.tick);
  const loss = log.list().find(m => m.label === "Biggest speed loss");
  // The boat slows from its starting speed right after the gun; that is not the sailor's mistake.
  if (loss) expect((loss.tick - log.goTick) / 60).toBeGreaterThanOrEqual(4);
});

it("only records actual tacks and capsizes once per transition", () => {
  const state = createRace();
  state.boat.tack = "port";
  const log = new MomentLog(state);
  state.countdown = 0;
  Object.assign(state.boat, { tack: "starboard", heading: 10 });
  log.observe(state);
  state.tick++;
  state.boat.recover = 1.8;
  log.observe(state);
  state.tick++;
  log.observe(state);
  expect(log.list().map(m => m.label)).toEqual(["Tack", "Capsize"]);
});

it("stepping or seeking a ghost leaves the live boat, rivals, inputs and clock isolated", () => {
  const live = createRace(), ghost = new Playback(events);
  for (let i = 0; i < 2100; i++) { ghost.step(); stepRace(live); }
  ghost.seek(400);
  expect(ghost.state.boat).not.toBe(live.boat);
  expect(ghost.state.rivals[0]).not.toBe(live.rivals[0]);
  expect(ghost.state.held).not.toBe(live.held);
  expect(live).toEqual(runScript([], 2100));
});

it.each([[.5, .5], [-.25, .75], [1, 0], [2.25, .25], [undefined, undefined]])(
  "carries traffic draw %s through storage and ghost playback", (trafficRoll, expected) => {
    let raw = "";
    const storage = { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } };
    storeBest(null, { finishTime: 320, events, trafficRoll }, storage);
    const saved = loadBest(storage)!;
    expect(saved.trafficRoll).toBe(expected);
    expect(ghostPlayback(saved).state.trafficRoll).toBe(expected);
  },
);

it("stores a ferry race and replays exactly one RiverCat pass, including its wash", () => {
  let raw = "";
  const storage = { getItem: () => raw, setItem: (_: string, v: string) => { raw = v; } };
  const live = new Playback(events, { riverCat: true });
  let washTick = 0, passes = 0;
  while (live.state.tick < 16000 && live.state.mode === "sailing") {
    live.step();
    const { pass } = live.state;
    if (pass?.kind !== "RiverCat") continue;
    if (pass.age < .02) passes++;
    if (pass.seen && !washTick) washTick = live.state.tick;
  }
  expect(passes).toBe(1);
  expect(washTick).toBeGreaterThan(0);
  storeBest(null, { finishTime: 320, events, riverCat: true }, storage);
  const saved = loadBest(storage)!;
  const ghost = new Playback(saved.events, { riverCat: saved.riverCat });
  ghost.seek(washTick);
  live.seek(washTick);
  expect(ghost.state).toEqual(live.state);
  expect(ghost.state.pass?.kind).toBe("RiverCat");
  expect(runScript(events, washTick).pass).toBeNull();
});

it("keeps the fastest valid, size-bounded log and handles denied storage", () => {
  let raw: string | null = null;
  const storage = { getItem: () => raw, setItem: (_: string, v: string) => { raw = v; } };
  const race = { finishTime: 40, events };
  expect(storeBest(null, race, storage)).toEqual(race);
  expect(storeBest(null, { ...race, finishTime: 41 }, storage)).toEqual(race);
  expect(storeBest(race, { finishTime: 39, events: Array(15000).fill(events[0]) }, storage)).toEqual(race);
  expect(loadBest(storage)).toEqual(race);
  raw = JSON.stringify({ finishTime: 3, events: [{ type: "down", tick: 3, key: "bogus" }] });
  expect(loadBest(storage)).toBeNull();
  const blocked = () => { throw Error("storage unavailable"); };
  expect(storeBest(null, race, { getItem: blocked, setItem: blocked })).toEqual(race);
});
