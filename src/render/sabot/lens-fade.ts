// A rival close to the lens would fill the picture and hide Tom Tom, so it thins out as it comes near. Its sail, by far
// the largest part and drawn blended in any case, turns to a faint veil where it is close. The boat under it and its
// sailor are left whole until the lens is all but on board, then dissolve together: they are dithered rather than
// blended, so nothing has to be sorted, and all by the same amount, so no one is left as a pair of legs.
import type { Material } from "three";

/** Metres from the lens (in depth) where the sail is at its faintest, and where it is whole again. */
const VEIL_NEAR = 2.2;
const VEIL_FAR = 4.2;
/** How much of the sail is left at the faintest. */
const VEIL_LEAST = 0.12;
/** Metres from the lens to the middle of the boat where the rest of her is gone, and where she is whole. */
export const SOLID_NEAR = 1.7;
export const SOLID_FAR = 2.5;

/** How much of a boat's solid parts is drawn with the lens this far from her middle, 0 to 1. */
export function solidShare(distance: number) {
  const t = Math.min(1, Math.max(0, (distance - SOLID_NEAR) / (SOLID_FAR - SOLID_NEAR)));
  return t * t * (3 - 2 * t);
}

const VEIL = /* glsl */ `
  #include <opaque_fragment>
  gl_FragColor.a *= mix(${VEIL_LEAST.toFixed(2)}, 1.0, smoothstep(${VEIL_NEAR.toFixed(2)}, ${VEIL_FAR.toFixed(2)}, 1.0 / gl_FragCoord.w));`;

const DITHER = /* glsl */ `
  #include <clipping_planes_fragment>
  if (lensShare < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= lensShare) discard;`;

const faded = new WeakSet<Material>();

/** Gives a material the fade, over whatever else it does to its shader. `share` is her boat's `solidShare`. */
export function lensFade(material: Material, share: { value: number }) {
  if (faded.has(material)) return;
  faded.add(material);
  const veil = material.transparent;
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const own = material.customProgramCacheKey !== Object.getPrototypeOf(material).customProgramCacheKey;
  // Three's own key is the hook's source, which the wrapper below would make the same for every material.
  const before = own ? key.bind(material) : () => compile.toString();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    if (veil) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", VEIL);
      return;
    }
    shader.uniforms.lensShare = share;
    shader.fragmentShader = "uniform float lensShare;\n" + shader.fragmentShader.replace("#include <clipping_planes_fragment>", DITHER);
  };
  material.customProgramCacheKey = () => before() + (veil ? "-veil" : "-lens");
}
