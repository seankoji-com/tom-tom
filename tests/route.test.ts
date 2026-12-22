// The route map's record of the race: every boat's track from the gun to her finish, and how it is framed.
import { describe, expect, it } from "vitest";
import { finishLine, fromLine, markPoint, RACE_MARKS } from "../src/sim/boat";
import { createRace, stepRace, TICK_RATE } from "../src/sim/race";
import { ROUTE_EVERY, RouteLog, trackAt, type RouteTrack } from "../src/route/log";
import { routeLayout } from "../src/route/map";

/** A finish card's worth of race: a few seconds of racing, then the sailor put a metre short of the line. */
function raceHome() {
  const race = createRace({ gusts: false });
  const log = new RouteLog();
  for (let i = 0; i < 40 * TICK_RATE && race.mode === "sailing"; i++) {
    stepRace(race);
    log.observe(race);
  }
  return { race, log };
}

describe("the route log", () => {
  it("starts every boat's track at the gun and keeps a position four times a second", () => {
    const { race, log } = raceHome();
    expect(log.startTick).not.toBeNull();
    expect(log.tracks).toHaveLength(1 + race.rivals.length);
    for (const track of log.tracks) {
      expect(track.ticks[0]).toBe(log.startTick);
      for (let i = 1; i < track.ticks.length; i++) expect(track.ticks[i] - track.ticks[i - 1]).toBe(ROUTE_EVERY);
    }
    // Nothing from the pre-start: the countdown was over at the first kept position.
    expect(log.startTick).toBeGreaterThan(0);
  });

  it("ends a boat's track where she crosses the line, though she sails on", () => {
    const race = createRace({ gusts: false, runOut: true });
    const log = new RouteLog();
    while (race.countdown > 0) { stepRace(race); log.observe(race); }
    const line = finishLine(race.boat.course);
    Object.assign(race.boat, { x: line.centre.x - Math.sin(line.heading * Math.PI / 180) * 3, z: line.centre.z - Math.cos(line.heading * Math.PI / 180) * 3,
      phase: 2, leg: 99, heading: line.heading, speed: 2 });
    for (let i = 0; i < 20 * TICK_RATE; i++) { stepRace(race); log.observe(race); }
    expect(race.boat.finished).toBe(true);
    const track = log.tracks[0];
    expect(track.done).toBe(true);
    expect(track.home).toBe(true);
    const last = { x: track.xs.at(-1)!, z: track.zs.at(-1)! };
    expect(fromLine(line, last).past).toBeGreaterThanOrEqual(0);
    expect(fromLine(line, last).past).toBeLessThan(0.2);
    // She has sailed well on since.
    expect(fromLine(line, race.boat).past).toBeGreaterThan(20);
  });

  it("closes every track when the race closes", () => {
    const { race, log } = raceHome();
    race.mode = "finished";
    stepRace(race);
    log.observe(race);
    expect(log.tracks.every(track => track.done)).toBe(true);
    expect(log.tracks.every(track => track.ticks.at(-1) === race.tick)).toBe(true);
    // Boats still out there when the race closed did not get home, so the map keeps them marked.
    expect(log.tracks.every(track => !track.home)).toBe(true);
  });

  it("finds a boat between kept positions", () => {
    const track: RouteTrack = { ticks: [0, 10, 20], xs: [0, 10, 10], zs: [0, 0, 20], done: true };
    expect(trackAt(track, -5)).toMatchObject({ x: 0, z: 0 });
    expect(trackAt(track, 5)).toMatchObject({ x: 5, z: 0, index: 0 });
    expect(trackAt(track, 15)).toMatchObject({ x: 10, z: 10, index: 1 });
    expect(trackAt(track, 99)).toMatchObject({ x: 10, z: 20, index: 2 });
  });
});

describe("the route map's framing", () => {
  it("fits every mark and track inside the insets, north up", () => {
    const { race, log } = raceHome();
    const insets = { top: 100, right: 20, bottom: 50, left: 20 };
    const layout = routeLayout({ course: race.boat.course, wind: race.wind, log }, 800, 420, insets);
    const points = [...RACE_MARKS.map(markPoint), ...log.tracks.flatMap(t => t.xs.map((x, i) => ({ x, z: t.zs[i] })))];
    for (const p of points) {
      expect(layout.x(p)).toBeGreaterThanOrEqual(insets.left - 1e-6);
      expect(layout.x(p)).toBeLessThanOrEqual(800 - insets.right + 1e-6);
      expect(layout.y(p)).toBeGreaterThanOrEqual(insets.top - 1e-6);
      expect(layout.y(p)).toBeLessThanOrEqual(420 - insets.bottom + 1e-6);
    }
    // North is up and east is right.
    expect(layout.y({ x: 0, z: 10 })).toBeLessThan(layout.y({ x: 0, z: 0 }));
    expect(layout.x({ x: 10, z: 0 })).toBeGreaterThan(layout.x({ x: 0, z: 0 }));
    const back = layout.world(layout.x({ x: 12, z: -7 }), layout.y({ x: 12, z: -7 }));
    expect(back.x).toBeCloseTo(12, 6);
    expect(back.z).toBeCloseTo(-7, 6);
  });
});
