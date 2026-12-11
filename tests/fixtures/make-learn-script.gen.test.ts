// Generates tests/fixtures/learn-script.json: a keyboard-only learn race round the lap course (the top and
// bottom marks, LEARN_LAPS laps), recorded from the club autopilot driving Tom Tom.
// GEN_LEARN_SCRIPT=1 npx vitest run tests/fixtures/make-learn-script.gen.test.ts
// The output is frozen. Regenerate when an intentional race change affects the replay.
// (tests/fixtures/reference-script.json is the 2D prototype's one-mark race, kept for the parity tests.)
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fleetInput } from "../../src/sim/pilot";
import { applyEvent, createRace, stepRace, TICK_RATE, type InputEvent, type Key } from "../../src/sim/race";

it.runIf(process.env.GEN_LEARN_SCRIPT)("records a keyboard-only learn race round the laps", () => {
  const race = createRace();
  const events: InputEvent[] = [];
  function set(key: Key, pressed: boolean) {
    if (pressed === race.held.has(key)) return;
    const event: InputEvent = { type: pressed ? "down" : "up", tick: race.tick, key };
    events.push(event);
    applyEvent(race, event);
  }
  while (race.mode === "sailing" && race.tick < TICK_RATE * 300) {
    if (race.countdown <= 0) {
      const input = fleetInput(race, 0);
      set("ArrowRight", input.turn > 0.2);
      set("ArrowLeft", input.turn < -0.2);
      set("ArrowUp", (input.sheet ?? 0) < 0);
      set("ArrowDown", (input.sheet ?? 0) > 0);
      set("a", input.lean < 0);
      set("d", input.lean > 0);
    }
    stepRace(race);
  }
  expect(race.boat.finished, JSON.stringify(race.log.slice(-12))).toBe(true);
  writeFileSync(new URL("./learn-script.json", import.meta.url), "[\n" + events.map((event) => JSON.stringify(event)).join(",\n") + "\n]\n");
  console.log("Learn finish time", race.boat.finishTime, "ticks", race.tick, "events", events.length);
});
