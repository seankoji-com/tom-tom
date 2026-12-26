// Trees, instanced. The baked list is sorted by distance from the course, and the course is small,
// so each tree's level of detail is fixed by where it is in the list: modelled crowns near the
// river, a single lumpy ball in the middle distance and a 20-triangle stand-in beyond.
import {
  DoubleSide, MeshLambertMaterial, SRGBColorSpace, type Texture,
  DataTexture, RedFormat, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter,
  BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedMesh, Matrix4,
  Quaternion, Vector3,
} from "three";
import type { Quality } from "../frame";
import { lump, sceneryMaterial, sceneryShader } from "./build";
import { hash, type EnvironmentData } from "./data";

type Shape = "gum" | "round" | "spire" | "tier" | "palm";

/** Crown width as a share of height, the shape each kind uses and its foliage colour. */
const KINDS: { name: string; shape: Shape; aspect: number; colour: number }[] = [
  { name: "gum", shape: "gum", aspect: 0.62, colour: 0x505e44 },
  { name: "broadleaf", shape: "round", aspect: 0.86, colour: 0x414f36 },
  { name: "jacaranda", shape: "round", aspect: 1.08, colour: 0x776a8c },
  { name: "deciduous", shape: "round", aspect: 0.8, colour: 0x68734b },
  { name: "casuarina", shape: "spire", aspect: 0.42, colour: 0x4a6247 },
  { name: "norfolk", shape: "tier", aspect: 0.4, colour: 0x35573a },
  // Baked as "cypress", which does not belong on this river: drawn as lilly pillies, water gums and young spotted
  // gums instead.
  { name: "lilly pilly", shape: "round", aspect: 0.64, colour: 0x42603a },
  { name: "palm", shape: "palm", aspect: 0.52, colour: 0x64883e },
  { name: "mangrove", shape: "round", aspect: 1.5, colour: 0x5d7843 },
  { name: "fig", shape: "round", aspect: 1.15, colour: 0x34573b },
];
const TRUNK = new Color(0x574d41);
const PALE_TRUNK = new Color(0x9c9484);

/** Collects parts into one geometry: unit height, standing on the origin. */
class Parts {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colours: number[] = [];
  private readonly tints: number[] = [];
  private readonly matrix = new Matrix4();
  private readonly p = new Vector3();
  private readonly n = new Vector3();

  /** Foliage is tinted by the instance colour and shaded darker low down and inside. */
  add(geometry: BufferGeometry, at: Vector3, scale: Vector3, foliage: boolean, colour = TRUNK, low = 0, high = 1) {
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = source.attributes.position;
    const normal = source.attributes.normal;
    this.matrix.makeScale(scale.x, scale.y, scale.z).setPosition(at);
    for (let k = 0; k < position.count; k++) {
      this.p.fromBufferAttribute(position, k).applyMatrix4(this.matrix);
      this.n.fromBufferAttribute(normal, k).divide(scale).normalize();
      // Leaves pass light: tip foliage normals skyward so crowns have no black underside.
      if (foliage) this.n.setY(this.n.y + 0.75).normalize();
      this.positions.push(this.p.x, this.p.y, this.p.z);
      this.normals.push(this.n.x, this.n.y, this.n.z);
      if (foliage) {
        const lift = Math.min(1, Math.max(0, (this.p.y - low) / (high - low)));
        const shade = 0.42 + 0.69 * lift * lift * (3 - 2 * lift);
        this.colours.push(shade, shade, shade);
      } else {
        this.colours.push(colour.r, colour.g, colour.b);
      }
      this.tints.push(foliage ? 1 : 0);
    }
    return this;
  }

