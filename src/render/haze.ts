// Aerial perspective: what is far off fades into the sky that stands behind it, warm on the sun's side of the river and
// cool on the other. The colours are read off the sky as it was drawn, so a hill never fades to a colour the sky is not.
import {
  Color, DataUtils, HalfFloatType, NoBlending, ShaderChunk, ShaderMaterial, WebGLRenderTarget, type CubeTexture, type Vector3, type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/** Bearings the horizon is looked at along. */
const BEARINGS = 64;
/** How quickly the sun's side gives way to the rest, as a power of the cosine from it. */
const NARROW = 3;

export interface Haze { sunward: Color; away: Color }

/** The light just above the horizon toward the sun and away from it, off the baked sky. */
export function horizonHaze(renderer: WebGLRenderer, sky: CubeTexture, sun: Vector3): Haze {
  const strip = new WebGLRenderTarget(BEARINGS, 1, { type: HalfFloatType, depthBuffer: false });
  const look = new ShaderMaterial({
    uniforms: { sky: { value: sky } }, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false,
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform samplerCube sky;
      varying vec2 vUv;
      void main() {
        float bearing = 6.2831853 * vUv.x;
        // Several places a few degrees up, so a single cloud does not colour a whole bank, and none of them brighter than
        // a bright sky: the sun itself is not haze.
        vec3 light = vec3(0.0);
        for (int i = 0; i < 12; ++i) {
          float aside = bearing + 0.03 * (float(i / 4) - 1.0);
          vec3 tap = textureLod(sky, vec3(sin(aside), 0.03 + 0.028 * float(i % 4), -cos(aside)), 2.0).rgb;
          light += tap * min(1.0, 1.7 / max(tap.r, max(tap.g, tap.b)));
        }
        gl_FragColor = vec4(light / 12.0, 1.0);
      }
    `,
  });
  const quad = new FullScreenQuad(look), before = renderer.getRenderTarget();
  renderer.setRenderTarget(strip);
  quad.render(renderer);
  renderer.setRenderTarget(before);
  const pixels = new Uint16Array(BEARINGS * 4);
  renderer.readRenderTargetPixels(strip, 0, 0, BEARINGS, 1, pixels);
  strip.dispose();
  look.dispose();
  quad.dispose();
  // Fit light = away + glow × (sunward − away) to the strip by least squares, colour by colour.
  const flat = Math.hypot(sun.x, sun.z) || 1;
  const glow = Array.from({ length: BEARINGS }, (_, i) => {
    const bearing = 2 * Math.PI * (i + 0.5) / BEARINGS;
    return Math.max(0, (Math.sin(bearing) * sun.x - Math.cos(bearing) * sun.z) / flat) ** NARROW;
  });
  const mean = (of: (i: number) => number) => glow.reduce((sum, _, i) => sum + of(i), 0) / BEARINGS;
  const middle = mean(i => glow[i]), spread = mean(i => glow[i] ** 2) - middle ** 2;
  const fitted = [0, 1, 2].map((channel) => {
    const light = (i: number) => DataUtils.fromHalfFloat(pixels[4 * i + channel]);
    const level = mean(light), slope = (mean(i => light(i) * glow[i]) - level * middle) / spread;
    const away = Math.max(0.01, level - slope * middle);
    return [away, Math.max(0.01, away + slope)];
  });
  return {
    away: new Color().setRGB(fitted[0][0], fitted[1][0], fitted[2][0]),
    sunward: new Color().setRGB(fitted[0][1], fitted[1][1], fitted[2][1]),
  };
}

const plain = { ...ShaderChunk };

/**
 * Has every material that takes the scene's fog fade into this haze. The time of day is fixed for as long as the page is
 * up, so the colours are written into the shaders: call it before any of them is compiled. fogColor still tints it all.
 */
export function useHaze({ away, sunward }: Haze, base: Color, sun: Vector3) {
  const flat = Math.hypot(sun.x, sun.z) || 1;
  const vec3 = (r: number, g: number, b: number) => `vec3(${[r, g, b].map(v => v.toFixed(5)).join(", ")})`;
  const share = (light: Color) => vec3(light.r / base.r, light.g / base.g, light.b / base.b);
  ShaderChunk.fog_pars_vertex = plain.fog_pars_vertex.replace("varying float vFogDepth;", "varying float vFogDepth;\nvarying vec3 vFogWay;");
  ShaderChunk.fog_vertex = plain.fog_vertex.replace("vFogDepth = - mvPosition.z;",
    "vFogDepth = - mvPosition.z;\nvFogWay = mvPosition.xyz * mat3( viewMatrix );");
  ShaderChunk.fog_pars_fragment = plain.fog_pars_fragment.replace("varying float vFogDepth;", "varying float vFogDepth;\nvarying vec3 vFogWay;");
  ShaderChunk.fog_fragment = plain.fog_fragment.replace("gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );", `
	float hazeGlow = pow( max( 0.0, dot( normalize( vFogWay.xz ), ${`vec2(${(sun.x / flat).toFixed(5)}, ${(sun.z / flat).toFixed(5)})`} ) ), ${NARROW}.0 );
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * mix( ${share(away)}, ${share(sunward)}, hazeGlow ), fogFactor );`);
}
