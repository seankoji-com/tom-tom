// The last pass reads the film from a table (src/render/film-table.ts). It has to look the same as working it out.
import { describe, expect, it } from "vitest";
import { DataUtils } from "three";
import { develop, filmData, LAST, place, SIZE } from "../src/render/film-table";

const data = filmData();

/** What the graphics card reads between the table's steps. */
function read(light: readonly number[]) {
  const at = light.map(v => Math.min(1, place(v) / LAST) * (SIZE - 1));
  const low = at.map(v => Math.min(SIZE - 2, Math.floor(v)));
  const out = [0, 0, 0];
  for (let corner = 0; corner < 8; corner++) {
    const step = [corner & 1, (corner >> 1) & 1, corner >> 2];
    const share = step.reduce((k, s, i) => k * (s ? at[i] - low[i] : 1 - at[i] + low[i]), 1);
    const texel = 4 * (((low[2] + step[2]) * SIZE + low[1] + step[1]) * SIZE + low[0] + step[0]);
    for (let i = 0; i < 3; i++) out[i] += share * DataUtils.fromHalfFloat(data[texel + i]);
  }
  return out;
}

describe("the film's table", () => {
  it("gives greys and the river's colours to within a step or so of the screen's 255", () => {
    const tints = [[1, 1, 1], [0.6, 0.8, 1], [1, 0.8, 0.55], [0.35, 0.6, 0.3], [0.25, 0.5, 0.6], [1, 0.3, 0.12]];
    let worst = 0;
    for (const tint of tints) for (let light = 0.002; light < 12; light *= 1.07) {
      const colour = tint.map(v => v * light), exact = develop(colour[0], colour[1], colour[2]);
      read(colour).forEach((v, i) => { worst = Math.max(worst, Math.abs(v - exact[i]) * 255); });
    }
    expect(worst).toBeLessThan(2);
  });

  it("starts at black and ends at white", () => {
    expect(Math.max(...read([0, 0, 0]))).toBeLessThan(0.01);
    expect(Math.min(...read([500, 500, 500]))).toBeGreaterThan(0.95);
  });
});
