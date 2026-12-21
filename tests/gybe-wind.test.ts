import { describe, expect, it } from "vitest";
import { CoachMemory, updateCoach } from "../src/coach/rules";
import { coachingTip, gybeWarning } from "../src/hud";
import { coursePoint, makeBoat, type Course } from "../src/sim/boat";
import { classifyGybe, crashGybe } from "../src/sim/gybe";
import { unit } from "../src/sim/math";
import { fleetInput } from "../src/sim/pilot";
import { boatName, createRace, stepRace, TICK, type Assistance, type StartMode } from "../src/sim/race";
import { windShadowAt } from "../src/sim/wind-shadow";

function soloGybe(startMode: StartMode, side: -1 | 1, sheet = 1, weight = -side) {
  const race = createRace({ startMode, series: { results: [[null], [null]] } });
  race.countdown = 0;
  race.tick = 3600;
  race.rivals.forEach(boat => { boat.finished = true; });
  const { boat } = race;
  Object.assign(boat, { heading: 210 + 4 * side, boom: 0.01 * side, steer: side, sheet, weight });
  return race;
}

describe("gybes", () => {
  it("requires a boom crossing on a run, and both sheet and weight control", () => {
    const boat = { ...makeBoat(), heading: 215, boom: -0.1, sheet: 0.5, weight: 0.35 };
    const before = { heading: 214, boom: 0.05 };
    expect(classifyGybe(before, boat)).toBe("gybe");
    expect(classifyGybe({ ...before, boom: 0 }, boat, 1)).toBe("gybe");
    expect(classifyGybe(before, { ...boat, sheet: 0.9 })).toBe("crash-gybe");
    expect(classifyGybe(before, { ...boat, weight: -0.35 })).toBe("crash-gybe");
    expect(classifyGybe(before, { ...boat, boom: 0.15 })).toBeNull();
    expect(classifyGybe({ ...before, heading: 31 }, { ...boat, heading: 28 })).toBeNull();
  });

  it.each([-1, 1] as const)("rolls onto the new leeward side when turning %d", side => {
    const race = soloGybe("club", side);
    stepRace(race);
    expect(race.log.at(-1)?.signal).toBe("crash-gybe");
    expect(Math.sign(race.boat.heel)).toBe(-side);
    expect(Math.sign(race.boat.gybeRoll)).toBe(-side);
    expect(Math.abs(race.boat.heel)).toBeGreaterThan(30);
    expect(race.boat.speed).toBeLessThan(1.65);
  });

  it("hits harder when the sheet is eased, the wind is stronger or the turn is faster", () => {
    function kick(sheet: number, wind: number, turn: number) {
      const boat = { ...makeBoat(), boom: -0.1, heading: 215, weight: -0.35, sheet, wind };
      crashGybe(boat, { boom: 0.05, heading: 215 - turn * TICK }, TICK, true);
      return Math.abs(boat.heel);
    }
    expect(kick(1, 9, 25)).toBeGreaterThan(kick(0.6, 9, 25));
    expect(kick(1, 9, 25)).toBeGreaterThan(kick(1, 7, 25));
    expect(kick(1, 9, 25)).toBeGreaterThan(kick(1, 9, 10));
  });

  it.each([
    { startMode: "club", shift: false, capsized: true },
    { startMode: "club", shift: true, capsized: false },
    { startMode: "learn", shift: false, capsized: false },
  ] as const)("has capsize=$capsized after a $startMode crash with weight moved=$shift", ({ startMode, shift, capsized }) => {
    const race = soloGybe(startMode, 1, 1, -0.42);
    stepRace(race);
    expect(race.log.at(-1)?.signal).toBe("crash-gybe");
    race.held.add("c");
    race.held.add(shift ? "d" : "a");
    for (let i = 0; i < 120; i++) stepRace(race);
    expect(race.log.some(event => event.text.startsWith("Tom Tom capsized"))).toBe(capsized);
  });

  it("coaches a crash gybe and praises a controlled gybe", () => {
    const crashing = soloGybe("learn", 1);
    const controlled = soloGybe("club", 1, 0.5, 0.6);
    stepRace(crashing);
    stepRace(controlled);
    expect(updateCoach(crashing, new CoachMemory())?.say).toContain("sheet in before the gybe");
    expect(updateCoach(controlled, new CoachMemory())?.say).toContain("Nice gybe!");
    expect(controlled.boat.gybeRoll).toBe(0);
    expect(Math.abs(controlled.boat.heel)).toBeLessThan(2);
  });

  it("shows the immediate crash warning during a Club penalty turn", () => {
    const race = soloGybe("club", 1);
    race.sailors[0].penalty = { cleared: true, direction: 1, degrees: 30 };
    stepRace(race);
    expect(coachingTip(race)).toBe("Crash gybe! Sheet in and get your weight across as the boom comes over.");
    race.announcementTime = 0;
    expect(coachingTip(race)).toContain("Penalty turn.");
  });
});

