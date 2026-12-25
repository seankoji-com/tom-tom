// A rival close to the lens would fill the picture and hide Tom Tom, so it thins out as it comes near. Its sail, by far
// the largest part, turns to a faint veil where it is close, and the whole boat goes with it, sailor, spars and all, by the
// same amount everywhere, so no one is left as a pair of legs. She is blended only while she fades.
import { CustomBlending, type Material } from "three";

/** Metres from the lens (in depth) where the sail is at its faintest, and where it is whole again. */
const VEIL_NEAR = 2.2;
const VEIL_FAR = 4.2;
/** How much of the sail is left at the faintest. */
const VEIL_LEAST = 0.12;
/** Metres from the lens to the middle of the boat where she is gone, and where she is whole. */
export const SOLID_NEAR = 2;
export const SOLID_FAR = 4.4;

/** How much of a boat is drawn with the lens this far from her middle, 0 to 1. */
export function solidShare(distance: number) {
  const t = Math.min(1, Math.max(0, (distance - SOLID_NEAR) / (SOLID_FAR - SOLID_NEAR)));
  return t * t * (3 - 2 * t);
}

const VEIL = /* glsl */ `
  #include <opaque_fragment>
  gl_FragColor.a *= lensShare * mix(${VEIL_LEAST.toFixed(2)}, 1.0, smoothstep(${VEIL_NEAR.toFixed(2)}, ${VEIL_FAR.toFixed(2)}, 1.0 / gl_FragCoord.w));`;
const FADE = /* glsl */ `
  #include <opaque_fragment>
  gl_FragColor.a *= lensShare;`;

const faded = new WeakSet<Material>();

/**
 * Gives a material the fade, over whatever else it does to its shader. `share` is her boat's `solidShare`; `solid`, given
 * the material, is told of one that has to be made see-through while she fades (`see` below).
 */
export function lensFade(material: Material, share: { value: number }, solid: (material: Material) => void) {
  if (faded.has(material)) return;
  faded.add(material);
  const veil = material.transparent;
  if (!veil) {
    // The usual blending, spelt out: three builds another shader for a material that turns see-through under its own. And
    // one pass for both sides of a skin, or it would work the program out afresh for each, every frame.
    material.blending = CustomBlending;
    material.forceSinglePass = true;
    solid(material);
  }
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const own = material.customProgramCacheKey !== Object.getPrototypeOf(material).customProgramCacheKey;
  // Three's own key is the hook's source, which the wrapper below would make the same for every material.
  const before = own ? key.bind(material) : () => compile.toString();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.lensShare = share;
    shader.fragmentShader = "uniform float lensShare;\n" + shader.fragmentShader.replace("#include <opaque_fragment>", veil ? VEIL : FADE);
  };
  material.customProgramCacheKey = () => before() + (veil ? "-veil" : "-lens");
}