  build() {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colours, 3));
    geometry.setAttribute("tint", new Float32BufferAttribute(this.tints, 1));
    return geometry;
  }
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Modelled trees for the banks nearest the course. Crown radius 0.5 = the kind's full width. */
function detailed(shape: Shape): BufferGeometry {
  const parts = new Parts();
  const trunk = new CylinderGeometry(0.5, 0.75, 1, 6, 1, true).translate(0, 0.5, 0);
  if (shape === "gum") {
    // Slim pale trunk, a broken crown of several clumps and scrub at the foot: angophoras and gums.
    parts.add(trunk, v(0, 0, 0), v(0.032, 0.62, 0.032), false, PALE_TRUNK);
    parts.add(lump(1, 1.3), v(-0.15, 0.74, 0.05), v(0.31, 0.2, 0.29), true, TRUNK, 0.1, 1);
    parts.add(lump(1, 2.9), v(0.17, 0.82, -0.1), v(0.29, 0.19, 0.3), true, TRUNK, 0.1, 1);
    parts.add(lump(0, 4.1), v(0.03, 0.6, 0.19), v(0.28, 0.17, 0.25), true, TRUNK, 0.1, 1);
    parts.add(lump(0, 5.7), v(0.1, 0.52, -0.22), v(0.24, 0.14, 0.22), true, TRUNK, 0.1, 1);
    parts.add(lump(0, 7.9), v(-0.2, 0.5, -0.12), v(0.2, 0.13, 0.2), true, TRUNK, 0.1, 1);
    parts.add(lump(0, 9.3), v(0.04, 0.17, 0.03), v(0.36, 0.17, 0.34), true, TRUNK, 0.1, 1);
  } else if (shape === "round") {
    parts.add(trunk, v(0, 0, 0), v(0.04, 0.4, 0.04), false);
    parts.add(lump(1, 0.7), v(0, 0.63, 0), v(0.47, 0.37, 0.47), true, TRUNK, 0.12, 1);
    parts.add(lump(1, 3.3), v(0.21, 0.5, 0.13), v(0.3, 0.26, 0.3), true, TRUNK, 0.12, 1);
    parts.add(lump(0, 6.1), v(-0.22, 0.47, -0.11), v(0.28, 0.24, 0.28), true, TRUNK, 0.12, 1);
    parts.add(lump(0, 8.2), v(-0.05, 0.42, 0.24), v(0.24, 0.2, 0.22), true, TRUNK, 0.12, 1);
  } else if (shape === "spire") {
    parts.add(trunk, v(0, 0, 0), v(0.06, 0.3, 0.06), false);
    parts.add(lump(1, 2.2, 0.2), v(0, 0.58, 0), v(0.5, 0.44, 0.5), true, TRUNK, 0.1, 1);
  } else if (shape === "tier") {
    // Norfolk Island pine: a straight trunk with evenly spaced whorls, narrowing to a point.
    parts.add(trunk, v(0, 0, 0), v(0.05, 0.92, 0.05), false);
    const whorl = new ConeGeometry(1, 1, 7, 1, true).translate(0, 0.5, 0);
    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      const radius = 0.5 * (1 - 0.78 * t);
      parts.add(whorl, v(0, 0.2 + 0.125 * k, 0), v(radius, 0.21, radius), true, TRUNK, 0.2 + 0.125 * k - 0.05, 0.2 + 0.125 * k + 0.3);
    }
  } else {
    // Palm: slim trunk and a rosette of drooping fronds.
    parts.add(trunk, v(0, 0, 0), v(0.045, 0.84, 0.045), false);
    const frond = new ConeGeometry(1, 1, 4, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
    for (let k = 0; k < 9; k++) {
      const angle = (k / 9) * Math.PI * 2;
      const droop = k % 2 ? -0.22 : -0.05;
      const piece = frond.clone().scale(0.5, 0.035, 0.11).rotateZ(droop).rotateY(angle);
      parts.add(piece, v(0, 0.86, 0), v(1, 1, 1), true, TRUNK, 0.6, 0.9);
    }
    parts.add(lump(0, 1.1, 0.1), v(0, 0.86, 0), v(0.09, 0.07, 0.09), true, TRUNK, 0.6, 0.9);
  }
  return parts.build();
}

/** One lumpy ball or cone in place of the crown, for trees too far away to show their parts. */
function standIn(shape: Shape, detail: number): BufferGeometry {
  const parts = new Parts();
  if (shape === "spire") parts.add(lump(detail, 2.2, 0.2), v(0, 0.54, 0), v(0.5, 0.5, 0.5), true, TRUNK, 0.05, 1);
  else parts.add(lump(detail, 0.7), v(0, 0.56, 0), v(0.5, 0.46, 0.5), true, TRUNK, 0.05, 1);
  return parts.build();
}

// The atlas pictures: where each sits in its sheet (left, right, bottom, top), its width over its height, and a polygon
// round its leaves in the picture's own space, so the card does not spend pixels on the empty corners.
type Picture = { cell: [number, number, number, number]; aspect: number; hull: [number, number][] };
const PICTURES: Picture[] = [
  { cell: [0, .5, .5, 1], aspect: 1, hull: [[.022, .196], [.422, 0], [.995, .229], [.991, .841], [.583, 1], [0, .945]] },
  { cell: [.5, 1, .5, 1], aspect: 1, hull: [[.038, .133], [.507, 0], [.978, .134], [1, .804], [.271, 1], [0, .592]] },
  { cell: [0, .5, 0, .5], aspect: 1, hull: [[.015, .242], [.413, 0], [.972, .281], [.99, .979], [.166, .988], [.005, .644]] },
  { cell: [.5, 1, 0, .5], aspect: 1, hull: [[.016, .261], [.489, 0], [.957, .207], [1, .782], [.545, .991], [0, .955]] },
  { cell: [0, .275, 0, 1], aspect: .549, hull: [[.528, .002], [.901, .108], [1, .603], [.524, .998], [.184, .731], [.003, .139]] },
  { cell: [.275, .496, 0, 1], aspect: .442, hull: [[.022, .271], [.487, 0], [.966, .229], [.955, .749], [.64, .993], [.143, .961]] },
  { cell: [.496, .84, 0, 1], aspect: .689, hull: [[.011, .518], [.488, 0], [.939, .465], [.963, .745], [.657, .984], [.185, .976]] },
  { cell: [.84, 1, 0, 1], aspect: .32, hull: [[.067, .012], [.677, .012], [.892, .26], [.608, .847], [.452, .994], [.067, .761]] },
];
/** How much of each picture's foot goes into the ground, as a share of its height: enough to meet the leaves, no more. */
const SINK = [.03, .03, .04, .04, .03, .09, .02, .04];
/** The crown alone, without its trunk: the top 65% of a broad tree's picture, used for shrubs and overhanging boughs. */
const CROWN_FROM = .35;
const BUSHES: Record<number, [number, number][]> = {
  0: [[.053, 0], [.994, 0], [.991, .753], [.583, 1], [.098, .928], [0, .255]],
  1: [[0, 0], [.986, 0], [.998, .516], [.863, .756], [.516, .902], [.052, .709]],
};
const BUSH_ASPECT = 1 / .65;
/** Past this a tree is one card turned to the course: the second would only be drawn over the first. */
const ONE_CARD = 200;

