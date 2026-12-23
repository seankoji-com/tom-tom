// Boats are drawn between sim ticks, so they move evenly however often the screen refreshes, and the race itself is
// left exactly as it was.
//
// Found on a 120 Hz screen: the boat and the camera stood still on every second frame while the water ran on.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Glide } from "../src/render/glide";
import { makeBoat } from "../src/sim/boat";
import { applyEvent, createRace, stepRace, TICK, type InputEvent, type RaceState } from "../src/sim/race";

const script = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8")) as InputEvent[];
const fleet = (race: RaceState) => [race.boat, ...race.rivals];

/** Sails the recorded race to `ticks`, drawing it `rate` times a second, and returns where the boat was drawn. */
function sail(rate: number, ticks: number, draw = true) {
  const race = createRace();
  const events = [...script];
  const glide = new Glide();
  const drawn: { x: number; z: number; tick: number }[] = [];
  let carry = 0;
  while (race.tick < ticks) {
    carry += 1 / rate;
    while (carry >= TICK && race.tick < ticks) {
      while (events.length && events[0].tick <= race.tick) applyEvent(race, events.shift()!);
      stepRace(race);
      carry -= TICK;
      if (draw) glide.note(race, fleet(race), race.pass);
    }
    if (!draw) continue;
    const tick = glide.place(race, fleet(race), carry / TICK, race.pass);
    drawn.push({ x: race.boat.x, z: race.boat.z, tick });
    glide.restore();
  }
  return { race, drawn };
}

describe("drawing between ticks", () => {
  it.each([50, 60, 75, 120, 144])("moves the boat evenly at %i Hz", (rate) => {
    const { drawn } = sail(rate, 1300);
    const under = drawn.filter((at) => at.tick > 1100);
    const moves = under.slice(1).map((at, i) => Math.hypot(at.x - under[i].x, at.z - under[i].z));
    const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
    expect(mean * rate).toBeGreaterThan(0.5);
    // Speeding up and slowing down over these three seconds is hers; standing still for a frame is not.
    for (let i = 1; i < moves.length; i++) expect(Math.abs(moves[i] - moves[i - 1])).toBeLessThan(0.1 * mean);
  });

  it("leaves the race exactly as an undrawn one", () => {
    const { race } = sail(144, 1300);
    const { race: plain } = sail(60, 1300, false);
    expect(fleet(race)).toEqual(fleet(plain));
    expect(race.pass).toEqual(plain.pass);
  });

  it("turns the short way through north and rolls with the heel", () => {
    const boat = { ...makeBoat(), heading: 359, heel: 10 }, state = { tick: 1 };
    const glide = new Glide();
    glide.note(state, [boat]);
    Object.assign(boat, { heading: 1, heel: 12 });
    state.tick = 2;
    glide.note(state, [boat]);
    expect(glide.place(state, [boat], 0.25)).toBeCloseTo(1.25);
    expect(boat.heading).toBeCloseTo(359.5);
    expect(boat.heel).toBeCloseTo(10.5);
    glide.restore();
    expect([boat.heading, boat.heel]).toEqual([1, 12]);
  });

  it("does not draw a boat on her way to somewhere she was put", () => {
    const boat = makeBoat(), state = { tick: 1 };
    const glide = new Glide();
    glide.note(state, [boat]);
    boat.x += 40;
    state.tick = 2;
    glide.note(state, [boat]);
    const { x } = boat;
    glide.place(state, [boat], 0.5);
    expect(boat.x).toBe(x);
  });

  // Found by the browser tests, which set the boat's heading between frames: a frame with no step in it put the old one back.
  it("keeps a change made to a boat between steps", () => {
    const boat = makeBoat(), state = { tick: 1 };
    const glide = new Glide();
    glide.note(state, [boat]);
    boat.x += 0.03;
    state.tick = 2;
    glide.note(state, [boat]);
    glide.place(state, [boat], 0.4);
    glide.restore();
    boat.heading = 120;
    // Two more frames before the next step.
    for (const fraction of [0.6, 0.9]) {
      glide.place(state, [boat], fraction);
      expect(boat.heading).toBe(120);
      glide.restore();
      expect(boat.heading).toBe(120);
    }
  });

  it("does not join a race to the one before it, or a replay to where it jumped from", () => {
    const boat = makeBoat(), state = { tick: 10 };
    const glide = new Glide();
    glide.note(state, [boat]);
    boat.x += 0.5;
    state.tick = 40;
    glide.note(state, [boat]);
    const { x } = boat;
    glide.place(state, [boat], 0.5);
    expect(boat.x).toBe(x);
    glide.restore();
    // Another race, not yet noted, is drawn as it stands.
    const other = { tick: 40 }, theirs = makeBoat();
    expect(glide.place(other, [theirs], 0.5)).toBe(40);
    expect(theirs).toEqual(makeBoat());
  });

  // Found in review: once a race is over its clock stops, but the boats sail on. Everything drawn from the race's time,
  // such as the rowers' stroke, went back a tick at every step.
  it("lets the boats sail on after the race without shaking its stopped clock", () => {
    const boat = makeBoat(), state = { tick: 899 };
    const glide = new Glide();
    glide.note(state, [boat]);
    state.tick = 900;
    glide.note(state, [boat]);
    let last = glide.place(state, [boat], 0.5);
    expect(last).toBeCloseTo(899.5);
    glide.restore();
    for (let step = 0; step < 5; step++) {
      const { x } = boat;
      boat.x += 0.03;
      glide.note(state, [boat]);
      for (const fraction of [0, 0.5, 0.99]) {
        const tick = glide.place(state, [boat], fraction);
        expect(tick).toBeGreaterThanOrEqual(last);
        expect(tick).toBeLessThanOrEqual(900);
        expect(boat.x).toBeCloseTo(x + 0.03 * fraction);
        glide.restore();
        last = tick;
      }
    }
    expect(last).toBe(900);
  });
});
