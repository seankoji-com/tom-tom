// Small sRGB colour helpers for the painted textures. Pure: no Three.js, no DOM.

export type Rgb = [number, number, number];

/** Parses "#rrggbb" (or "#rgb") into 0 … 255 channels. */
export function parseHex(hex: string): Rgb {
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
  const value = Number.parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export const toHex = ([r, g, b]: Rgb) =>
  "#" + [r, g, b].map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0")).join("");

/** The colour as one number, 0xrrggbb. */
export const hexNumber = (hex: string) => {
  const [r, g, b] = parseHex(hex);
  return (r << 16) | (g << 8) | b;
};

/** `a` moved `t` of the way toward `b`, channel by channel. */
export function mixHex(a: string, b: string, t: number) {
  const from = parseHex(a);
  const to = parseHex(b);
  return toHex([0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * t) as Rgb);
}

/** The colour with each channel scaled, for paint that would otherwise wash out in sunlight. */
export const shadeHex = (hex: string, scale: number) => toHex(parseHex(hex).map((channel) => channel * scale) as Rgb);

/** Relative luminance, 0 black … 1 white (WCAG 2). */
export function luminance(hex: string) {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio between two colours, 1 (none) … 21 (black on white). */
export function contrast(a: string, b: string) {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The two inks for numbers on coloured sails. Black and white this pure leave the better of the two at
 * 4.5 to 1 or more on any cloth colour; softer inks fall short of that on mid-tones such as orange.
 */
export const INK_DARK = "#050506";
export const INK_LIGHT = "#ffffff";

/** Whichever of black and white ink reads better on a cloth colour. */
export const inkFor = (cloth: string) => (contrast(cloth, INK_DARK) >= contrast(cloth, INK_LIGHT) ? INK_DARK : INK_LIGHT);

/** A small stable hash of a string, for choosing among options the same way every time. */
export function hashText(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}
