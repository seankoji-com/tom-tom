// The water round a hull: it meets her where her lines say it does, follows the boats near the camera, and leaves foam.
import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { section, zAt } from "../src/render/sabot/hull";
import { foamField } from "../src/render/water/foam";
import { bowWave, createHullWater, hullEdge, HULLS, leeShift } from "../src/render/water/hull-wave";
import { makeBoat, type Boat } from "../src/sim/boat";

/** Half the width of the hull where the water crosses it at station t, with the starboard side `heel` degrees low; null if it is clear of the water. */
function waterline(t: number, heel = 0): { port: number; starboard: number; ahead: number } | null {
  const points = section(t);
  const tilt = Math.tan((heel * Math.PI) / 180);
  // How far each point of a side is above water that slopes up to starboard across the hull.
  const cross = (side: 1 | -1) => {
    const above = points.map(([x, y]) => y - side * x * tilt);
    if (above[0] >= 0) return null;
    const i = above.findIndex((h) => h >= 0);
    const f = above[i - 1] / (above[i - 1] - above[i]);
    return points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f;
  };
  const port = cross(-1), starboard = cross(1);
  return port === null || starboard === null ? null : { port, starboard, ahead: -zAt(t, 0) };
}

describe("the water's edge round a hull", () => {
  it("follows the Sabot's lines from where the bow lifts clear to the transom", () => {
    for (let t = 0.2; t <= 0.95; t += 0.05) {
      const line = waterline(t)!;
      expect(Math.abs(hullEdge(line.ahead, line.starboard)), `station ${t.toFixed(2)}`).toBeLessThan(0.05);
    }
    // Under the overhang of the bow, and behind the transom, there is open water.
    expect(waterline(0.1)).toBeNull();
    expect(hullEdge(1.15, 0)).toBeGreaterThan(0.2);
    expect(hullEdge(-1.45, 0)).toBeGreaterThan(0.15);
    expect(hullEdge(0, 0)).toBeLessThan(-0.2);
  });

  it("moves to the low side as she heels", () => {
    const { port, starboard } = waterline(0.5, 15)!;
    expect(leeShift(15)).toBeCloseTo((starboard - port) / 2, 1);
    expect(leeShift(-15)).toBe(-leeShift(15));
    expect(leeShift(60)).toBe(leeShift(15));
    expect(leeShift(0)).toBe(0);
  });
});

describe("the hulls the shader moves water round", () => {
  const at = (x: number, z: number, change: Partial<Boat> = {}): Boat => ({ ...makeBoat(), x, z, heading: 90, speed: 1.3, recover: 0, ...change });
  const camera = new PerspectiveCamera();

  it("are the player's and the nearest others, fading out with distance", () => {
    const water = createHullWater(() => 0.02);
    const far = at(27, 0), gone = at(80, 0);
    water.update([at(500, 0), gone, far, at(9, 0), at(6, 0), at(3, 0)], camera, 0);
    expect(water.places.map((place) => place.x)).toEqual([500, 3, 6, 9]);
    expect(water.states.map((state) => state.w)).toEqual([1, 1, 1, 1]);
    water.update([at(0, 0), gone, far], camera, 0);
    expect(water.states[1].w).toBeGreaterThan(0);
    expect(water.states[1].w).toBeLessThan(1);
    // Slots with no boat near enough show nothing left over from before.
    for (let i = 2; i < HULLS; i++) expect(water.states[i].w).toBe(0);
    expect(water.states[0].x).toBe(0.02);
    expect(water.states[0].y).toBeCloseTo(0.5);
  });

  it("push no water while capsized or wrecked", () => {
    const water = createHullWater(() => 0);
    water.update([at(0, 0, { recover: 1 }), at(4, 0, { wreck: {} as Boat["wreck"] })], camera, 0);
    expect(water.states.map((state) => state.w)).toEqual([0, 0, 0, 0]);
  });

  it("throw a bigger bow wave the faster they go, up to a hand's height", () => {
    expect(bowWave(0)).toBe(0);
    expect(bowWave(1)).toBeLessThan(bowWave(2));
    expect(bowWave(9)).toBeLessThanOrEqual(0.15);
  });
});

describe("foam", () => {
  it("covers the fraction of the water it is asked to, evenly spread", () => {
    const field = foamField(64);
    for (const amount of [0.1, 0.35, 0.7]) {
      const covered = field.filter((value) => value / 255 > 1 - amount).length / field.length;
      expect(covered).toBeCloseTo(amount, 1);
    }
  });

  it("repeats without a seam", () => {
    const size = 128, field = foamField(size);
    let seam = 0, inside = 0;
    for (let i = 0; i < size; i++) {
      seam += Math.abs(field[i * size] - field[i * size + size - 1]) + Math.abs(field[i] - field[(size - 1) * size + i]);
      inside += Math.abs(field[i * size + 40] - field[i * size + 39]) + Math.abs(field[40 * size + i] - field[39 * size + i]);
    }
    expect(seam).toBeLessThan(inside * 1.35);
  });
});
