import { washGLSL } from "./wash";
import { gustGlsl } from "../../sim/gusts";
import { hullWaveGLSL, HULLS } from "./hull-wave";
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
  uniform sampler2D foamMap;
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
  varying float vHullLift;
  // Hulls near by: middle and bow direction (scene x, z); then the water's level there, speed 0-1, heel
  // from -1 (port side low) to 1, and how much of the water round her shows; then her waterline on each side.
  ${hullWaveGLSL}
  // Waves that have broken on the player's hull: place, strength, radius. slapped while any is showing.
  uniform vec4 slaps[${SLAP_PATCHES}];
  uniform bool slapped;
  #include <fog_pars_fragment>

  // Foam covering the given fraction of the water, as lace that thins out as the amount falls. Further off,
  // where the lace can't be made out, it is an even tint.
  float lace(float amount, float field, float distanceToEye) {
    float covered = clamp(amount, 0.0, 1.0);
    float soft = 0.13 + 0.12 * covered;
    float broken = smoothstep(1.0 - covered - soft, 1.0 - covered + soft, field) * smoothstep(0.0, 0.12, covered);
    // Fine bubbles lie between the strands. They hold a thin trail together where only scraps of the lace are left.
    float film = covered * mix(0.30, 0.80, smoothstep(5.0, 16.0, distanceToEye));
    return mix(max(broken, film), film, smoothstep(9.0, 30.0, distanceToEye));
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
    // Bend the lace with the ripples so its bubbles never line up.
    vec2 foamUv = p * 0.71 + 0.03 * (detail.rg - 0.5) + 0.05 * vWaterNormal.xz;
    vec2 foamDx = dFdx(foamUv), foamDy = dFdy(foamUv);
    vec2 ripple = detail.rg * 2.0 - 1.0;
    if (distanceToEye < 110.0) {
      vec2 chop = textureGrad(rippleMap, chopUv, chopDx, chopDy).rg * 2.0 - 1.0;
      ripple += chop * (0.46 + 0.48 * smoothstep(3.0, 15.0, distanceToEye));
      #ifdef HIGH_QUALITY
        if (distanceToEye < 34.0) {
          vec4 fine = textureGrad(rippleMap, fineUv, fineDx, fineDy);
          ripple += (fine.gr * 2.0 - 1.0) * 0.72 * (1.0 - smoothstep(20.0, 34.0, distanceToEye));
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
        * 0.56 * breeze * smoothstep(6.0, 34.0, distanceToEye);
    #endif
    // Around the hulls: the slope of the water they push aside, the ripples they throw back, and where it turns white.
    float hullOff = 100.0;
    float churn = 0.0;
    if (distanceToEye < 40.0) {
      for (int i = 0; i < ${HULLS}; ++i) {
        vec4 state = hullStates[i];
        if (state.w <= 0.0) continue;
        vec2 at = hullLocal(p, hulls[i]);
        if (dot(at, at) > 25.0) continue;
        vec2 ahead = hulls[i].zw;
        vec2 starboard = vec2(-ahead.y, ahead.x);
        Hull ship = Hull(hullPort[i], hullStarboard[i], state.y, state.z);
        float speed = ship.speed;
        float off = hullEdge(at, ship);
        float lift = hullLift(at, ship);
        vec2 slope = vec2(hullLift(at + vec2(0.03, 0.0), ship) - lift, hullLift(at + vec2(0.0, 0.03), ship) - lift) / 0.03;
        float ring = max(off, 0.0);
        if (ring < 1.1) {
          vec2 away = vec2(hullEdge(at + vec2(0.02, 0.0), ship) - off, hullEdge(at + vec2(0.0, 0.02), ship) - off) / 0.02;
          slope -= away * cos(ring * 19.0 - time * 7.5 + detail.a * 5.0) * (0.10 + 0.10 * speed) * exp(-ring * 2.6)
            * (1.0 - smoothstep(0.6, 1.1, ring));
        }
        microSlope += state.w * (slope.x * ahead + slope.y * starboard);
        hullOff = min(hullOff, off + 0.3 * (1.0 - state.w));
        // A thin broken line where the water laps her, wider where a wave climbs her side and further aft along it.
        float climb = smoothstep(0.0, 0.07, vWaterPosition.y - vHullLift - state.x);
        float aft = clamp((0.85 - at.x) / 2.0, 0.0, 1.0);
        float width = 0.035 + 0.05 * climb + speed * (0.06 + 0.24 * aft);
        float edge = (1.0 - smoothstep(0.0, width, ring)) * (0.24 + 0.46 * speed + 0.34 * climb);
        // The bow wave tumbling over itself, and the crests it sends off her shoulders and quarters, once she has way on.
        float way = smoothstep(0.08, 0.34, speed);
        vec2 crests = hullCrests(at, ship);
        float tumble = bump((at.x - hullBow(ship) + 0.03) / 0.26) * exp(-ring * 5.5);
        float breaking = smoothstep(0.12, 0.85, speed);
        float white = max(edge, way * max(tumble * (0.35 + 0.75 * breaking), (crests.x + 0.9 * crests.y) * (0.16 + 0.62 * breaking)));
        // Water closing in behind the transom.
        float behind = -1.2 - at.x;
        float centre = 0.5 * (ship.starboard.w - ship.port.w);
        if (behind > -0.1) white = max(white, way * bump((at.y - centre) / (0.34 + 0.05 * behind)) * exp(-behind * 0.55) * (0.10 + 0.85 * sqrt(speed)) * smoothstep(-0.1, 0.1, behind));
        churn = max(churn, white * (1.0 + 0.6 * hullLow(at, ship)) * hullReach(at) * state.w);
      }
    }
    // Wake: how much foam is left on the water, and the ridges of its arms.
    vec2 wakeUV = (p - wakeOrigin) / ${WAKE_SPAN}.0;
    float wake = 0.0;
    if (min(wakeUV.x, wakeUV.y) > 0.0 && max(wakeUV.x, wakeUV.y) < 1.0) {
      // wakeMap has no mipmaps; textureLod(..., 0.0) avoids implicit derivatives in the branch.
      wake = textureLod(wakeMap, wakeUV, 0.0).a;
      if (distanceToEye < 40.0) {
        vec2 reach = vec2(0.22 / ${WAKE_SPAN}.0, 0.0);
        vec2 ridge = vec2(textureLod(wakeMap, wakeUV + reach.xy, 0.0).a, textureLod(wakeMap, wakeUV + reach.yx, 0.0).a) - wake;
        microSlope += ridge * 0.55;
      }
    }
    vec3 normal = normalize(vWaterNormal - vec3(microSlope.x, 0.0, microSlope.y));
    float facing = clamp(dot(normal, view), 0.0, 1.0);
    // Ripples too small to see tilt the water every way at once, so it mirrors less at a low angle than flat water
    // would, and blurs what it mirrors. More of them are too small to see further off.
    float rough = (0.07 + 0.09 * min(breeze, 1.3) + 0.05 * catspaw) * (1.0 - 0.45 * lull) + 0.05 * smoothstep(8.0, 60.0, distanceToEye);
    float fresnel = 0.0204 + 0.9796 * pow(1.0 - facing, 5.0 * exp(-2.69 * rough)) / (1.0 + 22.7 * pow(rough, 1.5));
    // Sunlit shallow-water sandstone/turquoise tint near the banks, plus subsurface emerald scatter through backlit crests.
    float shallow = (1.0 - smoothstep(1.2, 16.0, offshore)) * (1.0 - smoothstep(110.0, 260.0, distanceToEye));
    vec3 deepBody = mix(subsurface, vec3(0.24, 0.44, 0.42), shallow * 0.58);
    float backScatter = pow(max(0.0, dot(view, -sunDirection)), 3.0);
    float crestGlow = smoothstep(0.006, 0.085, vWaterPosition.y) * (1.0 - 0.85 * facing) * (0.45 + 0.95 * backScatter) * (1.0 - smoothstep(24.0, 85.0, distanceToEye));
    vec3 body = deepBody * (0.80 + 0.20 * facing + 0.65 * vWaterPosition.y) + vec3(0.03, 0.13, 0.11) * crestGlow;
    #ifdef RIVER_MIRROR
      // The reflector lies in local XY, with its Y axis pointing north (world -Z).
      vec4 projected = riverMatrix * vec4(p.x, -p.y, 0.0, 1.0);
      vec2 uv = projected.xy / projected.w;
      vec2 slope = (viewMatrix * vec4(normal.x, 0.0, normal.z, 0.0)).xz;
      vec2 distortion = slope * vec2(0.070, 0.26);
      uv += distortion * (0.46 + 0.54 * smoothstep(1.0, 9.0, distanceToEye))
        * mix(1.0, .24, smoothstep(12.0, 95.0, distanceToEye));
      // Wavelets stretch a reflection toward the eye: a blurred column of it, not a picture.
      float blur = 0.7 + 6.0 * rough;
      float smear = 0.34 * rough * (0.4 + 0.6 * smoothstep(2.0, 14.0, distanceToEye))
        * (1.0 - 0.6 * smoothstep(25.0, 110.0, distanceToEye));
      vec3 mirror = 0.30 * textureLod(riverMap, uv, blur).rgb
        + 0.24 * textureLod(riverMap, uv + vec2(0.0, 0.45 * smear), blur).rgb
        + 0.22 * textureLod(riverMap, uv - vec2(0.0, 0.45 * smear), blur).rgb
        + 0.13 * textureLod(riverMap, uv + vec2(0.0, smear), blur + 0.6).rgb
        + 0.11 * textureLod(riverMap, uv - vec2(0.0, smear), blur + 0.6).rgb;
      mirror /= 1.0 + 0.62 * dot(mirror, vec3(0.21, 0.72, 0.07));
      vec3 river = mix(body, mirror, .08 + .92 * fresnel);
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
    // Sun on the ripples: a broad dull sheen with a few sparks in it, not a polish.
    float glitter = 0.20 * pow(halfAngle, 48.0);
    #ifdef HIGH_QUALITY
      glitter += 2.2 * pow(halfAngle, 420.0) * smoothstep(0.52, 0.80, detail.b);
    #endif
    colour = colour * mix(0.68, 1.0, shadow) + vec3(1.0, 0.86, 0.64) * glitter * shadow;

    float cap = 0.0;
    // Crests that have bunched up tight enough spill down their faces, torn along the ripples. On a sheltered river in
    // a fresh breeze that is only the occasional one, in some places more than others.
    if (vFold > 0.15 && distanceToEye < 64.0) {
      float spill = smoothstep(0.28, 0.52, vFold + 0.10 * (breeze - 1.0) + 0.34 * (patchField - 0.5));
      cap = 0.62 * spill * min(breeze, 1.0) * (1.0 - distanceToEye / 64.0);
    }
    // The patches left by waves that burst on the player's hull. She sails on and leaves those behind, several metres by
    // the time they have faded.
    float burst = 0.0;
    if (slapped) {
      for (int i = 0; i < ${SLAP_PATCHES}; ++i) {
        vec4 slap = slaps[i];
        burst = max(burst, slap.z * (1.0 - smoothstep(0.35 * slap.w, slap.w, distance(p, slap.xy))));
      }
    }
    // Gentle animated water-edge foam lapping along the sandstone banks and jetties.
    float shoreLap = 0.0;
    if (offshore < 2.6 && distanceToEye < 160.0) {
      float waveLap = 0.5 + 0.5 * sin(offshore * 4.5 - time * 2.2 + detail.b * 4.0);
      shoreLap = (1.0 - smoothstep(0.25, 2.3, offshore)) * (0.35 + 0.65 * waveLap) * (0.45 + 0.55 * detail.b)
        * (1.0 - smoothstep(95.0, 160.0, distanceToEye)) * 0.62;
    }
    if (motor.z != 0.0 || motor.w != 0.0) {
      vec2 wash = motorWash(p);
      wake += 0.62 * smoothstep(0.45, 1.0, wash.x) + 0.9 * wash.y;
    }
    // The foam's lace lies on the water and is left behind with it. Bubbles below it lighten the water.
    float amount = max(max(cap, burst), max(wake, churn));
    float white = 0.0;
    float froth = 0.5;
    if (amount > 0.01) {
      froth = textureGrad(foamMap, foamUv, foamDx, foamDy).r;
      // It gathers thicker in some places than others.
      white = lace(amount * mix(0.55, 1.30, detail.b), froth, distanceToEye);
    }
    // The hull shades the water it sits in.
    colour *= mix(0.62, 1.0, smoothstep(-0.02, 0.24, hullOff));
    colour = mix(colour, vec3(0.20, 0.36, 0.35), 0.5 * smoothstep(0.05, 0.9, amount));
    colour = mix(colour, vec3(0.86, 0.91, 0.90) * mix(0.70, 1.04, froth) * mix(0.62, 1.0, shadow),
      clamp(white * mix(0.55, 0.95, froth) + shoreLap, 0.0, 0.92));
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
