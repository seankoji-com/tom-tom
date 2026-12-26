// What the sailor is made of, on high quality: the painted atlas gives the colours, and this adds what tells skin
// from cloth from foam. Everything is worked out from where a point sits on the body in the bind pose (metres, as
// art/sailor/atlas.py paints it), so a crease stays on its elbow however the arm is bent.
import { Color, type MeshStandardMaterial, type Texture } from "three";
import { detailTexture } from "./detail-texture";

/** Where cloth bunches: waist, armpits, elbows, lap and above the knees. */
const BUNCHING = /* glsl */ `
  float blob(vec3 p, vec3 at, float r) {
    vec3 d = p - at;
    d.x = abs(p.x) - at.x;
    return exp(-dot(d, d) / (r * r));
  }
  float bunching(vec3 p) {
    return clamp(blob(p, vec3(0.0, 0.80, p.z), 0.055) + blob(p, vec3(0.15, 1.02, 0.0), 0.075)
      + blob(p, vec3(0.275, 0.949, 0.016), 0.07) + blob(p, vec3(0.08, 0.72, 0.02), 0.085)
      + blob(p, vec3(0.11, 0.50, 0.03), 0.07), 0.0, 1.0);
  }
`;

/** Lumps in the cut of the clothes, for the few thousand vertices. */
const LUMPS = /* glsl */ `
  float kitHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.37, 0.71));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float kitNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(kitHash(i), kitHash(i + vec3(1, 0, 0)), f.x),
                   mix(kitHash(i + vec3(0, 1, 0)), kitHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(kitHash(i + vec3(0, 0, 1)), kitHash(i + vec3(1, 0, 1)), f.x),
                   mix(kitHash(i + vec3(0, 1, 1)), kitHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

// The life jacket's outline, as art/sailor/layout.py vest_mask cuts it, so its edge can be drawn clean whatever
// the atlas's texels and the mesh's triangles make of it. Metres in the bind pose; positive inside.
const VEST = /* glsl */ `
  float vestEdge(vec3 p, float front) {
    float ax = abs(p.x);
    float neck = 0.05 * mix(smoothstep(1.061, 1.106, p.y), smoothstep(1.006, 1.111, p.y), front);
    float arm = max(1.016 - p.y, 0.115 - ax);
    return min(min(p.y - 0.798, arm), neck > 0.004 ? ax - neck : 1.0);
  }
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2D kitIds;
  uniform sampler2D kitDetail;
  uniform vec3 kitJacket;
  uniform vec3 kitSleeves;
  varying vec3 vBind;
  varying vec3 vBindNormal;
  ${BUNCHING}
  ${VEST}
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
  bool kitFar = vViewPosition.z > 8.5;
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
    float fine = max(fwidth(p.x) + fwidth(p.y) + fwidth(p.z), 1e-5);
    // The vest's own outline over the trunk, in the kit's colours, bound all round its edge in dark tape. The atlas
    // paints a binding there too, in saw-teeth of whole texels that its height would light up as specks: not used.
    float inset = vestEdge(p, front);
    float atEdge = straps * step(abs(inset), 0.012);
    straps -= atEdge;
    float worn = jacket + sleeves + atEdge;
    float trunk = step(ax, 0.14) * step(0.775, p.y) * step(p.y, 1.19) * step(0.5, worn);
    float within = smoothstep(-0.0015 - 0.4 * fine, 0.0015 + 0.4 * fine, inset);
    jacket = mix(jacket, worn * within, trunk);
    sleeves = mix(sleeves, worn * (1.0 - within), trunk);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(kitSleeves, kitJacket, within), trunk);
    float hem = step(ax, 0.15) * step(0.775, p.y) * step(p.y, 1.19) * step(0.5, jacket + sleeves + straps)
      * (1.0 - smoothstep(0.0048, 0.0048 + fine * 0.6, abs(inset)));
    float cloth = max(max(sleeves, cuffs), shorts);
    float plain = 1.0 - clamp(cloth + jacket + straps + cap, 0.0, 1.0);
    float boot = plain * (1.0 - step(0.114, p.y));
    float eye = step(812.0 / 1024.0, vMapUv.x) * (1.0 - step(908.0 / 1024.0, vMapUv.x)) * step(72.0 / 1024.0, vMapUv.y)
      * (1.0 - step(168.0 / 1024.0, vMapUv.y));
    float bright = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    float hair = plain * step(1.2, p.y) * (1.0 - smoothstep(0.02, 0.08, bright)) * (1.0 - eye);
    float skin = plain * (1.0 - boot) * (1.0 - hair) * (1.0 - eye);
    float near = 1.0 - smoothstep(0.0016, 0.0045, fine);
    // One baked sample apiece: grain over a hand's width, blotches and creases over half a metre.
    vec2 across = vec2(p.x + p.z, p.y);
    vec4 finely = texture2D(kitDetail, across * 6.6);
    vec4 broadly = texture2D(kitDetail, across * 2.4);
    float grain = finely.r - 0.5;
    float mottle = broadly.g - 0.5;
    vec3 c = diffuseColor.rgb;

    // Dyed cloth in open air is never as pure as a screen colour: greyed a little, faded unevenly by the salt.
    float dyed = clamp(cloth + jacket + cap, 0.0, 1.0);
    c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 0.14 * dyed) * (1.0 + dyed * (0.2 * mottle + 0.08 * (broadly.a - 0.5)));

    // Woven and knitted cloth: threads, and the creases it falls into. The threads are colour only: taken as
    // height, their slope beats against the pixels and rings the cloth with contours.
    float fold = texture2D(kitDetail, vec2(across.x, p.y * 3.25 + 0.16 * mottle)).b;
    float bunch = bunching(p);
    // Broad pulls run slantwise from where it bunches, as a wet rash top's do.
    float pull = texture2D(kitDetail, vec2(across.x * 1.7 + 0.8 * p.y, p.y * 0.9 - 0.5 * across.x) + 0.05 * mottle).b;
    kitHeight += cloth * (fold * (0.0014 + 0.0050 * bunch) + pull * (0.0011 + 0.0014 * bunch));
    float hollowed = (1.0 - fold) * (0.10 + 0.42 * bunch) + (1.0 - pull) * 0.12;
    c *= 1.0 - cloth * (hollowed - 0.14 * fold * bunch) + cloth * 0.16 * grain;
    // Seams: round the shoulder, down the sides and the inside of the leg.
    float seam = cloth * max(seamLine(ax - 0.128, 0.0012) * step(0.95, p.y), seamLine(p.z - 0.012, 0.0011) * (1.0 - step(0.13, ax)));
    c *= 1.0 - 0.3 * seam;
    kitHeight -= 0.0008 * seam;

    // The buoyancy vest: fat foam panels in nylon, pinched at their seams and stitched either side of them.
    float frontSeam = min(abs(p.y - 0.894), min(abs(p.y - 1.012), mix(abs(p.x), abs(ax - 0.058), front)));
    float edge = min(min(frontSeam, abs(p.y - 0.80)), max(inset, 0.0));
    float puff = sqrt(clamp(edge / 0.022, 0.0, 1.0));
    float ripstop = max(seamLine(mod(p.x + p.z, 0.008) - 0.004, 0.0004), seamLine(mod(p.y, 0.008) - 0.004, 0.0004)) * near;
    kitHeight += jacket * (0.0110 * puff + 0.0016 * texture2D(kitDetail, across * vec2(0.7, 2.3)).b * (1.0 - puff * 0.5));
    c *= 1.0 - jacket * (0.34 * (1.0 - smoothstep(0.0, 0.012, edge)) - 0.06 * ripstop);
    float stitch = seamLine(edge - 0.0062, 0.0007) * step(0.45, fract((p.x + p.y + p.z) * 165.0)) * near;
    c = mix(c, vec3(0.34, 0.31, 0.27), jacket * stitch * 0.55);
    // A band of reflective tape across each shoulder of the vest.
    float tape = jacket * seamLine(p.y - 1.052, 0.0075) * step(0.04, ax) * step(ax, 0.11);
    c = mix(c, vec3(0.42, 0.45, 0.47) * (0.9 + 0.2 * step(0.5, fract(p.x * 260.0))), tape);
    // Webbing: ribbed tape, with a moulded buckle on each strap.
    float rib = sin(p.y * 1500.0) * (1.0 - smoothstep(0.0006, 0.0015, fine));
    kitHeight += straps * (0.0105 + 0.0003 * rib);
    c *= 1.0 + straps * 0.2 * rib;
    float strapAt = min(abs(p.y - 0.833), abs(p.y - 0.955));
    vec2 b = vec2(p.x - 0.03, strapAt);
    float buckle = front * step(0.79, p.y) * step(p.y, 1.0) * (1.0 - smoothstep(0.0, fine, max(abs(b.x) - 0.019, b.y - 0.012)));
    float catch_ = buckle * (1.0 - smoothstep(0.0, fine, max(abs(b.x) - 0.008, b.y - 0.006)));
    c = mix(c, mix(vec3(0.035, 0.037, 0.042), vec3(0.012), catch_), buckle);
    kitHeight += buckle * (0.004 - 0.0015 * catch_);

    c = mix(c, vec3(0.012, 0.013, 0.017), hem);
    kitHeight += hem * 0.001;

    // Cap: stitching beside each seam of its six panels.
    float around = atan(p.x, p.z - 0.05);
    float panel = abs(fract(around * 0.9549 + 0.5) - 0.5) / 0.9549;
    float capSeam = cap * seamLine(panel * length(vec2(p.x, p.z - 0.05)) - 0.0042, 0.0006) * step(0.4, fract(p.y * 170.0)) * near;
    c = mix(c, c * 1.9 + 0.03, 0.5 * capSeam);
    kitHeight += cap * (0.00035 * grain * near);

    // Neoprene boots, with a taped seam and a wet edge to the sole.
    kitHeight += boot * (0.0004 * grain * near + 0.0014 * fold);
    c = mix(c, c * 2.6 + 0.01, boot * seamLine(p.y - 0.078, 0.0022));
    c *= 1.0 + boot * 0.45 * grain * near;

    // Skin: warmer and a little uneven, redder at the cheeks, nose, knees, elbows and knuckles.
    float face = skin * smoothstep(1.195, 1.225, p.y) * smoothstep(-0.2, 0.25, vBindNormal.z);
    float flush = face * (blob(p, vec3(0.043, 1.278, 0.125), 0.02) + 0.7 * blob(p, vec3(0.0, 1.283, 0.152), 0.012))
      + skin * (blob(p, vec3(0.118, 0.415, 0.09), 0.04) + blob(p, vec3(0.28, 0.945, -0.01), 0.035) + 0.6 * blob(p, vec3(0.40, 0.81, 0.2), 0.05));
    c *= mix(vec3(1.0), vec3(0.91, 0.80, 0.73) * (1.0 + 0.11 * mottle + 0.09 * grain * near), skin);
    c *= mix(vec3(1.0), vec3(1.04, 0.80, 0.76), clamp(flush, 0.0, 1.0) * 0.7);
    float freckle = face * smoothstep(0.66, 0.8, texture2D(kitDetail, across * 9.7).r) * blob(p, vec3(0.028, 1.288, 0.135), 0.026) * near;
    c *= 1.0 - 0.14 * freckle;
    // Hands: four fingers with a line between each, creased at the knuckles, and rounded so each catches its own light.
    vec3 hq = vec3(ax, p.y, p.z) - vec3(0.375, 0.852, 0.156);
    float along = dot(hq, vec3(0.4555, -0.5223, 0.7209)), athwart = dot(hq, vec3(-0.3856, 0.4441, 0.8088));
    float fingers = skin * step(0.33, ax) * smoothstep(0.060, 0.072, along) * (1.0 - step(0.0555, athwart));
    float finger = abs(fract((athwart + 0.0205) / 0.0190) - 0.5) * 0.0190;
    float gap = smoothstep(0.0070, 0.0093, finger) * step(-0.0200, athwart);
    float knuckle = seamLine(along - 0.082, 0.0009) + 0.7 * seamLine(along - 0.106, 0.0008);
    c *= 1.0 - fingers * (0.46 * gap + 0.16 * knuckle);
    c *= mix(vec3(1.0), vec3(1.05, 0.90, 0.87), skin * step(0.33, ax) * smoothstep(0.066, 0.080, along) * (1.0 - smoothstep(0.086, 0.098, along)));
    kitHeight += fingers * (0.0026 * sqrt(max(0.0, 1.0 - pow(finger / 0.0095, 2.0))) - 0.0005 * knuckle);
    // Hair in strands, kept low: a bright strand on black hair reads as grey.
    vec2 strand = texture2D(kitDetail, vec2(around * 1.4, p.y * 2.0)).ra;
    c *= 1.0 + hair * 0.5 * (strand.x - 0.55);
    kitHeight += hair * 0.0012 * strand.y;

    // Where the body shades itself: under the vest and the chin, in the armpits, inside the arms, between the
    // legs, under the peak of the cap and under the thighs that are sat on.
    float shade = 0.0;
    shade += 0.36 * (1.0 - jacket) * (1.0 - straps) * (1.0 - smoothstep(0.0, 0.055, 0.80 - p.y)) * step(p.y, 0.805) * (1.0 - step(0.17, ax));
    shade += 0.34 * blob(p, vec3(0.135, 1.0, 0.01), 0.055);
    shade += 0.2 * step(0.175, ax) * step(0.82, p.y) * smoothstep(0.1, 0.8, -vBindNormal.x * sign(p.x));
    shade += 0.3 * blob(p, vec3(0.0, 0.67, 0.0), 0.075);
    shade += 0.18 * (1.0 - step(0.76, p.y)) * step(0.3, p.y) * smoothstep(0.2, 0.9, -vBindNormal.z);
    shade += 0.32 * smoothstep(1.13, 1.18, p.y) * (1.0 - smoothstep(1.215, 1.25, p.y)) * smoothstep(0.05, 0.6, -vBindNormal.y) * smoothstep(-0.35, 0.35, vBindNormal.z);
    // Under the peak of the cap, which shades the forehead and the tops of the eyes.
    shade += 0.42 * (face + eye) * smoothstep(1.296, 1.34, p.y);
    // The face's own shape, as soft light from above would pick it out: eyes set back under the brow, the sides of
    // the nose and under its tip, under the lower lip, the hollow below each cheekbone and along the jaw.
    float eyes = blob(p, vec3(0.031, 1.309, 0.14), 0.017);
    float beside = (ax - 0.014) / 0.0065, brow = (p.y - 1.3225) / 0.0042;
    float nose = face * exp(-beside * beside) * smoothstep(1.262, 1.275, p.y) * (1.0 - smoothstep(1.296, 1.312, p.y));
    float beneath = face * (blob(p, vec3(0.0, 1.262, 0.156), 0.009) + 0.7 * blob(p, vec3(0.0, 1.238, 0.152), 0.009));
    float hollow = face * blob(p, vec3(0.052, 1.244, 0.12), 0.022);
    float jaw = skin * smoothstep(1.15, 1.2, p.y) * (1.0 - smoothstep(1.208, 1.24, p.y));
    shade += 0.2 * eyes * (face + eye) + 0.2 * nose + 0.24 * beneath + 0.16 * hollow + 0.2 * jaw;
    // And where it catches the light: the bridge of the nose, the cheekbones and the chin.
    float lit = face * (blob(p, vec3(0.0, 1.287, 0.158), 0.008) + blob(p, vec3(0.046, 1.283, 0.132), 0.015)
      + 0.6 * blob(p, vec3(0.0, 1.222, 0.15), 0.01));
    c *= 1.0 + 0.13 * clamp(lit, 0.0, 1.0);
    // Brows drawn a little firmer than the atlas's texels keep them; eyes and lips held back, or the face stares
    // like a doll's at the few dozen pixels it gets.
    c *= 1.0 - 0.24 * face * exp(-brow * brow) * smoothstep(0.008, 0.018, ax) * (1.0 - smoothstep(0.044, 0.055, ax));
    c *= 1.0 - 0.3 * eye;
    float lips = face * blob(p, vec3(0.0, 1.251, 0.156), 0.013);
    c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.2, 0.93, 0.85), 0.4 * clamp(lips, 0.0, 1.0));
    shade += 0.1 * jacket * (1.0 - smoothstep(0.80, 0.86, p.y));
    c *= 1.0 - min(shade, 0.55);
    // Wraparound sunglasses, as everyone wears on the harbour: two lenses, the bridge, and an arm back to each ear.
    vec2 lens = vec2((ax - 0.032) / 0.0275, (p.y - 1.3085 + 0.06 * (ax - 0.03)) / 0.0135);
    float glasses = step(0.1, p.z) * (1.0 - smoothstep(0.86, 1.06, dot(lens * lens, lens * lens)));
    glasses = max(glasses, step(0.11, p.z) * step(ax, 0.012) * (1.0 - smoothstep(0.0022, 0.0034, abs(p.y - 1.3125))));
    glasses = max(glasses, step(0.05, ax) * step(0.012, p.z) * (1.0 - step(0.12, p.z)) * (1.0 - smoothstep(0.0024, 0.0038, abs(p.y - 1.3105))));
    glasses *= step(1.28, p.y) * (1.0 - cap);
    c = mix(c, mix(vec3(0.012, 0.014, 0.018), vec3(0.05, 0.075, 0.10), smoothstep(1.30, 1.32, p.y)), glasses);
    diffuseColor.rgb = c;

    kitSkin = skin;
    kitSheen = 0.55 * cloth + 0.3 * jacket + 0.35 * cap;
    kitRough = 0.97 * cloth + 0.72 * jacket + 0.80 * straps + 0.92 * cap + 0.70 * boot + (0.66 + 0.10 * mottle) * skin + 0.8 * hair + 0.2 * eye;
    kitRough = mix(mix(kitRough, 0.9, hem), 0.32, max(buckle, tape));
    kitRough = mix(clamp(kitRough, 0.2, 0.95), 0.12, glasses);
    kitSkin *= 1.0 - glasses;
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
 * the kit region of each texel (art/sailor/layout.py KIT_IDS), which a repainted kit no longer carries. `jacket`
 * and `sleeves` are the kit's sRGB colours, for the life jacket's edge.
 */