/**
 * One upright card, a unit wide and tall, standing on the origin. `bush` cuts off the trunk and marks the card, so its
 * flat lower edge can be broken up in the shader.
 */
function treeCard(tile: number, bush = false, plain = false) {
  const picture = PICTURES[tile];
  const hull: [number, number][] = plain ? [[0, 0], [1, 0], [1, 1], [0, 1]] : bush ? BUSHES[tile] : picture.hull;
  const [left, right, bottom, top] = picture.cell;
  const positions: number[] = [], uvs: number[] = [], normals: number[] = [], marks: number[] = [];
  const corner = ([u, v]: [number, number]) => {
    const inPicture = bush ? CROWN_FROM + (1 - CROWN_FROM) * v : v;
    positions.push(u - .5, v - .01, 0);
    normals.push(0, 0, 1);
    uvs.push(left + (right - left) * (.006 + .988 * u), bottom + (top - bottom) * (.006 + .988 * inPicture));
    marks.push(bush ? 1 : 0);
  };
  for (let i = 1; i + 1 < hull.length; i++) {
    corner(hull[0]);
    corner(hull[i]);
    corner(hull[i + 1]);
  }
  const card = new BufferGeometry();
  card.setAttribute("position", new Float32BufferAttribute(positions, 3));
  card.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  card.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  card.setAttribute("bush", new Float32BufferAttribute(marks, 1));
  return card;
}

/**
 * Leaves lit as one rounded crown rather than as a flat card: a sunny side and a shaded side that agree with the sun,
 * a darker heart, light coming through the leaves at the edge, and soft edges where the frame has samples to make them.
 */
