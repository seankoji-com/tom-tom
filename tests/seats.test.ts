import { describe, expect, it } from "vitest";
import { ChallengeRun, challenges, lessons } from "../src/challenges/runner";
import { firstSail } from "../src/challenges/first";
import type { Challenge } from "../src/challenges/course";
import type { Key } from "../src/sim/race";

// Every way of holding the weight keys, each from a fresh launch: nothing, one key, or one athwartships and one
// fore-and-aft key together. Seat-control lessons remember the side last pressed, so one sequence taps D and lets go.
const sequences: Key[][][] = [];
for (const side of [[], ["a"], ["d"]] as Key[][]) for (const fore of [[], ["w"], ["s"]] as Key[][]) sequences.push([[...side, ...fore]]);
sequences.push([["d"], []]);
const HOLD = 150;

/** Holds one key sequence from a fresh launch until the sailor settles: where they sit and the seats the HUD offers. */
function settle(challenge: Challenge, holds: Key[][]) {
  const run = new ChallengeRun(challenge, [], undefined, { guided: false });
  // First sail only moves while its instruction is followed: hold the helm it asks for.
  const helm: Key[] = challenge === firstSail ? ["ArrowRight"] : [];
  const press = (keys: Key[], type: "down" | "up") => keys.forEach((key) => run.input({ tick: run.state.tick, type, key }));
  press(helm, "down");
  for (const keys of holds) {
    press(keys, "down");
    for (let i = 0; i < HOLD && run.stars === null; i++) {
      // Hiking to leeward in a breeze capsizes her; keep her up so the sailor can settle in that seat.
      run.state.boat.spill = 0;
      run.step();
    }
    press(keys, "up");
  }
  const { boat } = run.state;
  return { keys: holds.map((k) => k.join("") || "none").join(","), weight: boat.weight, fore: boat.fore, tack: boat.tack,
    seats: run.seats(), over: run.stars !== null };
}

const near = (values: readonly number[], value: number) => values.some((v) => Math.abs(v - value) < 0.02);

describe("the seats the HUD judges match the seats the keys reach", () => {
  for (const challenge of [firstSail, ...challenges, ...lessons]) {
    it(challenge.id, () => {
      const results = sequences.map((holds) => settle(challenge, holds));
      expect(results.filter((r) => r.over).map((r) => r.keys), "runs ended before settling").toEqual([]);
      // Wherever the keys put the sailor is a seat the HUD knows about.
      for (const { keys, weight, fore, seats } of results) {
        expect(near(seats.side, weight), `${keys}: weight ${weight.toFixed(3)} not in ${seats.side}`).toBe(true);
        expect(near(seats.fore, fore), `${keys}: fore ${fore.toFixed(3)} not in ${seats.fore}`).toBe(true);
      }
      // And every seat the HUD offers on a tack is one the keys reach on that tack.
      for (const tack of new Set(results.map((r) => r.tack))) {
        const held = results.filter((r) => r.tack === tack);
        for (const { seats } of held) {
          for (const seat of seats.side) expect(near(held.map((r) => r.weight), seat), `${tack} side seat ${seat} unreachable`).toBe(true);
          for (const seat of seats.fore) expect(near(held.map((r) => r.fore), seat), `${tack} fore seat ${seat} unreachable`).toBe(true);
        }
      }
    });
  }
});
