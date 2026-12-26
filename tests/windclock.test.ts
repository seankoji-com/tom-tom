import { localSpeedScale } from "../src/sim/race";
import { describe, expect, it } from "vitest";
import {
  boomAngle, FORE_SPOT, HEEL_PER_WEIGHT, makeBoat, raceSeats, sailForWind, SEATED_HIKE, sheetForWind, type Seats,
} from "../src/sim/boat";
import { fastestReach, polarDrive } from "../src/sim/polar";
import { speedFraction, crewProfile, pointOfSail, profilePath, seatBalance, windClockPose } from "../src/windclock";

describe("points of sail", () => {
  it("tracks settled full speed through gusts, lulls and wind shadow", () => {
    for (const [gust, shadow] of [[1, 0], [1.25, 0], [.75, 0], [1.1, .6]]) {
      let speed = 0;
      for (let i = 0; i < 1200; i++) {
        speed += (2.51 - speed) * (1 - Math.exp(-1.18 / 60));
        speed -= (speed - .16) * shadow * .48 / 60;
        speed += (speed - .16) * (gust - 1) * .6 / 60;
      }
      const scale = localSpeedScale(gust, shadow);
      expect(speed).toBeCloseTo(.16 + 2.35 * scale, 6);
      expect(speedFraction(speed, 1, scale)).toBe(1);
      expect(speedFraction(speed * .94, 1, scale)).toBeCloseTo(.94);
    }
  });
  it("only fills the speedo at the fastest reach for the breeze and crew", () => {
    for (const strength of [.3, 1, 1.8]) {
      const max = .16 + 2.35 * Math.sqrt(strength) * .96;
      expect(speedFraction(max, strength, .96)).toBe(1);
      expect(speedFraction(max * .94, strength, .96)).toBeCloseTo(.94);
      expect(speedFraction(max * .99, strength, .96)).toBeCloseTo(.99);
      expect(speedFraction(max * 1.2, strength, .96)).toBe(1);
    }
  });
  it("keeps a pronounced dip on a dead run", () => {
    expect(polarDrive(180, 9)).toBeCloseTo(.62);
    expect(polarDrive(167, 9) - polarDrive(180, 9)).toBeGreaterThan(.09);
  });

  it("shows the cost of heel and fore-and-aft trim on both tacks", () => {
    const balanced = crewProfile(9, .42, 0, true);
    for (const a of [-95, 95]) {
      expect(balanced(a)).toBeCloseTo(polarDrive(a, 9));
      expect(crewProfile(9, -.8, 0, true)(a)).toBeLessThan(balanced(a));
      expect(crewProfile(9, .42, 1, true)(a)).toBeLessThan(balanced(a));
    }
  });
  it.each([4, 9, 14, 16])("draws one maximum per tack in %i knots", speed => {
    const peak = fastestReach(speed);
    const boat = makeBoat();
    expect(polarDrive(peak, speed)).toBe(1);
    expect(polarDrive(43, speed)).toBe(0);
    const path = profilePath(speed);
    for (const sign of [1, -1]) {
      const rad = sign * peak * Math.PI / 180;
      expect(path).toContain((50 * Math.sin(rad)).toFixed(3) + " " + (-50 * Math.cos(rad)).toFixed(3));
    }
    for (let a = 43.5; a <= 180; a += .5) {
      boat.sheet = sheetForWind(a);
      const drive = sailForWind(boat, a, { speed }, 1/60).drive;
      expect(drive).toBe(polarDrive(-a, speed));
      const previous = polarDrive(a - .5, speed);
      expect(a <= peak ? drive > previous : drive < previous).toBe(true);
    }
  });
  it("moves the fastest reach aft as the breeze builds", () => {
    expect([4, 9, 14, 16].map(fastestReach)).toEqual([90, 97.5, 105, 108]);
  });
  it("aims for the best boom angle, but not through a gybe, when the sheet is held in", () => {
    const boat = { heading: 195, from: 30, boom: 0.54 };
    expect(windClockPose(boat)).toMatchObject({ aim: true, trimmed: false });
    expect(windClockPose(boat, true)).toMatchObject({ aim: false, trimmed: false });
    const eased = { ...boat, boom: boomAngle(sheetForWind(165)) };
    expect(windClockPose(eased)).toMatchObject({ aim: false, trimmed: true });
    expect(windClockPose(eased, true)).toMatchObject({ aim: false, trimmed: false });
  });
  it("names each band the way club coaches do", () => {
    expect(pointOfSail(20)).toBe("No-go zone");
    expect(pointOfSail(48)).toBe("Close hauled");
    expect(pointOfSail(65)).toBe("Close reach");
    expect(pointOfSail(90)).toBe("Beam reach");
    expect(pointOfSail(130)).toBe("Broad reach");
    expect(pointOfSail(160)).toBe("Training run");
    expect(pointOfSail(178)).toBe("Running");
    expect(pointOfSail(-90)).toBe("Beam reach");
  });
});

