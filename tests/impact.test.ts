import { expect, it } from "vitest";
import { mixRace, snapshot } from "../src/audio/mix";
import { createRace, stepRace, TICK } from "../src/sim/race";
import { rowerContact, ROWING_LANES, rowingPose } from "../src/sim/rowers";
import { buoyContact, capsuleContact } from "../src/sim/rules";
import { loadBest, storeBest } from "../src/ghost/record";
import { Playback } from "../src/replay/playback";
import { glare } from "../src/render/sabot/sailor-pose";

it("strikes the turning buoy once, slows, slides clear and can hit it again", () => {
  const state = createRace();
  const buoy = state.buoys[2], boat = state.boat;
  const positions = state.rivals.map(() => ({ distance: 30, pan: 0 }));
  const before = snapshot(state);
  Object.assign(boat, { x: buoy.x - 1.65, z: buoy.z, heading: 90, speed: 2.5 });
  stepRace(state);
  expect(boat.impact?.buoy).toBe(2);
  expect(boat.speed).toBeLessThan(1.7);
  expect(buoyContact(boat, buoy, buoy.radius).depth).toBeLessThan(0.001);
  for (let i = 0; i < 10; i++) stepRace(state);
  const mix = mixRace(state, before, positions);
  expect(mix.cues.filter(c => c.name === "buoy-impact")).toMatchObject([{ tick: 1 }]);
  expect(mixRace(state, mix.next, positions).cues).toEqual([]);
  boat.x -= 3;
  stepRace(state);
  boat.x = buoy.x - 1.65;
  stepRace(state);
  expect(boat.impact?.tick).toBe(state.tick);
});

it("separates both hulls, plays one knock, and makes only the struck rival turn towards the player", () => {
  const state = createRace();
  const boat = state.boat, rival = state.rivals[0];
  Object.assign(boat, { x: 24, z: 5, heading: 90, speed: 2.4 });
  Object.assign(rival, { x: 26.3, z: 5, heading: 270, speed: 2 });
  const before = snapshot(state);
  stepRace(state);
  expect(capsuleContact(boat, rival)).toBeNull();
  expect(boat.impact?.strength).toBe(1);
  const mix = mixRace(state, before, state.rivals.map(() => ({ distance: 2, pan: 0 })));
  expect(mix.cues.filter(c => c.name === "hull-impact")).toEqual([{ tick: 1, name: "hull-impact", strength: 1 }]);
  expect(glare(boat, 21)).toBeUndefined();
  expect(glare(state.rivals[1], 21)).toBeUndefined();
  expect(glare(rival, 21)?.bearing).toBeCloseTo(0, 1);
  expect(glare(rival, 21)?.weight).toBe(1);
  expect(glare(rival, 110)).toBeUndefined();
});

it("preserves the original path of ghosts recorded before turning marks deflected hulls", () => {
  let raw = JSON.stringify({ finishTime: 350, events: [] });
  const storage = { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } };
  function crossMark() {
    const best = loadBest(storage)!;
    const ghost = new Playback(best.events, { buoyContacts: best.buoyContacts ?? false });
    const mark = createRace().buoys[2];
    Object.assign(ghost.state.boat, { x: mark.x - 1.65, z: mark.z, heading: 90, speed: 2.5 });
    ghost.step();
    return ghost.state.boat;
  }
  expect(crossMark().speed).toBeGreaterThan(2.4);
  storeBest(null, { finishTime: 340, events: [], buoyContacts: true }, storage);
  expect(crossMark().speed).toBeLessThan(1.7);
});

it("bounces off a rowing quad like a Sabot collision and makes the rowers shout", () => {
  const state = createRace({ physics: 5 });
  const boat = state.boat;
  const quad = rowingPose(TICK, ROWING_LANES[0]);
  // Place Tom Tom hitting the quad abeam (not ahead of its bow), so the shout comes from the collision itself.
  Object.assign(boat, { x: quad.x + 0.5, z: quad.z, heading: 270, speed: 2.5 });
  const before = snapshot(state);
  const rowers = ROWING_LANES.map((lane) => ({ ...rowingPose(TICK, lane), distance: 3, pan: -0.4 }));
  stepRace(state);
  expect(rowerContact(boat, rowingPose(state.tick * TICK, ROWING_LANES[0]))).toBeNull();
  expect(boat.impact?.rower).toBe(0);
  expect(boat.impact?.strength).toBeGreaterThan(0.35);
  expect(boat.speed).toBeLessThan(2.35);
  expect(state.announcement).toContain("Hey!");
  expect(state.log.at(-1)).toMatchObject({ signal: "rower-hit", gybeBoat: 0, rower: 0 });
  const mix = mixRace(state, before, state.rivals.map(() => ({ distance: 30, pan: 0 })), 0, 0, null, rowers);
  expect(mix.cues.some((c) => c.name === "hull-impact")).toBe(true);
  expect(mix.cues.some((c) => c.name === "rowers-shout")).toBe(true);
});

it("also collides with rowing quads in free sail, while keeping pre-physics-5 recordings unchanged", () => {
  const free = createRace({ physics: 5, freeWind: 9, assistance: "fun" });
  const quad = rowingPose(TICK, ROWING_LANES[0]);
  Object.assign(free.boat, { x: quad.x + 0.4, z: quad.z, heading: 270, speed: 2.2 });
  stepRace(free);
  expect(free.boat.impact?.rower).toBe(0);
  expect(rowerContact(free.boat, rowingPose(free.tick * TICK, ROWING_LANES[0]))).toBeNull();

  const legacy = createRace({ physics: 4 });
  Object.assign(legacy.boat, { x: quad.x + 0.4, z: quad.z, heading: 270, speed: 2.2 });
  stepRace(legacy);
  expect(legacy.boat.impact).toBeUndefined();
});
