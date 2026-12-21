// Parity between the TypeScript sim and the verbatim 2D prototype model.
import { describe, expect, it } from "vitest";
import * as sim from "../src/sim/boat";
import { createRace, runScript, stepRace, TICK, type InputEvent } from "../src/sim/race";
import { loadReference } from "./reference/load";
import referenceScriptJson from "./fixtures/reference-script.json";

const referenceScript = referenceScriptJson as InputEvent[];

const ref = loadReference();

/** Reference race loop mirroring the prototype's sailingStep with isDown/finishRace stubbed. */
function runReference(events: readonly InputEvent[], maxTicks = 60 * 240) {
  const boat = ref.makeBoat();
  const rivals = ref.rivalEntries.map(ref.makeBoat);
  const held = new Set<string>();
  const log: { tick: number; text: string }[] = [];
  let countdown = 2.7;
  let tick = 0;
  let next = 0;
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const isDown = (key: string) => Number(held.has(key));
  while (!boat.finished && tick < maxTicks) {
    while (next < sorted.length && sorted[next].tick <= tick) {
      const event = sorted[next++];
      if (event.type === "board") boat.boardRaised = !boat.boardRaised;
      else if (event.type === "down") {
        if (event.key === "c") boat.steer = 0;
        held.add(event.key);
      } else if (event.type === "up") held.delete(event.key);
      else throw new Error("The prototype cannot replay assistance changes");
    }
    tick += 1;
    if (countdown > 0) {
      countdown = Math.max(0, countdown - TICK);
      if (countdown === 0) log.push({ tick, text: "Go! Cross between the two line marks." });
      continue;
    }
    const input = {
      turn: isDown("ArrowRight") - isDown("ArrowLeft"),
      lean: isDown("d") - isDown("a"),
      fore: isDown("w") - isDown("s"),
      sheet: isDown("ArrowDown") - isDown("ArrowUp"),
      center: held.has("c"),
    };
    const previousTack = boat.tack;
    const text = ref.updateBoat(boat, input, TICK);
    for (const rival of rivals) ref.updateBoat(rival, ref.rivalInput(rival), TICK);
    if (previousTack !== boat.tack) log.push({ tick, text: (boat.tack === "port" ? "Port" : "Starboard") + " tack." });
    if (text) log.push({ tick, text });
  }
  return { boat, rivals, log, tick };
}

describe("sim parity with the 2D prototype", () => {
  it("starts from the same boat state", () => {
    // The sim's boat also carries its course and how many marks it has rounded, which the prototype did not
    // need with its one mark; every field the prototype has must match.
    const prototypeFields = (boat: sim.Boat, reference: object) =>
      Object.fromEntries(Object.keys(reference).map((key) => [key, boat[key as keyof sim.Boat]]));
    const reference = ref.makeBoat();
    expect(prototypeFields(sim.makeBoat(), reference)).toEqual(reference);
    const rivals = ref.rivalEntries.map(ref.makeBoat);
    expect(sim.rivalEntries.map((entry, i) => prototypeFields(sim.makeBoat(entry), rivals[i]))).toEqual(rivals);
    expect(sim.makeBoat()).toMatchObject({ course: sim.PROTOTYPE_COURSE, leg: 0 });
  });

  it("matches one step to 1e-6 for varied inputs", () => {
    const inputs = [
      { turn: 0, lean: 0 },
      { turn: 1, lean: -1, fore: 1, sheet: -1 },
      { turn: -1, lean: 1, fore: -1, sheet: 1 },
      { turn: 0.4, lean: 0, center: true },
    ];
    for (const input of inputs) {
      for (const raised of [false, true]) {
        const a = sim.makeBoat();
        const b = ref.makeBoat();
        a.boardRaised = raised;
        b.boardRaised = raised;
        for (let i = 0; i < 90; i++) {
          sim.updateBoat(a, input, TICK);
          ref.updateBoat(b, input, TICK);
        }
        for (const key of ["x", "z", "heading", "heel", "speed", "sheet", "sheetLoad", "boom", "leeway", "steer"] as const) {
          expect(a[key]).toBeCloseTo(b[key], 6);
        }
        expect(a.trimState).toBe(b.trimState);
      }
    }
  });

  it("replays the reference race in order with a small time cost for the Learn crash gybe", () => {
    const expected = runReference(referenceScript);
    // Races now sail laps of two marks; the prototype's one-mark course is kept for this comparison.
    const actual = runScript(referenceScript, undefined, { course: sim.PROTOTYPE_COURSE });
    const order = (log: { text: string }[]) =>
      log.map((entry) => entry.text).filter((text) => /^(Go!|Started!|Mark rounded|Finished!)/.test(text));

    expect(order(expected.log)).toEqual([
      "Go! Cross between the two line marks.",
      "Started! Keep the orange mark to starboard.",
      "Mark rounded. Finish through the start line.",
      "Finished!",
    ]);
    expect(order(actual.log)).toEqual(order(expected.log));
    expect(actual.boat.finished).toBe(true);
    const finish = actual.boat.finishTime ?? 0;
    const reference = expected.boat.finishTime ?? 0;
    expect(Math.abs(finish - reference) / reference).toBeLessThanOrEqual(0.1);
    expect(actual.log.filter(({ gybeBoat, signal }) => gybeBoat === 0 && signal === "crash-gybe"))
      .toEqual([{ tick: 1759, text: "Crash gybe! Sheet in and get your weight across as the boom comes over.", signal: "crash-gybe", gybeBoat: 0 }]);
    expect(finish).toBeGreaterThan(reference);
    expect(finish).toBeCloseTo(39.496660, 6);
  });

  it("holds the countdown for 2.7 s before the boat moves", () => {
    const race = createRace({ course: sim.PROTOTYPE_COURSE });
    const start = { x: race.boat.x, z: race.boat.z };
    for (let i = 0; i < 160; i++) stepRace(race);
    expect({ x: race.boat.x, z: race.boat.z }).toEqual(start);
    expect(race.countdown).toBeGreaterThan(0);
  });
});
