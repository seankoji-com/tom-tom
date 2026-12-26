// The camera's side of the picture: on high quality the scene is drawn in open-ended light, then exposed, graded and
// sharpened onto the screen in one go, with the glow a lens puts round the sun's glints. Drawing the scene a little
// smaller than the screen and scaling it up here costs far less than drawing every pixel, and keeps its edges.
import {
  Color, HalfFloatType, LinearFilter, NoBlending, RGBFormat, ShaderMaterial, UnsignedInt101111Type, Vector2, WebGLRenderTarget,
  type Camera, type Material, type Object3D, type Scene, type Texture, type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { filmGLSL, filmTable } from "./film-table";

/**
 * Pixels of the scene there is time to draw: with a handful of boats, and with the whole club on the water, whose boats
 * and sailors cost far more to draw than the river they hide.
 */
const BUDGET = 860_000, FLEET_BUDGET = 655_000;
/**
 * The least of the screen's width and height ever drawn. Below this the picture falls apart, and little time is saved:
 * most of what is left does not depend on its size.
 */
const LEAST = 0.54;
/** Boats on the water past which it is a fleet. */
const FLEET = 9;

/**
 * Share of a screen's width and height the scene is drawn at before it is sharpened up to size. A budget of pixels, not
 * one share for all: a small window has time to spare, and is drawn in full. `eased` is how far the frame rate has had
 * it cut (./scaler.ts), 1 for not at all. `sharp` draws every pixel, whatever it costs: the sailor asked for it.
 */
export function drawnShare(boats: number, width: number, height: number, eased = 1, sharp = false) {
  if (sharp) return 1;
  const share = Math.sqrt((boats > FLEET ? FLEET_BUDGET : BUDGET) / Math.max(1, width * height));
  return Math.max(LEAST, Math.min(1, share) * eased);
}

/**
 * How much the last pass sharpens a picture drawn smaller than the screen, and one drawn in full. Never past what is
 * already there, so an edge gets no halo however firm it is.
 */
const ENLARGED = 0.85, FULL = 0.32;
/** Halvings of the picture the glow is gathered over: the first is a quarter of its width and height. */
const GLOWS = 4;

export interface Picture {
  /** Draws the scene for `camera` and puts it on the screen. */
  draw(scene: Scene, camera: Camera): void;
  /** Pixels drawn for each CSS pixel. The screen's own stay as they are, so stepping this never resizes the canvas. */
  setRatio(ratio: number): void;
  readonly ratio: number;
  /** More looks at each edge, for a picture drawn in full on a computer with time to spare. */
  setFine(fine: boolean): void;
  /** Compiles a model's shaders for the target they will be drawn to. */
  compile(object: Object3D, camera: Camera, scene?: Scene): Promise<unknown>;
  dispose(): void;
}

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Each glow is a tent over the one above it, so a lone spark spreads without flickering as it crosses pixels.
const shrinkFragment = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 texel;
  uniform bool first;
  varying vec2 vUv;
  vec3 tap(vec2 offset) {
    vec3 light = min(texture2D(source, vUv + offset * texel).rgb, vec3(24.0));
    // One bright pixel among dark ones counts for less, or the glitter would pulse.
    return first ? light / (1.0 + 0.25 * max(light.r, max(light.g, light.b))) : light;
  }
  void main() {
    vec3 sum = 0.25 * tap(vec2(0.0));
    sum += 0.125 * (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0)));
    sum += 0.0625 * (tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0)));
    // Only light brighter than a sunlit sail glows.
    if (first) sum *= smoothstep(0.9, 2.6, max(sum.r, max(sum.g, sum.b)));
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const spreadFragment = /* glsl */ `
  uniform sampler2D source;
  uniform sampler2D wider;
  uniform vec2 texel;
  varying vec2 vUv;
  void main() {
    vec3 sum = vec3(0.0);
    sum += texture2D(wider, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(wider, vUv + texel * vec2(1.0, -1.0)).rgb;
    sum += texture2D(wider, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(wider, vUv + texel * vec2(1.0, 1.0)).rgb;
    gl_FragColor = vec4(texture2D(source, vUv).rgb + 0.21 * sum, 1.0);
  }
`;

