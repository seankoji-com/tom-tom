// What the sailor is made of, on high quality: the painted atlas gives the colours, and this adds what tells skin
// from cloth from foam. Everything is worked out from where a point sits on the body in the bind pose (metres, as
// art/sailor/atlas.py paints it), so a crease stays on its elbow however the arm is bent.
import type { MeshStandardMaterial, Texture } from "three";

/** Noise and the bind-pose surface height, shared by the vertex and fragment shaders. */
const NOISE = /* glsl */ `
  // Set where a sailor is too far off for threads and freckles to show, and their sums are not worth working.
  bool kitFar = false;
  float kitHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.37, 0.71));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float kitNoise(vec3 p) {
    if (kitFar) return 0.5;
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(kitHash(i), kitHash(i + vec3(1, 0, 0)), f.x),
                   mix(kitHash(i + vec3(0, 1, 0)), kitHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(kitHash(i + vec3(0, 0, 1)), kitHash(i + vec3(1, 0, 1)), f.x),
                   mix(kitHash(i + vec3(0, 1, 1)), kitHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float blob(vec3 p, vec3 at, float r) {
    vec3 d = p - at;
    d.x = abs(p.x) - at.x;
    return exp(-dot(d, d) / (r * r));
  }
  /** Where cloth bunches: waist, armpits, elbows, lap and above the knees. */
  float bunching(vec3 p) {
    return clamp(blob(p, vec3(0.0, 0.80, p.z), 0.055) + blob(p, vec3(0.15, 1.02, 0.0), 0.075)
      + blob(p, vec3(0.275, 0.949, 0.016), 0.07) + blob(p, vec3(0.08, 0.72, 0.02), 0.085)
      + blob(p, vec3(0.11, 0.50, 0.03), 0.07), 0.0, 1.0);
  }
  /** Creases: ridges drawn out sideways, broken up by a second noise. */
  float creases(vec3 p) {
    float warp = kitNoise(p * 14.0);
    float a = 1.0 - abs(2.0 * kitNoise(vec3(p.x * 16.0, p.y * 52.0 + warp * 2.6, p.z * 16.0)) - 1.0);
    float b = 1.0 - abs(2.0 * kitNoise(vec3(p.x * 34.0 + warp * 3.0, p.y * 34.0, p.z * 30.0) + 7.0) - 1.0);
    return a * a * 0.7 + b * b * 0.3;
  }
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2D kitIds;
  varying vec3 vBind;
  varying vec3 vBindNormal;
  ${NOISE}
  float kitShare(vec4 ids, vec4 share, float want) { return dot(share, 1.0 - step(2.5, abs(ids - want))); }
  float seamLine(float d, float half_) {
    float px = max(fwidth(d), 1e-5);
    return 1.0 - smoothstep(half_, half_ + px, abs(d));
  }
`;

