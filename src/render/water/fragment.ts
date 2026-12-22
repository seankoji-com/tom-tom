import { washGLSL } from "./wash";
import { gustGlsl } from "../../sim/gusts";
import { SLAP_PATCHES } from "./slap";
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
  varying float vFold;
  // The player's hull: middle and bow direction (scene x, z); then the water's level there, her speed 0-1, 1 when
  // afloat, and 1 while any of the patches below is showing.
  uniform vec4 hull;
  uniform vec4 hullWash;
  // Waves that have broken on her: place, strength, radius.
  uniform vec4 slaps[${SLAP_PATCHES}];
  #include <fog_pars_fragment>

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
    // Around the hull: how far off its side this water is, and the ripples it throws back.
    vec2 fromHull = p - hull.xy;
    float hullOff = 100.0;
    if (hullWash.z > 0.0 && dot(fromHull, fromHull) < 6.5) {
      vec2 local = vec2(dot(fromHull, hull.zw), dot(fromHull, vec2(-hull.w, hull.z)));
      // The waterline as a rounded box, a little narrower forward.
      vec2 outside = abs(local) - vec2(0.86, 0.27 - 0.05 * local.x);
      vec2 clear = max(outside, 0.0);
      float reach = length(clear);
      hullOff = reach + min(max(outside.x, outside.y), 0.0) - 0.25;
      if (reach > 0.0) {
        vec2 away = clear * sign(local) / reach;
        vec2 awayWorld = away.x * hull.zw + away.y * vec2(-hull.w, hull.z);
        float ring = max(hullOff, 0.0);
        microSlope += awayWorld * cos(ring * 17.0 - time * 7.5 + detail.a * 2.5)
          * (0.17 + 0.16 * hullWash.y) * exp(-ring * 1.7) * (1.0 - smoothstep(0.6, 1.2, ring));
      }
    }
    vec3 normal = normalize(vWaterNormal - vec3(microSlope.x, 0.0, microSlope.y));
    float facing = clamp(dot(normal, view), 0.0, 1.0);
    float fresnel = F_Schlick(0.0204, 1.0, facing);
    // Sunlit shallow-water sandstone/turquoise tint near the banks, plus subsurface emerald scatter through backlit crests.
    float shallow = (1.0 - smoothstep(1.2, 16.0, offshore)) * (1.0 - smoothstep(110.0, 260.0, distanceToEye));
    vec3 deepBody = mix(subsurface, vec3(0.24, 0.44, 0.42), shallow * 0.58);
    float backScatter = pow(max(0.0, dot(view, -sunDirection)), 3.0);
    float crestGlow = smoothstep(0.006, 0.085, vWaterPosition.y) * (0.45 + 0.95 * backScatter) * (1.0 - smoothstep(24.0, 85.0, distanceToEye));
    vec3 body = deepBody * (0.80 + 0.20 * facing + 0.65 * vWaterPosition.y) + vec3(0.03, 0.19, 0.17) * crestGlow;
    #ifdef RIVER_MIRROR
      // The reflector lies in local XY, with its Y axis pointing north (world -Z).
      vec4 projected = riverMatrix * vec4(p.x, -p.y, 0.0, 1.0);
      vec2 uv = projected.xy / projected.w;
      vec2 slope = (viewMatrix * vec4(normal.x, 0.0, normal.z, 0.0)).xz;
      vec2 distortion = slope * vec2(0.070, 0.26);
      uv += distortion * (0.46 + 0.54 * smoothstep(1.0, 9.0, distanceToEye))
        * mix(1.0, .24, smoothstep(12.0, 95.0, distanceToEye));
      vec3 mirror = texture2D(riverMap, uv).rgb;
      mirror /= 1.0 + 0.42 * dot(mirror, vec3(0.21, 0.72, 0.07));
      vec2 edge = min(uv, 1.0 - uv);
      float valid = smoothstep(0.0, 0.04, min(edge.x, edge.y));
      vec3 river = mix(vec3(0.035, 0.092, 0.108), vec3(0.19, 0.35, 0.55), fresnel);
      river = mix(river, mix(body, mirror, .14 + .82 * fresnel), valid);
      river *= 0.87 + 0.26 * detail.b;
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
    float shadow = distanceToEye < 27.0 ? getShadowMask() : 1.0;
    float halfAngle = max(0.0, dot(normal, normalize(sunDirection + view)));
    float glitter = pow(halfAngle, 85.0 - 40.0 * catspaw) * 0.75;
    #ifdef HIGH_QUALITY
      glitter += 1.45 * pow(halfAngle, 240.0) + 2.4 * pow(halfAngle, 560.0) * (0.65 + 0.7 * detail.b);
    #endif
    colour = colour * mix(0.68, 1.0, shadow) + vec3(1.0, 0.86, 0.64) * glitter * shadow;

    float cap = 0.0;
    // Crests that have bunched up tight enough spill down their faces, torn along the ripples. On a sheltered river in
    // a fresh breeze that is only the occasional one, in some places more than others.
    if (vFold > 0.15 && distanceToEye < 64.0) {
      float spill = smoothstep(0.28, 0.52, vFold + 0.10 * (breeze - 1.0) + 0.34 * (patchField - 0.5));
      cap = spill * smoothstep(0.44, 0.70, detail.b + 0.20 * spill) * min(breeze, 1.0) * (1.0 - distanceToEye / 64.0);
    }
    // Water breaking on the player's hull: a broken line of foam along it, wider and whiter where a wave climbs the
    // side, streaming aft as she sails; and the patches left by waves that burst on her.
    // She sails on and leaves those behind, several metres by the time they have faded.
    float hullFoam = 0.0;
    float burst = 0.0;
    if (hullWash.w > 0.0 && dot(fromHull, fromHull) < 81.0) {
      for (int i = 0; i < ${SLAP_PATCHES}; ++i) {
        vec4 slap = slaps[i];
        burst = max(burst, slap.z * (1.0 - smoothstep(0.35 * slap.w, slap.w, distance(p, slap.xy))));
      }
    }
    if (hullOff < 1.2 || burst > 0.0) {
      // Bubbles: the breakup noise again, finer.
      float froth = 0.55 * detail.b + 0.45 * textureLod(rippleMap, p.yx * 2.7, log2(max(1.0, distanceToEye * 0.5))).b;
      float climb = smoothstep(0.0, 0.07, vWaterPosition.y - hullWash.x);
      float width = 0.05 + 0.07 * hullWash.y + 0.17 * climb;
      float lap = (1.0 - smoothstep(0.0, width, hullOff)) * (0.42 + 0.30 * hullWash.y + 0.55 * climb);
      hullFoam = lap * smoothstep(0.60 - 0.36 * lap, 0.74 - 0.30 * lap, froth + 0.08 * ripple.x)
        + burst * smoothstep(0.62 - 0.42 * burst, 0.77 - 0.34 * burst, froth + 0.07 * ripple.y);
    }
    // Gentle animated water-edge foam lapping along the sandstone banks and jetties.
    float shoreLap = 0.0;
    if (offshore < 2.6 && distanceToEye < 160.0) {
      float waveLap = 0.5 + 0.5 * sin(offshore * 4.5 - time * 2.2 + detail.b * 4.0);
      shoreLap = (1.0 - smoothstep(0.25, 2.3, offshore)) * (0.35 + 0.65 * waveLap) * (0.45 + 0.55 * detail.b)
        * (1.0 - smoothstep(95.0, 160.0, distanceToEye)) * 0.62;
    }
    vec2 wakeUV = (p - wakeOrigin) / ${WAKE_SPAN}.0;
    float inside = step(0.0, min(wakeUV.x, wakeUV.y)) * step(max(wakeUV.x, wakeUV.y), 1.0);
    // wakeMap has no mipmaps; textureLod(..., 0.0) avoids implicit derivatives in the branch.
    float wake = inside > 0.5 ? textureLod(wakeMap, wakeUV, 0.0).a * mix(0.58, 1.48, detail.b) : 0.0;
    if (motor.z != 0.0 || motor.w != 0.0) {
      vec2 wash = motorWash(p);
      wake += (smoothstep(0.38, 0.95, wash.x) + wash.y) * mix(0.28, 1.48, detail.b);
    }
    // Aerated turquoise bubble trail beneath the white foam edge of boat wakes.
    colour = mix(colour, vec3(0.22, 0.54, 0.56), smoothstep(0.05, 0.42, wake + hullFoam * 0.6 + cap * 0.4) * 0.42);
    colour = mix(colour, vec3(0.92, 0.99, 0.97) * mix(0.72, 1.0, shadow), clamp(cap * 0.82 + shoreLap + wake + hullFoam, 0.0, 0.94));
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