const developFragment = /* glsl */ `
  uniform sampler2D scene;
  uniform sampler2D glow;
  uniform vec2 size;
  uniform float exposure;
  uniform float glowing;
  uniform float sharpness;
  varying vec2 vUv;

  ${filmGLSL}
  // Brightness as the eye takes it, for comparing neighbours: a glint must not outweigh everything about it.
  vec3 ease(vec3 light) { return light / (1.0 + max(light.r, max(light.g, light.b))); }
  vec3 unease(vec3 light) { return light / max(1.0 - max(light.r, max(light.g, light.b)), 0.02); }

  void main() {
    // A Catmull-Rom curve through the drawn pixels, which keeps an edge where a plain stretch would blur it.
    vec2 at = vUv * size - 0.5;
    vec2 f = fract(at), base = (floor(at) + 0.5) / size, step1 = 1.0 / size;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w12 = 1.0 - w0 - w3;
    vec2 middle = base + step1 * (w12 - w1) / w12;
    vec3 n = ease(texture2D(scene, vec2(middle.x, base.y - step1.y)).rgb);
    vec3 s = ease(texture2D(scene, vec2(middle.x, base.y + 2.0 * step1.y)).rgb);
    vec3 w = ease(texture2D(scene, vec2(base.x - step1.x, middle.y)).rgb);
    vec3 e = ease(texture2D(scene, vec2(base.x + 2.0 * step1.x, middle.y)).rgb);
    vec3 m = ease(texture2D(scene, middle).rgb);
    float wn = w12.x * w0.y, ws = w12.x * w3.y, ww = w0.x * w12.y, we = w3.x * w12.y, wm = w12.x * w12.y;
    vec3 colour = (n * wn + s * ws + w * ww + e * we + m * wm) / (wn + ws + ww + we + wm);
    // Then a little sharper than it was drawn, but never past what is already there.
    vec3 least = min(m, min(min(n, s), min(w, e))), most = max(m, max(max(n, s), max(w, e)));
    colour += sharpness * (colour - 0.25 * (n + s + w + e));
    colour = clamp(colour, least, most);
    // Along a hard edge, a mast or a boom against the sky, take a little from either way along it instead: that rounds
    // off the steps two samples a pixel leave, for two more looks.
    const vec3 eye = vec3(0.30, 0.59, 0.11);
    float up = dot(n - s, eye), over = dot(w - e, eye);
    float hard = abs(up) + abs(over), bright = dot(most, eye);
    if (hard > 0.06 + 0.10 * bright) {
      vec2 along = vec2(-up, over) / max(max(abs(up), abs(over)), 1e-4);
      vec3 smoothed = 0.5 * (ease(texture2D(scene, vUv + 0.7 * along * step1).rgb) + ease(texture2D(scene, vUv - 0.7 * along * step1).rgb));
      colour = mix(colour, clamp(smoothed, least, most), 0.75 * smoothstep(0.0, 0.10, hard - 0.06 - 0.10 * bright));
    }
    colour = unease(colour);

    colour += glowing * texture2D(glow, vUv).rgb;
    vec2 corner = vUv - 0.5;
    colour *= 1.0 - 0.34 * smoothstep(0.12, 0.62, dot(corner, corner));
    // Film, grade and the screen's own scale, all from one table.
    gl_FragColor = vec4(onFilm(max(colour * exposure, 0.0)), 1.0);
    // Half a step of noise hides the bands in a clear sky.
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb += (grain - 0.5) / 255.0;
  }
`;

/**
 * The canvas's own context when the picture is put on it finished: nothing but colour, and none of the page showing
 * through, so the browser need not mix the two every frame. three always asks for a see-through one.
 */
export function solidContext(canvas: HTMLCanvasElement) {
  return canvas.getContext("webgl2", {
    alpha: false, depth: false, stencil: false, antialias: false, powerPreference: "high-performance",
  }) as WebGL2RenderingContext | null;
}

/** Samples a pixel the scene is drawn with in a Smooth picture and in a Sharp one. */
export interface SceneSamples { smooth: number; sharp: number }

/**
 * The samples a pixel, two and four if it can, that the graphics card draws the picture's open-ended colour and its depth
 * with. Null where it cannot at either: the scene then goes straight to the screen, which smooths its own edges. Asked
 * before the game's own canvas is set up, as that is made without depth when the picture has it.
 */
