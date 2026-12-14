import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from "three";

// Periodic height harmonics give a seamless tangent-space slope map in RG.
// B carries fine foam breakup. A carries a low-frequency catspaw field.
export function createRippleTexture() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const ripples = [
    [7, 2, 0.17, 0.31], [11, -3, 0.13, 0.56], [15, 4, 0.14, 0.88], [20, -7, 0.10, 0.24],
    [4, -9, 0.13, 0.11], [9, 13, 0.09, 0.73], [21, 15, 0.09, 0.43], [30, -11, 0.08, 0.95],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Bend the short crests in the texture itself. The periodic noise keeps
      // opposite edges joined without another texture lookup per frame.
      const along = u + .076 * (noise(u, v, 6) - .5);
      const across = v + .065 * (noise(v, u, 7) - .5);
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, weight, phase] of ripples) {
        const magnitude = Math.hypot(kx, ky);
        const slope = weight * Math.cos(2 * Math.PI * (kx * along + ky * across + phase));
        dx += slope * kx / magnitude;
        dy += slope * ky / magnitude;
      }
      const offset = 4 * (y * size + x);
      data[offset] = Math.round(255 * (0.5 + 0.5 * dx));
      data[offset + 1] = Math.round(255 * (0.5 + 0.5 * dy));
      data[offset + 2] = Math.round(255 * noise(u, v, 24));
      data[offset + 3] = Math.round(255 * (0.66 * noise(u, v, 5) + 0.34 * noise(u, v, 9)));
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function noise(u: number, v: number, cells: number) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = smooth(x - ix);
  const ty = smooth(y - iy);
  const a = hash(ix, iy, cells) * (1 - tx) + hash(ix + 1, iy, cells) * tx;
  const b = hash(ix, iy + 1, cells) * (1 - tx) + hash(ix + 1, iy + 1, cells) * tx;
  return a * (1 - ty) + b * ty;
}

function smooth(value: number) {
  return value * value * (3 - 2 * value);
}

function hash(x: number, y: number, cells: number) {
  const seed = Math.sin((x % cells) * 127.1 + (y % cells) * 311.7 + cells) * 43758.5453;
  return seed - Math.floor(seed);
}
