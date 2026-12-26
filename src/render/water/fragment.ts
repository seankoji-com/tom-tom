import { RIDGE, washGLSL } from "./wash";
import { gustGLSL } from "./gust-map";
import { leeGLSL } from "./lee-map";
import { hullWaveGLSL, HULLS } from "./hull-wave";
import { SLAP_PATCHES } from "./slap";
import { WAKE_SPAN } from "./wake";

/** Buoys and moored boats whose waterline the shader draws at once. */
export const FLOATS = 6;

export const waterFragment = /* glsl */ `
  #include <common>
  #include <packing>
  ${gustGLSL}
  ${leeGLSL}
  #include <shadowmap_pars_fragment>
  #ifdef HAS_SKY
    // The sky as it is drawn behind the scenery, clouds and all.
    uniform samplerCube skyMap;
    uniform float skySize;
  #endif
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
  uniform vec3 sunLight;
  uniform vec3 horizon;
  uniform vec3 subsurface;
  uniform vec3 downwind;
  uniform float windStrength;
  uniform float time;
  // Metres the breeze has carried the ripples since the page loaded.
  uniform float drift;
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
  // Buoys and moored boats near by: middle and bow direction (scene x, z), then half length and half beam, 0 for none.
  uniform vec4 floats[${FLOATS}];
  uniform vec2 floatSizes[${FLOATS}];
  // How near the eye the nearest of them is, and how far the furthest.
  uniform vec2 floatSpan;
  // How near the eye the water the hulls stir begins, and how far off it ends.
  uniform vec2 hullSpan;
  // Metres each has sailed.
  uniform float hullRun[${HULLS}];
  // The passing powerboat's hull: its length and half its width.
  uniform vec2 motorHull;
  #include <fog_pars_fragment>

  // Foam covering the given fraction of the water, as lace that thins out as the amount falls. Further off,
  // where the lace can't be made out, it is an even tint.
  float lace(float amount, float field, float distanceToEye) {
    // The first of it is only air in the water. White comes once there is enough to float.
    float covered = clamp(amount * smoothstep(0.04, 0.62, amount), 0.0, 1.0);
    float soft = 0.30 + 0.16 * covered;
    float broken = smoothstep(1.0 - covered - soft, 1.0 - covered + soft, field) * smoothstep(0.0, 0.12, covered);
    // Fine bubbles lie between the strands. They hold a thin trail together where only scraps of the lace are left.
    float film = covered * mix(0.12 * (0.15 + 1.3 * field * field), 0.72 * covered * (0.35 + 0.9 * field), smoothstep(6.0, 26.0, distanceToEye));
    return mix(max(broken, film), film, smoothstep(24.0, 75.0, distanceToEye));
  }

  // The sun's share of the light: 0 in the shadow of a boat. Each face of the water takes its shadow from a little to one
  // side, so the edge breaks up over the ripples.
  float sunlit(vec2 lean) {
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow light = directionalLightShadows[0];
      vec4 at = vDirectionalShadowCoord[0];
      at.xy += mix(0.075, 0.03, smoothstep(0.1, 0.7, sunDirection.y)) * lean * at.w;
      return getShadow(directionalShadowMap[0], light.shadowMapSize, light.shadowIntensity, light.shadowBias, light.shadowRadius, at);
    #else
      return 1.0;
    #endif
  }

  // Ripples from one tile of them, as a slope in the scene's x and z. The tile is laid along a heading and drifts that way.
  vec2 ripples(vec2 p, vec2 heading, float tile, float pace) {
    vec2 side = vec2(-heading.y, heading.x);
    vec2 slope = texture2D(rippleMap, (vec2(dot(p, heading), dot(p, side)) - vec2(drift * pace, 0.0)) / tile).rg * 2.0 - 1.0;
    return (slope.x * heading + slope.y * side) * RIPPLE_SPAN;
  }

  // The same for ripples drawn only so far off. A lookup inside a branch has to be told how far apart pixels are.
  vec2 ripplesNear(vec2 p, vec2 stepX, vec2 stepY, vec2 heading, float tile, float pace) {
    vec2 side = vec2(-heading.y, heading.x);
    vec2 slope = textureGrad(rippleMap, (vec2(dot(p, heading), dot(p, side)) - vec2(drift * pace, 0.0)) / tile,
      vec2(dot(stepX, heading), dot(stepX, side)) / tile, vec2(dot(stepY, heading), dot(stepY, side)) / tile).rg * 2.0 - 1.0;
    return (slope.x * heading + slope.y * side) * RIPPLE_SPAN;
  }

  // The way a face of the water sends the eye. A ray that dips goes on to another wave, which shows it the sky just over
  // the horizon. Eased, so it leaves no line.
  vec3 bounce(vec3 view, vec2 face) {
    vec3 ray = reflect(-view, normalize(vec3(face.x, 1.0, face.y)));
    ray.y = 0.5 * (ray.y + sqrt(ray.y * ray.y + 0.0035));
    return ray;
  }

  vec3 skyAlong(vec3 ray, float skyLod) {
    #ifdef HAS_SKY
      vec3 light = textureLod(skyMap, ray, skyLod).rgb;
      // Ripples too fine to draw take the edge off a bright cloud. The sun's own glare is left to the glitter.
      return 1.32 * light / (1.0 + 0.85 * max(light.r, max(light.g, light.b)));
    #else
      return mix(horizon, horizon * vec3(0.55, 0.72, 0.95), smoothstep(0.0, 0.6, ray.y));
    #endif
  }

  #ifdef RIVER_MIRROR
    // The banks and boats a ray from the water meets, and how much of the sky they hide. The mirror's picture is of
    // everything in the directions water can reflect, from where its camera stood. Where the ray gets to, a little way
    // off, says which part of it to look at. Its plane has y pointing north (scene -z).
    vec4 sceneAlong(vec2 p, vec3 ray, float reach, float pictureLod) {
      vec3 at = vec3(p.x, 0.0, p.y) + ray * reach;
      vec4 projected = riverMatrix * vec4(at.x, -at.z, at.y, 1.0);
      vec2 uv = projected.xy / max(projected.w, 1e-4);
      // Past the top of the picture there is only sky.
      float inside = projected.w > 0.0 ? 1.0 - smoothstep(0.86, 1.05, uv.y) : 0.0;
      return textureLod(riverMap, uv, pictureLod) * inside;
    }
  #endif

  void main() {
    vec2 p = vWaterPosition.xz;
    vec2 wind = downwind.xz;
    vec2 crosswind = vec2(-wind.y, wind.x);
    vec2 windPoint = vec2(dot(p, wind), dot(p, crosswind));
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
    float breeze = windStrength * (1.0 - 0.62 * shelter) * (1.0 + gustRange * gust);

    // The breeze does not press evenly on the river. Two sizes of patch, so the pattern never shows.
    vec4 detail = texture2D(rippleMap, (windPoint - vec2(drift * 0.38, 0.0)) * vec2(0.024, 0.071));
    float patchField = detail.a;
    #ifdef HIGH_QUALITY
      patchField = 0.55 * patchField + 0.45 * texture2D(rippleMap, (windPoint - vec2(drift * 0.4, 0.0)) * vec2(0.0061, 0.0153)).a;
    #endif
    // Without patches the cat's-paws are scenery; with them they mark the gusts, and are seen from further off.
    float catspaw = gustRange > 0.0
      ? smoothstep(0.12, 0.44, gust + 0.42 * (patchField - 0.5)) * (1.0 - smoothstep(140.0, 260.0, distanceToEye))
      : smoothstep(0.50, 0.74, patchField) * min(breeze, 1.0) * 0.6;
    float lull = smoothstep(0.08, 0.65, -gust - 0.24 * (patchField - 0.5)) * (1.0 - smoothstep(140.0, 260.0, distanceToEye));
    // Behind a sail upwind the water lies smoother still, in patches, as the air there is torn.
    float lee = leeAt(p);
    if (lee > 0.0) {
      lee = smoothstep(0.02, 0.62, lee * mix(0.65, 1.35, smoothstep(0.25, 0.75, detail.a)));
      breeze *= 1.0 - 0.6 * lee;
      catspaw *= 1.0 - lee;
      lull = max(lull, lee);
    }
    float ruffled = clamp(breeze, 0.0, 1.3) * mix(0.52, 1.30, smoothstep(0.30, 0.72, patchField)) * (1.0 - 0.68 * lull);
    if (gustRange > 0.0) ruffled *= 1.0 + 0.60 * catspaw;

    // Ripples in three sizes, each running its own way at its own pace, so they pass through one another as real ones do.
    vec2 stepX = dFdx(p), stepY = dFdy(p);
    vec2 rippled = ripples(p + 7.3, normalize(wind + 0.95 * crosswind), 7.9, 0.95) * mix(0.050, 0.080, smoothstep(12.0, 60.0, distanceToEye));
    #ifdef HIGH_QUALITY
      // The longest take over from the mesh's waves where those fade out.
      rippled += ripples(p - 3.1, normalize(wind - 1.1 * crosswind), 33.0, 1.7) * mix(0.022, 0.066, smoothstep(12.0, 38.0, distanceToEye));
    #endif
    // The short ones, until they are too small to tell apart, and the smallest, that crinkle the waves beside the boat.
    if (distanceToEye < 95.0) {
      rippled += ripplesNear(p, stepX, stepY, normalize(wind - 0.55 * crosswind), 2.9, 0.52) * 0.086 * (1.0 - smoothstep(60.0, 95.0, distanceToEye));
      #ifdef HIGH_QUALITY
        if (distanceToEye < 28.0) rippled += ripplesNear(p + 1.7, stepX, stepY, normalize(wind - 0.8 * crosswind), 1.13, 0.31) * 0.088 * (1.0 - smoothstep(10.0, 28.0, distanceToEye));
      #endif
    }
    #ifdef MOTOR
      vec2 wash = motorWash(p);
    #else
      const vec2 wash = vec2(0.0);
    #endif
    // The ridges of a powerboat's wash are as rippled as the rest, and more so along their tops.
    vec2 microSlope = rippled * (ruffled + 0.55 * wash.x);
    // Ripples smaller than a pixel still tilt the water, every way at once. This is how steep the ones that can't be
    // seen are: a smooth surface close to, a rough one far off. The sampler follows a pixel's long way only so many times.
    float wide = max(length(stepX), length(stepY)), narrow = min(length(stepX), length(stepY));
    float unseen = clamp(log2(max(narrow, wide / RIPPLE_REACH) / 0.012) / 8.0, 0.0, 1.0);
    // Bend the lace with the ripples so its bubbles never line up.
    vec2 foamUv = p * 1.62 + 0.16 * rippled + 0.06 * vWaterNormal.xz;
    vec2 foamDx = dFdx(foamUv), foamDy = dFdy(foamUv);
    // Around the hulls: the slope of the water they push aside, the ripples they throw back, and where it turns white.
    float hullOff = 100.0;
    float churn = 0.0;
    // How much of a white hull shows through the water beside her.
    float underbody = 0.0;
    // Where this is beside the nearest moving hull, astern of a mark on the water she has passed: metres along and across.
    vec3 streamed = vec3(0.0);
    vec2 course = vec2(0.0, -1.0);
    // How far the hulls lift the water here, and how strongly the nearest of them throws ripples back.
    float raised = 0.0;
    float lapping = 0.0;
    #ifdef HIGH_QUALITY
    if (distanceToEye > floatSpan.x && distanceToEye < floatSpan.y) {
      for (int i = 0; i < ${FLOATS}; ++i) {
        vec2 size = floatSizes[i];
        if (size.x <= 0.0) break;
        vec2 from = p - floats[i].xy;
        if (dot(from, from) > (size.x + 1.6) * (size.x + 1.6)) continue;
        // Metres off an ellipse the size of her waterline.
        vec2 at = vec2(dot(from, floats[i].zw), dot(from, vec2(-floats[i].w, floats[i].z)));
        float inside = length(at / size);
        float off = inside * (inside - 1.0) / max(length(at / (size * size)), 0.001);
        float ring = max(off, 0.0);
        if (off < hullOff) lapping = 0.15;
        hullOff = min(hullOff, off);
        // The lap of the ripples, never thinner than a pixel or two far off.
        churn = max(churn, 0.60 * (1.0 - smoothstep(0.02, 0.10 + 0.5 * abs(rippled.x) + 0.004 * distanceToEye, ring)));
      }
    }
    #endif
    if (distanceToEye > hullSpan.x && distanceToEye < hullSpan.y) {
      for (int i = 0; i < ${HULLS}; ++i) {
        vec4 state = hullStates[i];
        if (state.w <= 0.0) continue;
        vec2 at = hullLocal(p, hulls[i]);
        if (!hullStirs(at)) continue;
        vec2 ahead = hulls[i].zw;
        vec2 starboard = vec2(-ahead.y, ahead.x);
        Hull ship = Hull(hullPort[i], hullStarboard[i], state.y, state.z);
        float speed = ship.speed;
        float off = hullEdge(at, ship);
        float ring = max(off, 0.0);
        vec2 crests = hullCrests(at, ship);
        raised += state.w * hullLiftBy(at, ship, off, crests);
        float clear = off + 0.3 * (1.0 - state.w);
        if (clear < hullOff) {
          lapping = 0.10 + 0.10 * speed;
          streamed = vec3(at.x + hullRun[i], at.y, at.x);
          course = ahead;
        }
        hullOff = min(hullOff, clear);
        underbody = max(underbody, state.w * exp(-ring * 11.0));
        // A thin broken line where the water laps her, wider where a wave climbs her side and further aft along it.
        float climb = smoothstep(0.0, 0.07, vWaterPosition.y - vHullLift - state.x);
        float aft = clamp((0.85 - at.x) / 2.0, 0.0, 1.0);
        float width = 0.05 + 0.05 * climb + 0.3 * abs(rippled.x) + 0.004 * distanceToEye + speed * (0.13 + 0.24 * aft);
        float edge = (1.0 - smoothstep(0.0, width, ring)) * (0.50 + 0.42 * speed + 0.34 * climb);
        // The bow wave tumbling over itself, and the crests it sends off her shoulders and quarters, once she has way on.
        float way = smoothstep(0.08, 0.34, speed);
        float tumble = max(bump((at.x - hullBow(ship) + 0.03) / 0.30), 0.62 * smoothstep(-0.95, 0.75, at.x)) * exp(-ring * mix(9.0, 3.4, speed));
        float breaking = smoothstep(0.10, 0.66, speed);
        float white = max(edge, way * max(tumble * (0.42 + 0.90 * breaking), (crests.x + 0.9 * crests.y) * (0.20 + 0.78 * breaking)));
        // Water closing in behind the transom.
        float behind = -1.2 - at.x;
        float centre = 0.5 * (ship.starboard.w - ship.port.w);
        if (behind > -0.1) white = max(white, way * bump((at.y - centre) / (0.34 + 0.05 * behind)) * exp(-behind * 0.55) * (0.10 + 0.85 * sqrt(speed)) * smoothstep(-0.1, 0.1, behind));
        churn = max(churn, white * (1.0 + 0.6 * hullLow(at, ship)) * hullReach(at) * state.w);
      }
    }
    #ifdef MOTOR
      // A powerboat's ridges are seen by the light on their faces, as every other wave is.
      raised += ${RIDGE} * wash.x;
    #endif
    // The slope of the raised water, and which way is away from the nearest hull, read off the pixels alongside: that costs
    // nothing, where working each hull's shape out again a little to one side cost more than all the reflections.
    vec4 change = vec4(dFdx(raised), dFdy(raised), dFdx(hullOff), dFdy(hullOff));
    #ifdef MOTOR
      bool heaped = hullOff < 6.0 || wash.x > 0.0;
    #else
      bool heaped = hullOff < 6.0;
    #endif
    if (heaped) {
      float turn = stepX.x * stepY.y - stepX.y * stepY.x;
      turn = abs(turn) > 1e-9 ? 1.0 / turn : 0.0;
      vec2 uphill = vec2(change.x * stepY.y - change.y * stepX.y, change.y * stepX.x - change.x * stepY.x) * turn;
      microSlope += clamp(uphill, -0.6, 0.6);
      float ring = max(hullOff, 0.0);
      if (ring < 1.4) {
        vec2 away = vec2(change.z * stepY.y - change.w * stepX.y, change.w * stepX.x - change.z * stepY.x) * turn;
        microSlope -= away / max(length(away), 1.0) * cos(ring * 17.0 - time * 6.5 + 9.0 * rippled.x) * lapping * exp(-ring * 2.5)
          * (1.0 - smoothstep(0.8, 1.4, ring));
      }
    }
    // Wake: how much foam is left on the water, and the ridges of its arms.
    vec2 wakeUV = (p - wakeOrigin) / ${WAKE_SPAN}.0;
    float wake = 0.0;
    if (min(wakeUV.x, wakeUV.y) > 0.0 && max(wakeUV.x, wakeUV.y) < 1.0) {
      // wakeMap has no mipmaps; textureLod(..., 0.0) avoids implicit derivatives in the branch.
      wake = 1.4 * textureLod(wakeMap, wakeUV, 0.0).a;
      if (distanceToEye < 40.0) {
        vec2 reach = vec2(0.22 / ${WAKE_SPAN}.0, 0.0);
        vec2 ridge = vec2(textureLod(wakeMap, wakeUV + reach.xy, 0.0).a, textureLod(wakeMap, wakeUV + reach.yx, 0.0).a) - wake;
        // The arms of the wake stand up as waves, and are seen by their slope before their foam.
        // Broken water is rougher than the river round it, so they glitter instead of shining like a sheet.
        microSlope += ridge * 0.95 + rippled * min(1.6 * wake, 1.1);
      }
    }
    vec2 lean = vWaterNormal.xz / vWaterNormal.y - microSlope;
    float rough = sqrt(0.0007 + 0.019 * unseen * ruffled * (1.0 + 0.5 * catspaw));
    // At a low angle the faces that lean toward the eye are the ones that show, and the backs of the ripples are hidden.
    float across = length(view.xz);
    vec2 toward = view.xz / max(across, 1e-4);
    float low = rough * across / max(view.y, 0.004);
    float tilt = rough * low / (0.8 + 1.1 * low);
    vec2 seen = lean + toward * tilt;
    // Nor can a face turned away from the eye be seen: what shows there is the crest in front of it, side on.
    float square = dot(vec3(seen.x, 1.0, seen.y), view) - 0.05;
    seen += toward * (0.5 * (sqrt(square * square + 0.004) - square)) / max(across, 0.2);
    float facing = clamp(dot(normalize(vec3(seen.x, 1.0, seen.y)), view), 0.0, 1.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0 * exp(-2.69 * rough)) / (1.0 + 22.7 * pow(rough, 1.5));

    // The sky, banks and boats in it. The ripples too small to see spread each point of them up and down the picture.
    // Boats are mirrored from close by and the banks from far off: a ripple bends a long reflection more.
    float reach = min(60.0, 2.5 + min(hullOff, 1.1 * distanceToEye));
    #ifdef HAS_SKY
      // Never a sharp picture of a cloud, even close to: every face of the water is crinkled finer than it is drawn.
      // Closer still, one ripple swings the eye right across a cloud and back, and a sharp one would show as torn paper.
      float skyLod = clamp(log2(skySize * rough * 1.25), 5.0, 6.5) + 1.8 * (1.0 - smoothstep(8.0, 45.0, distanceToEye));
    #else
      float skyLod = 0.0;
    #endif
    float pictureLod = clamp(log2(768.0 * rough * 0.05), 0.0, 1.0) + 1.1 * smoothstep(9.0, 24.0, distanceToEye) * (1.0 - smoothstep(45.0, 110.0, distanceToEye));
    // Close to, away from any hull, what is mirrored is the far bank, in scraps the ripples tear off it. Their edges are soft.
    // Beside a hull what is mirrored is her own side and sail, a little softened, or it would lie there as cut paper.
    pictureLod += (1.0 - smoothstep(12.0, 30.0, distanceToEye)) * (1.3 * smoothstep(0.15, 0.9, hullOff) + 1.7 * smoothstep(0.8, 4.0, hullOff));
    vec3 reflection = skyAlong(bounce(view, seen), skyLod);
    #ifdef RIVER_MIRROR
      // A bank or a boat keeps its shape on the water, broken into bands by the ripples: what the eye picks out of it comes
      // off the faces that lie nearly level, so they are taken at less than half their lean.
      // Further off the eye runs together more of them, and the shape steadies.
      float steady = smoothstep(7.0, 40.0, distanceToEye);
      vec2 flatter = lean * mix(0.42, 0.24, steady);
      vec4 scenery = sceneAlong(p, bounce(view, flatter), reach, pictureLod);
      // Close to, where every ripple is drawn, one look is enough.
      if (rough > 0.045 && distanceToEye < 80.0) {
        vec2 further = toward * rough * mix(0.62, 0.26, steady);
        scenery = 0.5 * scenery + 0.5 * sceneAlong(p, bounce(view, flatter + further * clamp(rippled.x * 14.0, -1.0, 1.0)), reach, pictureLod);
      }
    #endif

    // Light that went into the water and came back out: green-brown over the shallows, and brighter through the thin
    // top of a wave with the sun behind it.
    float edge = min(9.0, 1.4 * wide);
    float shallow = (1.0 - smoothstep(0.6, 15.0 + edge, offshore)) * (1.0 - smoothstep(220.0, 420.0, distanceToEye));
    vec3 body = mix(subsurface, vec3(0.190, 0.190, 0.105), shallow * 0.85);
    body = mix(body, vec3(0.20, 0.33, 0.27), 0.6 * underbody);
    float sunward = dot(lean, sunDirection.xz);
    body *= 0.86 + 0.9 * clamp(sunward, -0.4, 0.5);
    float through = pow(max(0.0, dot(view.xz, -sunDirection.xz)), 2.0);
    body += subsurface * vec3(0.75, 1.25, 1.0) * smoothstep(0.01, 0.13, vWaterPosition.y) * (0.10 + 1.4 * through)
      * (1.0 - smoothstep(24.0, 85.0, distanceToEye));
    float shadow = distanceToEye < 27.0 ? sunlit(lean) : 1.0;
    body *= mix(mix(0.82, 0.70, smoothstep(0.1, 0.7, sunDirection.y)), 1.0, shadow);
    // Shaded water mirrors no less of the sky, but the eye reads the shadow in it: the light caught by all the ripples too
    // fine to draw is gone. There is less of that light to lose from a low sun.
    vec3 colour = mix(body, reflection * mix(mix(0.95, 0.80, smoothstep(0.1, 0.7, sunDirection.y)), 1.0, shadow), fresnel);
    #ifdef RIVER_MIRROR
      // The banks and boats go over the sky they hide. They show more plainly than the sky does: it comes from every way
      // the ripples lean, a hull or a hillside from one.
      // Seen from the water a bank shows its shaded underside, so it is a deeper green there than from here.
      float plain = min(0.86, fresnel * mix(0.6, 2.3, smoothstep(0.05, 0.34, fresnel)));
      // A gust roughens them away, and a lull lays them out plain.
      if (gustRange > 0.0) plain *= 1.0 - 0.55 * catspaw + 0.25 * lull;
      // Over the shallows the bottom shows through them.
      plain *= mix(0.45, 1.0, smoothstep(0.0, 9.0 + edge, offshore));
      // Broken water mirrors nothing, or a buoy's reflection would lie in orange flecks along a wake.
      plain *= 1.0 - 0.9 * smoothstep(0.12, 0.6, max(wake, churn));
      scenery.rgb = max(vec3(0.0), mix(vec3(dot(scenery.rgb, vec3(0.21, 0.72, 0.07))), scenery.rgb, 1.35))
        * mix(1.0, 0.62, smoothstep(12.0, 60.0, distanceToEye));
      colour = colour * (1.0 - scenery.a * plain) + scenery.rgb * plain;
    #endif
    // Gusts darken the water and lulls polish it, a little more than they would, so a sailor can read them.
    // Most where a sailor looks for them, ten to fifty metres off. Further off they pack into bars, and are eased.
    float read = mix(0.42, 1.25, smoothstep(0.015, 0.09, view.y)) * mix(1.0, 0.8, smoothstep(0.2, 0.5, view.y));
    // Dark water in a gust is still water: it keeps well over half its light.
    colour *= max(0.60, 1.0 + (0.42 * lull - (gustRange > 0.0 ? 0.42 : 0.10) * catspaw * (0.55 + 0.9 * patchField)) * read);
    // Dark water in a gust is a deep blue: its faces are turned up to the top of the sky.
    if (gustRange > 0.0) colour *= mix(vec3(1.0), vec3(0.80, 0.95, 1.14), catspaw * min(1.0, read));

    // The sun in it: how much of this patch of water leans just the right way to throw it at the eye.
    vec3 halfway = normalize(sunDirection + view);
    vec2 miss = halfway.xz / halfway.y - lean;
    float spread = 1.5 * rough * rough + 0.0016;
    float glare = exp(-0.5 * dot(miss, miss) / spread) / (6.2832 * spread);
    #ifdef HIGH_QUALITY
      // Where a pixel holds many ripples, one of them picked at random stands for the lot: now and then it is the one
      // that throws the sun at the eye, which is what glitter is. On average it comes to the same light.
      if (glare > 0.05 && unseen > 0.12) {
      // The picture they are picked from is laid larger the further off it is, a power of two at a time, so that one of its
      // texels is always two or three pixels wide: a spark is then a short soft dash, as it is on water, and not a dot.
      float coarser = exp2(floor(log2(max(narrow, 0.002) / 0.0021)));
      vec2 facet = 1.4 * RIPPLE_SPAN * (textureLod(rippleMap, (p * 0.73 - wind * drift * 0.11) / coarser, 0.0).rg * 2.0 - 1.0) - miss / sqrt(spread);
      // Well off the sun's path the odd one that does would be a lone white speck, so there it stays a sheen.
      float path = smoothstep(0.05, 0.5, glare);
      // Further off more of them share a pixel, and the sparks close up into a shimmer.
      float fine = mix(7.0, 1.8, smoothstep(16.0, 90.0, distanceToEye));
      glare = mix(glare, exp(-0.5 * fine * dot(facet, facet)) * fine / (6.2832 * spread), path * smoothstep(0.12, 0.4, unseen));
      }
    #endif
    float glancing = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(halfway, view)), 5.0);
    colour += sunLight * min(glare * glancing / (4.0 * max(view.y, 0.05) * pow(halfway.y, 4.0)), mix(5.0, 1.3, smoothstep(8.0, 40.0, distanceToEye))) * shadow;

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
    // Where the river laps the bank: the water darkens at the foot of the stone, and a broken line of foam stands off it,
    // wandering along the shore and drawn out and back by each surge, with scraps left floating between.
    float shoreLap = 0.0;
    if (offshore < 3.4 + edge && distanceToEye < 340.0) {
      float reachField = textureLod(rippleMap, p * 0.061, 0.0).b, gaps = textureLod(rippleMap, p.yx * 0.137 + 0.31, 0.0).a;
      float surge = 0.17 * sin(time * 0.85 + 7.0 * reachField) + 0.07 * sin(time * 1.9 - 11.0 * gaps);
      float standoff = offshore - (0.30 + 0.95 * smoothstep(0.25, 0.8, reachField) + surge);
      float scraps = textureGrad(foamMap, foamUv * 0.74, foamDx * 0.74, foamDy * 0.74).r;
      float line = (1.0 - smoothstep(0.04, 0.30 + 0.55 * edge, abs(standoff))) * smoothstep(0.36, 0.70, scraps + 0.55 * (gaps - 0.42));
      float left = (1.0 - smoothstep(-0.3, 0.35 + edge, standoff)) * smoothstep(0.60, 0.88, scraps + 0.25 * (gaps - 0.5));
      shoreLap = (0.80 * line + 0.34 * left) * (1.0 - smoothstep(90.0, 300.0, distanceToEye));
      colour *= mix(0.46, 1.0, smoothstep(0.0, 0.55 + 0.7 * edge + 0.5 * surge, offshore));
    }
    #ifdef MOTOR
    {
      vec2 delta = p - motor.xy;
      // The first ridges break as they leave her, and only their tops are white further off.
      if (wash.x + wash.y > 0.0) {
      // Torn by the churning under it into patches a metre or two across, with dark water between.
      vec4 torn = textureLod(rippleMap, vec2(dot(delta, motor.zw) * 0.05 + time * 0.012, dot(delta, vec2(-motor.w, motor.z)) * 0.13), 0.0);
      float patches = smoothstep(0.30, 0.62, 0.6 * torn.b + 0.4 * torn.a);
      // The crest spills in one place and not the next, a few metres at a time, and what has spilled lies behind it in rags.
      float from = length(delta);
      vec4 spills = textureLod(rippleMap, p * vec2(0.043, 0.057) + 0.17, 0.0);
      float spilling = mix(1.0, smoothstep(0.40, 0.66, 0.7 * spills.b + 0.3 * torn.b), smoothstep(5.0, 16.0, from));
      wake += (0.30 + 1.5 * exp(-from / 18.0)) * smoothstep(mix(0.72, 0.36, spilling), 1.0, wash.x) * spilling * (0.30 + 1.0 * patches);
      wake += wash.y * mix(1.9, 0.35 + 1.5 * patches, smoothstep(2.0, 12.0, length(delta)));
      }
      // White water thrown off her bow and along her sides.
      float along = dot(delta, motor.zw);
      if (along > -0.5 && along < motorHull.x + 1.0) {
        float beside = abs(dot(delta, vec2(-motor.w, motor.z))) - motorHull.y * (1.0 - smoothstep(0.5, 1.0, along / motorHull.x));
        hullOff = min(hullOff, max(beside, along - motorHull.x));
        float thrown = 0.25 + 0.95 * (1.0 - clamp(along / motorHull.x, 0.0, 1.0));
        churn = max(churn, 1.15 * (1.0 - smoothstep(0.35 * thrown, thrown, beside)) * (1.0 - smoothstep(motorHull.x, motorHull.x + 0.5, along)));
      }
    }
    #endif
    // The foam's lace lies on the water and is left behind with it. Bubbles below it lighten the water.
    float amount = max(max(cap, burst), max(wake, 0.62 * churn));
    float white = 0.0;
    float froth = 0.5;
    float bubbles = 0.5;
    // Beside and astern of a hull the lace is drawn out along her course: bubbles laid down in lines, not a net.
    float drawn = 0.5;
    if (hullOff < 3.5 && max(churn, wake) > 0.02) {
      const vec2 longways = vec2(0.42, 1.5);
      vec2 abeam = vec2(-course.y, course.x);
      vec2 acrossX = vec2(dot(stepX, course), dot(stepX, abeam)) * longways, acrossY = vec2(dot(stepY, course), dot(stepY, abeam)) * longways;
      drawn = 0.62 * textureGrad(foamMap, streamed.xy * longways, acrossX, acrossY).r
        + 0.38 * textureGrad(foamMap, streamed.yx * longways.yx * 2.3 + 0.37, acrossX.yx * 2.3, acrossY.yx * 2.3).g;
    }
    if (amount > 0.01) {
      // Far off the lace averages out to nothing in particular: look at bigger rafts of it instead.
      float raft = smoothstep(10.0, 24.0, distanceToEye);
      if (raft < 1.0) {
        vec2 foam = textureGrad(foamMap, foamUv, foamDx, foamDy).rg;
        froth = foam.r;
        bubbles = foam.g;
      }
      if (raft > 0.0) {
        froth = mix(froth, textureGrad(foamMap, foamUv * 0.21, foamDx * 0.21, foamDy * 0.21).r, raft);
        bubbles = mix(bubbles, froth, raft);
      }
      float along = 1.0 - smoothstep(1.6, 3.4, hullOff);
      froth = mix(froth, drawn, 0.85 * along);
      bubbles = mix(bubbles, drawn, 0.6 * along);
      // It gathers thicker in some places than others.
      white = lace(min(amount, 1.05) * mix(0.62, 0.86, detail.b), froth, distanceToEye);
      // Each scrap is thickest in the middle, where the bubbles heap up, and only a film at its edge.
      white *= mix(0.45 + 0.75 * white, 1.0, clamp(amount - 0.4, 0.0, 1.0));
    }
    // Close along a moving hull it is white from whichever side she is seen: a narrow collar, drawn out into streaks that
    // stream aft past her.
    float collar = 0.0;
    if (churn > 0.12 && hullOff < 0.7) {
      collar = 0.95 * smoothstep(0.12, 0.60, churn) * exp(-4.2 * max(hullOff, 0.0)) * smoothstep(0.18, 0.72, drawn + 0.55 * exp(-14.0 * max(hullOff, 0.0)))
        // It ends with her side: astern there is the wake.
        * smoothstep(-1.35, -0.75, streamed.z);
    }
    // The hull shades the water it sits in.
    colour *= mix(mix(0.62, 0.92, underbody), 1.0, smoothstep(-0.02, 0.24, hullOff));
    // And turns up against it in a thin dark lip, drawn no finer than a pixel.
    colour *= mix(0.42, 1.0, smoothstep(0.0, 0.035 + 0.0016 * distanceToEye, hullOff));
    vec3 sunTint = sunLight / max(sunLight.r, 0.001);
    colour = mix(colour, vec3(0.17, 0.33, 0.29) * mix(vec3(1.0), sunTint, 0.5) * mix(0.7, 1.0, shadow), 0.42 * smoothstep(0.08, 0.9, max(max(0.4 * cap, burst), max(wake, churn))));
    colour = mix(colour, mix(vec3(0.58, 0.70, 0.78), vec3(0.94, 0.98, 1.0) * mix(vec3(1.0), sunTint, 0.5), mix(0.15, 1.0, shadow)) * mix(0.60, 1.04, bubbles) * mix(0.62, 1.0, smoothstep(0.05, 0.45, sunDirection.y)),
      clamp(white * mix(0.50, 1.0, bubbles) + shoreLap + collar, 0.0, 0.92));
    #ifndef RIVER_MIRROR
      // The bank's trees mirrored in the water at its foot, clearest where the water is sheltered.
      if (offshore < 30.5) {
        float underBank = (1.0 - smoothstep(2.0, 30.0, offshore)) * (0.42 + 0.3 * shelter);
        colour = mix(colour, bankReflection * (0.8 + 0.4 * detail.b), underBank * (0.25 + 0.75 * fresnel));
      }
    #endif
    // The last of the water is a film over wet sand and rock. Drawn no thinner than a pixel or two, so the edge stays soft.
    float brim = 0.6 + 1.3 * edge;
    colour = mix(colour, vec3(0.085, 0.078, 0.052) + 0.12 * reflection, 0.72 * (1.0 - smoothstep(0.0, brim, offshore)) * (1.0 - smoothstep(250.0, 600.0, distanceToEye)));
    // The mesh ends over a kilometre off, where a flat sheet of this colour carries on.
    colour = mix(colour, horizon, smoothstep(600.0, 1150.0, distanceToEye));
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;
