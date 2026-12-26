// Physics 6: the progressive helm, the rolling start, the crash-gybe lurch and the room kept between hulls.
import { describe, expect, it } from "vitest";
import { coachingTip } from "../src/hud";
import { courseHeading, RIVER_COURSE, SPRINT, type Course } from "../src/sim/boat";
import { fleetInput } from "../src/sim/pilot";
import { slowBite } from "../src/sim/helm";
import { difference } from "../src/sim/math";
import { applyEvent, COUNTDOWN_SECONDS, createRace, LIVE_PHYSICS, racePlace, stepRace, TICK_RATE, type Physics, type RaceState } from "../src/sim/race";
import { capsuleContact } from "../src/sim/rules";

const run = (state: RaceState, ticks: number) => { for (let i = 0; i < ticks; i++) stepRace(state); };
const press = (state: RaceState, type: "down" | "up", key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" = "ArrowRight") =>
  applyEvent(state, { tick: state.tick, type, key });

describe("physics 6 helm", () => {
  const sailing = () => {
    const state = createRace({ freeWind: 9, assistance: "club", physics: 6 });
    run(state, 240);
    return state;
  };

  it("gives a tap a small correction and builds a held key to full lock", () => {
    const state = sailing();
    press(state, "down");
    const first = state.boat.steer;
    expect(first).toBeGreaterThan(0.1);
    expect(first).toBeLessThan(0.35);
    run(state, 15);
    expect(state.boat.steer - first).toBeLessThan(0.3);
    run(state, 45);
    expect(state.boat.steer).toBe(1);
  });

  it("eases back to the middle once let go, inside a quarter of a second", () => {
    const state = sailing();
    press(state, "down");
    run(state, 60);
    press(state, "up");
    run(state, 1);
    expect(state.boat.steer).toBeGreaterThan(0.8);
    run(state, 14);
    expect(state.boat.steer).toBe(0);
  });

  it("bites more when slow and no more at speed", () => {
    expect(slowBite(0.3)).toBeGreaterThan(8);
    expect(slowBite(1.6)).toBe(0);
  });
});

describe("physics 6 start", () => {
  it.each(["learn", "club"] as const)("starts every %s boat sailing on a drawing tack", startMode => {
    const state = createRace({ startMode, physics: 6, course: SPRINT });
    for (const boat of [state.boat, ...state.rivals]) {
      expect(boat.trimState).toBe("drawing");
      expect(boat.speed).toBeGreaterThan(0.75);
      expect(Math.abs(difference(boat.heading, boat.from))).toBeGreaterThan(60);
    }
  });

  const key = (state: RaceState, name: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown", want: boolean) => {
    if (want !== state.held.has(name)) press(state, want ? "down" : "up", name);
  };
  const live = (course: Course, physics: Physics = LIVE_PHYSICS) =>
    createRace({ physics, assistance: "club", course, trafficRoll: 0.5, runOut: true });
  const crossed = (state: RaceState) => state.tick >= 60 * TICK_RATE || state.startTime !== null;

  it.each([0.7, 0.9, 1.2])("turns a %s s hold of the key into a start within three seconds", hold => {
    for (const react of [0.5, 1, 2, 4]) {
      const state = live(SPRINT);
      while (!crossed(state)) {
        key(state, "ArrowLeft", state.tick >= react * TICK_RATE && state.tick < (react + hold) * TICK_RATE);
        stepRace(state);
        expect(state.sailors[0].recalled).toBe(false);
      }
      expect(state.startTime, `reacting at ${react} s`).toBeLessThan(3);
    }
  });

  it("stops a held key on the course before the start, and lets a second press go higher", () => {
    const state = live(SPRINT);
    press(state, "down", "ArrowLeft");
    run(state, 5 * TICK_RATE);
    expect(Math.abs(difference(courseHeading, state.boat.heading))).toBeLessThan(8);
    press(state, "up", "ArrowLeft");
    run(state, 30);
    const settled = state.boat.heading;
    press(state, "down", "ArrowLeft");
    run(state, 60);
    expect(difference(settled, state.boat.heading)).toBeGreaterThan(10);
  });

  // A child doing what the coach says, a moment after it says it.
  it.each([["Sprint", SPRINT], ["Full river", RIVER_COURSE]] as const)("starts a sailor who follows the coach late, %s", (_, course) => {
    for (const begin of [1, 2]) for (const lag of [0.35, 0.5]) {
      const state = live(course);
      const tips: string[] = [];
      while (!crossed(state)) {
        tips.push(coachingTip(state));
        const seen = state.tick < begin * TICK_RATE ? "" : tips[Math.max(0, state.tick - Math.round(lag * TICK_RATE))];
        key(state, "ArrowRight", /^Hold →|^Steer right/.test(seen));
        key(state, "ArrowLeft", /^Hold ←|^Steer left/.test(seen));
        stepRace(state);
        expect(state.sailors[0].recalled).toBe(false);
      }
      expect(state.startTime, `beginning at ${begin} s, ${lag} s behind`).toBeLessThan(3);
    }
  });

  /** Places at 18 and 45 seconds after the horn in the 21-boat race, sailing by the game's own pilot or not at all. */
  function fleetPlaces(piloted: boolean) {
    const state = live(RIVER_COURSE);
    const places: number[] = [];
    while (state.tick < (COUNTDOWN_SECONDS + 45) * TICK_RATE) {
      if (piloted) {
        const input = fleetInput(state, 0);
        key(state, "ArrowLeft", input.turn < -0.3);
        key(state, "ArrowRight", input.turn > 0.3);
        key(state, "ArrowUp", (input.sheet ?? 0) < 0);
        key(state, "ArrowDown", (input.sheet ?? 0) > 0);
      }
      stepRace(state);
      const since = state.tick / TICK_RATE - COUNTDOWN_SECONDS;
      if (since === 18 || since === 45) places.push(racePlace(state));
    }
    return { places, start: state.startTime };
  }

  it("leaves an untouched boat behind the 21-boat fleet, and rivals there to be beaten by sailing", () => {
    const idle = fleetPlaces(false), sailed = fleetPlaces(true);
    expect(idle.start).toBeNull();
    for (const place of idle.places) expect(place).toBeGreaterThanOrEqual(14);
    expect(sailed.start).toBeLessThan(5);
    for (const [i, place] of sailed.places.entries()) expect(place).toBeLessThan(idle.places[i] - 5);
  }, 20_000);

  it("leaves older races waiting side-on at the line", () => {
    const state = createRace({ physics: 5, course: SPRINT });
    expect(state.boat.speed).toBe(0.35);
    expect(state.boat.helm6).toBeUndefined();
  });
});

describe("physics 6 contact", () => {
  it("eases hulls apart before they touch, and not in older races", () => {
    const gap = (physics: Physics) => {
      const state = createRace({ physics, course: SPRINT });
      const [rival] = state.rivals;
      // Alongside, a little clear of touching.
      Object.assign(state.boat, { x: 0, z: 0, heading: 90, speed: 0 });
      Object.assign(rival, { x: 0, z: -1.45, heading: 90, speed: 0 });
      expect(capsuleContact(state.boat, rival)).toBeNull();
      stepRace(state);
      return { room: capsuleContact(state.boat, rival, 0.3)?.depth ?? 0 };
    };
    expect(gap(6).room).toBeLessThan(gap(5).room);
  });
});

describe("physics 6 crash gybe", () => {
  function swing(physics: Physics) {
    const state = createRace({ freeWind: 9, assistance: "club", physics });
    Object.assign(state.boat, { heading: state.boat.from + 165, sheet: 1, speed: 1.6 });
    run(state, 240);
    const old = state.log.length;
    press(state, "down");
    let before = 0, most = 0, ticks = 0;
    for (let i = 0; i < 400 && ticks < 60; i++) {
      if (!ticks) before = state.boat.heel;
      stepRace(state);
      if (state.log.slice(old).some(entry => entry.signal === "crash-gybe")) {
        if (!ticks) press(state, "up");
        ticks++;
        most = Math.max(most, Math.abs(state.boat.heel - before));
        expect(state.boat.recover).toBeLessThanOrEqual(0);
      }
    }
    return { most, ticks };
  }
  it("lurches where the older race barely rocks, without capsizing", () => {
    const now = swing(6);
    expect(now.ticks).toBe(60);
    expect(now.most).toBeGreaterThan(12);
    expect(now.most).toBeLessThan(45);
    expect(now.most).toBeGreaterThan(swing(5).most);
  });
});
