import { washGLSL } from "./wash";
import { gustGlsl } from "../../sim/gusts";
import { WAKE_SPAN } from "./wake";

export const waterFragment = /* glsl */ `
  #include <common>
  #include <packing>
  ${gustGlsl}
  uniform bool receiveShadow;
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  uniform samplerCube skyMap;
  uniform float skyMaxLod;
  uniform sampler2D rippleMap;
  #ifdef RIVER_MIRROR
    uniform sampler2D riverMap;
    uniform mat4 riverMatrix;
  #endif
  ${washGLSL}
  uniform sampler2D wakeMap;
  uniform vec2 wakeOrigin;
  uniform vec3 sunDirection;
  uniform vec3 horizon;
  uniform vec3 subsurface;
  uniform vec3 downwind;
  uniform float windStrength;
  uniform float time;
  // Shore mask: R = distance from the bank over the water, G = shelter from the breeze.
  // shoreRect holds the mask's west and south edges (sim metres) and 1 / its width and height.
  uniform sampler2D shoreMap;
  uniform vec4 shoreRect;
  uniform float shoreRange;
  uniform vec3 bankReflection;
  varying vec3 vWaterPosition;
  varying vec3 vWaterNormal;
  #include <fog_pars_fragment>

  // Sparse, asymmetric streaks with a broad breaking head and a thinner tail.
  // UV and filter width are computed in uniform control flow before any distance guard.
  float crestFoam(vec2 uv, float aa, float grain, float distanceToEye, float breeze) {
    vec2 cell = floor(uv);
    float seed = rand(cell);
    vec2 p = fract(uv) - vec2(
      0.27 + 0.12 * rand(cell + 19.3),
      0.24 + 0.52 * rand(cell + 5.8));
    float tail = smoothstep(-0.10, 0.02, p.x) * (1.0 - smoothstep(0.08, 0.54, p.x));
    float width = mix(0.145, 0.052, smoothstep(0.0, 0.48, p.x));
    float ribbon = (1.0 - smoothstep(width * 0.28, width + aa, abs(p.y))) * tail;
    float crest = smoothstep(0.005, 0.070, vWaterPosition.y + (grain - 0.5) * 0.020);
    // Beaufort 3 on a sheltered river: only the occasional crest breaks.
    return ribbon * smoothstep(0.74, 0.90, seed) * crest * smoothstep(0.15, 0.69, grain)
      * (1.0 - smoothstep(23.0, 74.0, distanceToEye)) * min(breeze, 1.0);
  }

  void main() {
    vec2 p = vWaterPosition.xz;
    vec2 wind = downwind.xz;
    vec2 crosswind = vec2(-wind.y, wind.x);
    vec2 windPoint = vec2(dot(p, wind), dot(p, crosswind));
    vec2 drift = vec2(time * windStrength, 0.0);
    vec3 toEye = cameraPosition - vWaterPosition;
    float distanceToEye = length(toEye);
    vec3 view = toEye / distanceToEye;

    // Sim north is Three −Z. Outside the mask the water is open: far from any bank, full breeze.
    // The mask's outermost texels already hold those open-water values (featherShoreMask blends a
    // border band toward them) and the texture clamps to its edge, so there is no step where the
    // mask ends and no seam along its four sides.
    vec2 shoreUV = (vec2(p.x, -p.y) - shoreRect.xy) * shoreRect.zw;
    vec2 shore = texture2D(shoreMap, shoreUV).rg;
    float offshore = shore.r * shoreRange;
    // Wind shadow: calmer, glassier water in the lee of the windward bank. Looks only; the sim's
    // breeze has no bank shelter.
    float shelter = shore.g;
    // Race gusts and lulls (src/sim/gusts.ts): the same patches the boats sail through. gustRange is 0
    // in lessons, whose breeze is steady. Distant water beyond 260 m fades gusts out completely.
    float gust = gustRange > 0.0 && distanceToEye < 265.0 ? gustSum(vec2(p.x, -p.y)) : 0.0;
    float breeze = windStrength * (1.0 - 0.74 * shelter) * (1.0 + gustRange * gust);

    float patchField = texture2D(rippleMap, (windPoint - drift * 0.38) * vec2(0.024, 0.091)).a;
    // Without patches the cat's-paws are scenery; with them they mark the gusts, and are seen from further off.
    float catspaw = gustRange > 0.0
      ? smoothstep(0.05, 0.75, gust) * (0.75 + 0.25 * patchField) * (1.0 - smoothstep(120.0, 260.0, distanceToEye))
      : smoothstep(0.48, 0.80, patchField) * min(breeze, 1.0) * (1.0 - smoothstep(20.0, 85.0, distanceToEye));
    float lull = smoothstep(0.05, 0.75, -gust) * (1.0 - smoothstep(120.0, 260.0, distanceToEye));
    // As the fine ripples shrink below a pixel, keep the wider cross-chop
    // visible between the boat and the moorings. The two scales drift apart.
    vec2 bend = vWaterNormal.xz * 0.42 + vec2(0.7, -0.35) * (patchField - 0.5);
    // Break up the repeat of the short wind ripples along the longer wave faces.
    // Compute texture derivatives in uniform control flow before distance-guarded lookups.
    vec4 detail = texture2D(rippleMap, (windPoint + bend * .42 - drift * .73) * vec2(.87, .61));
    vec2 chopUv = (windPoint + bend - drift * 0.51) * vec2(0.31, 0.17);
    vec2 chopDx = dFdx(chopUv), chopDy = dFdy(chopUv);
    #ifdef HIGH_QUALITY
      vec2 fineUv = (windPoint - drift * 0.93).yx * vec2(1.87, 1.26);
      vec2 fineDx = dFdx(fineUv), fineDy = dFdy(fineUv);
    #endif
    vec2 foamUv = (windPoint - vec2(time * 0.58 * windStrength, 0.0)) / vec2(2.75, 0.91);
    float foamAa = min(0.12, fwidth(foamUv.y) * 0.7);
    vec2 ripple = detail.rg * 2.0 - 1.0;
    if (distanceToEye < 110.0) {
      vec2 chop = textureGrad(rippleMap, chopUv, chopDx, chopDy).rg * 2.0 - 1.0;
      ripple += chop * (0.46 + 0.48 * smoothstep(3.0, 15.0, distanceToEye));
      #ifdef HIGH_QUALITY
        if (distanceToEye < 34.0) {
          vec4 fine = textureGrad(rippleMap, fineUv, fineDx, fineDy);
          ripple += (fine.gr * 2.0 - 1.0) * 0.43 * (1.0 - smoothstep(20.0, 34.0, distanceToEye));
        }
      #endif
    }
    vec2 microSlope = (ripple.x * wind + ripple.y * crosswind)
      * (0.36 + 0.22 * catspaw) * breeze * (1.0 - smoothstep(28.0, 110.0, distanceToEye));
    #ifdef RIVER_MIRROR
      // At grazing angles a pixel covers many crests. Keep cross-river detail
      // without letting the long footprint along the view erase every ripple.
      vec2 farChop = textureLod(rippleMap, chopUv * 0.46, clamp(log2(distanceToEye * 0.04), 0.0, 3.0)).rg - 0.5;
      microSlope = microSlope * 1.38 + (wind * farChop.x + crosswind * farChop.y)
        * 0.72 * breeze * smoothstep(6.0, 34.0, distanceToEye);
    #endif
    vec3 normal = normalize(vWaterNormal - vec3(microSlope.x, 0.0, microSlope.y));
    float facing = clamp(dot(normal, view), 0.0, 1.0);
    float fresnel = F_Schlick(0.0204, 1.0, facing);
    vec3 body = subsurface * (0.80 + 0.20 * facing + 0.60 * vWaterPosition.y);
    #ifdef RIVER_MIRROR
      // The reflector lies in local XY, with its Y axis pointing north (world -Z).
      vec4 projected = riverMatrix * vec4(p.x, -p.y, 0.0, 1.0);
      vec2 uv = projected.xy / projected.w;
      vec2 slope = (viewMatrix * vec4(normal.x, 0.0, normal.z, 0.0)).xz;
      vec2 distortion = slope * vec2(0.075, 0.29);
      uv += distortion * (0.48 + 0.52 * smoothstep(1.0, 9.0, distanceToEye))
        * mix(1.0, .26, smoothstep(12.0, 95.0, distanceToEye));
      vec3 mirror = texture2D(riverMap, uv).rgb;
      mirror /= 1.0 + 0.48 * dot(mirror, vec3(0.21, 0.72, 0.07));
      vec2 edge = min(uv, 1.0 - uv);
      float valid = smoothstep(0.0, 0.04, min(edge.x, edge.y));
      vec3 river = mix(vec3(0.035, 0.084, 0.095), vec3(0.19, 0.34, 0.53), fresnel);
      river = mix(river, mix(body, mirror, .12 + .82 * fresnel), valid);
      river *= 0.86 + 0.28 * detail.b;
      vec3 colour = river * (1.0 - 0.32 * catspaw + 0.24 * lull);
    #else
      vec3 reflected = reflect(-view, normal);
      reflected.y = max(0.035, reflected.y);
      float roughness = 0.19 + 0.16 * catspaw + 0.21 * smoothstep(28.0, 140.0, distanceToEye);
      vec3 sky = horizon;
      #ifdef HAS_SKY
        sky = textureLod(skyMap, reflected, skyMaxLod * roughness * (2.0 - roughness)).rgb;
      #endif
      // Compress the sky's bright horizon before adding direct glitter. This
      // leaves enough contrast to distinguish broken foam from reflection.
      sky /= 1.0 + 1.25 * dot(sky, vec3(0.2126, 0.7152, 0.0722));
      vec3 colour = mix(body, max(mix(horizon, sky, 0.68), horizon * 0.65), fresnel);
      // Broken bands of reflected sky follow the wave faces, even with a
      // prefiltered environment map rather than a raw sky cubemap.
      colour *= 1.0 - (gustRange > 0.0 ? 0.34 : 0.21) * catspaw;
      // A lull: smooth water mirrors more of the bright sky.
      colour = mix(colour, max(mix(horizon, sky, 0.75), horizon * 0.8) * 1.08, 0.34 * lull);
      float glint = smoothstep(0.08, 0.29, dot(normal.xz, view.xz));
      colour += horizon * glint * glint * (0.07 + 0.47 * detail.b);
      colour += vec3(0.025, 0.054, 0.048) * smoothstep(0.008, 0.09, vWaterPosition.y) * facing;
    #endif
    float shadow = distanceToEye < 42.0 ? getShadowMask() : 1.0;
    float halfAngle = max(0.0, dot(normal, normalize(sunDirection + view)));
    float glitter = pow(halfAngle, 95.0 - 45.0 * catspaw) * 0.80;
    #ifdef HIGH_QUALITY
      glitter += 1.5 * pow(halfAngle, 265.0);
    #endif
    colour = colour * mix(0.70, 1.0, shadow) + vec3(1.0, 0.81, 0.56) * glitter * shadow;

    float cap = distanceToEye < 75.0 ? crestFoam(foamUv, foamAa, detail.b, distanceToEye, breeze) : 0.0;
    vec2 wakeUV = (p - wakeOrigin) / ${WAKE_SPAN}.0;
    float inside = step(0.0, min(wakeUV.x, wakeUV.y)) * step(max(wakeUV.x, wakeUV.y), 1.0);
    // wakeMap has no mipmaps; textureLod(..., 0.0) avoids implicit derivatives in the branch.
    float wake = inside > 0.5 ? textureLod(wakeMap, wakeUV, 0.0).a * mix(0.58, 1.45, detail.b) : 0.0;
    if (motor.z != 0.0 || motor.w != 0.0) {
      vec2 wash = motorWash(p);
      wake += (smoothstep(0.38, 0.95, wash.x) + wash.y) * mix(0.28, 1.48, detail.b);
    }
    colour = mix(colour, vec3(0.90, 1.0, 0.96), clamp(cap * 0.82 + wake, 0.0, 0.93));
    #ifdef RIVER_MIRROR
      colour = mix(colour, horizon, smoothstep(130.0, 370.0, distanceToEye));
    #else
    colour = mix(colour, horizon, smoothstep(62.0, 370.0, distanceToEye));
    // The bank's trees mirrored in the water at its foot, clearest where the water is sheltered.
    if (offshore < 30.5) {
      float underBank = (1.0 - smoothstep(2.0, 30.0, offshore)) * (0.42 + 0.3 * shelter);
      colour = mix(colour, bankReflection * (0.8 + 0.4 * detail.b), underBank * (0.55 + 0.45 * fresnel));
    }
    #endif
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;