// Run straight after the atlas is read: sorts the texel into skin, hair, cloth, foam, webbing or neoprene, then
// gives each its colour detail, height, gloss and the soft shadow where one part of the body shades another.
const DETAIL = /* glsl */ `
  #include <map_fragment>
  float kitHeight = 0.0;
  float kitRough = 0.82;
  float kitSkin = 0.0;
  float kitSheen = 0.0;
  kitFar = vViewPosition.z > 11.0;
  if (kitFar) {
    // The same muted dyes and skin, without the work.
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), 0.14) * 0.93;
  } else {
    vec2 size = vec2(textureSize(kitIds, 0));
    vec2 texel = clamp(vMapUv, 0.0, 0.999) * size - 0.5;
    vec2 f = fract(texel);
    ivec2 base = ivec2(floor(texel));
    vec4 ids = 255.0 * vec4(texelFetch(kitIds, base, 0).a, texelFetch(kitIds, base + ivec2(1, 0), 0).a,
      texelFetch(kitIds, base + ivec2(0, 1), 0).a, texelFetch(kitIds, base + ivec2(1, 1), 0).a);
    vec4 share = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    vec3 p = vBind;
    float ax = abs(p.x);
    float front = step(0.0, vBindNormal.z);
    float jacket = kitShare(ids, share, 249.0), straps = kitShare(ids, share, 243.0), cap = kitShare(ids, share, 237.0);
    float sleeves = kitShare(ids, share, 231.0), cuffs = kitShare(ids, share, 225.0), shorts = kitShare(ids, share, 219.0);
    float cloth = max(max(sleeves, cuffs), shorts);
    float plain = 1.0 - clamp(cloth + jacket + straps + cap, 0.0, 1.0);
    float boot = plain * (1.0 - step(0.114, p.y));
    float eye = step(812.0 / 1024.0, vMapUv.x) * (1.0 - step(908.0 / 1024.0, vMapUv.x)) * step(72.0 / 1024.0, vMapUv.y)
      * (1.0 - step(168.0 / 1024.0, vMapUv.y));
    float bright = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    float hair = plain * step(1.2, p.y) * (1.0 - smoothstep(0.02, 0.08, bright)) * (1.0 - eye);
    float skin = plain * (1.0 - boot) * (1.0 - hair) * (1.0 - eye);
    float fine = max(fwidth(p.x) + fwidth(p.y) + fwidth(p.z), 1e-5);
    float near = 1.0 - smoothstep(0.0016, 0.0045, fine);
    float grain = kitNoise(p * 420.0) - 0.5;
    float mottle = kitNoise(p * 38.0) - 0.5;
    vec3 c = diffuseColor.rgb;

    // Dyed cloth in open air is never as pure as a screen colour: greyed a little, faded unevenly by the salt.
    float dyed = clamp(cloth + jacket + cap, 0.0, 1.0);
    c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 0.14 * dyed) * (1.0 + dyed * (0.16 * mottle + 0.09 * (kitNoise(p * 9.0) - 0.5)));

    // Woven and knitted cloth: threads, and the creases it falls into.
    float fold = creases(p);
    float bunch = bunching(p);
    float weave = sin((p.x + p.z) * 2400.0) * sin(p.y * 2400.0) * (1.0 - smoothstep(0.0006, 0.0015, fine));
    kitHeight += cloth * (fold * (0.0016 + 0.0055 * bunch) + 0.00012 * weave + 0.0004 * grain * near);
    c *= 1.0 - cloth * (0.3 * (1.0 - fold) * bunch - 0.1 * fold * bunch) + cloth * 0.14 * weave;
    // Seams: round the shoulder, down the sides and the inside of the leg.
    float seam = cloth * max(seamLine(ax - 0.128, 0.0012) * step(0.95, p.y), seamLine(p.z - 0.012, 0.0011) * (1.0 - step(0.13, ax)));
    c *= 1.0 - 0.3 * seam;
    kitHeight -= 0.0008 * seam;

    // The buoyancy vest: fat foam panels in nylon, pinched at their seams and stitched either side of them.
    float frontSeam = min(abs(p.y - 0.894), min(abs(p.y - 1.012), mix(abs(p.x), abs(ax - 0.058), front)));
    float edge = min(frontSeam, abs(p.y - 0.80));
    float puff = sqrt(clamp(edge / 0.022, 0.0, 1.0));
    float ripstop = max(seamLine(mod(p.x + p.z, 0.008) - 0.004, 0.0004), seamLine(mod(p.y, 0.008) - 0.004, 0.0004)) * near;
    kitHeight += jacket * (0.0085 * puff + 0.0016 * creases(p * 0.7) * (1.0 - puff * 0.5) + 0.00018 * ripstop);
    c *= 1.0 - jacket * (0.22 * (1.0 - smoothstep(0.0, 0.012, edge)) - 0.06 * ripstop);
    float stitch = seamLine(edge - 0.0062, 0.0007) * step(0.45, fract((p.x + p.y + p.z) * 165.0)) * near;
    c = mix(c, vec3(0.34, 0.31, 0.27), jacket * stitch * 0.55);
    // A band of reflective tape across each shoulder of the vest.
    float tape = jacket * seamLine(p.y - 1.052, 0.0075) * step(0.04, ax) * step(ax, 0.11);
    c = mix(c, vec3(0.42, 0.45, 0.47) * (0.9 + 0.2 * step(0.5, fract(p.x * 260.0))), tape);
    // Webbing: ribbed tape, with a moulded buckle on each strap.
    float rib = sin(p.y * 1500.0) * (1.0 - smoothstep(0.001, 0.0025, fine));
    kitHeight += straps * (0.0105 + 0.0003 * rib);
    c *= 1.0 + straps * 0.2 * rib;
    float strapAt = min(abs(p.y - 0.833), abs(p.y - 0.955));
    vec2 b = vec2(p.x - 0.03, strapAt);
    float buckle = front * step(0.79, p.y) * step(p.y, 1.0) * (1.0 - smoothstep(0.0, fine, max(abs(b.x) - 0.019, b.y - 0.012)));
    float catch_ = buckle * (1.0 - smoothstep(0.0, fine, max(abs(b.x) - 0.008, b.y - 0.006)));
    c = mix(c, mix(vec3(0.035, 0.037, 0.042), vec3(0.012), catch_), buckle);
    kitHeight += buckle * (0.004 - 0.0015 * catch_);

    // Cap: stitching beside each seam of its six panels.
    float around = atan(p.x, p.z - 0.05);
    float panel = abs(fract(around * 0.9549 + 0.5) - 0.5) / 0.9549;
    float capSeam = cap * seamLine(panel * length(vec2(p.x, p.z - 0.05)) - 0.0042, 0.0006) * step(0.4, fract(p.y * 170.0)) * near;
    c = mix(c, c * 1.9 + 0.03, 0.5 * capSeam);
    kitHeight += cap * (0.00035 * grain * near);

    // Neoprene boots, with a taped seam and a wet edge to the sole.
    kitHeight += boot * (0.0007 * grain + 0.0014 * creases(p * 1.4));
    c = mix(c, c * 2.6 + 0.01, boot * seamLine(p.y - 0.078, 0.0022));
    c *= 1.0 + boot * 0.45 * grain * near;

    // Skin: warmer and a little uneven, redder at the cheeks, nose, knees, elbows and knuckles.
    float face = skin * step(1.21, p.y) * front;
    float flush = face * (blob(p, vec3(0.043, 1.278, 0.125), 0.02) + 0.7 * blob(p, vec3(0.0, 1.283, 0.152), 0.012))
      + skin * (blob(p, vec3(0.118, 0.415, 0.09), 0.04) + blob(p, vec3(0.28, 0.945, -0.01), 0.035) + 0.6 * blob(p, vec3(0.40, 0.81, 0.2), 0.05));
    c *= mix(vec3(1.0), vec3(0.91, 0.80, 0.73) * (1.0 + 0.11 * mottle + 0.09 * grain * near), skin);
    c *= mix(vec3(1.0), vec3(1.04, 0.80, 0.76), clamp(flush, 0.0, 1.0) * 0.7);
    float freckle = face * smoothstep(0.66, 0.8, kitNoise(p * 620.0)) * blob(p, vec3(0.028, 1.288, 0.135), 0.026) * near;
    c *= 1.0 - 0.14 * freckle;
    // Hair in strands.
    c *= 1.0 + hair * 1.4 * (kitNoise(vec3(around * 90.0, p.y * 60.0, 1.0)) - 0.4);
    kitHeight += hair * 0.0025 * kitNoise(vec3(around * 60.0, p.y * 90.0, 3.0));

    // Where the body shades itself: under the vest and the chin, in the armpits, inside the arms, between the
    // legs, under the peak of the cap and under the thighs that are sat on.
    float shade = 0.0;
    shade += 0.36 * (1.0 - jacket) * (1.0 - straps) * (1.0 - smoothstep(0.0, 0.055, 0.80 - p.y)) * step(p.y, 0.805) * (1.0 - step(0.17, ax));
    shade += 0.34 * blob(p, vec3(0.135, 1.0, 0.01), 0.055);
    shade += 0.2 * step(0.175, ax) * step(0.82, p.y) * smoothstep(0.1, 0.8, -vBindNormal.x * sign(p.x));
    shade += 0.3 * blob(p, vec3(0.0, 0.67, 0.0), 0.075);
    shade += 0.18 * (1.0 - step(0.76, p.y)) * step(0.3, p.y) * smoothstep(0.2, 0.9, -vBindNormal.z);
    shade += 0.32 * step(1.16, p.y) * step(p.y, 1.245) * smoothstep(0.05, 0.6, -vBindNormal.y) * front;
    shade += 0.3 * (face + eye) * smoothstep(1.305, 1.345, p.y);
    shade += 0.1 * jacket * (1.0 - smoothstep(0.80, 0.86, p.y));
    c *= 1.0 - min(shade, 0.55);
    diffuseColor.rgb = c;

    kitSkin = skin;
    kitSheen = 0.55 * cloth + 0.3 * jacket + 0.35 * cap + 0.25 * hair;
    kitRough = 0.9 * cloth + 0.56 * jacket + 0.72 * straps + 0.85 * cap + 0.62 * boot + 0.55 * skin + 0.45 * hair + 0.2 * eye;
    kitRough = mix(kitRough, 0.32, max(buckle, tape));
    kitRough = clamp(kitRough, 0.2, 0.95);
  }
`;

