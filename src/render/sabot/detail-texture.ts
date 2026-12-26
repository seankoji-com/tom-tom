// Grain, blotches and creases for the crew's cloth and the hull's wear, baked once into a small tiling texture.
// A shader takes one sample where it would otherwise work value noise out pixel by pixel, and the mip levels blend
// the fine detail away once it is smaller than a pixel, so it cannot shimmer or draw moire rings.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from "three";
import { seeded } from "./dims";

const SIZE = 256;

/** Smooth noise, 0 to 1, with `cells` lumps across the tile and no join at its edges. */
function noise(cells: number, seed: number) {
  const random = seeded(seed);
  const lattice = Float32Array.from({ length: cells * cells }, random);
  const at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)];
  return (u: number, v: number) => {
    const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y);
    const fx = (x - i) ** 2 * (3 - 2 * (x - i)), fy = (y - j) ** 2 * (3 - 2 * (y - j));
    const near = at(i, j) + (at(i + 1, j) - at(i, j)) * fx, far = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
    return near + (far - near) * fy;
  };
}

/**
 * Red: fine grain, 64 lumps to the tile. Green: blotches, 16. Blue: ridges, as cloth creases, 16.
 * Alpha: a second noise, 32, that owes nothing to the others.
 */
function bake() {
  const grain = noise(64, 11), blotch = noise(16, 23), broad = noise(16, 37), narrow = noise(32, 41), other = noise(32, 53);
  const ridge = (n: number) => (1 - Math.abs(2 * n - 1)) ** 2;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, k = (y * SIZE + x) * 4;
      data[k] = grain(u, v) * 255;
      data[k + 1] = blotch(u, v) * 255;
      data[k + 2] = (0.7 * ridge(broad(u, v)) + 0.3 * ridge(narrow(u, v))) * 255;
      data[k + 3] = other(u, v) * 255;
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

let baked: DataTexture | null = null;
/** The one copy, shared by every boat for the life of the page. */
export const detailTexture = () => (baked ??= bake());
