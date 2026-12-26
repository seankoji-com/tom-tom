// Surfaces close enough to show their grain: ground, sandstone, block walls and timber. All of it is worked out from
// world position and one small noise picture made in code, so nothing needs texture coordinates or a download. High
// quality only: tablets keep the plain vertex colours.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, type MeshLambertMaterial } from "three";
import { sceneryShader, tintPatch } from "./build";
import { hash, type EnvironmentData } from "./data";
import type { Lighting } from "./sun";

const NOISE = 256;
/** The shade map covers a square this far each way from the course, at 1.25 m a texel: fine enough for a shadow. */
const SHADE = 1024;
const SHADE_REACH = 640;

function picture(data: Uint8Array, size: number, repeat: boolean) {
  const texture = new DataTexture(data, size, size, RGBAFormat);
  if (repeat) texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Tiling value noise with `cells` lattice points across the picture. */
function noise(x: number, y: number, cells: number, seed: number) {
  const fx = (x / NOISE) * cells, fy = (y / NOISE) * cells;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const at = (i: number, j: number) => hash((i % cells) + seed * 17, (j % cells) + seed * 31);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const tx = ease(fx - ix), ty = ease(fy - iy);
  const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
  const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
  return a + (b - a) * ty;
}

let detail: DataTexture | null = null;

/** Four unrelated noises: clumps, soft patches, tufts and speckle. */
function detailTexture() {
  if (detail) return detail;
  const data = new Uint8Array(NOISE * NOISE * 4);
  const octaves = [8, 4, 32, 64];
  for (let y = 0; y < NOISE; y++) {
    for (let x = 0; x < NOISE; x++) {
      octaves.forEach((cells, channel) => {
        const value = 0.57 * noise(x, y, cells, channel) + 0.28 * noise(x, y, cells * 2, channel + 4) + 0.15 * noise(x, y, cells * 4, channel + 8);
        data[(y * NOISE + x) * 4 + channel] = Math.max(0, Math.min(255, Math.round(255 * (0.5 + 1.6 * (value - 0.5)))));
      });
    }
  }
  detail = picture(data, NOISE, true);
  return detail;
}

/**
 * Where trees and houses darken the ground at their feet (red), where leaves have fallen (green), where the sun of this
 * time of day is stopped on its way to the ground (blue) and where gardens are dug round the houses (alpha).
 */
export function shadeTexture(data: EnvironmentData, lighting: Lighting) {
  const pixels = new Uint8Array(SHADE * SHADE * 4);
  const cell = (2 * SHADE_REACH) / SHADE;
  const sun = lighting.direction;
  // The sun on the ground plan: toward it (east, north), and how far up a metre along the ground climbs.
  const flat = Math.hypot(sun.x, sun.z);
  const sx = sun.x / flat, sn = -sun.z / flat, rise = sun.y / flat;
  /** A soft oval or rounded rectangle: half sizes `a` along `angle` and `b` across it, in metres. */
  const stamp = (x: number, north: number, a: number, b: number, angle: number, channel: number, strength: number) => {
    const reach = Math.max(a, b) * 1.5;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const i0 = Math.max(0, Math.floor((x - reach + SHADE_REACH) / cell)), i1 = Math.min(SHADE - 1, Math.ceil((x + reach + SHADE_REACH) / cell));
    const j0 = Math.max(0, Math.floor((north - reach + SHADE_REACH) / cell)), j1 = Math.min(SHADE - 1, Math.ceil((north + reach + SHADE_REACH) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        // Measured to the middle of the texel, where the shader reads it.
        const dx = (i + .5) * cell - SHADE_REACH - x, dy = (j + .5) * cell - SHADE_REACH - north;
        const u = (dx * cos + dy * sin) / a, v = (-dx * sin + dy * cos) / b;
        const inside = Math.min(1, Math.max(0, (1.45 - Math.sqrt(u * u + v * v)) / 0.9));
        const k = (j * SHADE + i) * 4 + channel;
        pixels[k] = Math.max(pixels[k], Math.round(255 * strength * inside));
      }
    }
  };
  /** The shadow of an upright box: every texel whose line to the sun passes through it. */
  const cast = (x: number, north: number, hw: number, hd: number, angle: number, top: number) => {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const au = sx * cos + sn * sin, av = sn * cos - sx * sin;
    const longest = Math.min(48, Math.max(0, top - data.ground(x, north) + 2) / rise);
    const reach = Math.hypot(hw, hd);
    const texel = (v: number) => Math.min(SHADE - 1, Math.max(0, Math.floor((v + SHADE_REACH) / cell)));
    for (let j = texel(north - reach - Math.max(0, sn) * longest); j <= texel(north + reach - Math.min(0, sn) * longest); j++) {
      for (let i = texel(x - reach - Math.max(0, sx) * longest); i <= texel(x + reach - Math.min(0, sx) * longest); i++) {
        const px = (i + .5) * cell - SHADE_REACH, pn = (j + .5) * cell - SHADE_REACH;
        const u = (px - x) * cos + (pn - north) * sin, v = (pn - north) * cos - (px - x) * sin;
        let from = 0, to = (top - data.ground(px, pn)) / rise;
        for (const [at, along, half] of [[u, au, hw], [v, av, hd]]) {
          if (Math.abs(along) < 1e-4) {
            if (Math.abs(at) > half) to = -1;
            continue;
          }
          const p = (-half - at) / along, q = (half - at) / along;
          from = Math.max(from, Math.min(p, q));
          to = Math.min(to, Math.max(p, q));
        }
        if (to <= from) continue;
        const k = (j * SHADE + i) * 4 + 2;
        pixels[k] = Math.max(pixels[k], Math.round(235 * Math.min(1, (to - from) * .7)));
      }
    }
  };
  const { count, stride } = data.manifest.sections.trees;
  for (let k = 0; k < count; k++) {
    const o = k * stride;
    const x = data.trees.getInt16(o, true) * 0.1, north = data.trees.getInt16(o + 2, true) * 0.1;
    if (Math.abs(x) > SHADE_REACH || Math.abs(north) > SHADE_REACH) continue;
    const h = data.trees.getUint8(o + 4) * 0.2;
    // The crown's shadow lands down sun, following the ground: short at midday, long and soft in the evening.
    const crown = data.ground(x, north) + h * .62;
    let thrown = h * .62 / rise;
    for (let step = 0; step < 3; step++) {
      thrown = Math.min(h * 5, Math.max(0, (crown - data.ground(x - sx * thrown, north - sn * thrown)) / rise));
    }
    const radius = Math.max(1.6, h * .3);
    const long = Math.hypot(radius, Math.min(h * 1.5, h * .28 / rise));
    const heading = Math.atan2(sn, sx);
    // Fainter the farther it falls from the leaves that cast it, and broken where the light gets through them.
    const dark = .9 - Math.min(.3, thrown / 180);
    stamp(x - sx * thrown, north - sn * thrown, long, radius, heading, 2, dark);
    stamp(x - sx * (thrown + long * .35) + sn * radius * .55, north - sn * (thrown + long * .35) - sx * radius * .55, long * .5, radius * .55, heading, 2, dark * .8);
    // The trunk's line out to it.
    if (thrown > long) stamp(x - sx * thrown / 2, north - sn * thrown / 2, thrown / 2, .9, heading, 2, dark * .8);
    // Never narrower than the map can hold, or slim trees lose it between texels and seem to float.
    const foot = Math.max(1.9, h * 0.17);
    stamp(x, north, foot, foot, 0, 0, 1);
    stamp(x, north, h * 0.45, h * 0.45, 0, 1, 1);
  }
  const houses = data.manifest.sections.buildings;
  for (let k = 0; k < houses.count; k++) {
    const o = k * houses.stride;
    const x = data.buildings.getInt16(o, true) * 0.1, north = data.buildings.getInt16(o + 2, true) * 0.1;
    if (Math.abs(x) > SHADE_REACH || Math.abs(north) > SHADE_REACH) continue;
    const w = data.buildings.getUint8(o + 6) * 0.25, d = data.buildings.getUint8(o + 7) * 0.25;
    const angle = (data.buildings.getUint8(o + 8) / 256) * Math.PI;
    stamp(x, north, w / 2 + 1.2, d / 2 + 1.2, angle, 0, 0.9);
    stamp(x, north, w / 2 + 3.4, d / 2 + 3.4, angle, 3, 1);
    const top = data.buildings.getInt16(o + 4, true) * .05 - .4 + data.buildings.getUint8(o + 9) * .1 + .4 + Math.min(w, d) * .18;
    cast(x, north, Math.max(3, w) / 2, Math.max(3, d) / 2, angle, top);
  }
  const { club, piers } = data.manifest;
  cast(club.x, club.z, club.w / 2, club.d / 2, club.angle, data.ground(club.x, club.z) + 7);
  // Jetty decks shade the bank they run off.
  for (const pier of piers) {
    if (pier.floating || Math.abs(pier.points[0]) > SHADE_REACH || Math.abs(pier.points[1]) > SHADE_REACH) continue;
    for (let p = 2; p < pier.points.length; p += 2) {
      const [ax, an, bx, bn] = pier.points.slice(p - 2, p + 2);
      const length = Math.hypot(bx - ax, bn - an);
      if (length < .5) continue;
      stamp((ax + bx) / 2 - sx / rise, (an + bn) / 2 - sn / rise, length / 2 + .5, 1.3, Math.atan2(bn - an, bx - ax), 2, .85);
    }
  }
  return picture(pixels, SHADE, false);
}

const LIBRARY = /* glsl */ `
  uniform sampler2D detail;
  varying vec3 vWorld;
  // Hawkesbury sandstone: warm beds, grey weathering, thin dark partings and cracks.
  vec3 sandstone(vec3 w, float flatness) {
    float run = w.x * .83 + w.z * .56;
    // Read across the ground with height sheared in, so neither a flat shelf nor a face smears the grain.
    vec2 grain = w.xz + w.y * vec2(.7, 1.3);
    vec4 a = texture2D(detail, grain / vec2(23.0, 17.0));
    vec4 b = texture2D(detail, grain.yx / vec2(2.9, 3.7));
    vec3 col = mix(vec3(.21, .14, .072), vec3(.50, .37, .20), a.r);
    col = mix(col, vec3(.19, .175, .145), smoothstep(.50, .80, a.g));
    // Beds and joints belong to faces: on a slope they would draw as brush strokes.
    float face = 1.0 - smoothstep(.35, .7, flatness);
    col *= .66 + .68 * b.b;
    col *= 1.0 - mix(.22, .45, face) * (1.0 - smoothstep(.012, .05, abs(b.r - .5)));
    if (face > .01) {
      float bed = fract(w.y * 2.6 + a.b * 1.5 + a.g);
      col *= 1.0 - .46 * face * smoothstep(.76, .95, bed) * (1.0 - smoothstep(.2, .55, fwidth(w.y) * 2.6));
      float course = floor(w.y / .62 + a.b * .8);
      float along = run / 2.1 + fract(course * .618) + (a.g - .5) * .5;
      float block = fract(sin(floor(along) * 12.99 + course * 78.23) * 43758.5);
      float cut = smoothstep(.455, .495, abs(fract(along) - .5)) * (1.0 - smoothstep(.1, .4, fwidth(along)));
      col *= mix(1.0, (.72 + .56 * block) * (1.0 - .55 * cut), face);
    }
    return col;
  }
  // The wet dark band the tide leaves, clusters of oysters in it and weed at the water.
  vec3 tideline(vec3 col, vec3 w) {
    // Sampled across the ground both ways, so the patches stay short whichever way the shore runs.
    vec4 n = texture2D(detail, vec2(w.x, w.z + w.y * 3.0) / 2.3);
    float wet = 1.0 - smoothstep(.30, .52, w.y + (n.r - .5) * .30);
    // Just out of the water it is darkest and greenest; above, it has begun to dry.
    col *= mix(vec3(1.0), mix(vec3(.13, .15, .11), vec3(.34, .34, .30), smoothstep(.10, .42, w.y)), wet);
    float oyster = smoothstep(.06, .15, w.y) * (1.0 - smoothstep(.22, .36, w.y + (n.g - .5) * .3));
    col = mix(col, vec3(.40, .38, .31), oyster * smoothstep(.55, .68, n.r) * smoothstep(.42, .62, n.a));
    return mix(col, vec3(.030, .045, .022), 1.0 - smoothstep(.0, .09, w.y + (n.b - .5) * .12));
  }
`;

const LAND = /* glsl */ `
  uniform sampler2D shadeMap;
  // Red: the shade where trees, houses and walls meet the ground. Green: fallen leaves.
  vec4 shadeAt(vec3 w) {
    return texture2D(shadeMap, vec2(w.x, -w.z) / ${(2 * SHADE_REACH).toFixed(1)} + .5);
  }
  // December on the north shore: lawns drying off, litter under the trees, sandy tracks, rock where it is steep.
  vec3 landscape(vec3 col, vec3 w, float flatness, vec4 shade) {
    vec4 big = texture2D(detail, w.xz / 113.0);
    vec4 mid = texture2D(detail, w.zx / 21.0 + big.rg * .2);
    // The fine grain is under a pixel far off, and in the river's smaller mirror sooner: leave it unread there.
    float near = 1.0 - smoothstep(.12, .24, max(fwidth(w.x), fwidth(w.z)));
    vec4 fine = vec4(.5);
    if (near > 0.0) fine = mix(fine, texture2D(detail, w.xz / 4.3), near);
    // Closer still, the turf itself: blades in tussocks, with the soil dark between them.
    float close = 1.0 - smoothstep(.06, .15, max(fwidth(w.x), fwidth(w.z)));
    if (close > 0.0) {
      vec4 turf = texture2D(detail, w.xz * vec2(1.05, .82) + .3 * mid.rg);
      col *= mix(1.0, (.34 + .78 * turf.b + .56 * turf.a) * (.72 + .56 * smoothstep(.35, .65, turf.g)), close);
      col = mix(col, vec3(.15, .115, .06), .30 * close * smoothstep(.60, .78, turf.r * .5 + fine.a * .5));
    }
    float green = smoothstep(.0, .035, col.g - max(col.r, col.b));
    col = mix(col, col * vec3(1.95, 1.34, .9), green * smoothstep(.40, .74, big.r * .45 + mid.g * .55));
    col *= mix(vec3(1.0), vec3(.76, .85, .78), green * smoothstep(.50, .82, mid.r));
    col *= (.68 + .64 * fine.b) * (.82 + .36 * mid.b);
    // Clover in dark rounded patches, and rough clumps of bracken and tussock where the slope is left unmown.
    col = mix(col, vec3(.040, .105, .022) * (.5 + 1.1 * fine.r), green * .6 * smoothstep(.56, .80, mid.a * .55 + fine.g * .45));
    float rough = smoothstep(.015, .09, 1.0 - flatness) * .6 + .4;
    col = mix(col, vec3(.030, .060, .020) * (.3 + 1.7 * fine.a), rough * .75 * smoothstep(.54, .76, mid.g * .45 + big.a * .2 + fine.r * .35));
    // Worn earth.
    col = mix(col, vec3(.21, .145, .075) * (.6 + .8 * fine.r), green * .8 * smoothstep(.62, .82, mid.b * .45 + big.g * .35 + fine.g * .2));
    // Garden beds round the houses: dark mulch, shrubs and spots of flower.
    float bed = smoothstep(.35, .75, shade.a) * smoothstep(.46, .56, mid.r * .5 + mid.a * .5);
    if (bed > .0) {
      vec3 plant = mix(vec3(.050, .030, .018), vec3(.035, .095, .025), smoothstep(.45, .55, fine.r));
      plant = mix(plant, mix(vec3(.30, .14, .40), vec3(.52, .10, .09), step(.5, mid.g)), smoothstep(.72, .80, fine.g));
      col = mix(col, plant * (.6 + .8 * fine.a), bed);
    }
    vec3 litter = vec3(.115, .078, .040) * (.35 + 1.5 * fine.a);
    col = mix(col, litter, .6 * shade.g * smoothstep(.34, .66, mid.a * .5 + fine.r * .5));
    float track = 1.0 - smoothstep(.008, .03, abs(big.g - .5) + (fine.g - .5) * .03);
    col = mix(col, vec3(.29, .22, .13) * (.7 + .6 * fine.a), track * green * .75);
    float rocky = smoothstep(.10, .26, 1.0 - flatness) * smoothstep(.55, .68, mid.r * .65 + big.b * .45);
    rocky = max(rocky, 1.0 - smoothstep(.75, 1.35, w.y + (mid.g - .5) * .9));
    if (rocky > .01) col = mix(col, sandstone(w, flatness), rocky);
    return col;
  }
`;

type Kind = "land" | "shore" | "rock" | "timber";

const PAINT: Record<Kind, string> = {
  land: /* glsl */ `
    vec4 shade = shadeAt(vWorld);
    diffuseColor.rgb = landscape(diffuseColor.rgb, vWorld, vFlat, shade) * (1.0 - .72 * shade.r) * (1.0 - .36 * shade.b);
  `,
  // surf: metres along the shore, then block wall (or, below zero, ledges), beach or mud, and ground behind.
  shore: /* glsl */ `
    vec4 grit = texture2D(detail, vWorld.xz / 2.9);
    vec4 shade = shadeAt(vWorld);
    float behind = smoothstep(.0, .8, vSurf.w + (grit.r - .5) * .7);
    vec3 face = vec3(0.0);
    if (behind < .99) {
      // Only the faces this stretch is made of are worked out.
      float walled = max(vSurf.y, 0.0);
      if (vSurf.z < .99) {
        face = sandstone(vWorld, vFlat);
        // Weed, sheoak needles and soil gather on the flat of a shelf.
        float soil = smoothstep(.52, .68, grit.g) * smoothstep(.6, .9, vFlat) * smoothstep(.2, .45, vWorld.y);
        face = mix(face, vec3(.085, .09, .038) * (.5 + 1.3 * grit.a), soil * .85);
        if (walled > .01) {
          float course = floor(vWorld.y / .34);
          float along = vSurf.x / 1.25 + course * .47;
          float block = fract(sin(floor(along) * 12.99 + course * 78.23) * 43758.5);
          vec2 joint = vec2(abs(fract(along) - .5) * 1.25, abs(fract(vWorld.y / .34) - .5) * .34);
          vec2 soft = 1.0 - smoothstep(vec2(.02), vec2(.12), vec2(fwidth(vSurf.x), fwidth(vWorld.y)));
          float mortar = max(smoothstep(.595, .615, joint.x) * soft.x, smoothstep(.140, .163, joint.y) * soft.y);
          vec3 wall = mix(diffuseColor.rgb, face, .45) * (.66 + .6 * block) * (.8 + .4 * grit.b) * (1.0 - .6 * mortar);
          face = mix(face, wall, walled);
        }
      }
      if (vSurf.z > .01) {
        vec3 sand = diffuseColor.rgb * (.62 + .5 * grit.b + .34 * grit.a);
        sand *= 1.0 - .5 * smoothstep(.62, .74, texture2D(detail, vec2(vSurf.x / 3.0, vSurf.x / 29.0)).b) * (1.0 - smoothstep(.04, .11, abs(vWorld.y - .3)));
        face = mix(face, sand, vSurf.z);
      }
      // The bank is shaded under and between the sandstone ledges standing on it.
      face *= 1.0 - .45 * max(-vSurf.y, 0.0) * (1.0 - smoothstep(.45, 1.3, vWorld.y + (grit.b - .5) * .6));
      face = tideline(face, vWorld);
    }
    if (behind > .01) face = mix(face, landscape(diffuseColor.rgb, vWorld, vFlat, shade), behind);
    diffuseColor.rgb = face * (1.0 - .72 * shade.r) * (1.0 - .3 * shade.b);
  `,
  rock: "diffuseColor.rgb = tideline(sandstone(vWorld, vFlat) * (.6 + 1.3 * diffuseColor.rgb), vWorld);",
  timber: /* glsl */ `
    vec4 grain = texture2D(detail, vec2(vWorld.x + vWorld.z, vWorld.y * 3.0 + (vWorld.x - vWorld.z) * .1) / 2.1);
    diffuseColor.rgb *= .80 + .40 * grain.b;
    // Posts and the edges of decks, not the boards people walk on.
    float upright = 1.0 - smoothstep(.45, .8, abs(vFlat));
    float wet = upright * (1.0 - smoothstep(.30, .72, vWorld.y + (grain.r - .5) * .34));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(.36, .39, .30), wet);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.030, .050, .020) * (.6 + .8 * grain.g), .8 * upright * (1.0 - smoothstep(.04, .26, vWorld.y + (grain.b - .5) * .2)));
  `,
};

/** Draw order for ground meshes: after every other solid thing, so hidden ground is never shaded. */
export const GROUND_ORDER = 0.5;

/** Scenery material with one of the surfaces above. `shade` is needed where the ground shows. */
export function surfaceMaterial<T extends MeshLambertMaterial>(material: T, kind: Kind, shade?: DataTexture) {
  const land = kind === "land" || kind === "shore";
  return sceneryShader(material, "surface-" + kind, (shader) => {
    if (kind === "rock") tintPatch(shader);
    shader.uniforms.detail = { value: detailTexture() };
    if (land) shader.uniforms.shadeMap = { value: shade };
    shader.vertexShader = "varying vec3 vWorld;\nvarying float vFlat;\n" + (kind === "shore" ? "attribute vec4 surf;\nvarying vec4 vSurf;\n" : "") +
      shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        vec4 place = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          place = instanceMatrix * place;
        #endif
        vWorld = (modelMatrix * place).xyz;
        vec3 facing = objectNormal;
        #ifdef USE_INSTANCING
          facing = normalize(mat3(instanceMatrix) * (facing / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz))));
        #endif
        vFlat = facing.y;
        ${kind === "shore" ? "vSurf = surf;" : ""}`);
    shader.fragmentShader = "varying float vFlat;\n" + (kind === "shore" ? "varying vec4 vSurf;\n" : "") + LIBRARY + (land ? LAND : "") +
      shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n" + PAINT[kind]);
    // The sun's shadow stops the direct light only: what it falls on still takes the blue of the sky.
    if (land) shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_end>",
      "#include <lights_fragment_end>\nreflectedLight.directDiffuse *= 1.0 - .9 * shade.b;\nreflectedLight.indirectDiffuse *= 1.0 - .2 * shade.b;");
  });
}
