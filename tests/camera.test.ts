// The chase camera lifts to see over a rival sitting between it and Tom Tom.
import { describe, expect, it } from "vitest";
import { ChaseCamera, sightLineLift } from "../src/render/camera";
import { courseHeading, makeBoat, waitingHeading, type Boat } from "../src/sim/boat";

// Tom Tom at the origin; camera 8 m behind along Three +Z (sim south).
const BACK_X = 0;
const BACK_Z = 8;

function rivalAt(x: number, simZ: number): Boat {
  return { ...makeBoat(), x, z: simZ };
}

describe("chase camera sight line", () => {
  it("turns from the line to a late starter at the same pace on fast and slow screens", () => {
    const boat = { ...makeBoat(), heading: waitingHeading };
    function halfway(fps: number) {
      const view = new ChaseCamera(1);
      view.reset(boat);
      view.update(boat, 0, [], 6);
      expect(view.heading).toBeCloseTo(courseHeading);
      for (let i = 1; i <= fps * 3; i++) view.update(boat, 1 / fps, [], 6 - i / fps);
      return view.heading;
    }
    expect(halfway(30)).toBeCloseTo(halfway(120));
    expect(halfway(60)).toBeLessThan(50);
  });

  it("lifts when a rival sits on the line between camera and Tom Tom", () => {
    // Sim z = −4 is 4 m south, i.e. Three z = +4: halfway to the camera.
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -4)])).toBeGreaterThan(2);
  });

  it("does not lift for rivals beside, ahead of or behind the camera", () => {
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(3, -4)])).toBe(0); // well to one side
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, 4)])).toBe(0); // ahead of Tom Tom
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -10)])).toBe(0); // behind the camera
  });

  it("lifts less as the rival moves off the line", () => {
    const onLine = sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -4)]);
    const nearLine = sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(1, -4)]);
    expect(nearLine).toBeGreaterThan(0);
    expect(nearLine).toBeLessThan(onLine);
  });
});

describe("glancing round with Q and E", () => {
  const settle = (view: ChaseCamera, boat: Boat) => {
    for (let i = 0; i < 120; i++) view.update(boat, 1 / 60);
    return view.viewOffset;
  };
  const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

  it("looks over the side only while a key is held, and astern with both", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.reset(boat);
    view.glance("q", true);
    expect(off(settle(view, boat), -90)).toBeLessThan(1);
    view.glance("e", true);
    expect(off(settle(view, boat), 180)).toBeLessThan(1);
    view.glance("q", false);
    expect(off(settle(view, boat), 90)).toBeLessThan(1);
    view.glance("e", false);
    expect(off(settle(view, boat), 0)).toBeLessThan(1);
  });

  it("turns the head smoothly rather than jumping", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.reset(boat);
    view.glance("e", true);
    view.update(boat, 1 / 60);
    expect(view.viewOffset).toBeGreaterThan(0);
    expect(view.viewOffset).toBeLessThan(20);
  });

  it("forgets a held glance when the race restarts", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.glance("q", true);
    view.reset(boat);
    expect(settle(view, boat)).toBe(0);
  });
});