describe("wind clock pose", () => {
  it("lights the boom only on the correct side within two degrees of ideal trim", () => {
    for (const heading of [120, 300]) {
      const boat = { ...makeBoat(), heading, from: 30 };
      const ideal = windClockPose(boat).idealBoomDeg;
      const lit = (degrees: number) => windClockPose({ ...boat, boom: degrees * Math.PI / 180 }).trimmed;
      expect(lit(ideal)).toBe(true);
      expect(lit(ideal + 1.9)).toBe(true);
      expect(lit(ideal + 2.1)).toBe(false);
      expect(lit(-ideal)).toBe(false);
    }
    const headToWind = { ...makeBoat(), heading: 30, from: 30 };
    headToWind.boom = windClockPose(headToWind).idealBoomDeg * Math.PI / 180;
    expect(windClockPose(headToWind).trimmed).toBe(false);
  });
  it("puts a port-tack boat to the right of the wind and its boom to starboard", () => {
    // Wind from 030°, heading 085°: wind over the port bow, 55° off.
    const pose = windClockPose({ ...makeBoat(), heading: 85, from: 30 });
    expect(pose.boatDeg).toBeCloseTo(55);
    expect(pose.idealBoomDeg).toBeGreaterThan(0);
    expect(pose.name).toBe("Close reach");
    expect(pose.inNoGo).toBe(false);
  });

  it("mirrors on starboard tack", () => {
    const pose = windClockPose({ ...makeBoat(), heading: 335, from: 30 });
    expect(pose.boatDeg).toBeCloseTo(-55);
    expect(pose.idealBoomDeg).toBeLessThan(0);
  });

  it("eases the ideal boom further out as the boat bears away", () => {
    const close = windClockPose({ ...makeBoat(), heading: 80, from: 30 }).idealBoomDeg;
    const beam = windClockPose({ ...makeBoat(), heading: 120, from: 30 }).idealBoomDeg;
    const broad = windClockPose({ ...makeBoat(), heading: 170, from: 30 }).idealBoomDeg;
    expect(beam).toBeGreaterThan(close);
    expect(broad).toBeGreaterThan(beam);
  });

  it("flags the no-go zone", () => {
    expect(windClockPose({ ...makeBoat(), heading: 50, from: 30 }).inNoGo).toBe(true);
  });
});

describe("seat balance", () => {
  const seatSets: [string, (tack: "port" | "starboard") => Seats][] = [
    ["race", (tack) => raceSeats({ tack })],
    ["one-mark race", (tack) => raceSeats({ tack }, 1)],
    ["balance lessons", () => ({ side: [-1, 0, 1], fore: [-FORE_SPOT, 0, FORE_SPOT] })],
    ["seat lessons", () => ({ side: [-1, -SEATED_HIKE, SEATED_HIKE, 1], fore: [-FORE_SPOT, 0, FORE_SPOT] })],
  ];
  // Sitting still in a seat, the heel settles at the sail's heel plus the sailor's weight.
  const settled = (tack: "port" | "starboard", windHeel: number, speed: number, weight: number, fore: number) =>
    ({ tack, windHeel, speed, weight, fore, heel: windHeel + weight * HEEL_PER_WEIGHT });

  it("always makes one of the reachable seats the goal", () => {
    for (const [name, seatsFor] of seatSets) for (const tack of ["port", "starboard"] as const) {
      const seats = seatsFor(tack);
      for (let windHeel = -45; windHeel <= 45; windHeel += 0.5) for (let speed = 0.2; speed <= 3.6; speed += 0.1) {
        const reached = seats.side.flatMap((weight) => seats.fore.map((fore) =>
          seatBalance(settled(tack, windHeel, speed, weight, fore), seats))).filter((b) => b.seated && b.trimmed);
        expect(reached.length, `${name} ${tack} ${windHeel}° ${speed.toFixed(1)} m/s`).toBeGreaterThan(0);
      }
    }
  });

  it("counts the best seat as flat even when no seat cancels the heel", () => {
    // 20° of sail heel in a lesson that sits amidships: the middle leaves 20°, a full hike −13°.
    const seats: Seats = { side: [-1, 0, 1], fore: [-FORE_SPOT, 0, FORE_SPOT] };
    const middle = seatBalance(settled("starboard", -20, 2, 0, 0), seats);
    expect(middle.seated).toBe(false);
    expect(middle.hint).toBe("Hike out");
    const hiked = seatBalance(settled("starboard", -20, 2, 1, 0), seats);
    expect(hiked.best.weight).toBe(1);
    expect(hiked.seated && hiked.trimmed).toBe(true);
    expect(hiked.hint).toBe("");
  });

  it("shows no side-to-side error in a seat that ties with the best", () => {
    // 16.5° of sail heel amidships-or-low-side: sitting in the middle is as good as the chosen best seat.
    const seats: Seats = { side: [-1, 0, 1], fore: [-FORE_SPOT, 0, FORE_SPOT] };
    const middle = seatBalance(settled("port", 16.5, 2, 0, -FORE_SPOT), seats);
    expect(middle.seated).toBe(true);
    expect(middle.trimmed).toBe(false);
    expect(middle.heelOff).toBeCloseTo(0);
    expect(middle.hint).toBe("Move forward");
  });

  it("asks for no side move when the coach holds the weight", () => {
    // Just after the wind lab's wind crosses the stern, the held seat has switched sides but the sailor is still crossing.
    const seats: Seats = { side: [SEATED_HIKE], fore: [-FORE_SPOT, 0, FORE_SPOT] };
    const crossing = seatBalance(settled("starboard", -10, 2, -0.2, 0), seats);
    expect(crossing.seated).toBe(true);
    expect(crossing.hint).toBe("");
  });

  it("points at the seat the keys reach, not a spot between them", () => {
    // Light air on port tack in a race: the resting seat already gives the least heel, so stay there.
    const seats = raceSeats({ tack: "port" });
    const resting = seatBalance(settled("port", 4, 1.2, -SEATED_HIKE, 0.45 * 0.9), seats);
    expect(resting.best.weight).toBe(-SEATED_HIKE);
    expect(resting.seated).toBe(true);
    const hiked = seatBalance(settled("port", 4, 1.2, -1, FORE_SPOT), seats);
    expect(hiked.hint).toBe("Move in");
    const aft = seatBalance(settled("port", 4, 1.2, -SEATED_HIKE, -FORE_SPOT), seats);
    expect(aft.hint).toBe("Move forward");
  });
});
