import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping } from "three";

const SIZE = 256;

/**
 * Foam as it lies on water: a lace of bubble rafts round open holes, finer inside coarse. The values are spread evenly
 * from 0 to 1, so foam drawn where they pass 1 − a covers the fraction a of the water, and thins out from solid white to
 * lace to a few scraps as a falls.
 */
export function foamField(size = SIZE) {
  const field = new Float32Array(size * size);
  const turn = 2 * Math.PI;
  const layers = [[8, 0.36], [19, 0.34], [43, 0.30]].map(([cells, weight]) => ({ cells, weight, points: scatter(cells) }));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Pull the bubbles about, so their walls curl and no two rafts look alike.
      const u = x / size, v = y / size;
      const bentU = u + 0.021 * Math.sin(turn * (2 * v + Math.sin(turn * u) * 0.3)) + 0.009 * Math.sin(turn * (5 * v + 2 * u));
      const bentV = v + 0.021 * Math.sin(turn * (2 * u + 0.4 + Math.sin(turn * v) * 0.3)) + 0.009 * Math.sin(turn * (5 * u - 3 * v));
      let value = 0;
      for (const { cells, weight, points } of layers) value += weight * wall(bentU, bentV, cells, points);
      field[y * size + x] = value;
    }
  }
  // Each value becomes the share of the field below it.
  const below = new Uint32Array(4097);
  const bin = (value: number) => Math.floor(Math.min(0.9999, value) * 4096);
  for (const value of field) below[bin(value) + 1]++;
  for (let i = 1; i < below.length; i++) below[i] += below[i - 1];
  return Uint8Array.from(field, (value) => (below[bin(value)] * 255) / field.length);
}

export function createFoamTexture() {
  const texture = new DataTexture(foamField(), SIZE, SIZE, RedFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** One point in each cell of a grid that repeats, as places within the cell. */
function scatter(cells: number) {
  const points = new Float32Array(cells * cells * 2);
  let seed = 9187 + cells;
  for (let i = 0; i < points.length; i++) {
    seed = (seed * 48271) % 2147483647;
    points[i] = seed / 2147483647;
  }
  return points;
}

/** 1 on the wall between two bubbles, falling to 0 inside them. */
function wall(u: number, v: number, cells: number, points: Float32Array) {
  const x = (u - Math.floor(u)) * cells, y = (v - Math.floor(v)) * cells;
  const cx = Math.floor(x), cy = Math.floor(y);
  let first = 9, second = 9;
  for (let j = cy - 1; j <= cy + 1; j++) {
    for (let i = cx - 1; i <= cx + 1; i++) {
      const cell = 2 * (((j + cells) % cells) * cells + ((i + cells) % cells));
      const away = Math.hypot(i + points[cell] - x, j + points[cell + 1] - y);
      if (away < first) {
        second = first;
        first = away;
      } else if (away < second) second = away;
    }
  }
  return Math.max(0, 1 - (second - first) * 1.6);
}
