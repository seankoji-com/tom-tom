// Physics 7: the lee of a sail in every race above Easy, puffs on Hard, and bearing away.
import { describe, expect, it } from "vitest";
import { RIVER_COURSE, SPRINT } from "../src/sim/boat";
import { PUFF, puff } from "../src/sim/gusts";
import { unit } from "../src/sim/math";
import { fleetInput } from "../src/sim/pilot";
import {
  applyEvent, castsShadows, createRace, LIVE_PHYSICS, stepRace, TICK_RATE, type Assistance, type Physics, type RaceOptions, type RaceState,
} from "../src/sim/race";

const live = (options: RaceOptions = {}) =>
  createRace({ physics: LIVE_PHYSICS, assistance: "club", course: SPRINT, trafficRoll: 0.5, runOut: true, ...options });

/** Puts the first rival two metres straight upwind of the sailor and sails one tick. */
function blanketed(state: RaceState, phase: 0 | 1 = 1) {
  const upwind = unit(state.wind.from), { boat, rivals: [rival] } = state;
  Object.assign(boat, { x: 40, z: 0, phase });
  Object.assign(rival, { x: 40 + 2 * upwind.x, z: 2 * upwind.z });
  stepRace(state);
  return state;
}

describe("the lee of another sail (physics 7)", () => {
  it("takes the breeze in every race but an Easy one, and in club races at any level", () => {
    for (const assistance of ["club", "expert"] as Assistance[]) {
      const { boat, wind } = blanketed(live({ assistance }));
      expect(boat.windShadow).toBeGreaterThan(0.5);
      expect(boat.shadowedBy).toBe(1);
      expect(boat.wind).toBeLessThan(wind.speed * 0.8);
    }
    expect(blanketed(live({ assistance: "fun" })).boat.windShadow).toBe(0);
    expect(castsShadows({ startMode: "club", assistance: "fun" })).toBe(true);
    expect(castsShadows({ startMode: "learn", assistance: "expert", physics: 7, freeSail: true })).toBe(false);
  });

  it("leaves a boat that has not started yet in clear air, but for club races", () => {
    expect(blanketed(live(), 0).boat.windShadow).toBe(0);
    expect(blanketed(live({ startMode: "club" }), 0).boat.windShadow).toBeGreaterThan(0.5);
  });

  it("leaves races recorded before it in clear air", () => {
    expect(blanketed(live({ physics: 6 })).boat.windShadow).toBe(0);
  });
});

describe("puffs (physics 7)", () => {
  it("breathe a few per cent about the patch, never the same everywhere at once", () => {
    let sum = 0, most = 0, apart = 0;
    for (let i = 0; i < 4000; i++) {
      const here = puff(i * 0.05, 0, 0) - 1;
      sum += here;
      most = Math.max(most, Math.abs(here));
      apart = Math.max(apart, Math.abs(here - (puff(i * 0.05, 12, 0) - 1)));
    }
    expect(Math.abs(sum / 4000)).toBeLessThan(0.002);
    expect(most).toBeGreaterThan(0.8 * PUFF);
    expect(most).toBeLessThanOrEqual(PUFF);
    expect(apart).toBeGreaterThan(0.5 * PUFF);
  });

  it("are felt on Hard only", () => {
    const change = (assistance: Assistance, physics: Physics) => {
      const state = createRace({ physics, assistance, freeWind: 9 });
      const felt: number[] = [];
      for (let i = 0; i < 4 * TICK_RATE; i++) {
        stepRace(state);
        felt.push(state.boat.wind);
      }
      return Math.max(...felt) - Math.min(...felt);
    };
    expect(change("club", 7)).toBe(0);
    expect(change("expert", 7)).toBeGreaterThan(0.6);
    expect(change("expert", 7)).toBeGreaterThan(change("expert", 6));
  });
});

describe("bearing away (physics 7)", () => {
  /** Seconds of a held key to turn from a close reach to nearly dead downwind. */
  function seconds(physics: Physics, eased: boolean) {
    const state = createRace({ freeWind: 9, assistance: "club", physics });
    const { boat } = state;
    for (let i = 0; i < 180; i++) stepRace(state);
    Object.assign(boat, { heading: boat.from + 60, speed: 2, sheet: eased ? 0.5 : 0, tack: "port" });
    applyEvent(state, { tick: state.tick, type: "down", key: "ArrowRight" });
    const from = state.tick;
    while (((boat.heading - boat.from + 540) % 360) - 180 < 165 && state.tick - from < 20 * TICK_RATE) {
      if (Math.abs(boat.heading - boat.from) > 179) break;
      stepRace(state);
    }
    return (state.tick - from) / TICK_RATE;
  }

  it("takes her round sooner than before, and sooner still with the sheet eased", () => {
    const before = seconds(6, true), now = seconds(7, true);
    expect(now).toBeLessThan(before - 0.4);
    expect(now).toBeGreaterThan(2);
    expect(now).toBeLessThan(seconds(7, false));
  });

  it("does nothing for a boat heading up, or for the rivals", () => {
    const up = (physics: Physics) => {
      const state = createRace({ freeWind: 9, assistance: "club", physics });
      applyEvent(state, { tick: 0, type: "down", key: "ArrowLeft" });
      for (let i = 0; i < 50; i++) stepRace(state);
      return state.boat.heading;
    };
    expect(up(7)).toBeCloseTo(up(6), 9);
    expect(live().rivals.every(rival => !rival.helm7)).toBe(true);
  });
});

describe("a whole race at physics 7", () => {
  // The Full river was measured too (26 December 2026): 20 of 20 home, the middle boat 2.3% later than at physics 6.
  it.each([["Normal", "club"], ["Hard", "expert"]] as const)(
    "sees a Sprint's fleet home in about the time it took before, %s", (_, assistance) => {
      const home = (physics: Physics) => {
        const state = createRace({ physics, assistance, course: SPRINT, trafficRoll: 0.5, runOut: true });
        while (state.mode === "sailing" && state.tick < 900 * TICK_RATE) stepRace(state);
        const times = state.rivals.map(rival => rival.finishTime).filter(time => time !== null).sort((a, b) => a - b);
        return { home: times.length, middle: times[Math.floor(times.length / 2)] ?? Infinity };
      };
      const before = home(6), now = home(7);
      expect(now.home).toBeGreaterThanOrEqual(before.home - 1);
      expect(now.middle / before.middle).toBeLessThan(1.08);
      expect(now.middle / before.middle).toBeGreaterThan(0.92);
    }, 20_000);

  it("can still be started and sailed by the game's own pilot", () => {
    const state = live({ course: RIVER_COURSE });
    for (let i = 0; i < 60 * TICK_RATE; i++) {
      const { turn } = fleetInput(state, 0);
      for (const [key, want] of [["ArrowLeft", turn < -0.3], ["ArrowRight", turn > 0.3]] as const) {
        if (want !== state.held.has(key)) applyEvent(state, { tick: state.tick, type: want ? "down" : "up", key });
      }
      stepRace(state);
    }
    expect(state.startTime).not.toBeNull();
    expect(state.boat.recover).toBeLessThanOrEqual(0);
  }, 20_000);
});
