// Generates tests/fixtures/reference-script.json: a keyboard-only race script
// (arrow-key helm and sheet, WASD weight, two centreboard toggles) recorded from
// a simple autopilot driving the player boat.
// Run: GEN_SCRIPT=1 npx vitest run tests/fixtures/make-script.gen.test.ts
// The output is frozen. Regenerate when an intentional race change affects the replay.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { it } from "vitest";
import { PROTOTYPE_COURSE, raceTarget, rivalInput } from "../../src/sim/boat";
import { applyEvent, createRace, stepRace, type InputEvent, type Key } from "../../src/sim/race";

it.runIf(process.env.GEN_SCRIPT)("generates the reference race script", generate);

function generate() {
// The 2D prototype's one-mark course: this script is the parity reference (tests/parity.test.ts).
const race = createRace({ course: PROTOTYPE_COURSE });
const events: InputEvent[] = [];
const held = new Set<Key>();
const set = (key: Key, on: boolean) => {
  if (on === held.has(key)) return;
  const event: InputEvent = { tick: race.tick, type: on ? "down" : "up", key };
  events.push(event);
  applyEvent(race, event);
  if (on) held.add(key);
  else held.delete(key);
};

let boardToggles = 0;
while (race.mode === "sailing" && race.tick < 60 * 240) {
  if (race.countdown <= 0) {
    const want = rivalInput(race.boat);
    // Quantise the analogue autopilot into key presses.
    set("ArrowRight", want.turn > 0.25);
    set("ArrowLeft", want.turn < -0.25);
    set("ArrowDown", (want.sheet ?? 0) > 0);
    set("ArrowUp", (want.sheet ?? 0) < 0);
    set("d", want.lean > 0);
    set("a", want.lean < 0);
    // Raise the board on the run back to the line, then lower it near the finish.
    const returning = race.boat.phase === 2;
    const nearLine = returning && Math.hypot(race.boat.x - raceTarget(race.boat).x, race.boat.z - raceTarget(race.boat).z) < 9;
    if (boardToggles === 0 && returning) {
      const event: InputEvent = { tick: race.tick, type: "board" };
      events.push(event);
      applyEvent(race, event);
      boardToggles++;
    } else if (boardToggles === 1 && nearLine) {
      const event: InputEvent = { tick: race.tick, type: "board" };
      events.push(event);
      applyEvent(race, event);
      boardToggles++;
    }
  }
  stepRace(race);
}

if (!race.boat.finished) throw new Error("Autopilot did not finish; tick " + race.tick + ", phase " + race.boat.phase);
const out = fileURLToPath(new URL("./reference-script.json", import.meta.url));
writeFileSync(out, JSON.stringify(events, null, 0).replace(/},{/g, "},\n{") + "\n");
console.log("events", events.length, "board toggles", boardToggles, "finish", race.boat.finishTime?.toFixed(6), "ticks", race.tick);
}
