// Trees, instanced. The baked list is sorted by distance from the course, and the course is small,
// so each tree's level of detail is fixed by where it is in the list: modelled crowns near the
// river, a single lumpy ball in the middle distance and a 20-triangle stand-in beyond.
import {
  DoubleSide, MeshLambertMaterial, PlaneGeometry, SRGBColorSpace, type Texture,
  DataTexture, RedFormat, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter,
  BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Quaternion, Vector3,
} from "three";
import type { Quality } from "../frame";
import { lump, sceneryMaterial, sceneryShader } from "./build";
import type { EnvironmentData } from "./data";

type Shape = "gum" | "round" | "spire" | "tier" | "palm";

/** Crown width as a share of height, the shape each kind uses and its foliage colour. */
const KINDS: { name: string; shape: Shape; aspect: number; colour: number }[] = [
  { name: "gum", shape: "gum", aspect: 0.62, colour: 0x505e44 },
  { name: "broadleaf", shape: "round", aspect: 0.86, colour: 0x414f36 },
  { name: "jacaranda", shape: "round", aspect: 1.08, colour: 0x776a8c },
  { name: "deciduous", shape: "round", aspect: 0.8, colour: 0x68734b },
  { name: "casuarina", shape: "spire", aspect: 0.42, colour: 0x4a6247 },
  { name: "norfolk", shape: "tier", aspect: 0.4, colour: 0x35573a },
  { name: "cypress", shape: "spire", aspect: 0.25, colour: 0x345238 },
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

// Two crossing vertical cuts per tree keep the silhouette intact as the boat sails past.
// They stay fixed in world space, so the mirror sees exactly the same branches.
function treeCards(tile: number) {
  const plane = new PlaneGeometry(1, 1).translate(0, .49, 0);
  const uv = plane.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    if (tile >= 4) {
      // The narrower trees share a single row, with a wider cell for the palm.
      const cuts = [0, .275, .496, .84, 1];
      const left = cuts[tile - 4], right = cuts[tile - 3];
      uv.setXY(i, left + (right - left) * (.012 + .976 * uv.getX(i)), .006 + .988 * uv.getY(i));
      continue;
    }
    uv.setXY(i, (tile % 2 + .008 + .984 * uv.getX(i)) / 2,
      (1 - Math.floor(tile / 2) + .008 + .984 * uv.getY(i)) / 2);
  }
  return plane;
}

