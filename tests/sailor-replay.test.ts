// The sailor as drawn at a sim tick is the same sailor however the race got there: at any display rate, sailed
// live or reached by a jump in the replay, and for the ghost as for Tom Tom.
//
// Review finding: the pose kept its history by rendered frames. Going back to tick 673 of a paused replay put
// the cap 56 cm from where live play had it, and the ghost's grip moved 3.5 cm with the display rate.
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { MARK_TICKS, PoseTrack } from "../src/render/pose-track";
import { Playback } from "../src/replay/playback";
import { applyEvent, createRace, stepRace, TICK, type InputEvent } from "../src/sim/race";
import { GO, hold, posedSailor } from "./helpers/sailor-harness";

it("spaces out old checkpoints in a long race and can still seek back to them", () => {
  const state = createRace();
  const poses = new PoseTrack(() => []);
  for (let i = 1; i <= 260; i++) {
    state.tick = i * MARK_TICKS;
    poses.sail(state, [], true);
  }
  expect(poses.replay.resume!(1, 255 * MARK_TICKS)).toBe(254 * MARK_TICKS);
  expect(poses.replay.resume!(1, 260 * MARK_TICKS)).toBe(260 * MARK_TICKS);
});

const T0 = GO + 470;
const opening: InputEvent[] = [
  ...hold("ArrowLeft", GO + 10, GO + 50), ...hold("c", GO + 50, GO + 52),
  ...hold("ArrowRight", GO + 330, GO + 342), ...hold("c", GO + 342, GO + 344),
];
// As tests/e2e/sailor.spec.ts: a tack, and a capsize with the weight held to leeward, so she goes over twice.
const tack = [...opening, ...hold("ArrowLeft", T0, T0 + 200)];
const capsize = [...opening, ...hold("ArrowRight", T0, T0 + 14), ...hold("ArrowUp", T0, T0 + 900), ...hold("d", T0 + 30, T0 + 900)];
// The weight thrown from side to side every half second: which hand steers then depends on how she got there.
const thrown = [
  ...opening,
  ...Array.from({ length: 12 }, (_, i) => hold(i % 2 ? "d" : "a", T0 + i * 30, T0 + (i + 1) * 30)).flat(),
];
const RATES = [30, 60, 144];
/** The same pose: within a millimetre at the cap and at the steering hand's grip. */
const SAME = 0.001;

interface Seen { cap: Vector3; grip: Vector3 }
const apart = (a: Seen, b: Seen) => ({ cap: a.cap.distanceTo(b.cap), grip: a.grip.distanceTo(b.grip) });
/** The furthest any two of the poses are from each other. */
function spread(poses: Seen[]) {
  let cap = 0;
  let grip = 0;
  for (const a of poses) for (const b of poses) {
    cap = Math.max(cap, apart(a, b).cap);
    grip = Math.max(grip, apart(a, b).grip);
  }
  return { cap, grip };
}
const cm = (metres: number) => (metres * 100).toFixed(2) + " cm";

/**
 * The frame loop of src/main.ts at a display rate, on one boat model: each frame the sim takes the fixed
 * ticks the frame's time holds, the sailor being posed for each, and then the boat is drawn. Sails to `tick`.
 */
function sailed(script: InputEvent[], tick: number, hz: number) {
  const sailor = posedSailor();
  const poses = new PoseTrack(() => [sailor]);
  const race = createRace();
  const events = [...script].sort((a, b) => a.tick - b.tick);
  let next = 0;
  let accumulator = 0;
  poses.sail(race, race.rivals, true);
  while (race.tick < tick) {
    accumulator += 1 / hz;
    while (accumulator >= TICK && race.tick < tick) {
      while (next < events.length && events[next].tick <= race.tick) applyEvent(race, events[next++]);
      stepRace(race, TICK);
      poses.sail(race, race.rivals, true);
      accumulator -= TICK;
    }
    poses.sail(race, race.rivals, true);
  }
  return { sailor, poses, race };
}
/** The sailor as drawn on the frame that shows `tick` of a race sailed at a display rate. */
const live = (script: InputEvent[], tick: number, hz = 60): Seen => sailed(script, tick, hz).sailor.seen();

/**
 * The replay of src/replay/review.ts after a race sailed to `end`: played from its start to `played` at
 * `speed` ticks a frame, then taken to `tick` with the scrubber. Returns the sailor as drawn there.
 */
function reviewed(script: InputEvent[], end: number, played: number, tick: number, speed = 1): Seen {
  const { sailor, poses } = sailed(script, end, 60);
  const run = new Playback(script, {}, poses.replay);
  while (run.state.tick < played) run.seek(Math.min(played, run.state.tick + speed));
  run.seek(tick);
  expect(run.state.tick).toBe(tick);
  return sailor.seen();
}

/**
 * The ghost of src/ghost/ghost.ts beside a live race in which nothing is steered: each frame it is brought to
 * the race's tick and drawn. Returns the ghost's sailor on the frame that shows `tick`.
 */
function ghost(best: InputEvent[], tick: number, hz: number): Seen {
  const sailor = posedSailor();
  const race = createRace();
  const run = new Playback(best, {}, { see: (state) => sailor.step(state.boat, state.tick) });
  let accumulator = 0;
  while (race.tick < tick) {
    accumulator += 1 / hz;
    while (accumulator >= TICK && race.tick < tick) {
      stepRace(race, TICK);
      accumulator -= TICK;
    }
    run.seek(race.tick);
  }
  return sailor.seen();
}