const BUMP = /* glsl */ `
  #include <normal_fragment_maps>
  if (!kitFar) {
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1);
    vec3 slope = sign(det) * (dFdx(kitHeight) * r1 + dFdy(kitHeight) * r2);
    normal = normalize(abs(det) * normal - slope);
  }
`;

// Light on skin carries round past the edge of its shadow and comes out red, as it does through a child's cheek.
// Cloth catches a soft rim of sky at a glancing angle.
const LIGHT = /* glsl */ `
  #include <lights_fragment_end>
  #if NUM_DIR_LIGHTS > 0
  {
    float facing = dot(normal, directionalLights[0].direction);
    float wrap = saturate((facing + 0.55) / 1.55) - saturate(facing);
    reflectedLight.directDiffuse += kitSkin * wrap * vec3(0.95, 0.34, 0.2) * directionalLights[0].color * BRDF_Lambert(material.diffuseColor);
  }
  #endif
  {
    float rim = pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.0);
    reflectedLight.indirectDiffuse *= 1.0 + kitSheen * rim * 1.3;
    reflectedLight.indirectDiffuse += kitSkin * rim * 0.03 * vec3(1.0, 0.75, 0.6);
  }
`;

/**
 * Dresses a sailor's material in cloth, foam and skin. `ids` is the model's own atlas, whose alpha channel names
 * the kit region of each texel (art/sailor/layout.py KIT_IDS), which a repainted kit no longer carries.
 */
export function dressSailor(material: MeshStandardMaterial, ids: Texture) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.kitIds = { value: ids };
    shader.vertexShader = "varying vec3 vBind;\nvarying vec3 vBindNormal;\n" + NOISE + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vBind = position;
      vBindNormal = normal;
      // Clothes stand off the body unevenly, so limbs and trunk are not turned on a lathe. Not the hands, face or feet.
      float loose = step(0.47, position.y) * step(position.y, 1.14) * (1.0 - smoothstep(0.27, 0.33, abs(position.x)));
      transformed += normal * loose * (0.005 * (kitNoise(position * vec3(24.0, 38.0, 24.0)) - 0.45) * (0.4 + bunching(position)));`,
    );
    shader.fragmentShader = FRAGMENT_PARS + shader.fragmentShader
      .replace("#include <map_fragment>", DETAIL)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = kitRough;")
      .replace("#include <normal_fragment_maps>", BUMP)
      .replace("#include <lights_fragment_end>", LIGHT);
  };
  material.customProgramCacheKey = () => "sabot-sailor";
}
