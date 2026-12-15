import { describe, expect, it } from "vitest";
import { lapCourse, markPoint, SPRINT } from "../src/sim/boat";
import { unit } from "../src/sim/math";
import { followCamera, miniMapLayout, splitViewports, toScreen, unitSize } from "../src/couch/view";
import { LAND_BOUNDS, shadeLand } from "../src/couch/terrain";

describe("split views", () => {
  it("fill the screen side by side when wide and stacked when tall", () => {
    expect(splitViewports(1600, 900, 1)).toEqual([{ x: 0, y: 0, w: 1600, h: 900 }]);
    const wide = splitViewports(1600, 900, 2, 4);
    expect(wide[0]).toEqual({ x: 0, y: 0, w: 798, h: 900 });
    expect(wide[1].x + wide[1].w).toBe(1600);
    const tall = splitViewports(400, 800, 2, 4);
    expect(tall[1].y + tall[1].h).toBe(800);
    expect(tall[0].w).toBe(400);
  });

  it("keeps the HUD readable from phones to TVs", () => {
    expect(unitSize({ x: 0, y: 0, w: 360, h: 300 })).toBe(9);
    expect(unitSize({ x: 0, y: 0, w: 1920, h: 2160 })).toBe(24);
  });
});

describe("chase camera", () => {
  const view = { x: 0, y: 0, w: 800, h: 600 };
  it("turns the view so the bow points up, with the boat below the middle", () => {
    for (const heading of [0, 75, 200, 330]) {
      const boat = { x: 10, z: -4, heading };
      const camera = followCamera(null, boat, view, 0);
      const at = toScreen(camera, view, boat);
      const ahead = unit(heading);
      const bow = toScreen(camera, view, { x: boat.x + ahead.x * 5, z: boat.z + ahead.z * 5 });
      expect(at.x).toBeCloseTo(400);
      expect(at.y).toBeGreaterThan(300);
      expect(bow.x).toBeCloseTo(at.x);
      expect(bow.y).toBeLessThan(at.y);
      // Starboard is to the right.
      const starboard = toScreen(camera, view, { x: boat.x + ahead.z * 3, z: boat.z - ahead.x * 3 });
      expect(starboard.x).toBeGreaterThan(at.x);
    }
  });

  it("eases toward a moving boat rather than jumping", () => {
    const first = followCamera(null, { x: 0, z: 0, heading: 0 }, view, 0);
    const next = followCamera(first, { x: 10, z: 0, heading: 90 }, view, 1 / 60);
    expect(next.x).toBeGreaterThan(first.x);
    expect(next.x).toBeLessThan(10);
    expect(next.heading).toBeGreaterThan(0);
    expect(next.heading).toBeLessThan(90);
  });
});

describe("mini map", () => {
  it("fits every mark of each course inside its box, north up", () => {
    for (const course of [SPRINT, lapCourse(2)]) {
      const layout = miniMapLayout(course, 200, 160);
      for (const point of [...layout.marks, ...layout.pins]) {
        expect(layout.x(point)).toBeGreaterThanOrEqual(4);
        expect(layout.x(point)).toBeLessThanOrEqual(196);
        expect(layout.y(point)).toBeGreaterThanOrEqual(4);
        expect(layout.y(point)).toBeLessThanOrEqual(162);
      }
      const north = layout.marks.reduce((a, b) => (b.z > a.z ? b : a));
      const south = layout.marks.reduce((a, b) => (b.z < a.z ? b : a));
      expect(layout.y(north)).toBeLessThan(layout.y(south));
      expect(layout.route).toHaveLength(2 + course.marks.length * course.laps - (course.fullCircuit ? 0 : course.marks.length - 1));
    }
  });
});

describe("land map", () => {
  it("leaves deep water clear and paints the banks opaque", () => {
    // A river running north-south 40 m wide, banks rising either side.
    const ground = (x: number) => Math.abs(x) < 20 ? -4 : Math.abs(x) - 20;
    const bounds = { west: -50, east: 50, south: -10, north: 10, cell: 1 };
    const image = shadeLand(ground, bounds);
    expect(image.width).toBe(100);
    expect(image.height).toBe(20);
    const alphaAt = (x: number) => image.data[(10 * image.width + (x - bounds.west)) * 4 + 3];
    expect(alphaAt(0)).toBe(0);
    expect(alphaAt(40)).toBe(255);
    expect(alphaAt(-40)).toBe(255);
  });

  it("covers every mark of the river course", () => {
    for (const mark of lapCourse(1).marks) {
      const p = markPoint(mark);
      expect(p.x).toBeGreaterThan(LAND_BOUNDS.west + 100);
      expect(p.x).toBeLessThan(LAND_BOUNDS.east - 100);
      expect(p.z).toBeGreaterThan(LAND_BOUNDS.south + 100);
      expect(p.z).toBeLessThan(LAND_BOUNDS.north - 100);
    }
  });
});