describe("fair crash gybes (physics 4)", () => {
  /** A Club race gybing on the next step at physics 4, at a difficulty, with the sheet and weight given. */
  function fairGybe(assistance: Assistance, side: -1 | 1, sheet: number, weight = -side) {
    const race = createRace({ startMode: "club", assistance, physics: 4, series: { results: [[null], [null]] } });
    race.countdown = 0;
    race.tick = 3600;
    race.rivals.forEach(boat => { boat.finished = true; });
    Object.assign(race.boat, { heading: 210 + 4 * side, boom: 0.01 * side, steer: side, sheet, weight });
    return race;
  }
  const lastGybe = (race: ReturnType<typeof fairGybe>) =>
    race.log.filter(e => e.gybeBoat === 0 && (e.signal === "gybe" || e.signal === "crash-gybe")).at(-1);

  it("asks of each sailor only what they control", () => {
    const boat = { ...makeBoat(), heading: 215, boom: -0.1, sheet: 0.9, weight: -0.35 };
    const before = { heading: 214, boom: 0.05 };
    // Easy: the crew has the sheet, so any gybe is clean.
    expect(classifyGybe(before, boat, undefined, "never")).toBe("gybe");
    // Normal and Hard: only the sheet counts, wherever the boat has seated her.
    expect(classifyGybe(before, boat, undefined, "sheet")).toBe("crash-gybe");
    expect(classifyGybe(before, { ...boat, sheet: 0.5 }, undefined, "sheet")).toBe("gybe");
    // Unassisted (and the gybe lesson): sheet and weight, as before.
    expect(classifyGybe(before, { ...boat, sheet: 0.5 }, undefined, "full")).toBe("crash-gybe");
  });

  it.each([-1, 1] as const)("never crash-gybes on Easy, where the crew lets the sheet right out (turning %d)", side => {
    const race = fairGybe("fun", side, 0.96);
    stepRace(race);
    expect(lastGybe(race)?.signal).toBe("gybe");
    expect(race.boat.gybeRoll).toBe(0);
  });

  it("on Normal, a gybe with the sheet in is clean wherever the boat has seated her", () => {
    // Her weight still on the old side as the boom comes over.
    const race = fairGybe("club", 1, 0.5, -0.42);
    stepRace(race);
    expect(lastGybe(race)?.signal).toBe("gybe");
  });

  it.each([-1, 1] as const)("on Normal, a gybe with the sheet out is a short knock, not a capsize (turning %d)", side => {
    const race = fairGybe("club", side, 1);
    const speed = race.boat.speed;
    stepRace(race);
    expect(lastGybe(race)?.signal).toBe("crash-gybe");
    expect(race.announcement).toBe("Crash gybe! Sheet in before you gybe.");
    expect(race.boat.gybeRoll).toBe(0);
    expect(Math.abs(race.boat.heel)).toBeLessThan(20);
    expect(race.boat.speed).toBeGreaterThan(speed * 0.9);
    for (let i = 0; i < 180; i++) stepRace(race);
    expect(race.log.some(event => event.text.startsWith("Tom Tom capsized"))).toBe(false);
  });

  it("warns on a run with the sheet out, on every level but Easy and in free sailing too", () => {
    const warning = (assistance: Assistance, sheet: number, offWind = 175, freeWind?: number) => {
      const race = createRace({ startMode: freeWind ? "learn" : "club", assistance, physics: 4, freeWind });
      race.countdown = 0;
      race.announcementTime = 0;
      Object.assign(race.boat, { heading: (race.boat.from + offWind) % 360, sheet });
      return { tip: freeWind ? gybeWarning(race) : coachingTip(race), line: gybeWarning(race) };
    };
    // Normal and Hard show it in the tip the player sees; Hard has no coach, so it can't come from the coach.
    expect(warning("club", 0.96).tip).toContain("If you gybe, sheet in first");
    expect(warning("expert", 0.96).tip).toContain("If you gybe, sheet in first");
    expect(warning("club", 0.96, 175, 9).tip).toContain("If you gybe, sheet in first");
    // Not on Easy, not once the sheet is in, and not on a broad reach, where no gybe can happen.
    expect(warning("fun", 0.96).line).toBe("");
    expect(warning("club", 0.5).line).toBe("");
    expect(warning("club", 0.96, 130).line).toBe("");
  });

  it.each([-1, 1] as const)("warns early enough to sheet in when turning straight from a broad reach into a gybe (%d)", side => {
    // Normal, on a broad reach with the sheet eased for it, turning hard away from the wind into a gybe.
    const race = createRace({ startMode: "club", assistance: "club", physics: 4, series: { results: [[null], [null]] } });
    race.countdown = 0;
    race.rivals.forEach(boat => { boat.finished = true; });
    Object.assign(race.boat, { heading: (race.boat.from + 180 - side * 50 + 360) % 360, sheet: 0.96, speed: 2 });
    race.boat.boom = side * Math.abs(race.boat.boom || 0.5);
    const bearAway = side > 0 ? "ArrowRight" : "ArrowLeft";
    race.held.add(bearAway);
    let warnedAt: number | null = null;
    let gybe: string | undefined;
    for (let i = 0; i < 10 * 60 && !gybe; i++) {
      stepRace(race);
      race.announcementTime = 0;
      if (warnedAt === null && coachingTip(race).includes("If you gybe, sheet in first")) warnedAt = race.tick;
      // A quarter of a second to react, then sheet in while still turning.
      if (warnedAt !== null && race.tick - warnedAt >= 15) race.held.add("ArrowUp");
      gybe = race.log.find(e => e.gybeBoat === 0 && (e.signal === "gybe" || e.signal === "crash-gybe"))?.signal;
    }
    expect(warnedAt).not.toBeNull();
    expect(gybe).toBe("gybe");
  });

  it("replays races recorded before physics 4 as they were sailed", () => {
    // Easy at versions 2 and 3 crash-gybed with the crew's sheet out, and still does on replay.
    for (const physics of [undefined, 2, 3] as const) {
      const race = createRace({ startMode: "club", assistance: "fun", physics, series: { results: [[null], [null]] } });
      race.countdown = 0;
      race.tick = 3600;
      race.rivals.forEach(boat => { boat.finished = true; });
      Object.assign(race.boat, { heading: 214, boom: 0.01, steer: 1, sheet: 0.96, weight: -1 });
      stepRace(race);
      expect(race.log.find(e => e.gybeBoat === 0)?.signal).toBe("crash-gybe");
    }
  });
});

