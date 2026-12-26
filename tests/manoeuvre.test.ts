// One order at a time: while a sailor carries out a tack or a gybe, nothing on the screen asks for the opposite.
import { describe, expect, it } from "vitest";
import { boomWord, gybing, trimBand, wayOut } from "../src/coach/manoeuvre";
import { CoachMemory, updateCoach } from "../src/coach/rules";
import { coachingTip, roundedTip } from "../src/hud";
import { coursePoint } from "../src/sim/boat";
import { GYBE_SHEET } from "../src/sim/gybe";
import { difference } from "../src/sim/math";
import { applyEvent, createRace, LIVE_PHYSICS, stepRace, type Assistance, type Key, type RaceState } from "../src/sim/race";

const sailing = (off: number, assistance: Assistance = "club", sheet?: number) => {
  const state = createRace({ freeWind: 9, assistance, physics: LIVE_PHYSICS });
  for (let i = 0; i < 180; i++) stepRace(state);
  const { boat } = state, side = Math.sign(off);
  Object.assign(boat, { heading: boat.from + off, speed: 2, tack: side > 0 ? "port" : "starboard", steer: 0, ...sheet !== undefined && { sheet } });
  boat.boom = side * Math.abs(boat.boom);
  return state;
};
const press = (state: RaceState, type: "down" | "up", key: Key) => applyEvent(state, { tick: state.tick, type, key });

describe("the way out from head to wind", () => {
  it.each([["port", 60, "ArrowLeft", -1], ["starboard", -60, "ArrowRight", 1]] as const)(
    "is the way she is already turning, all through a tack from %s", (_, off, key, way) => {
      const state = sailing(off);
      press(state, "down", key);
      let seen = 0;
      for (let i = 0; i < 600; i++) {
        stepRace(state);
        const { boat } = state, now = difference(boat.heading, boat.from);
        const out = wayOut(boat);
        if (Math.abs(now) >= 43) {
          expect(out).toBeNull();
          if (now * way > 0) break;
          continue;
        }
        expect(Math.sign(difference(out!, boat.heading)), `${now.toFixed(0)} degrees off the wind`).toBe(way);
        seen++;
      }
      expect(seen).toBeGreaterThan(30);
    });

  it("is the short one with the rudder let go", () => {
    expect(difference(wayOut({ heading: 40, from: 30, steer: 0 })!, 40)).toBeGreaterThan(0);
    expect(difference(wayOut({ heading: 20, from: 30, steer: 0.05 })!, 20)).toBeLessThan(0);
    expect(wayOut({ heading: 90, from: 30, steer: -1 })).toBeNull();
  });
});

