import { describe, expect, it } from "vitest";
import { GUST_TILE, gustField, patchState, patchSum } from "../src/sim/gusts";
import { drawGusts, GUST_TEXELS } from "../src/render/water/gust-map";

/** Reads the picture as the shader does: straight lines between texels, repeating past its edges. */
function look(map: Float32Array, x: number, z: number) {
  const at = (value: number) => (value / GUST_TILE) * GUST_TEXELS - 0.5;
  const texel = (i: number, j: number) => map[((j % GUST_TEXELS + GUST_TEXELS) % GUST_TEXELS) * GUST_TEXELS + (i % GUST_TEXELS + GUST_TEXELS) % GUST_TEXELS];
  const u = at(x), v = at(z), i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
  const sum = (texel(i, j) * (1 - f) + texel(i + 1, j) * f) * (1 - g) + (texel(i, j + 1) * (1 - f) + texel(i + 1, j + 1) * f) * g;
  return Math.max(-1, Math.min(1, sum));
}

describe("the water's picture of the gusts", () => {
  it("shows the breeze the boats sail in, on any copy of the tile", () => {
    const map = new Float32Array(GUST_TEXELS ** 2);
    let strongest = 0;
    for (const seed of [1, 7, 42]) {
      const states = patchState(gustField(seed, { speed: 12, from: 35 }), 73);
      drawGusts(states, map);
      for (let n = 0; n < 400; n++) {
        const x = -400 + ((n * 137.31) % 800), z = -400 + ((n * 71.77) % 800);
        const sailed = patchSum(states, x, z);
        strongest = Math.max(strongest, Math.abs(sailed));
        expect(Math.abs(look(map, x, z) - sailed)).toBeLessThan(0.03);
      }
    }
    expect(strongest).toBeGreaterThan(0.6);
  });
});
