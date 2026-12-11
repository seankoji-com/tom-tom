// Elevation sampling from the downloaded terrarium tiles.
import { readFileSync } from "node:fs";
import { RAW_DIR, tileX, tileY, tilesFor, toGeo } from "./config.mjs";
import { decodePng } from "./png.mjs";

/** Loads every tile covering `extent` at `zoom` and returns a bilinear sampler in local metres. */
export function loadDem(extent, zoom) {
  const tiles = new Map();
  for (const { x, y } of tilesFor(extent, zoom)) {
    const png = decodePng(readFileSync(new URL(`dem-${zoom}-${x}-${y}.png`, RAW_DIR)));
    if (png.width !== 256 || png.height !== 256) throw new Error("unexpected tile size");
    tiles.set(x + "/" + y, png);
  }
  function texel(px, py) {
    const tx = Math.floor(px / 256);
    const ty = Math.floor(py / 256);
    const tile = tiles.get(tx + "/" + ty);
    if (!tile) return 0;
    const i = ((py - ty * 256) * 256 + (px - tx * 256)) * tile.channels;
    // Terrarium: metres = R * 256 + G + B / 256 − 32768.
    return tile.pixels[i] * 256 + tile.pixels[i + 1] + tile.pixels[i + 2] / 256 - 32768;
  }
  return function heightAt(x, z) {
    const { lat, lon } = toGeo(x, z);
    const px = tileX(lon, zoom) * 256 - 0.5;
    const py = tileY(lat, zoom) * 256 - 0.5;
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const fx = px - x0;
    const fy = py - y0;
    return (
      texel(x0, y0) * (1 - fx) * (1 - fy) + texel(x0 + 1, y0) * fx * (1 - fy) +
      texel(x0, y0 + 1) * (1 - fx) * fy + texel(x0 + 1, y0 + 1) * fx * fy
    );
  };
}