describe("a gybe", () => {
  /** What the sailor is told on every tick of a gybe from port with the sheet at `sheet`, until the boom is well over. */
  function through(sheet: number, assistance: Assistance = "club") {
    const state = sailing(150, assistance, sheet), memory = new CoachMemory();
    press(state, "down", "ArrowRight");
    const said: { before: boolean; gybe: ReturnType<typeof gybing>; coach?: string }[] = [];
    for (let i = 0; i < 400; i++) {
      stepRace(state);
      const now = difference(state.boat.heading, state.boat.from);
      said.push({ before: now > 0, gybe: gybing(state), coach: updateCoach(state, memory)?.id });
      if (now < 0 && now > -140) break;
    }
    return said;
  }

  it("asks for the sheet to be held in, and never eased, until the stern is through the wind", () => {
    const said = through(0.3), before = said.filter(s => s.before).slice(20);
    expect(before.length).toBeGreaterThan(20);
    expect(new Set(before.map(s => s.gybe))).toEqual(new Set(["hold"]));
    expect(before.some(s => s.coach === "ease")).toBe(false);
    expect(said.at(-1)!.gybe).toBeNull();
  });

  it("keeps the hold until the boom is out on the new side, even with the rudder let go", () => {
    const state = sailing(150, "club", 0.3);
    press(state, "down", "ArrowRight");
    let after = 0, over = false;
    for (let i = 0; i < 400 && !over; i++) {
      stepRace(state);
      const { boat } = state;
      if (difference(boat.heading, boat.from) >= 0) continue;
      if (!after) press(state, "up", "ArrowRight");
      over = boat.boom < -0.2;
      if (over) continue;
      after++;
      expect(gybing(state), `boom at ${boat.boom.toFixed(2)}`).toBe("hold");
    }
    expect(over).toBe(true);
    expect(after).toBeGreaterThan(5);
    for (let i = 0; i < 30; i++) stepRace(state);
    expect(gybing(state)).toBeNull();
  });

  it("marks the same on the touch rope and at the boom: in, held, and only then eased", () => {
    const state = sailing(165, "club", 0.3);
    // On a steady run this sheet is far too tight, and both say so.
    stepRace(state);
    expect(boomWord(state)).toBe("Ease");
    expect(trimBand(state).start).toBeGreaterThan(0.75);
    press(state, "down", "ArrowRight");
    const words = new Set<string | null>();
    let turned = 0;
    for (let i = 0; i < 400; i++) {
      stepRace(state);
      const now = gybing(state);
      if (!now) { if (turned) break; continue; }
      turned++;
      words.add(boomWord(state));
      const { start, end } = trimBand(state);
      expect(start).toBeLessThanOrEqual(state.boat.sheet);
      expect(end).toBeGreaterThanOrEqual(state.boat.sheet);
      expect(end).toBeLessThanOrEqual(GYBE_SHEET.sheet);
    }
    expect(turned).toBeGreaterThan(20);
    expect([...words]).toEqual(["Hold it in"]);
    const out = sailing(165, "club", 1);
    out.boat.steer = 0.8;
    expect(boomWord(out)).toBe("Sheet in");
    expect(trimBand(out).end).toBeLessThan(1);
  });

  it("does not ask for the sheet to be eased on rounding a mark straight into one", () => {
    const state = sailing(165, "club", 0.3), said = ["Top", "Reach"].map(name => `${name} mark rounded. Next: the other one.`);
    for (const line of said) expect(roundedTip(state, line)).toMatch(/Ease/);
    state.boat.steer = 0.8;
    for (const line of said) expect(roundedTip(state, line)).toMatch(/^\w+ mark rounded! (Turn|Steer) towards \d\.$/);
    expect(roundedTip(state, "Starboard tack.")).toBe("Starboard tack.");
  });

  it("says nothing at the boom half way through a tack, and the way out when stopped in one", () => {
    const state = sailing(20);
    Object.assign(state.boat, { steer: -0.8, trimState: "into wind" });
    expect(boomWord(state)).toBeNull();
    state.boat.steer = 0;
    expect(boomWord(state)).toBe("Turn away");
  });

  it("puts the manoeuvre in hand ahead of a tip about the last wave", () => {
    const state = sailing(20);
    Object.assign(state.boat, coursePoint(60, 0));
    state.announcementTime = 0;
    state.washFeedback = { until: Infinity, clean: false } as RaceState["washFeedback"];
    state.boat.steer = -0.8;
    expect(coachingTip(state)).toBe("Keep turning until the sail fills.");
    state.boat.steer = 0;
    expect(coachingTip(state)).toContain("point your bow");
  });

  it("asks for it to come in first when it is out", () => {
    expect(through(1).slice(20, 30).every(s => s.gybe === "sheet in")).toBe(true);
    expect(GYBE_SHEET.sheet).toBeLessThan(1);
  });

  it("says nothing on Easy, on a steady run, or coming up from one", () => {
    expect(through(1, "fun").every(s => s.gybe === null)).toBe(true);
    const steady = sailing(165);
    expect(gybing(steady)).toBeNull();
    steady.boat.steer = -0.8;
    expect(gybing(steady)).toBeNull();
    steady.boat.steer = 0.8;
    expect(gybing(steady)).not.toBeNull();
  });
});
