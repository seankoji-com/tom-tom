import { describe, expect, it } from "vitest";
import { ChallengeRun, challenges, lessons } from "../src/challenges/runner";
import { firstSail } from "../src/challenges/first";
import type { Challenge } from "../src/challenges/course";
import type { Key } from "../src/sim/race";

// Every way of holding the weight keys: nothing, one key, or one athwartships and one fore-and-aft key together.
const combos: Key[][] = [];
for (const side of [[], ["a"], ["d"]] as Key[][]) for (const fore of [[], ["w"], ["s"]] as Key[][]) combos.push([...side, ...fore]);
// Seat-control lessons remember the side last pressed: let go after D to sit on that side's resting seat.
combos.push([]);

/** Holds each key combination until the sailor settles, recording where they sit and the seats the HUD offers. */
function settle(challenge: Challenge) {
  const run = new ChallengeRun(challenge, [], undefined, { guided: false });
  // First sail only moves while its instruction is followed: hold the helm it asks for.
  const helm: Key[] = challenge === firstSail ? ["ArrowRight"] : [];
  const press = (keys: Key[], type: "down" | "up") => keys.forEach((key) => run.input({ tick: run.state.tick, type, key }));
  press(helm, "down");
  const results = [];
  for (const keys of combos) {
    press(keys, "down");
    for (let i = 0; i < 150 && run.stars === null; i++) run.step();
    const { boat } = run.state;
    results.push({
      keys: keys.join("") || "none", weight: boat.weight, fore: boat.fore, tack: boat.tack, seats: run.seats(), over: run.stars !== null,
    });
    press(keys, "up");
  }
  return results;
}

describe("the seats the HUD judges match the seats the keys reach", () => {
  for (const challenge of [firstSail, ...challenges, ...lessons]) {
    it(challenge.id, () => {
      const near = (values: readonly number[], value: number) => values.some((v) => Math.abs(v - value) < 0.02);
      const results = settle(challenge);
      const end = results.findIndex((r) => r.over);
      const settled = end < 0 ? results : results.slice(0, end);
      // Wherever the keys put the sailor is a seat the HUD knows about.
      for (const { keys, weight, fore, seats } of settled) {
        expect(near(seats.side, weight), `${keys}: weight ${weight.toFixed(3)} not in ${seats.side}`).toBe(true);
        expect(near(seats.fore, fore), `${keys}: fore ${fore.toFixed(3)} not in ${seats.fore}`).toBe(true);
      }
      // And every seat the HUD offers (on a tack the run held throughout) is one the keys reach.
      for (const tack of ["port", "starboard"] as const) {
        const held = settled.filter((r) => r.tack === tack);
        if (held.length !== combos.length) continue;
        for (const seat of held[0].seats.side) expect(near(held.map((r) => r.weight), seat), `${tack} side seat ${seat} unreachable`).toBe(true);
        for (const seat of held[0].seats.fore) expect(near(held.map((r) => r.fore), seat), `${tack} fore seat ${seat} unreachable`).toBe(true);
      }
    });
  }
});
