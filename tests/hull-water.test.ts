// The water round a hull: it meets her where her lines say it does, follows the boats near the camera, and leaves foam.
import { PerspectiveCamera, Vector4 } from "three";
import { describe, expect, it } from "vitest";
import { section, stationAt } from "../src/render/sabot/hull";
import { foamField } from "../src/render/water/foam";
import { bowWave, createHullWater, heeledEdges, HULLS, waterline } from "../src/render/water/hull-wave";
import { makeBoat, type Boat } from "../src/sim/boat";

/** The shader's reading of a waterline between its stations: straight from one to the next. */
function sideAt(side: Vector4, ahead: number) {
  const [a, b, c, d] = side.toArray();
  const mix = (from: number, to: number, near: number, far: number) => from + (to - from) * Math.min(1, Math.max(0, (near - ahead) / (near - far)));
  return ahead > 0.37 ? mix(a, b, 0.72, 0.37) : ahead > -0.37 ? mix(b, c, 0.37, -0.37) : mix(c, d, -0.37, -1.19);
}
const edges = (heel: number) => {
  const port = new Vector4(), starboard = new Vector4();
  waterline(heel, port, starboard);
  return { port, starboard };
};

describe("the water's edge round a hull", () => {
  it("follows the Sabot's lines on both sides at every heel she sails at", () => {
    for (const heel of [0, 7, 15, 22, 25]) {
      const { port, starboard } = edges(heel);
      for (let ahead = -1.15; ahead <= 0.7; ahead += 0.05) {
        const { low, high } = heeledEdges(ahead, heel);
        expect(Math.abs(sideAt(starboard, ahead) - low), `low side, ${heel} degrees, ${ahead.toFixed(2)} m`).toBeLessThan(0.05);
        expect(Math.abs(sideAt(port, ahead) - high), `high side, ${heel} degrees, ${ahead.toFixed(2)} m`).toBeLessThan(0.05);
      }
    }
  });

  it("draws in on the high side as it lifts and spreads on the low one", () => {
    const upright = edges(0), heeled = edges(25);
    // Amidships she is 0.48 m a side upright; at 25 degrees the low side is in to 0.65 m and the high one out to 0.22 m.
    expect(upright.port.z).toBeCloseTo(0.48, 1);
    expect(upright.starboard.toArray()).toEqual(upright.port.toArray());
    expect(heeled.starboard.z).toBeCloseTo(0.65, 2);
    expect(heeled.port.z).toBeCloseTo(0.21, 2);
  });

  it("is the mirror image on the other tack, and stays put past the gunwale", () => {
    for (const heel of [12, 25, 38, 70]) {
      expect(edges(-heel).port.toArray()).toEqual(edges(heel).starboard.toArray());
      expect(edges(-heel).starboard.toArray()).toEqual(edges(heel).port.toArray());
    }
    expect(edges(70).starboard.toArray()).toEqual(edges(40).starboard.toArray());
    for (const width of [...edges(70).starboard.toArray(), ...edges(70).port.toArray()]) expect(width).toBeGreaterThan(0);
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
    // Which side is low: starboard for a positive heel, all the way by 25 degrees.
    water.update([at(0, 0, { heel: -10 }), at(3, 0, { heel: 40 })], camera, 0);
    expect(water.states[0].z).toBeCloseTo(-0.4);
    expect(water.states[1].z).toBe(1);
    expect(water.port[0].z).toBeGreaterThan(water.starboard[0].z);
    expect(water.starboard[1].z).toBeGreaterThan(water.port[1].z);
  });

  it("fade with a rival that thins out near the lens, but never the player's own", () => {
    const water = createHullWater(() => 0, true), eye = new PerspectiveCamera();
    eye.position.set(0, 1.6, 0);
    water.update([at(1, 0), at(2, 0), at(0, 12)], eye, 0);
    expect(water.states[0].w).toBe(1);
    expect(water.states[1].w).toBeLessThan(0.05);
    expect(water.states[2].w).toBe(1);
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

  it("keep it below the low rail beside the bow when heeled", () => {
    for (const heel of [0, 10, 20, 25]) {
      // The rail abreast of the shoulder, turned down with the heel.
      const [out, up] = section(stationAt(-0.72)).at(-1)!;
      const rail = up * Math.cos((heel * Math.PI) / 180) - out * Math.sin((heel * Math.PI) / 180);
      expect(bowWave(2.6, heel), `${heel} degrees`).toBeLessThan(rail);
      expect(bowWave(2.6, -heel)).toBe(bowWave(2.6, heel));
    }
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
