import { describe, expect, it } from "vitest";
import { CoachMemory, updateCoach } from "../src/coach/rules";
import { coursePoint, makeBoat, TOP_MARK, type Boat } from "../src/sim/boat";
import { createRace, TICK_RATE, type InputEvent } from "../src/sim/race";
import { Playback } from "../src/replay/playback";
import script from "./fixtures/learn-script.json";

function sailor(changes: Partial<Boat>) {
  const race = createRace();
  race.countdown = 0;
  Object.assign(race.boat, makeBoat(null, race.boat.course), changes);
  const memory = new CoachMemory();
  function sail(ticks: number) {
    const calls: string[] = [];
    for (let i = 0; i < ticks; i++) {
      race.tick++;
      const call = updateCoach(race, memory);
      if (call) calls.push(call.id);
    }
    return calls;
  }
  return { race, sail };
}

describe("coach", () => {
  it.each<[string, Partial<Boat>]>([
    ["sheet-in", { trimState: "flapping" }], ["ease", { trimState: "tight" }],
    ["bear-away", { trimState: "into wind" }], ["hike", { heel: 27 }],
    ["move-in", { heel: -27 }], ["board-upwind", { boardRaised: true, speed: 1 }],
    ["board-reach", { boardRaised: true, speed: 1, heading: 120 }],
    ["drawing", {}], ["round", { phase: 1, ...coursePoint(TOP_MARK.along, TOP_MARK.across - 5) }],
  ])("waits for and calls %s once", (rule, boat) => {
    const { sail } = sailor(boat);
    expect(sail(20)).toEqual([]);
    expect(sail(32 * TICK_RATE)).toEqual([rule]);
  });
  it("gives heel priority, suppresses chatter and re-arms after cooldown", () => {
    const { race, sail } = sailor({ trimState: "flapping", heel: 27 });
    expect(sail(60)).toEqual(["hike"]);
    race.boat.heel = 0;
    expect(sail(20)).toEqual([]);
    race.boat.heel = 26;
    expect(sail(5 * TICK_RATE)).toEqual([]);
    expect(sail(8 * TICK_RATE)).toEqual(["hike"]);
  });
  it("recognises a tack through the bow", () => {
    const { race, sail } = sailor({ sheetLoad: 0.1 });
    sail(1);
    Object.assign(race.boat, { tack: "starboard", heading: 350 });
    expect(sail(80)).toEqual(["after-tack"]);
  });
  it("limits a learn race round the laps to one call every four seconds on average", () => {
    const run = new Playback(script as InputEvent[]);
    const memory = new CoachMemory();
    const calls: number[] = [];
    while (run.state.mode === "sailing" && run.state.tick < 60 * 600) {
      run.step();
      if (updateCoach(run.state, memory)) calls.push(run.state.tick);
    }
    expect(run.state.mode).toBe("finished");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThanOrEqual(run.state.boat.time / 4);
    expect(calls.slice(1).every((t, i) => t - calls[i] >= 4 * TICK_RATE)).toBe(true);
  });
});
