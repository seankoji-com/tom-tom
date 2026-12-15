// A painted overhead map of the river round the course, shaded once from the baked Lane Cove heights
// (src/render/environment/data.ts) so the split views show the real banks. Water is left clear for the
// animated water underneath.

import { loadEnvironment } from "../render/environment/data";

export interface LandBounds { west: number; south: number; east: number; north: number; cell: number }

/** Covers every mark, the line, and the 100 m a boat may stray before she is put back on the course. */
export const LAND_BOUNDS: LandBounds = { west: -230, south: -240, east: 290, north: 190, cell: 1 };

export interface LandImage { width: number; height: number; data: Uint8ClampedArray }

const mixColour = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const SHALLOW = [150, 214, 214];
const SAND = [205, 186, 140];
const ROCK = [168, 150, 112];
const BUSH = [86, 112, 62];
const BUSH_HIGH = [58, 82, 46];

/**
 * RGBA pixels, north row first, one per `cell` metres. Water deeper than about 2.5 m is transparent; shallows
 * tint toward turquoise; the bank goes sand, rock, then bush that darkens uphill, with light from the north-west.
 */
export function shadeLand(ground: (x: number, z: number) => number, bounds: LandBounds = LAND_BOUNDS): LandImage {
  const width = Math.round((bounds.east - bounds.west) / bounds.cell);
  const height = Math.round((bounds.north - bounds.south) / bounds.cell);
  const data = new Uint8ClampedArray(width * height * 4);
  const heights = new Float32Array((width + 1) * (height + 1));
  for (let j = 0; j <= height; j++) {
    for (let i = 0; i <= width; i++) {
      heights[j * (width + 1) + i] = ground(bounds.west + i * bounds.cell, bounds.north - j * bounds.cell);
    }
  }
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const h = heights[j * (width + 1) + i];
      const east = heights[j * (width + 1) + i + 1];
      const south = heights[(j + 1) * (width + 1) + i];
      const o = (j * width + i) * 4;
      if (h < 0) {
        const t = Math.min(1, -h / 2.5);
        if (t >= 1) continue;
        data[o] = SHALLOW[0];
        data[o + 1] = SHALLOW[1];
        data[o + 2] = SHALLOW[2];
        data[o + 3] = Math.round(150 * (1 - t) ** 1.5);
        continue;
      }
      const base = h < 0.6 ? SAND : h < 2.2 ? mixColour(SAND, ROCK, (h - 0.6) / 1.6)
        : h < 6 ? mixColour(ROCK, BUSH, Math.min(1, (h - 2.2) / 2)) : mixColour(BUSH, BUSH_HIGH, Math.min(1, (h - 6) / 40));
      // Slope lit from the north-west: rises to the east and south face away from it.
      const shade = Math.max(0.62, Math.min(1.28, 1 - ((east - h) + (h - south)) * 0.09 / bounds.cell));
      data[o] = base[0] * shade;
      data[o + 1] = base[1] * shade;
      data[o + 2] = base[2] * shade;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Loads the baked heights and paints them; null when the data is missing (the river is then open water). */
export async function loadLand(): Promise<HTMLCanvasElement | null> {
  try {
    const environment = await loadEnvironment();
    const image = shadeLand(environment.ground);
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    return canvas;
  } catch {
    return null;
  }
}