export function dressSailor(material: MeshStandardMaterial, ids: Texture, jacket: number, sleeves: number) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.kitIds = { value: ids };
    shader.uniforms.kitDetail = { value: detailTexture() };
    shader.uniforms.kitJacket = { value: new Color(jacket) };
    shader.uniforms.kitSleeves = { value: new Color(sleeves) };
    shader.vertexShader = "varying vec3 vBind;\nvarying vec3 vBindNormal;\n" + LUMPS + BUNCHING + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vBind = position;
      vBindNormal = normal;
      // Clothes stand off the body unevenly, so limbs and trunk are not turned on a lathe. Not the hands, face or feet,
      // and not on a sailor too far off for it to show, whose vertices are spared the sums.
      if (modelViewMatrix[3].z > -12.0) {
        float loose = step(0.47, position.y) * step(position.y, 1.14) * (1.0 - smoothstep(0.27, 0.33, abs(position.x)));
        transformed += normal * loose * (0.005 * (kitNoise(position * vec3(24.0, 38.0, 24.0)) - 0.45) * (0.4 + bunching(position)));
      }`,
    );
    shader.fragmentShader = FRAGMENT_PARS + shader.fragmentShader
      .replace("#include <map_fragment>", DETAIL)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = kitRough;")
      .replace("#include <normal_fragment_maps>", BUMP)
      .replace("#include <lights_fragment_end>", LIGHT);
  };
  material.customProgramCacheKey = () => "sabot-sailor";
}
