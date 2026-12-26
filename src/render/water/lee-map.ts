// The lee of every sail as a small picture the water shader looks up: the wind shadows the boats sail in
// (../../sim/wind-shadow.ts), laid on the river round the camera. The water lies smoother there, as it does behind a real
// sail, so a sailor can see dirty air before sailing into it.
import { DataTexture, LinearFilter, RedFormat, UnsignedByteType, Vector2 } from "three";
import { unit } from "../../sim/math";
import { SHADOW_LENGTH, windShadowAt } from "../../sim/wind-shadow";

/** Metres of river along a side of the picture, one texel to each. */
export const LEE_SPAN = 64;

interface Sail { x: number; z: number; finished?: boolean; recover: number; wreck?: unknown }

/**
 * Fills `out` with the lee at each texel's middle, 0 to 255, for the square whose west and north corner is `west`, `north`:
 * rows run south, as the scene's z does. Returns whether there is any.
 */
export function drawLees(sails: readonly Sail[], from: number, west: number, north: number, out: Uint8Array) {
  out.fill(0);
  const down = unit(from + 180);
  let any = false;
  for (const sail of sails) {
    if (sail.finished || sail.recover > 0 || sail.wreck) continue;
    // The square round the shadow: it starts at the sail and is never wider than it is long.
    const endX = sail.x + down.x * SHADOW_LENGTH, endZ = sail.z + down.z * SHADOW_LENGTH, side = 0.3 * SHADOW_LENGTH;
    const i0 = Math.max(0, Math.floor(Math.min(sail.x, endX) - side - west));
    const i1 = Math.min(LEE_SPAN - 1, Math.ceil(Math.max(sail.x, endX) + side - west));
    const j0 = Math.max(0, Math.floor(north - Math.max(sail.z, endZ) - side));
    const j1 = Math.min(LEE_SPAN - 1, Math.ceil(north - Math.min(sail.z, endZ) + side));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const lee = Math.round(255 * windShadowAt({ x: west + i + 0.5, z: north - j - 0.5 }, sail, from));
      const at = j * LEE_SPAN + i;
      if (lee > out[at]) {
        out[at] = lee;
        any = true;
      }
    }
  }
  return any;
}

export function createLeeMap() {
  const data = new Uint8Array(LEE_SPAN ** 2);
  const texture = new DataTexture(data, LEE_SPAN, LEE_SPAN, RedFormat, UnsignedByteType);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  /** The picture's west and north corner on the water, scene x and z. */
  const origin = new Vector2();
  return {
    texture,
    origin,
    /** Draws the lees round a camera at scene `cameraX`, `cameraZ`. Returns whether there are any to see. */
    update(sails: readonly Sail[], from: number, cameraX: number, cameraZ: number) {
      // A whole number of texels at a time, so the picture never swims.
      origin.set(Math.round(cameraX) - LEE_SPAN / 2, Math.round(cameraZ) - LEE_SPAN / 2);
      const any = drawLees(sails, from, origin.x, -origin.y, data);
      if (any) texture.needsUpdate = true;
      return any;
    },
  };
}

export const leeGLSL = /* glsl */ `
  uniform sampler2D leeMap;
  uniform vec2 leeOrigin;
  uniform bool leeing;
  // How much of the breeze a sail upwind takes from a place on the water: 0 in clear air, 1 close behind it.
  float leeAt(vec2 p) {
    vec2 at = (p - leeOrigin) / ${LEE_SPAN}.0;
    return leeing && min(at.x, at.y) > 0.0 && max(at.x, at.y) < 1.0 ? textureLod(leeMap, at, 0.0).r : 0.0;
  }
`;
