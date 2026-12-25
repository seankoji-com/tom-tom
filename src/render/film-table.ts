// The film and the grade as a table. What becomes of a colour depends on that colour alone, so it is worked out once for
// a cube of them when the game loads, and the last pass (./picture.ts) looks it up instead of doing the sums again for
// every pixel of the screen.
import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, NoColorSpace, RGBAFormat } from "three";

export const SIZE = 40;
/** Light, over the film's middle, that comes half way along the table: dark colours get most of its steps. */
const MIDDLE = 0.55;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (from: number, to: number, v: number) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const curve = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);

/** The colour on the screen, 0 to 1 a channel as the screen is sent it, for light that has already been exposed. */
export function develop(r: number, g: number, b: number): [number, number, number] {
  // The film: three's ACESFilmicToneMapping.
  r /= 0.6; g /= 0.6; b /= 0.6;
  const p = curve(0.59719 * r + 0.35458 * g + 0.04823 * b);
  const q = curve(0.07600 * r + 0.90834 * g + 0.01566 * b);
  const s = curve(0.02840 * r + 0.13383 * g + 0.83777 * b);
  const red = clamp(1.60475 * p - 0.53108 * q - 0.07367 * s);
  const green = clamp(-0.10208 * p + 1.10813 * q - 0.00605 * s);
  const blue = clamp(-0.00327 * p - 0.07276 * q + 1.07602 * s);
  // The grade: shadows lean to the river's blue-green and highlights to the sun, with a little more depth between.
  const grey = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const light = smoothstep(0.04, 0.55, grey);
  const graded = (v: number, shadow: number, high: number) => encode(clamp((grey + (v - grey) * 1.06) * (shadow + (high - shadow) * light)));
  return [graded(red, 0.965, 1.018), graded(green, 1, 1), graded(blue, 1.03, 0.972)];
}

/** Where in the table light is found, 0 to 1, and back. */
export const place = (light: number) => Math.sqrt(light / (light + MIDDLE));
const lightAt = (t: number) => (MIDDLE * t * t) / Math.max(1e-6, 1 - t * t);
/** The brightest light the table holds: past it everything is the same white. */
export const LAST = place(60);

/** The table itself, four half floats a colour. */
export function filmData(size = SIZE) {
  const data = new Uint16Array(4 * size ** 3).fill(DataUtils.toHalfFloat(1));
  const steps = Array.from({ length: size }, (_, i) => lightAt((LAST * i) / (size - 1)));
  let at = 0;
  for (const b of steps) for (const g of steps) for (const r of steps) {
    develop(r, g, b).forEach((v, i) => { data[at + i] = DataUtils.toHalfFloat(v); });
    at += 4;
  }
  return data;
}

export function filmTable() {
  const table = new Data3DTexture(filmData(), SIZE, SIZE, SIZE);
  table.format = RGBAFormat;
  table.type = HalfFloatType;
  table.colorSpace = NoColorSpace;
  table.minFilter = table.magFilter = LinearFilter;
  table.wrapS = table.wrapT = table.wrapR = ClampToEdgeWrapping;
  table.unpackAlignment = 4;
  table.needsUpdate = true;
  return table;
}

/** `vec3 onFilm(vec3 light)`: what `develop` above gives, read from the table in `film`. */
export const filmGLSL = /* glsl */ `
  uniform highp sampler3D film;
  vec3 onFilm(vec3 light) {
    vec3 t = sqrt(light / (light + ${MIDDLE.toFixed(3)})) * ${(1 / LAST).toFixed(6)};
    return texture(film, min(t, 1.0) * ${((SIZE - 1) / SIZE).toFixed(6)} + ${(0.5 / SIZE).toFixed(6)}).rgb;
  }
`;