describe("the sailor at a sim tick", () => {
  for (const [name, script, ticks] of [
    ["a tack", tack, [T0 + 40, T0 + 150, T0 + 300]],
    ["a capsize", capsize, [T0 + 40, T0 + 200, T0 + 330]],
  ] as const) {
    it(`is drawn the same at 30, 60 and 144 Hz through ${name}`, () => {
      for (const tick of ticks) {
        const { cap, grip } = spread(RATES.map((hz) => live(script, tick, hz)));
        console.log(`${name}, tick ${tick}: across display rates the cap is within ${cm(cap)} and the steering grip ${cm(grip)}`);
        expect(cap, `cap at tick ${tick}`).toBeLessThanOrEqual(SAME);
        expect(grip, `grip at tick ${tick}`).toBeLessThanOrEqual(SAME);
      }
    });

    it(`is the sailor of live play after the replay of ${name} is taken back to tick ${T0 + 40}`, () => {
      const tick = T0 + 40;
      const off = apart(reviewed(script, T0 + 520, tick + 90, tick), live(script, tick));
      console.log(`${name}, back to tick ${tick} of a paused replay: cap ${cm(off.cap)} and steering grip ${cm(off.grip)} from live play`);
      expect(off.cap).toBeLessThanOrEqual(SAME);
      expect(off.grip).toBeLessThanOrEqual(SAME);
    });
  }

  it("keeps the hiked sailor's grip across an excursion to a river skill", () => {
    const at = T0 + 141;
    const { sailor, poses, race } = sailed(tack, at, 60);
    poses.sail(createRace(), []);
    stepRace(race);
    poses.sail(race, race.rivals, true);
    const off = apart(sailor.seen(), live(tack, at + 1));
    expect(off.cap).toBeLessThan(SAME);
    expect(off.grip).toBeLessThan(SAME);
  });

  it("is drawn the same at 30, 60 and 144 Hz for the ghost", () => {
    for (const tick of [T0 + 40, T0 + 150]) {
      const { cap, grip } = spread(RATES.map((hz) => ghost(tack, tick, hz)));
      console.log(`ghost, tick ${tick}: across display rates the cap is within ${cm(cap)} and the steering grip ${cm(grip)}`);
      expect(cap, `cap at tick ${tick}`).toBeLessThanOrEqual(SAME);
      expect(grip, `grip at tick ${tick}`).toBeLessThanOrEqual(SAME);
    }
  });

  // What a pose carries on from can outlast any run-up: after the second capsize the sailor stays folded under
  // the boom, and with the weight thrown about the steering hand is whichever it last was. So a replay picks
  // up from how the sailors stood in live play, kept every MARK_TICKS ticks, not from a guess.
  it("is the sailor of live play wherever a replay is taken, however it gets there", () => {
    const end = T0 + 520;
    let worst = 0;
    for (const [name, script] of [["capsize", capsize], ["tack", tack], ["weight thrown about", thrown]] as const) {
      for (const tick of [0, 1, MARK_TICKS, MARK_TICKS + 1, T0 + 40, T0 + 107, T0 + 250, T0 + 399, end - 1, end]) {
        const there = live(script, tick);
        for (const [how, pose] of [
          ["jumped to on opening", reviewed(script, end, 0, tick)],
          ["played to at four times the speed", reviewed(script, end, tick, tick, 4)],
          ["taken back to from the end", reviewed(script, end, end, tick, 240)],
        ] as const) {
          const off = apart(pose, there);
          worst = Math.max(worst, off.cap, off.grip);
          expect(off.cap, `${name}, tick ${tick}, ${how}: cap`).toBeLessThanOrEqual(SAME);
          expect(off.grip, `${name}, tick ${tick}, ${how}: grip`).toBeLessThanOrEqual(SAME);
        }
      }
    }
    console.log(`replays of three races taken to ten ticks three ways: at most ${cm(worst)} from live play`);
  });

  it("is posed from the start of the replay when nothing was kept of the sailors as they are now", () => {
    // As when the boat models were built again after the race: the marks are of sailors that are gone.
    const end = T0 + 520;
    const { sailor, poses } = sailed(capsize, end, 60);
    poses.forget();
    const run = new Playback(capsize, {}, poses.replay);
    for (const tick of [end, T0 + 399, T0 + 40, T0 + 250]) {
      run.seek(tick);
      const off = apart(sailor.seen(), live(capsize, tick));
      expect(off.cap, `cap at tick ${tick}`).toBeLessThanOrEqual(SAME);
      expect(off.grip, `grip at tick ${tick}`).toBeLessThanOrEqual(SAME);
    }
  });

  it("poses a replay taken back from the mark before, not from the start", () => {
    const end = T0 + 520;
    const { sailor, poses } = sailed(capsize, end, 60);
    const run = new Playback(capsize, {}, poses.replay);
    run.seek(end);
    let steps = 0;
    const step = sailor.step;
    sailor.step = (boat, tick) => {
      steps++;
      step(boat, tick);
    };
    run.seek(T0 + 40);
    expect(steps).toBeGreaterThan(0);
    expect(steps).toBeLessThanOrEqual(MARK_TICKS);
  });
});