export function sceneSamples(gl = document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance" })): SceneSamples | null {
  if (!gl) return null;
  const able = gl.getExtension("EXT_color_buffer_float") ? samplesFor(gl) : null;
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return able;
}

function samplesFor(gl: WebGL2RenderingContext) {
  // The two formats three gives the target below.
  const formats = [[gl.R11F_G11F_B10F, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]];
  const each = formats.map(([format]) => Math.max(0, ...gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array ?? []));
  // Built and asked about each: a card may round the two formats up to different numbers, and then draws nothing at all.
  const whole = [2, 4].filter((samples) => {
    if (samples > Math.min(...each)) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    for (const [format, attachment] of formats) {
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, 4, 4);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
    }
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  });
  return whole.length ? { smooth: whole[0], sharp: whole[whole.length - 1] } : null;
}

/** Null where the browser cannot draw to open-ended colour after all. */
export function createPicture(renderer: WebGLRenderer, ratio: number, { smooth, sharp }: SceneSamples): Picture | null {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return null;
  const target = new WebGLRenderTarget(1, 1, {
    // Four bytes a pixel, as the screen has, but with room above white.
    format: RGBFormat, type: UnsignedInt101111Type, samples: smooth, stencilBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter,
    resolveDepthBuffer: false, resolveStencilBuffer: false,
  });
  const small = () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  const shrunk = Array.from({ length: GLOWS }, small), spread = Array.from({ length: GLOWS - 1 }, small);
  const pass = (fragmentShader: string, uniforms: ShaderMaterial["uniforms"]) =>
    new ShaderMaterial({ vertexShader: quadVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });
  const none = { value: null as Texture | null };
  const shrink = pass(shrinkFragment, { source: { ...none }, texel: { value: new Vector2() }, first: { value: true } });
  const widen = pass(spreadFragment, { source: { ...none }, wider: { ...none }, texel: { value: new Vector2() } });
  const table = filmTable();
  const develop = pass(developFragment, {
    film: { value: table },
    scene: { value: target.texture }, glow: { value: spread[0].texture }, size: { value: new Vector2(1, 1) },
    exposure: { value: 1 }, glowing: { value: 0.16 }, sharpness: { value: ENLARGED },
  });
  const quad = new FullScreenQuad();
  const screen = new Vector2();
  function put(material: Material, to: WebGLRenderTarget | null) {
    quad.material = material;
    renderer.setRenderTarget(to);
    quad.render(renderer);
  }
  function fit() {
    renderer.getSize(screen);
    const width = Math.max(1, Math.round(screen.x * ratio)), height = Math.max(1, Math.round(screen.y * ratio));
    if (target.width === width && target.height === height) return;
    target.setSize(width, height);
    develop.uniforms.size.value.set(width, height);
    develop.uniforms.sharpness.value = ratio < 0.99 * renderer.getPixelRatio() ? ENLARGED : FULL;
    shrunk.forEach((glow, i) => glow.setSize(Math.max(1, width >> (i + 2)), Math.max(1, height >> (i + 2))));
    spread.forEach((glow, i) => glow.setSize(shrunk[i].width, shrunk[i].height));
  }
  return {
    get ratio() { return ratio; },
    setRatio(next) { ratio = next; },
    setFine(fine) {
      const samples = fine ? sharp : smooth;
      if (target.samples === samples) return;
      target.samples = samples;
      // The card builds it afresh the next time it is drawn to.
      target.dispose();
    },
    draw(scene, camera) {
      fit();
      film.value = renderer.toneMappingExposure;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      // The counts people read are the scene's, not these few flat passes'.
      const { calls, triangles } = renderer.info.render;
      const shadows = renderer.shadowMap.needsUpdate;
      renderer.shadowMap.needsUpdate = false;
      let from: WebGLRenderTarget = target;
      shrunk.forEach((glow, i) => {
        shrink.uniforms.source.value = from.texture;
        // The first step is to a quarter, so its taps stand twice as far apart.
        shrink.uniforms.texel.value.set((i ? 1 : 2) / from.width, (i ? 1 : 2) / from.height);
        shrink.uniforms.first.value = i === 0;
        put(shrink, glow);
        from = glow;
      });
      for (let i = GLOWS - 2; i >= 0; i--) {
        const wider = i === GLOWS - 2 ? shrunk[GLOWS - 1] : spread[i + 1];
        widen.uniforms.source.value = shrunk[i].texture;
        widen.uniforms.wider.value = wider.texture;
        widen.uniforms.texel.value.set(0.5 / wider.width, 0.5 / wider.height);
        put(widen, spread[i]);
      }
      develop.uniforms.exposure.value = renderer.toneMappingExposure;
      put(develop, null);
      renderer.shadowMap.needsUpdate = shadows;
      renderer.info.render.calls = calls;
      renderer.info.render.triangles = triangles;
    },
    compile(object, camera, scene) {
      // A shader is built for the target in place when it is asked for.
      film.value = renderer.toneMappingExposure;
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      try {
        return renderer.compileAsync(object, camera, scene);
      } finally {
        renderer.setRenderTarget(before);
      }
    },
    dispose() {
      for (const each of [target, ...shrunk, ...spread]) each.dispose();
      for (const each of [shrink, widen, develop, table]) each.dispose();
      quad.dispose();
    },
  };
}

