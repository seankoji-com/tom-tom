import { describe, expect, it } from "vitest";
import { makeBoat } from "../src/sim/boat";
import { pointOfSail, windClockPose } from "../src/windclock";

describe("points of sail", () => {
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