function leafMaterial(atlas: Texture, soft: boolean, clumps = false) {
  // `soft` is high quality: tablets keep the flat leaf lighting, which costs less. `clumps` draws the leaf clusters
  // that stand out from the near trees' cards and turn to the camera, so those crowns have depth.
  atlas.colorSpace = SRGBColorSpace;
  atlas.anisotropy = 1;
  const material = sceneryShader(new MeshLambertMaterial({
    map: atlas, side: DoubleSide, alphaTest: .37, alphaToCoverage: soft,
  }), clumps ? "river-leaf-clumps" : "river-leaves", shader => {
    if (!soft) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", `
        #include <normal_fragment_begin>
        normal = normalize(normal * .42 + mat3(viewMatrix) * vec3(0.,1.,0.));
      `);
      return;
    }
    const define = clumps ? "#define CLUMPS\n" : "";
    shader.vertexShader = define + `#ifdef CLUMPS
        attribute vec2 corner; attribute vec3 mask; attribute vec4 tile; varying vec3 vMask;
      #else
        attribute float bush;
        float turning = 0.0; vec3 turned = vec3(0.0);
      #endif
      varying vec3 crownNormal;\nvarying vec3 crownAt;\nvarying vec3 cardAt;\n` +
      shader.vertexShader.replace("#include <uv_vertex>", `#include <uv_vertex>
      #ifdef CLUMPS
        vMapUv = tile.xy + uv * tile.zw;
        vMask = mask;
      #endif
    `).replace("#include <project_vertex>", `
      vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
      #ifndef CLUMPS
        if (turning > .5) mvPosition = vec4(turned, 1.0);
      #endif
      #ifdef CLUMPS
        mvPosition.xyz += vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * (corner.x * length(instanceMatrix[0].xyz))
          + vec3(0.0, corner.y * length(instanceMatrix[1].xyz), 0.0);
      #endif
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      vec3 world = (instanceMatrix * vec4(position, 1.0)).xyz;
      #ifdef CLUMPS
        float bush = 0.0;
        vec2 spot = position.xy + corner;
      #else
        vec2 spot = position.xy;
      #endif
      // The card's own left-to-right, mirrored cards included.
      vec3 across = normalize(instanceMatrix[0].xyz);
      #ifndef CLUMPS
        // The one card inside a near tree's crown turns about its trunk to face the eye, so no two are seen to cross.
        turning = step(1.5, length(instanceMatrix[2].xyz));
        if (turning > .5) {
          vec3 eye = normalize(vec3(cameraPosition.x - instanceMatrix[3].x, 0.0, cameraPosition.z - instanceMatrix[3].z) + vec3(1e-4));
          // Mirrored pictures stay mirrored.
          across = vec3(eye.z, 0.0, -eye.x) * (determinant(mat3(instanceMatrix)) < 0.0 ? -1.0 : 1.0);
          world = instanceMatrix[3].xyz + across * position.x * length(instanceMatrix[0].xyz) + vec3(0.0, position.y * length(instanceMatrix[1].xyz), 0.0);
          turned = world;
        }
      #endif
      vec3 toCamera = cameraPosition - world;
      vec3 level = normalize(vec3(toCamera.x, 0.0, toCamera.z) + vec3(1e-4));
      vec3 front = normalize(cross(across, vec3(0.0, 1.0, 0.0)));
      // A card near edge-on fades below the alpha test anyway (below): fold it away before it costs a single pixel.
      vec3 away = cameraPosition - instanceMatrix[3].xyz;
      #ifndef CLUMPS
      if (turning < .5 && abs(dot(front.xz, normalize(away.xz + vec2(1e-4)))) < .32) transformed = vec3(0.0);
      #endif
      vec3 deep = normalize(instanceMatrix[2].xyz);
      crownNormal = mat3(viewMatrix) * normalize(across * spot.x * 1.9 + deep * position.z * 2.6
        + vec3(0.0, (spot.y - .56) * 2.3, 0.0) + level * .62);
      crownAt = vec3(length(vec2(spot.x, position.z)) * (spot.x < 0.0 ? -2.0 : 2.0), (spot.y - mix(.64, .55, bush)) * 1.9, bush);
      // How squarely the card faces the eye, so one seen edge-on can fade instead of showing as a dark sliver.
      cardAt = vec3(spot.y, abs(dot(front, level)), spot.x);
      #ifdef CLUMPS
        cardAt.y = 1.0;
      #endif
    `);
    shader.fragmentShader = define + `#ifdef CLUMPS
        varying vec3 vMask;
      #endif
      varying vec3 crownNormal;\nvarying vec3 crownAt;\nvarying vec3 cardAt;\n` + shader.fragmentShader
      .replace("#include <map_fragment>", `
      #ifdef CLUMPS
        // A ragged oval, so a cluster never shows the square it was cut from.
        if (length(vMask.xy) > .8 + .13 * sin(atan(vMask.y, vMask.x) * 5.0 + vMask.z) + .09 * sin(vMask.x * 17.0 + vMask.y * 13.0 + vMask.z)) discard;
      #endif
      #include <map_fragment>
      // Smaller mips average leaves with sky: keep distant crowns as full as near ones.
      vec2 texels = fwidth(vMapUv * vec2(textureSize(map, 0)));
      diffuseColor.a *= 1.0 + .1 * clamp(log2(max(texels.x, texels.y)), 0.0, 4.0);
      diffuseColor.a *= smoothstep(.25, .5, cardAt.y);
      // A shrub is the top of a tree's picture: its foot is broken into leaf tips, bright limbs too, or it would end in a line.
      diffuseColor.a *= mix(1.0, smoothstep(.10, .19, cardAt.x + min((diffuseColor.g - .12) * .5, .05)
        + .055 * sin(cardAt.z * 29.0 + 1.3) + .04 * sin(cardAt.z * 67.0) + .02 * sin(cardAt.z * 151.0)), crownAt.z);
      float trunk = smoothstep(.0, .05, diffuseColor.r - diffuseColor.g) * step(diffuseColor.b, diffuseColor.r);
      #ifndef CLUMPS
        // Where a tree's lowest boughs meet the ground they break up into tips and shade: only its trunk goes into it.
        if (crownAt.z < .5 && (trunk < .5 || abs(cardAt.z + .04) > .09) && cardAt.x < .17) {
          float tips = .075 + .045 * sin(cardAt.z * 41.0) + .03 * sin(cardAt.z * 97.0 + 1.7);
          diffuseColor.a *= smoothstep(tips - .012, tips + .03, cardAt.x + .10 * (diffuseColor.g - .2));
        }
      #endif
      float heart = mix(.66, 1.22, smoothstep(.15, .95, length(crownAt.xy))) * mix(.45, 1.0, smoothstep(0.0, .34, cardAt.x));
      diffuseColor.rgb *= mix(heart, .92, trunk);
      #ifdef CLUMPS
        // Each cluster has a lit top and a shaded underside, and stands a little lighter or darker than its neighbours.
        diffuseColor.rgb *= mix(.58, 1.24, smoothstep(-.75, .7, vMask.y)) * (.86 + .28 * fract(vMask.z * 3.71));
      #endif
    `)
      .replace("#include <normal_fragment_begin>", `#include <normal_fragment_begin>
      normal = normalize(crownNormal);
    `)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float edge = smoothstep(.5, 1.05, length(crownAt.xy)) * (1.0 - trunk);
        float through = pow(max(dot(-geometryViewDir, directionalLights[0].direction), 0.0), 3.0);
        float facing = max(dot(normal, directionalLights[0].direction), 0.0);
        reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(1.15, 1.2, .55)
          * (through * (.25 + .7 * edge) + edge * facing * .34) * smoothstep(.35, .9, cardAt.y) * RECIPROCAL_PI;
      #endif
      reflectedLight.indirectDiffuse += sceneryFill * diffuseColor.rgb * .3;
    `);
  });
  material.addEventListener("dispose", () => atlas.dispose());
  return material;
}

type Box = [left: number, bottom: number, right: number, top: number];

/**
 * Clusters of leaves cut from a picture's crown (`box`) and set round it, out in front of and behind its two cards.
 * Every corner of a cluster starts at its centre: the shader spreads them to face the camera.
 */
function leafClusters(box: Box, count: number, radius: number, half: [number, number]) {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], corner: number[] = [], mask: number[] = [];
  const middle = (box[1] + box[3]) / 2, tall = (box[3] - box[1]) * .4;
  for (let i = 0; i < count; i++) {
    // Spread evenly over the crown by the golden angle.
    const y = 1 - (2 * (i + .5)) / count, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    const size = 1 + .22 * Math.sin(i * 4.3);
    const w = half[0] * size, h = half[1] * size;
    const u = box[0] + Math.max(0, box[2] - box[0] - 2 * w) * ((i * .618) % 1);
    const v = box[1] + Math.max(0, box[3] - box[1] - 2 * h) * ((i * .414 + .3) % 1);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      position.push(radius * r * Math.cos(a), middle + tall * y, radius * r * Math.sin(a));
      normal.push(0, 0, 1);
      uv.push(u + (sx + 1) * w, v + (sy + 1) * h);
      corner.push(sx * w, sy * h);
      mask.push(sx, sy, i * 1.9);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setAttribute("corner", new Float32BufferAttribute(corner, 2));
  geometry.setAttribute("mask", new Float32BufferAttribute(mask, 3));
  return geometry;
}

