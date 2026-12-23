// The tile of wind ripples drawn all over the river (src/render/water/detail.ts).
import { describe, expect, it } from "vitest";
import { rippleSlopes } from "../src/render/water/detail";

const SIZE = 256;
const { along, across } = rippleSlopes(SIZE);
const mean = (list: ArrayLike<number>, of: (value: number, i: number) => number) => {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += of(list[i], i);
  return sum / list.length;
};

describe("ripples", () => {
  it("are as steep as the shader takes them to be, and level on average", () => {
    expect(mean(along, (s) => s)).toBeCloseTo(0, 6);
    expect(mean(across, (s) => s)).toBeCloseTo(0, 6);
    expect(mean(along, (s, i) => s * s + across[i] ** 2)).toBeCloseTo(1, 6);
  });

  it("run mostly downwind, but not all of them", () => {
    const ratio = mean(across, (s) => s * s) / mean(along, (s) => s * s);
    expect(ratio).toBeGreaterThan(0.3);
    expect(ratio).toBeLessThan(0.85);
  });

  it("are the slopes of one surface, which joins up with itself at the tile's edges", () => {
    // Round any closed path a surface comes back to the height it started from. Integrate the slope along a row and
    // along a column, right across the tile: no net rise.
    for (const at of [0, 77, 200]) {
      let row = 0, column = 0;
      for (let i = 0; i < SIZE; i++) {
        row += along[at * SIZE + i];
        column += across[i * SIZE + at];
      }
      expect(Math.abs(row / SIZE)).toBeLessThan(1e-9);
      expect(Math.abs(column / SIZE)).toBeLessThan(1e-9);
    }
    // And no step from the last texel to the first, beyond the steps inside.
    let seam = 0, inside = 0;
    for (let i = 0; i < SIZE; i++) {
      seam += Math.abs(along[i * SIZE] - along[i * SIZE + SIZE - 1]);
      inside += Math.abs(along[i * SIZE + 100] - along[i * SIZE + 99]);
    }
    expect(seam).toBeLessThan(inside * 1.4);
  });

  it("are the same every time the page loads", () => {
    expect(rippleSlopes(64).along).toEqual(rippleSlopes(64).along);
  });
});