describe("dirty air", () => {
  const origin = { x: 0, z: 0 };

  it("widens downwind, fades along and across the cone, and ends after 4.5 hull lengths", () => {
    const strength = (x: number, z: number) => windShadowAt({ x, z }, origin, 0);
    expect(strength(0, -2)).toBeGreaterThan(strength(0, -6));
    expect(strength(0, -6)).toBeGreaterThan(strength(1, -6));
    expect(strength(1, -6)).toBeGreaterThan(0);
    expect(strength(1, -1)).toBe(0);
    expect(strength(2, 0)).toBe(0);
    expect(strength(0, 2)).toBe(0);
    expect(strength(0, -11)).toBe(0);
    expect(windShadowAt({ x: 4, z: 0 }, origin, 270)).toBeCloseTo(strength(0, -4));
  });

  function fleet(startMode: StartMode, inShadow: boolean) {
    const race = createRace({ startMode, gusts: false });
    race.countdown = 0;
    race.tick = 3600;
    Object.assign(race.boat, makeBoat(null, race.boat.course), origin);
    const windward = unit(race.wind.from + (inShadow ? 0 : 90));
    Object.assign(race.rivals[1], { x: windward.x * 4, z: windward.z * 4 });
    // Only rival 1 takes part; the rest of the fleet is out of the way.
    race.rivals.forEach((rival, i) => { if (i !== 1) rival.finished = true; });
    return race;
  }

  it("reduces wind and speed only in Club and names the sail casting the shadow", () => {
    const shadowed = fleet("club", true);
    const clear = fleet("club", false);
    const learn = fleet("learn", true);
    [shadowed, clear, learn].forEach(race => stepRace(race));
    expect(learn.boat.windShadow).toBe(0);
    expect(learn.boat.wind).toBe(learn.wind.speed);
    expect(clear.boat.windShadow).toBe(0);
    expect(shadowed.boat.windShadow).toBeGreaterThan(0.5);
    expect(shadowed.boat.shadowedBy).toBe(2);
    expect(shadowed.boat.wind).toBeLessThan(clear.boat.wind);
    expect(shadowed.boat.speed).toBeLessThan(clear.boat.speed);
    // The coach names the club boat casting the shadow.
    const source = boatName(shadowed.rivals[1]);
    expect(source).toBe(shadowed.rivals[1].entry?.name);
    expect(coachingTip(shadowed)).toContain(`${source}'s dirty air`);
    const memory = new CoachMemory();
    expect(updateCoach(shadowed, memory)).toBeNull();
    shadowed.tick += 37;
    expect(updateCoach(shadowed, memory)?.say).toContain(`${source}'s dirty air`);
    shadowed.rivals[1].recover = 1;
    stepRace(shadowed);
    expect(shadowed.boat.windShadow).toBe(0);
    expect(shadowed.boat.shadowedBy).toBeNull();
  });

  it("makes a Club rival steer out of a shadow and sometimes cover a boat behind", () => {
    // On a fetch to a mark 55° off the wind (the old lap course's top mark), where the rival sails its course
    // rather than close-hauled: covering only changes the heading of a boat that can still point higher.
    const fetch: Course = { marks: [{ name: "top mark", along: 48, across: 6.5, facing: 1 }], laps: 1 };
    const race = createRace({ startMode: "club", course: fetch, gusts: false });
    race.countdown = 0;
    race.rivals.forEach((other, i) => { if (i !== 0) other.finished = true; });
    const rival = race.rivals[0];
    const all = [race.boat, ...race.rivals];
    Object.assign(rival, makeBoat(rival.entry, fetch), coursePoint(22, 2.32), { phase: 1 });
    const upwind = unit(race.wind.from);
    Object.assign(race.boat, makeBoat(null, fetch), { x: rival.x + 4 * upwind.x, z: rival.z + 4 * upwind.z, phase: 1 });
    race.tick = 300;
    expect(fleetInput(race, 1, all).turn).toBeCloseTo(0);
    Object.assign(rival, { windShadow: 0.5, shadowedBy: 0 });
    expect(Math.abs(fleetInput(race, 1, all).turn)).toBeGreaterThan(0.5);

    Object.assign(rival, { windShadow: 0, shadowedBy: null });
    Object.assign(race.boat, coursePoint(21.5, 4.5));
    expect(fleetInput(race, 1, all).turn).toBeCloseTo(0);
    race.tick = 500;
    expect(Math.abs(fleetInput(race, 1, all).turn)).toBeGreaterThan(0.5);
    Object.assign(race.boat, coursePoint(22.5, 4.5));
    expect(fleetInput(race, 1, all).turn).toBeCloseTo(0);
  });
});
