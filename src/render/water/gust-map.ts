// The race's gusts and lulls as a small picture the water shader looks up: the breeze change (patchSum in
// ../../sim/gusts.ts) over one tile of the river. Adding up a dozen patches for every pixel of water costs far more.
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping } from "three";
import { GUST_TILE, type PatchState } from "../../sim/gusts";

/** Texels along a side, 2.7 m each. The smallest patch is 11 m in radius, so a straight line between them is close. */
export const GUST_TEXELS = 64;

/** Fills `out` with the breeze change at each texel's middle, west to east in rows from south to north. */
export function drawGusts(states: readonly PatchState[], out: Float32Array) {
  out.fill(0);
  for (const { x, z, inverseRadiusSquared, amplitude } of states) {
    // A round patch is its spread along one axis times its spread along the other.
    for (let i = 0; i < GUST_TEXELS; i++) {
      const at = ((i + 0.5) / GUST_TEXELS) * GUST_TILE;
      alongX[i] = spread(at - x, inverseRadiusSquared);
      alongZ[i] = amplitude * spread(at - z, inverseRadiusSquared);
    }
    for (let j = 0, k = 0; j < GUST_TEXELS; j++) for (let i = 0; i < GUST_TEXELS; i++, k++) out[k] += alongZ[j] * alongX[i];
  }
  return out;
}
const alongX = new Float32Array(GUST_TEXELS), alongZ = new Float32Array(GUST_TEXELS);
const spread = (away: number, inverseRadiusSquared: number) => {
  // The nearest copy of the patch on the repeating tile.
  const near = away - GUST_TILE * Math.floor(away / GUST_TILE + 0.5);
  return Math.exp(-near * near * inverseRadiusSquared);
};

export function createGustMap() {
  const field = new Float32Array(GUST_TEXELS ** 2), half = new Uint16Array(GUST_TEXELS ** 2);
  const texture = new DataTexture(half, GUST_TEXELS, GUST_TEXELS, RedFormat, HalfFloatType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    update(states: readonly PatchState[]) {
      drawGusts(states, field);
      for (let i = 0; i < half.length; i++) half[i] = DataUtils.toHalfFloat(field[i]);
      texture.needsUpdate = true;
    },
  };
}

export const gustGLSL = /* glsl */ `
  uniform sampler2D gustMap;
  uniform float gustRange;
  // Breeze change at a sim-space point (x east, z north): -1 in the deepest lull, 1 in the strongest gust.
  float gustSum(vec2 p) { return clamp(textureLod(gustMap, p / ${GUST_TILE}.0, 0.0).r, -1.0, 1.0); }
`;
