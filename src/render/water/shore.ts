// The shore mask the water shader reads: where the banks are, and how sheltered the water is.

/** Where the banks are, for the wind shadow and the reflections under them. Sim metres. */
export interface ShoreMask {
  /** Two bytes per texel, rows running south to north: distance from the bank, then shelter. */
  data: Uint8Array;
  width: number;
  height: number;
  west: number;
  south: number;
  /** Texel size in metres. */
  cell: number;
  /** Distance from the bank, in metres, that a full first byte stands for. */
  distanceRange: number;
}

/** What the shader assumes outside the mask: far from any bank, no shelter. */
export const OPEN_WATER: readonly [number, number] = [255, 0];
/** Width in metres of the band inside each mask edge over which the mask gives way to open water. */
export const SHORE_BORDER = 64;

/**
 * How much of the mask's own value survives at a texel: 0 on the outermost ring of texels,
 * rising smoothly to 1 at `border` metres in from the nearest edge.
 */
export function shoreBorderWeight(i: number, j: number, width: number, height: number, cell: number, border = SHORE_BORDER) {
  const inset = Math.min(i, j, width - 1 - i, height - 1 - j) * cell;
  const t = Math.min(1, Math.max(0, inset / border));
  return t * t * (3 - 2 * t);
}

/**
 * Returns the mask's texels with a border band blended to open water. The mask is a square around
 * the course and the river runs on past it, so a bank that reaches an edge would otherwise lose
 * its shelter and reflection along a straight line. With the outermost texels open, the texture's
 * clamped edge matches the open water the shader draws beyond it on all four sides.
 */
export function featherShoreMask(mask: ShoreMask, border = SHORE_BORDER) {
  const { data, width, height, cell } = mask;
  const out = new Uint8Array(data.length);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const weight = shoreBorderWeight(i, j, width, height, cell, border);
      const k = (j * width + i) * 2;
      out[k] = Math.round(OPEN_WATER[0] + (data[k] - OPEN_WATER[0]) * weight);
      out[k + 1] = Math.round(OPEN_WATER[1] + (data[k + 1] - OPEN_WATER[1]) * weight);
    }
  }
  return out;
}