/** Says whether a place is within about 40 m of the water, from the baked shoreline. */
export function waterside(data: EnvironmentData) {
  const view = data.shoreline;
  const cells = new Set<number>();
  const key = (i: number, j: number) => i * 10000 + j;
  let offset = 0;
  for (let chain = 0; chain < data.manifest.sections.shoreline.chains; chain++) {
    const count = view.getUint16(offset, true);
    offset += 4;
    for (let k = 0; k < count; k++, offset += 8) {
      const x = Math.floor(view.getInt16(offset, true) * .1 / 20), z = Math.floor(view.getInt16(offset + 2, true) * .1 / 20);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) cells.add(key(x + i, z + j));
    }
  }
  return (x: number, z: number) => cells.has(key(Math.floor(x / 20), Math.floor(z / 20)));
}

/** Height of the ground at a place, sim metres. */
type Ground = (x: number, z: number) => number;

/** A card to stand somewhere: `gain` and `warm` tint it, and a negative width mirrors its picture. */
interface Stand { x: number; y: number; z: number; width: number; height: number; yaw: number; gain: number; warm: number }

function standCards(mesh: InstancedMesh, stands: readonly Stand[]) {
  const matrix = new Matrix4(), position = new Vector3(), scale = new Vector3(), turn = new Quaternion();
  const up = new Vector3(0, 1, 0), colour = new Color();
  stands.forEach((s, i) => {
    turn.setFromAxisAngle(up, s.yaw);
    mesh.setMatrixAt(i, matrix.compose(position.set(s.x, s.y, -s.z), turn, scale.set(s.width, s.height, 1)));
    mesh.setColorAt(i, colour.setRGB(s.gain * (.92 + .16 * s.warm), s.gain * (1 + .02 * s.warm), s.gain * (1.04 - .2 * s.warm)));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
}

/**
 * Shrubs and low boughs that make the bank: thickets under the gums, boughs hanging out over the water along the rock
 * and mud shores, and garden shrubs and hedges on the river side of the near houses.
 */
function undergrowth(data: EnvironmentData, gums: readonly number[], quality: Quality, ground: Ground, nearWater?: (x: number, z: number) => boolean) {
  const { stride } = data.manifest.sections.trees;
  const stands: Stand[][] = [[], []];
  // Each turns more or less to the course, where it is seen from, so none is wasted edge-on.
  const bush = (x: number, z: number, height: number, sink: number, seed: number, gain: number, warm: number) => {
    const tile = hash(seed, 41) < .55 ? 1 : 0;
    stands[tile].push({
      x, z, y: Math.max(.12, ground(x, z)) - sink * height, height, width: height * BUSH_ASPECT * (hash(seed, 42) < .5 ? -1 : 1),
      yaw: Math.atan2(-x, z) + (hash(seed, 43) - .5) * 1.3, gain: gain * (.85 + .3 * hash(seed, 44)), warm,
    });
  };
  const perGum = quality === "high" ? 1 : 3;
  for (const k of gums) {
    const o = k * stride;
    for (let j = 0; j < perGum; j++) {
      const a = k * 2.4 + j * (Math.PI * 2 / perGum);
      const x = data.trees.getInt16(o, true) * .1 + 3 * Math.cos(a), z = data.trees.getInt16(o + 2, true) * .1 + 3 * Math.sin(a);
      bush(x, z, 1.9 + 1.2 * hash(k, j), .14, k * 5 + j, .62, .35);
    }
  }
  if (quality !== "high") return stands;
  // Seedlings, bracken and fallen boughs round the foot of every tree near the river, in front of where its picture meets
  // the ground: no trunk is seen to end at a line.
  const { count: trees } = data.manifest.sections.trees;
  for (let k = 0; k < trees; k++) {
    const o = k * stride, x = data.trees.getInt16(o, true) * .1, z = data.trees.getInt16(o + 2, true) * .1, away = Math.hypot(x, z);
    if (away > 200 && !(away < 300 && nearWater?.(x, z))) continue;
    const kind = KINDS[data.trees.getUint8(o + 6)]?.shape;
    if (kind === "tier" || kind === "palm") continue;
    const tall = data.trees.getUint8(o + 4) * .2, reach = Math.min(1.5, .45 + tall * .05);
    // Toward the course, where it is seen from, and to either side.
    const facing = Math.atan2(-z, -x);
    for (let j = 0; j < 3; j++) {
      const a = facing + (j - 1) * 1.15 + (hash(k, 90 + j) - .5) * .5, r = reach * (.7 + .6 * hash(k, 93 + j));
      bush(x + r * Math.cos(a), z + r * Math.sin(a), (.55 + .75 * hash(k, 96 + j)) * Math.min(1.25, .6 + tall * .06), .2, k * 13 + j, .5, .45);
    }
  }
  const view = data.shoreline;
  let offset = 0;
  for (let chain = 0; chain < data.manifest.sections.shoreline.chains; chain++) {
    const count = view.getUint16(offset, true);
    offset += 4;
    for (let k = 0; k < count; k++) {
      const o = offset + k * 8;
      const x = view.getInt16(o, true) * .1, z = view.getInt16(o + 2, true) * .1;
      const nx = view.getInt8(o + 4) / 127, nz = view.getInt8(o + 5) / 127, kind = view.getUint8(o + 6);
      if ((kind !== 0 && kind !== 3) || Math.hypot(x, z) > 380) continue;
      const seed = k + chain * 911;
      if (hash(seed, 51) > (kind === 3 ? .4 : .2)) continue;
      // Boughs lean out from the bank in twos and threes, some with their feet at the water.
      const clump = 1 + Math.floor(3 * hash(seed, 52));
      for (let j = 0; j < clump; j++) {
        const out = -.2 + 2.6 * hash(seed + j * 131, 53), along = 3 * (hash(seed + j * 131, 54) - .5);
        const height = (kind === 3 ? 1.5 : 1.8) + 2.6 * hash(seed + j * 131, 55) ** 2;
        bush(x + nx * out - nz * along, z + nz * out + nx * along, height, .12, seed + j * 131, kind === 3 ? .72 : .6, kind === 3 ? .6 : .3);
        // And a lower one in front of each tall one, over its foot.
        if (height > 2.3) bush(x + nx * (out - .7) - nz * (along + .5), z + nz * (out - .7) + nx * (along + .5), .9 + .6 * hash(seed + j, 57), .16, seed + j * 131 + 7, .52, .4);
      }
    }
    offset += count * 8;
  }
  const houses = data.manifest.sections.buildings;
  for (let k = 0; k < houses.count; k++) {
    const o = k * houses.stride;
    const x = data.buildings.getInt16(o, true) * .1, z = data.buildings.getInt16(o + 2, true) * .1;
    const range = Math.hypot(x, z);
    if (range > 280) continue;
    const w = data.buildings.getUint8(o + 6) * .25, d = data.buildings.getUint8(o + 7) * .25;
    const out = Math.min(w, d) / 2 + 2.2, rx = -x / range, rz = -z / range;
    // A hedge down one side of many blocks, running toward the water.
    for (const side of [-1, 1]) {
      if (hash(k, 80 + side) > .45) continue;
      const edge = side * (Math.max(w, d) / 2 + 2.4);
      for (let j = 0; j < 4; j++) {
        const along = j * 2 - 1;
        bush(x + rx * along - rz * edge, z + rz * along + rx * edge, 1.25, .08, k * 9 + j + side, .55, .35);
      }
    }
    for (let j = -2; j <= 2; j++) {
      if (hash(k, 60 + j) > .7) continue;
      const along = j * 2.1;
      bush(x + rx * out - rz * along, z + rz * out + rx * along, .9 + 1.1 * hash(k, 70 + j) ** 2, .1, k * 7 + j, .7, .5);
    }
  }
  return stands;
}

export function createTrees(data: EnvironmentData, quality: Quality, riverStudy = false, atlas?: Texture, spires?: Texture, ground: Ground = data.ground) {
  const group = new Group();
  group.name = "trees";
  const { count, stride } = data.manifest.sections.trees;
  const view = data.trees;
  const foliage = atlas && leafMaterial(atlas, quality === "high");
  const narrow = spires && leafMaterial(spires, quality === "high");
  // Trees near enough for leaf clusters, by the atlas they are cut from: the near banks, and the waterside farther out.
  const onWater = quality === "high" ? waterside(data) : undefined;
  const close: Record<"broad" | "oak", { tile: number; matrix: Matrix4; colour: Color }[]> = { broad: [], oak: [] };
  const material = sceneryMaterial({ tinted: true });
  // Mipmapped, world-anchored leaf shadows keep distant crowns from shimmering.
  const grain = new Uint8Array(128 * 128);
  let seed = 1457;
  for (let i = 0; i < grain.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    grain[i] = seed >>> 24;
  }
  const leaves = new DataTexture(grain, 128, 128, RedFormat);
  leaves.wrapS = leaves.wrapT = RepeatWrapping;
  leaves.generateMipmaps = true;
  leaves.minFilter = LinearMipmapLinearFilter;
  leaves.magFilter = LinearFilter;
  leaves.needsUpdate = true;
  material.addEventListener("dispose", () => leaves.dispose());
  const base = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => baseKey + (riverStudy ? "-broken-canopy" : "-river-foliage");
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    shader.uniforms.leaves = { value: leaves };
    shader.vertexShader = "varying vec2 canopy;\n" + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      vec3 grove = (instanceMatrix * vec4(position, 1.)).xyz;
      canopy = vec2(grove.x + .73 * grove.z, grove.y + .31 * grove.z);
    `);
    shader.fragmentShader = "varying vec2 canopy; uniform sampler2D leaves;\n" + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      float clumps = texture2D(leaves, canopy * .008).r;
      float tips = texture2D(leaves, canopy * .035).r;
      diffuseColor.rgb *= .42 + .56 * clumps + .68 * tips;
      #ifdef BROKEN_CANOPY
        // Let the sky show through the outer branches and break up faceted crowns.
        float leavesLit = texture2D(leaves, canopy * .019).r;
        float cover = mix(clumps, leavesLit, .55);
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
        if (cover < .13 + .32 * rim) discard;
        diffuseColor.rgb *= vec3(1.22, 1.04, .96) * (.48 + 1.15 * cover + .65 * tips);
      #endif
    `);
    if (riverStudy) shader.defines = { ...shader.defines, BROKEN_CANOPY: 1 };
  };
  // Distances at which the modelled crowns give way to stand-ins.
  const nearRange = quality === "high" ? 220 : 170;
  const midRange = quality === "high" ? 410 : 330;
  const thinRange = quality === "high" ? (riverStudy ? 300 : 440) : 240;

  const buckets = new Map<string, number[]>();
  const scrub: number[] = [];
  /** Waterside trees kept short and spreading, as mangroves and swamp she-oaks grow. */
  const low = new Set<number>();
  for (let k = 0; k < count; k++) {
    const o = k * stride;
    const x = view.getInt16(o, true) * 0.1;
    const z = view.getInt16(o + 2, true) * 0.1;
    const range = Math.hypot(x, z);
    // Keep every tree on the nearest banks and thin distant slopes (with fuller crowns to hold the canopy).
    if (range > thinRange && k % 2 === 1) continue;
    if (riverStudy && quality === "high" && range > 520 && k % 3 !== 0) continue;
    const species = view.getUint8(o + 6);
    const shape = KINDS[species]?.shape ?? "round";
    let key: string;
    const native = shape === "gum" || species === 1 || species === 8;
    const wet = native && range < 600 && data.ground(x, z) < 1.7;
    if (narrow && (shape === "tier" || shape === "spire" || shape === "palm")) {
      key = "atlas-" + (shape === "tier" ? 4 : shape === "palm" ? 6 : 5);
    } else if (narrow && foliage && wet && hash(k, 31) < .25) {
      key = "atlas-5";
    } else if (foliage && (shape === "gum" || shape === "round")) {
      if (range < (quality === "high" ? 200 : 390) && shape === "gum") scrub.push(k);
      const tile = species === 2 ? 3 : species === 6 ? [1, 2, 1, 0][k % 4] : shape === "gum" ? (k % 3 ? 0 : 2) : species === 9 || k % 3 ? 1 : 2;
      if (wet && hash(k, 32) < .5) low.add(k);
      key = "atlas-" + tile;
    } else if (shape === "palm") key = "palm";
    else if (range < nearRange) key = "near-" + shape;
    // Pines and she-oaks share one narrow stand-in; a few pixels wide, they read the same.
    else if (shape === "tier" || shape === "spire") key = "far-spire";
    else key = range < midRange ? "mid-round" : "far-round";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(k);
  }

  const geometries: Record<string, () => BufferGeometry> = {
    "near-gum": () => detailed("gum"),
    "near-round": () => detailed("round"),
    "near-spire": () => detailed("spire"),
    "near-tier": () => detailed("tier"),
    palm: () => detailed("palm"),
    "mid-round": () => standIn("round", 1),
    "far-round": () => standIn("round", 0),
    "far-spire": () => standIn("spire", 0),
  };

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const colour = new Color();
  let brushTriangles = 0;
  if (foliage) {
    undergrowth(data, scrub, quality, ground, onWater).forEach((all, tile) => {
      const halves = quality === "high" ? [all.filter(s => s.x < 0), all.filter(s => s.x >= 0)] : [all];
      halves.forEach((stands, half) => {
        if (!stands.length) return;
        const brush = new InstancedMesh(treeCard(tile, true, quality === "low"), foliage, stands.length);
        brush.name = "riverside-scrub" + (tile || half ? `-${tile}-${half}` : "");
        standCards(brush, stands);
        if (halves.length > 1) {
          brush.computeBoundingSphere();
          brush.frustumCulled = true;
        }
        group.add(brush);
        brushTriangles += stands.length * (quality === "low" ? 2 : 4);
      });
    });
  }
  let total = 0;
  let triangles = brushTriangles;
  const cellIndex = (x: number) => (x >= 0 ? 1 : 0);
  for (const [key, members] of buckets) {
    const cards = key.startsWith("atlas-");
    const tile = Number(key.slice(-1));
    const geometry = cards ? treeCard(tile, false, quality === "low") : geometries[key]();
    // Partition river-study foliage into east/west halves for frustum culling within the draw-call budget.
    let sectors: number[][];
    if (riverStudy && quality === "high" && cards) {
      const grid = new Map<number, number[]>();
      for (const k of members) {
        const o = k * stride;
        const c = cellIndex(view.getInt16(o, true) * 0.1);
        let list = grid.get(c);
        if (!list) { list = []; grid.set(c, list); }
        list.push(k);
      }
      sectors = [...grid.values()];
    } else {
      sectors = [members];
    }
    /** Whether a tree is near enough for a crown of leaf clusters, round one card. */
    const crowned = (x: number, z: number) => {
      const away = Math.hypot(x, z);
      return !!onWater && (tile < 4 || tile === 5) && (away < 200 || (away < 300 && onWater(x, z)));
    };
    sectors.forEach((sector, sIdx) => {
      let cardCount = 0;
      if (cards) {
        for (const k of sector) {
          const o = k * stride;
          const cx = view.getInt16(o, true) * 0.1, cz = view.getInt16(o + 2, true) * 0.1;
          const far = riverStudy && quality === "high" && Math.hypot(cx, cz) > ONE_CARD;
          cardCount += far || crowned(cx, cz) ? 1 : 2;
        }
      }
      const mesh = new InstancedMesh(geometry, cards ? (tile >= 4 ? narrow : foliage) : material, cards ? cardCount : sector.length);
      mesh.name = sIdx === 0 ? "trees-" + key : `trees-${key}-${sIdx}`;
      let write = 0;
      sector.forEach((k, index) => {
        const o = k * stride;
        const x = view.getInt16(o, true) * 0.1;
        const z = view.getInt16(o + 2, true) * 0.1;
        const dist = Math.hypot(x, z);
        const thinned = dist > thinRange;
        const height = view.getUint8(o + 4) * 0.2 * (thinned ? (quality === "low" ? 1.12 : 1.1) : 1);
        const spread = (view.getUint8(o + 5) / 32) * (thinned ? (quality === "low" ? 1.3 : 1.28) : 1);
        const kind = KINDS[view.getUint8(o + 6)] ?? KINDS[1];
        const tone = view.getUint8(o + 7) / 255;
        const width = height * kind.aspect * spread * (0.85 + 0.3 * ((tone * 7) % 1));
        turn.setFromAxisAngle(up, tone * Math.PI * 2);
        // Sunk a little so trunks on slopes do not float.
        matrix.compose(position.set(x, ground(x, z) - 0.5, -z), turn, scale.set(width, height, width));
        if (cards) {
          // Each picture keeps its own proportions; size, mirroring, depth in the ground and tint set trees apart.
          const size = height * (thinned ? 1.04 : 1) * (low.has(k) ? .5 : 1) * (tile === 5 && kind.shape !== "spire" ? .72 : 1)
            * (.86 + .3 * hash(k, 33)) * (tile < 3 ? .9 : 1) * (quality === "low" ? .88 : 1);
          const slim = view.getUint8(o + 6) === 6 ? .7 : 1;
          const wide = size * PICTURES[tile].aspect * slim * (.94 + .12 * hash(k, 34)) * (hash(k, 35) < .5 ? -1 : 1);
          // Vary the gain independently of the species to break up repeated crowns.
          const gain = (.76 + .5 * tone) * (tile === 5 ? 1.05 : 1);
          const warm = tile === 3 ? .4 : tile === 5 ? .7 + .3 * hash(k, 37) : hash(k, 37);
          colour.setRGB(gain * (.84 + .24 * warm), gain * (.94 + .04 * warm), gain * (1.1 - .32 * warm));
          // A single far card turns to face the course, where it is looked at from.
          const inCrown = crowned(x, z);
          const planes = inCrown || (riverStudy && quality === "high" && dist > ONE_CARD) ? 1 : 2;
          // The narrow accents keep their pictures' proportions from the course, where a random turn would pinch them.
          const faced = planes === 1 || (tile >= 4 && quality === "high");
          const first = faced ? Math.atan2(-x, z) : tone * Math.PI;
          // Stand it on the lowest ground close round the trunk, so no side of it hangs over a slope. Sunk further than
          // that, the ground slices a straight line through the leaves.
          const reach = Math.abs(wide) * .18, ex = Math.cos(first) * reach, ez = Math.sin(first) * reach;
          const footing = Math.min(ground(x, z), ground(x + ex, z + ez), ground(x - ex, z - ez));
          position.y = footing - .15 - size * (SINK[tile] + .03 * hash(k, 36));
          if (inCrown) {
            turn.setFromAxisAngle(up, tone * Math.PI * 2);
            const span = Math.abs(wide);
            close[tile === 5 ? "oak" : "broad"].push({
              tile, colour: colour.clone(), matrix: new Matrix4().compose(position, turn, scale.set(span, size, span)),
            });
          }
          for (let i = 0; i < planes; i++) {
            turn.setFromAxisAngle(up, first + i * Math.PI / 2);
            const lesser = i && !(tile >= 4 && quality === "high");
            matrix.compose(position, turn, scale.set(wide * (lesser ? .7 : 1), size * (lesser ? .8 : 1), inCrown ? 2 : 1));
            mesh.setMatrixAt(write, matrix);
            mesh.setColorAt(write, colour);
            write++;
          }
          return;
        }
        mesh.setMatrixAt(index, matrix);
        colour.setHex(kind.colour);
        // Each tree a little lighter, darker, yellower or bluer than its neighbour.
        const light = 0.82 + 0.36 * tone;
        const warm = ((tone * 13) % 1) - 0.5;
        colour.setRGB(colour.r * light * (1 + 0.16 * warm), colour.g * light, colour.b * light * (1 - 0.16 * warm));
        mesh.setColorAt(index, colour);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.matrixAutoUpdate = false;
      if (sectors.length > 1) {
        mesh.computeBoundingSphere();
        mesh.frustumCulled = true;
      } else {
        mesh.frustumCulled = false;
      }
      group.add(mesh);
    });
    total += members.length;
    triangles += cards ? members.length * (quality === "low" ? 4 : 8) : (members.length * geometry.attributes.position.count) / 3;
  }
  for (const [name, atlasOf, shape] of [
    ["broad", atlas, () => leafClusters([.08, .38, .92, .96], 22, .40, [.12, .09])],
    ["oak", spires, () => leafClusters([.1, .24, .9, .96], 18, .34, [.15, .08])],
  ] as const) {
    const members = close[name];
    if (!atlasOf || !members.length) continue;
    const geometry = shape();
    // Where each tree's picture sits in the sheet.
    geometry.setAttribute("tile", new InstancedBufferAttribute(new Float32Array(members.flatMap(({ tile }) => {
      const [left, right, bottom, top] = PICTURES[tile].cell;
      return [left + (right - left) * .006, bottom + (top - bottom) * .006, (right - left) * .988, (top - bottom) * .988];
    })), 4));
    const mesh = new InstancedMesh(geometry, leafMaterial(atlasOf, true, true), members.length);
    mesh.name = "leaf-clumps-" + name;
    members.forEach((member, i) => {
      mesh.setMatrixAt(i, member.matrix);
      mesh.setColorAt(i, member.colour);
    });
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    triangles += members.length * geometry.attributes.position.count / 3;
  }
  group.userData = { trees: total, triangles };
  return group;
}
