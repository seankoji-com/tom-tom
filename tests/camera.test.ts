// The chase camera lifts to see over a rival sitting between it and Tom Tom.
import { describe, expect, it } from "vitest";
import { sightLineLift } from "../src/render/camera";
import { makeBoat, type Boat } from "../src/sim/boat";

// Tom Tom at the origin; camera 8 m behind along Three +Z (sim south).
const BACK_X = 0;
const BACK_Z = 8;

function rivalAt(x: number, simZ: number): Boat {
  return { ...makeBoat(), x, z: simZ };
}

describe("chase camera sight line", () => {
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
