// Generates tests/fixtures/learn-script.json: a keyboard-only learn race round the river course (four marks,
// LEARN_LAPS laps), recorded from the club autopilot driving Tom Tom.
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
  while (race.mode === "sailing" && race.tick < TICK_RATE * 600) {
    const input = fleetInput(race, 0);
    if (race.countdown > 0) {
      set("ArrowRight", race.countdown <= 14.1 && race.countdown > 13.45);
      set("ArrowLeft", false);
      set("c", race.boat.heading >= 85 && race.boat.heading < 180);
    } else {
      set("c", false);
      set("ArrowRight", input.turn > 0.2);
      set("ArrowLeft", input.turn < -0.2);
    }
    set("ArrowUp", (input.sheet ?? 0) < 0);
    set("ArrowDown", (input.sheet ?? 0) > 0);
    set("a", input.lean < 0);
    set("d", input.lean > 0);
    const wantBoard = race.boat.phase === 1 && race.boat.leg === 2 && race.boat.roundStep === 0;
    if (wantBoard !== race.boat.boardRaised) {
      const event: InputEvent = { type: "board", tick: race.tick };
      events.push(event);
      applyEvent(race, event);
    }
    stepRace(race);
  }
  expect(race.boat.finished, JSON.stringify(race.log.slice(-12))).toBe(true);
  writeFileSync(new URL("./learn-script.json", import.meta.url), "[\n" + events.map((event) => JSON.stringify(event)).join(",\n") + "\n]\n");
  console.log("Learn finish time", race.boat.finishTime, "rivals", race.rivals.map(r => r.finishTime), "ticks", race.tick, "events", events.length);
});
