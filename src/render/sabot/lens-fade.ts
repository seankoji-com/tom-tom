// A rival close to the lens would fill the picture and hide Tom Tom, so its parts thin to a fine screen of dots as
// they come near. Dithered rather than blended: nothing has to be sorted, the boat still hides its own far side,
// and the pattern stays put on the screen from frame to frame, so nothing flickers.
import type { Material } from "three";

/** Metres from the lens (in depth) where a part is at its faintest, and where it is whole again. */
export const FADE_NEAR = 2.2;
export const FADE_FAR = 3.6;
/** Share of the dots left at the faintest. */
export const FADE_LEAST = 0.15;

const DITHER = /* glsl */ `
  #include <clipping_planes_fragment>
  {
    float lensDepth = 1.0 / gl_FragCoord.w;
    if (lensDepth < ${FADE_FAR.toFixed(2)}) {
      float kept = mix(${FADE_LEAST.toFixed(2)}, 1.0, smoothstep(${FADE_NEAR.toFixed(2)}, ${FADE_FAR.toFixed(2)}, lensDepth));
      if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= kept) discard;
    }
  }`;

const faded = new WeakSet<Material>();

/** Gives a material the fade, over whatever else it does to its shader. */
export function lensFade(material: Material) {
  if (faded.has(material)) return;
  faded.add(material);
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const own = material.customProgramCacheKey !== Object.getPrototypeOf(material).customProgramCacheKey;
  // Three's own key is the hook's source, which the wrapper below would make the same for every material.
  const before = own ? key.bind(material) : () => compile.toString();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_fragment>", DITHER);
  };
  material.customProgramCacheKey = () => before() + "-lens";
}
