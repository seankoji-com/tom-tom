// Colours picked by how they look on the screen have to survive the trip through the film (src/render/picture.ts).
import { Color } from "three";
import { describe, expect, it } from "vitest";
import { drawnShare, lightFor } from "../src/render/picture";

/** The film as three.js has it (ACESFilmicToneMapping), written out again so the test does not lean on the code it checks. */
function film({ r, g, b }: Color, exposure: number) {
  const [x, y, z] = [r, g, b].map(v => (v * exposure) / 0.6);
  const curve = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const [p, q, s] = [
    0.59719 * x + 0.35458 * y + 0.04823 * z, 0.076 * x + 0.90834 * y + 0.01566 * z, 0.0284 * x + 0.13383 * y + 0.83777 * z,
  ].map(curve);
  return [1.60475 * p - 0.53108 * q - 0.07367 * s, -0.10208 * p + 1.10813 * q - 0.00605 * s, -0.00327 * p - 0.07276 * q + 1.07602 * s];
}

describe("light for a colour on the screen", () => {
  it.each([["afternoon haze", 0xc2d0df, 0.66], ["evening haze", 0xd9b9a2, 0.76], ["the mark's arrow", 0x8dffcf, 0.66], ["deep navy", 0x063b48, 0.55]])(
    "develops back to %s", (_, hex, exposure) => {
      const shown = new Color(hex);
      const developed = film(lightFor(shown, exposure), exposure);
      // A colour brighter than the film can hold comes out darker, in its own hue.
      const held = Math.min(1, 0.72 / Math.max(shown.r, shown.g, shown.b));
      [shown.r, shown.g, shown.b].forEach((value, i) => expect(Math.abs(developed[i] - value * held)).toBeLessThan(0.04));
    });

  it("asks for more light the darker the exposure, and never for less than none", () => {
    const shown = new Color(0xc2d0df);
    expect(lightFor(shown, 0.4).g).toBeGreaterThan(lightFor(shown, 0.8).g);
    for (const hex of [0x000000, 0xff0000, 0x0000ff, 0xffffff]) {
      const { r, g, b } = lightFor(new Color(hex), 0.6);
      for (const value of [r, g, b]) expect(value).toBeGreaterThanOrEqual(0);
      expect(Math.max(r, g, b)).toBeLessThan(60);
    }
  });
});

describe("the size the scene is drawn at", () => {
  it("is less of a full HD screen than of a small window, and never more than all of either", () => {
    expect(drawnShare(4, 1920, 1080)).toBeCloseTo(0.644, 2);
    expect(drawnShare(4, 1600, 900)).toBeGreaterThan(0.75);
    expect(drawnShare(4, 1280, 720)).toBeGreaterThan(0.95);
  });

  it("comes down for the whole club", () => {
    expect(drawnShare(21, 1920, 1080)).toBeCloseTo(0.562, 2);
  });

  it("is eased when frames run late, but never until the picture falls apart", () => {
    expect(drawnShare(4, 1600, 900, 0.9)).toBeCloseTo(0.9 * drawnShare(4, 1600, 900));
    expect(drawnShare(21, 1920, 1080, 0.75)).toBe(drawnShare(21, 7680, 4320));
    expect(drawnShare(21, 7680, 4320)).toBeGreaterThan(0.5);
  });

  it("is every pixel when the sailor asks for a sharp picture, however busy the river", () => {
    expect(drawnShare(4, 1920, 1080, 1, true)).toBe(1);
    expect(drawnShare(21, 3840, 2160, 0.75, true)).toBe(1);
  });
});