/** The brightest a colour can be and still come off the film in its own hue. Brighter ones are asked for at this. */
const PUREST = 0.72;

/** Exposure of the film the scene is developed on, or 0 while it is drawn straight to the screen. */
const film = { value: 0 };

const unfilm = /* glsl */ `
  uniform float filmExposure;
  vec3 unfilm(vec3 shown) {
    if (filmExposure <= 0.0) return shown;
    shown *= min(1.0, ${PUREST} / max(max(shown.r, max(shown.g, shown.b)), 0.001));
    vec3 v = clamp(mat3(0.643038, 0.059269, 0.005962, 0.311187, 0.931436, 0.063929, 0.045775, 0.009295, 0.930118) * shown, 0.0, 0.93);
    vec3 a = 1.0 - 0.983729 * v, b = 0.0245786 - 0.4329510 * v, c = -0.000090537 - 0.238081 * v;
    vec3 light = (-b + sqrt(b * b - 4.0 * a * c)) / (2.0 * a);
    light = mat3(1.764740, -0.147028, -0.036337, -0.675778, 1.160252, -0.162436, -0.088963, -0.013224, 1.198773) * light;
    return max(light, 0.0) * 0.6 / filmExposure;
  }
`;

/**
 * Keeps a material's colours as they were picked, whichever way the scene is drawn: for arrows, ribbons and signs that
 * must not change with the light.
 */
export function asShown<T extends Material>(material: T): T {
  material.toneMapped = false;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.filmExposure = film;
    shader.fragmentShader = unfilm + shader.fragmentShader
      .replace("#include <colorspace_fragment>", "gl_FragColor.rgb = unfilm(gl_FragColor.rgb);\n#include <colorspace_fragment>");
  };
  material.customProgramCacheKey = () => "as-shown";
  return material;
}

const IN = [0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777];
const OUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];

function invert([a, b, c, d, e, f, g, h, i]: number[]) {
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, k = 1 / (a * A + b * B + c * C);
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v * k);
}
const times = (m: number[], [x, y, z]: number[]) => [0, 3, 6].map(r => m[r] * x + m[r + 1] * y + m[r + 2] * z);
const OUT_BACK = invert(OUT), IN_BACK = invert(IN);

/**
 * The light that the film above turns into a given colour on the screen. Haze and signs are chosen by how they look,
 * so on high quality they have to be put into the scene this much brighter.
 */
export function lightFor(shown: Color, exposure: number, out = new Color()) {
  const held = Math.min(1, PUREST / Math.max(shown.r, shown.g, shown.b, 0.001));
  const exposed = times(OUT_BACK, [shown.r * held, shown.g * held, shown.b * held]).map((y) => {
    // The film's curve, solved for the light that made y. It never quite reaches white.
    const v = Math.min(0.985, Math.max(0, y));
    const a = 1 - 0.983729 * v, b = 0.0245786 - 0.4329510 * v, c = -0.000090537 - 0.238081 * v;
    return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  });
  const [r, g, b] = times(IN_BACK, exposed).map(v => Math.max(0, v) * 0.6 / exposure);
  return out.setRGB(r, g, b);
}
