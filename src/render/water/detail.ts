import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from "three";

const SIZE = 256;
/** Cycles across the tile of the longest and shortest ripples in it. */
const LONGEST = 3;
const SHORTEST = 84;
/** The slope a full byte stands for, in standard deviations. */
const SPAN = 3.6;

/**
 * Wind ripples as slopes, downwind and across, that repeat without a seam. Every wave that fits the tile is in it, at
 * a random phase: each octave as steep as the next, as on real water in a breeze, and most of them running near
 * enough downwind. Slopes are in units of the whole field's standard deviation.
 */
export function rippleSlopes(size = SIZE) {
  // Both slopes are real, so one transform gives the two: downwind in the real part, across in the imaginary.
  const re = new Float64Array(size * size), im = new Float64Array(size * size);
  const random = seeded(20261223);
  for (let ky = -SHORTEST; ky <= SHORTEST; ky++) {
    for (let kx = 0; kx <= SHORTEST; kx++) {
      if (kx === 0 && ky <= 0) continue;
      const k = Math.hypot(kx, ky);
      if (k < LONGEST || k > SHORTEST) continue;
      const along = kx / k, across = ky / k;
      // Two uniform numbers make a normal one, so no two waves are the same height.
      const height = Math.sqrt(-2 * Math.log(1 - random())) * Math.sqrt(0.26 + 0.74 * along ** 2) * Math.exp(-((k / 62) ** 2)) / k;
      const phase = 2 * Math.PI * random();
      const c = height * Math.cos(phase), s = height * Math.sin(phase);
      // The wave's slope is its height times its direction. Its mirror image keeps each slope real.
      const at = ((ky + size) % size) * size + kx, mirror = ((size - ky) % size) * size + ((size - kx) % size);
      re[at] += c * along - s * across;
      im[at] += s * along + c * across;
      re[mirror] += c * along + s * across;
      im[mirror] += -s * along + c * across;
    }
  }
  for (let y = 0; y < size; y++) transform(re, im, y * size, 1, size);
  for (let x = 0; x < size; x++) transform(re, im, x, size, size);
  let variance = 0;
  for (let i = 0; i < re.length; i++) variance += re[i] ** 2 + im[i] ** 2;
  const scale = 1 / Math.sqrt(variance / re.length);
  for (let i = 0; i < re.length; i++) {
    re[i] *= scale;
    im[i] *= scale;
  }
  return { along: re, across: im };
}

/** RG are the ripples' slopes. B carries fine foam breakup. A carries a low-frequency catspaw field. */
export function createRippleTexture(anisotropy = 1) {
  const { along, across } = rippleSlopes();
  const data = new Uint8Array(SIZE * SIZE * 4);
  const byte = (slope: number) => Math.min(255, Math.max(0, Math.round(127.5 + 127.5 * slope / SPAN)));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, i = y * SIZE + x;
      data[4 * i] = byte(along[i]);
      data[4 * i + 1] = byte(across[i]);
      data[4 * i + 2] = Math.round(255 * noise(u, v, 24));
      data[4 * i + 3] = Math.round(255 * (0.66 * noise(u, v, 5) + 0.34 * noise(u, v, 9)));
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  // Seen at a low angle a pixel is many times longer than it is wide. Without this its length blurs every ripple out.
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** The shader's reading of RG as slopes, in standard deviations. */
export const RIPPLE_SPAN = SPAN;

/** Radix-2 inverse Fourier transform in place, of `size` numbers `step` apart. */
function transform(re: Float64Array, im: Float64Array, from: number, step: number, size: number) {
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    const a = from + i * step, b = from + j * step;
    [re[a], re[b]] = [re[b], re[a]];
    [im[a], im[b]] = [im[b], im[a]];
  }
  for (let length = 2; length <= size; length <<= 1) {
    const turn = 2 * Math.PI / length, half = length >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(turn * k), s = Math.sin(turn * k);
      for (let i = k; i < size; i += length) {
        const a = from + i * step, b = from + (i + half) * step;
        const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

function seeded(seed: number) {
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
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
