// What the water shows behind a sail is the wind shadow the boats feel, and the crest at a bow stands clear of the hull.
import { Vector4 } from "three";
import { describe, expect, it } from "vitest";
import { section, stationAt } from "../src/render/sabot/hull";
import { curlHeight, curlLine } from "../src/render/water/bow-curl";
import { waterline } from "../src/render/water/hull-wave";
import { drawLees, LEE_SPAN } from "../src/render/water/lee-map";
import { windShadowAt } from "../src/sim/wind-shadow";

describe("the lee drawn on the water", () => {
  const map = () => new Uint8Array(LEE_SPAN ** 2);
  const west = 10, north = 40;
  /** The lee drawn at a sim-space place. */
  const at = (out: Uint8Array, x: number, z: number) => out[Math.floor(north - z) * LEE_SPAN + Math.floor(x - west)] / 255;

  it("is the shadow the boats sail in, whichever way it blows", () => {
    const sail = { x: 40.3, z: 9.2, recover: 0 };
    for (const from of [0, 30, 117, 200, 315]) {
      const out = map();
      expect(drawLees([sail], from, west, north, out)).toBe(true);
      let checked = 0;
      for (let x = 28.5; x < 53; x++) for (let z = -3.5; z < 22; z++) {
        const felt = windShadowAt({ x, z }, sail, from);
        expect(at(out, x, z)).toBeCloseTo(felt, 1);
        if (felt > 0.1) checked++;
      }
      expect(checked).toBeGreaterThan(8);
    }
  });

  it("takes the deeper of two, and none from a boat that is finished, wrecked or over", () => {
    const one = { x: 40, z: 10, recover: 0 }, two = { x: 41, z: 12, recover: 0 };
    const both = map(), first = map(), second = map();
    drawLees([one, two], 0, west, north, both);
    drawLees([one], 0, west, north, first);
    drawLees([two], 0, west, north, second);
    both.forEach((value, i) => expect(value).toBe(Math.max(first[i], second[i])));
    for (const off of [{ finished: true }, { wreck: {} }, { recover: 1 }]) {
      const out = map();
      expect(drawLees([{ ...one, ...off }], 0, west, north, out)).toBe(false);
      expect(out.every(value => value === 0)).toBe(true);
    }
  });

  it("keeps to its picture when a sail is at the edge of it", () => {
    for (const [x, z] of [[west, north], [west + LEE_SPAN, north - LEE_SPAN], [west - 5, north + 5], [500, 500]]) {
      const out = map();
      expect(() => drawLees([{ x, z, recover: 0 }], 45, west, north, out)).not.toThrow();
      expect(out.length).toBe(LEE_SPAN ** 2);
    }
  });
});

describe("the crest at the bow", () => {
  const port = new Vector4(), starboard = new Vector4();
  /** Half the hull's width at a height above the water. */
  const beamAt = (ahead: number, up: number) => {
    const half = section(stationAt(-ahead));
    for (let i = 1; i < half.length; i++) {
      const [[x0, y0], [x1, y1]] = [half[i - 1], half[i]];
      if (y0 < up && y1 >= up) return x0 + ((x1 - x0) * (up - y0)) / (y1 - y0);
    }
    return 0;
  };

  it("runs round the hull outside her topsides, alike on both sides when she is upright", () => {
    waterline(0, port, starboard);
    for (let t = 0.3; t <= 1; t += 0.05) {
      const right = curlLine(t, starboard.toArray(), starboard.toArray(), 0.83), left = curlLine(-t, port.toArray(), port.toArray(), 0.83);
      expect(right.out).toBeCloseTo(-left.out, 6);
      expect(right.ahead).toBeCloseTo(left.ahead, 6);
      expect(right.out, `${right.ahead.toFixed(2)} m ahead`).toBeGreaterThan(beamAt(right.ahead, 0.08));
    }
  });

  it("is unbroken from one side to the other, highest at the bow's corners and gone before the quarter", () => {
    waterline(12, port, starboard);
    let last = curlLine(-1, port.toArray(), starboard.toArray(), 0.9);
    for (let t = -0.98; t <= 1; t += 0.02) {
      const next = curlLine(t, port.toArray(), starboard.toArray(), 0.9);
      expect(Math.hypot(next.ahead - last.ahead, next.out - last.out)).toBeLessThan(0.12);
      last = next;
    }
    expect(curlHeight(0, 0.24)).toBeGreaterThan(curlHeight(0, 0));
    expect(curlHeight(0.4, 0.6)).toBeLessThan(curlHeight(0, 0.24));
    expect(curlHeight(1, 1)).toBe(0);
  });
});