function leafMaterial(atlas: Texture) {
  atlas.colorSpace = SRGBColorSpace;
  atlas.anisotropy = 1;
  const material = sceneryShader(new MeshLambertMaterial({
    map: atlas, side: DoubleSide, alphaTest: .37, alphaToCoverage: false,
  }), "river-leaves", shader => {
    // Bias both sides of the crossed planes upwards to approximate the rounded crown.
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", `
      #include <normal_fragment_begin>
      normal = normalize(normal * .42 + mat3(viewMatrix) * vec3(0.,1.,0.));
    `);
  });
  material.addEventListener("dispose", () => atlas.dispose());
  return material;
}

export function createTrees(data: EnvironmentData, quality: Quality, riverStudy = false, atlas?: Texture, spires?: Texture) {
  const group = new Group();
  group.name = "trees";
  const { count, stride } = data.manifest.sections.trees;
  const view = data.trees;
  const foliage = atlas && leafMaterial(atlas);
  const narrow = spires && leafMaterial(spires);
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
    if (narrow && (shape === "tier" || shape === "spire" || shape === "palm")) {
      key = "atlas-" + (shape === "tier" ? 4 : shape === "palm" ? 6 : species === 6 ? 7 : 5);
    } else if (foliage && (shape === "gum" || shape === "round")) {
      if (range < 390 && shape === "gum") scrub.push(k);
      const tile = species === 2 ? 3 : shape === "gum" ? (k % 3 ? 0 : 2) : (k % 3 ? 1 : 2);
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
  if (foliage && scrub.length) {
    // Low, overlapping thickets hide the open space under tall gums on the banks.
    const perGum = riverStudy && quality === "high" ? 2 : 3;
    const scrubSectors = riverStudy && quality === "high"
      ? [0, 1, 2, 3].map((q) => scrub.filter((k) => {
          const o = k * stride;
          return ((view.getInt16(o, true) >= 0 ? 1 : 0) | (view.getInt16(o + 2, true) >= 0 ? 2 : 0)) === q;
        })).filter((s) => s.length > 0)
      : [scrub];
    const scrubGroup = new Group();
    scrubGroup.name = "riverside-scrub";
    scrubSectors.forEach((sector, sIdx) => {
      const brush = new InstancedMesh(treeCards(1), foliage, sector.length * perGum);
      brush.name = `riverside-scrub-${sIdx}`;
      sector.forEach((k, i) => {
        const o = k * stride;
        for (let j = 0; j < perGum; j++) {
          const a = k * 2.4 + j * (Math.PI * 2 / perGum);
          const x = view.getInt16(o, true) * .1 + 3.2 * Math.cos(a);
          const z = view.getInt16(o + 2, true) * .1 + 3.2 * Math.sin(a);
          const h = 2.2 + 1.36 * Math.sin(k + 2 * j);
          turn.setFromAxisAngle(up, a);
          matrix.compose(position.set(x, data.ground(x, z) - .31 * h, -z), turn, scale.set(h * 2.5, h, 1));
          brush.setMatrixAt(perGum * i + j, matrix);
          brush.setColorAt(perGum * i + j, colour.setRGB(.45, .55, .48));
        }
      });
      brush.instanceMatrix.needsUpdate = true;
      brush.matrixAutoUpdate = false;
      brush.computeBoundingSphere();
      brush.frustumCulled = scrubSectors.length > 1;
      scrubGroup.add(brush);
    });
    group.add(scrubGroup);
  }
  let total = 0;
  let triangles = scrub.length * (riverStudy && quality === "high" ? 4 : 6);
  const cellIndex = (x: number, z: number) => {
    const cx = Math.min(3, Math.max(0, Math.floor((x + 1600) / 800)));
    const cz = Math.min(3, Math.max(0, Math.floor((z + 1600) / 800)));
    return cz * 4 + cx;
  };
  for (const [key, members] of buckets) {
    const cards = key.startsWith("atlas-");
    const tile = Number(key.slice(-1));
    const geometry = cards ? treeCards(tile) : geometries[key]();
    // Partition river-study foliage into 4x4 spatial cells for tight frustum culling.
    let sectors: number[][];
    if (riverStudy && quality === "high" && cards) {
      const grid = new Map<number, number[]>();
      for (const k of members) {
        const o = k * stride;
        const c = cellIndex(view.getInt16(o, true) * 0.1, view.getInt16(o + 2, true) * 0.1);
        let list = grid.get(c);
        if (!list) { list = []; grid.set(c, list); }
        list.push(k);
      }
      sectors = [...grid.values()];
    } else {
      sectors = [members];
    }
    sectors.forEach((sector, sIdx) => {
      let cardCount = 0;
      if (cards) {
        for (const k of sector) {
          const o = k * stride;
          const far = riverStudy && quality === "high" && Math.hypot(view.getInt16(o, true) * 0.1, view.getInt16(o + 2, true) * 0.1) > 400;
          cardCount += far ? 1 : 2;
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
        matrix.compose(position.set(x, data.ground(x, z) - 0.5, -z), turn, scale.set(width, height, width));
        if (cards) {
          // Vary the gain independently of the species to break up repeated crowns.
          const gain = .68 + .54 * tone;
          colour.setRGB(gain * .87, gain * .94, gain * 1.06);
          const planes = riverStudy && quality === "high" && dist > 400 ? 1 : 2;
          for (let i = 0; i < planes; i++) {
            turn.setFromAxisAngle(up, tone * Math.PI + i * Math.PI / 2);
            matrix.compose(position, turn, scale.set(width * (i ? 1.02 : 1.24), height * (i ? .91 : 1), 1));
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
    triangles += cards ? members.length * 4 : (members.length * geometry.attributes.position.count) / 3;
  }
  group.userData = { trees: total, triangles };
  return group;
}
