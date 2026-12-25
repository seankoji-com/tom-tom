import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGFormat } from "three";

const SIZE = 256;

/**
 * Foam as it lies on water: torn rafts of bubbles, ragged at every size down to the bubbles themselves, with a few
 * strands between them. The values are spread evenly from 0 to 1, so foam drawn where they pass 1 − a covers the
 * fraction a of the water, and thins out from solid white to rafts to a few scraps as a falls.
 */
export function foamField(size = SIZE) {
  const field = new Float32Array(size * size);
  const turn = 2 * Math.PI;
  const strands = scatter(17), bubbles = scatter(61), froth = scatter(37);
  const rafts = [[7, 0.20], [15, 0.22], [29, 0.20]].map(([cells, weight]) => ({ cells, weight, points: scatter(cells + 100) }));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Pull the bubbles about, so their walls curl and no two rafts look alike.
      const u = x / size, v = y / size;
      const bentU = u + 0.021 * Math.sin(turn * (2 * v + Math.sin(turn * u) * 0.3)) + 0.009 * Math.sin(turn * (5 * v + 2 * u));
      const bentV = v + 0.021 * Math.sin(turn * (2 * u + 0.4 + Math.sin(turn * v) * 0.3)) + 0.009 * Math.sin(turn * (5 * u - 3 * v));
      let value = 0.24 * wall(bentU, bentV, 17, strands) + 0.14 * bubble(bentU, bentV, 37, froth) + 0.13 * bubble(u, v, 61, bubbles);
      for (const { cells, weight, points } of rafts) value += weight * swell(bentU, bentV, cells, points);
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

/** How many times the fine bubbles repeat across the foam's tile. */
const FINE = 3;

/** R is the foam with fine bubbles worked into it, G the fine bubbles alone, so that the water needs to look only once. */
export function createFoamTexture() {
  const field = foamField(), size = 2 * SIZE, data = new Uint8Array(size * size * 2);
  const at = (x: number, y: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    const texel = (i: number, j: number) => field[((y0 + j) & (SIZE - 1)) * SIZE + ((x0 + i) & (SIZE - 1))];
    return (texel(0, 0) * (1 - tx) + texel(1, 0) * tx) * (1 - ty) + (texel(0, 1) * (1 - tx) + texel(1, 1) * tx) * ty;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Turned on their side, so the two never line up.
      const fine = at((y * FINE) / 2 + 95, (x * FINE) / 2 + 95);
      data[2 * (y * size + x)] = Math.round(0.64 * at(x / 2, y / 2) + 0.36 * fine);
      data[2 * (y * size + x) + 1] = Math.round(fine);
    }
  }
  const texture = new DataTexture(data, size, size, RGFormat);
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

/** Smooth random hills, one to a cell: 0 to 1. */
function swell(u: number, v: number, cells: number, points: Float32Array) {
  const x = (u - Math.floor(u)) * cells, y = (v - Math.floor(v)) * cells;
  const cx = Math.floor(x), cy = Math.floor(y);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const tx = ease(x - cx), ty = ease(y - cy);
  const height = (i: number, j: number) => points[2 * (((j + cells) % cells) * cells + ((i + cells) % cells))];
  return (height(cx, cy) * (1 - tx) + height(cx + 1, cy) * tx) * (1 - ty) + (height(cx, cy + 1) * (1 - tx) + height(cx + 1, cy + 1) * tx) * ty;
}

/** 1 in the middle of a bubble, 0 at its edge and between them. */
function bubble(u: number, v: number, cells: number, points: Float32Array) {
  const x = (u - Math.floor(u)) * cells, y = (v - Math.floor(v)) * cells;
  const cx = Math.floor(x), cy = Math.floor(y);
  let nearest = 81;
  for (let j = cy - 1; j <= cy + 1; j++) {
    for (let i = cx - 1; i <= cx + 1; i++) {
      const cell = 2 * (((j + cells) % cells) * cells + ((i + cells) % cells));
      const dx = i + points[cell] - x, dy = j + points[cell + 1] - y;
      nearest = Math.min(nearest, dx * dx + dy * dy);
    }
  }
  return Math.max(0, 1 - 1.5 * Math.sqrt(nearest));
}

/** 1 on the wall between two bubbles, falling to 0 inside them. */
function wall(u: number, v: number, cells: number, points: Float32Array) {
  const x = (u - Math.floor(u)) * cells, y = (v - Math.floor(v)) * cells;
  const cx = Math.floor(x), cy = Math.floor(y);
  // Squares of the distances to the two nearest.
  let first = 81, second = 81;
  for (let j = cy - 1; j <= cy + 1; j++) {
    for (let i = cx - 1; i <= cx + 1; i++) {
      const cell = 2 * (((j + cells) % cells) * cells + ((i + cells) % cells));
      const dx = i + points[cell] - x, dy = j + points[cell + 1] - y;
      const away = dx * dx + dy * dy;
      if (away < first) {
        second = first;
        first = away;
      } else if (away < second) second = away;
    }
  }
  return Math.max(0, 1 - (Math.sqrt(second) - Math.sqrt(first)) * 1.6);
}
