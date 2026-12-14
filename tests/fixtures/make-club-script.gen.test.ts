// GEN_CLUB_SCRIPT=1 npx vitest run tests/fixtures/make-club-script.gen.test.ts
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { coursePosition } from "../../src/sim/boat";
import { fleetInput } from "../../src/sim/pilot";
import { applyEvent, createRace, stepRace, TICK_RATE, type InputEvent, type Key } from "../../src/sim/race";

it.runIf(process.env.GEN_CLUB_SCRIPT)("records a keyboard-only Club replay", () => {
  const race = createRace({ startMode: "club" });
  const events: InputEvent[] = [];
  function set(key: Key, pressed: boolean) {
    if (pressed === race.held.has(key)) return;
    const event: InputEvent = { type: pressed ? "down" : "up", tick: race.tick, key };
    events.push(event);
    applyEvent(race, event);
  }
  while (race.mode === "sailing" && race.tick < TICK_RATE * 900) {
    if (!race.boat.finished) {
      // Deliberately pull the trigger early to exercise the recall and return.
      const input = fleetInput(race, 0);
      if (race.countdown > 0) {
        set("ArrowRight", race.tick < 39);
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
    }
    stepRace(race);
  }
  expect(race.boat.finished, JSON.stringify(race.log.slice(-12))).toBe(true);
  if (race.rivals.some((boat) => !boat.finished)) {
    console.log(race.log.filter(({ text }) => !text.endsWith(" tack.")),
      race.sailors, race.rivals.map((boat) => ({ ...coursePosition(boat), heading: boat.heading, phase: boat.phase, roundStep: boat.roundStep })));
  }
  writeFileSync(new URL("./club-script.json", import.meta.url), "[\n" + events.map((event) => JSON.stringify(event)).join(",\n") + "\n]\n");
  console.log("Club finish times", race.series?.results[0], "ticks", race.tick);
});
