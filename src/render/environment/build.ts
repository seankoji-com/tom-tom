// Helpers for building the static scenery: a triangle soup with vertex colours that is merged
// into one mesh per kind of scenery, and the shared materials.
//
// Positions passed to MeshBuilder are in Three space (see ../frame.ts): +X east, +Y up, −Z north.
import {
  BufferGeometry, Color, CubeTexture, DataTexture, DoubleSide, Float32BufferAttribute, IcosahedronGeometry, Matrix4, MeshLambertMaterial,
  MixOperation, Vector3, type ColorRepresentation,
} from "three";

const colour = new Color();
const ab = new Vector3();
const ac = new Vector3();
const normal = new Vector3();
const centre = new Vector3();

export class MeshBuilder {
  // Optional per-corner normals on curved panels, keyed by the original vertex
  // so winding fixes and colour breaks don't introduce seams.
  private readonly smooth = new Map<number, Vector3>();
  readonly cornerNormals = new Map<Vector3, Vector3>();
  /** Normals that came with grafted models, and the vertex each lot starts at. */
  private readonly grafts: { from: number; normals: Float32Array }[] = [];
  private readonly positions: number[] = [];
  private readonly colours: number[] = [];
  private readonly tints: number[] = [];
  /** 1 lets an InstancedMesh's instance colour tint what is added next; 0 keeps the vertex colour. */
  tint = 0;
  /** Piles built that stand in the river, for the rings of foam round them (./piling-rings.ts). */
  readonly piles: { x: number; z: number; radius: number }[] = [];

  get triangles() {
    return this.positions.length / 9;
  }

  /** Adds a triangle. With `outward`, the winding is fixed so the face looks that way. */
  tri(a: Vector3, b: Vector3, c: Vector3, tone: ColorRepresentation, outward?: Vector3) {
    if (outward) {
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      if (normal.dot(outward) < 0) [b, c] = [c, b];
    }
    colour.set(tone);
    for (const p of [a, b, c]) {
      const n = this.cornerNormals.get(p);
      if (n) this.smooth.set(this.tints.length, n);
      this.positions.push(p.x, p.y, p.z);
      this.colours.push(colour.r, colour.g, colour.b);
      this.tints.push(this.tint);
    }
  }

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, tone: ColorRepresentation, outward?: Vector3) {
    this.tri(a, b, c, tone, outward);
    this.tri(a, c, d, tone, outward);
  }

  /**
   * A box centred at `at`, turned about the vertical by `yaw` (the Three rotation.y that points
   * local +X along the box's length). `top` recolours the upward face.
   */
  box(at: Vector3, size: Vector3, yaw: number, tone: ColorRepresentation, top?: ColorRepresentation) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const corner = (sx: number, sy: number, sz: number) => {
      const x = (sx * size.x) / 2;
      const z = (sz * size.z) / 2;
      return new Vector3(at.x + x * cos + z * sin, at.y + (sy * size.y) / 2, at.z - x * sin + z * cos);
    };
    const faces: [number, number, number][][] = [
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
      [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
      [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
      [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
      [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
      [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
    ];
    faces.forEach((face, index) => {
      const [a, b, c, d] = face.map(([x, y, z]) => corner(x, y, z));
      centre.addVectors(a, c).multiplyScalar(0.5).sub(at);
      this.quad(a, b, c, d, index === 4 && top !== undefined ? top : tone, centre.clone());
    });
  }

  /** An upright cylinder or cone frustum standing on `base`. */
  cylinder(base: Vector3, radius: number, height: number, tone: ColorRepresentation, sides = 6, topRadius = radius, cap: ColorRepresentation | null = tone) {
    const ring = (r: number, y: number, k: number) => {
      const angle = (k / sides) * Math.PI * 2;
      return new Vector3(base.x + Math.cos(angle) * r, base.y + y, base.z + Math.sin(angle) * r);
    };
    const top = new Vector3(base.x, base.y + height, base.z);
    for (let k = 0; k < sides; k++) {
      const a = ring(radius, 0, k);
      const b = ring(radius, 0, k + 1);
      const c = ring(topRadius, height, k + 1);
      const d = ring(topRadius, height, k);
      centre.addVectors(a, b).multiplyScalar(0.5).sub(base).setY(0.2 * (radius - topRadius));
      const out = centre.clone();
      if (topRadius > 1e-4) this.quad(a, b, c, d, tone, out);
      else this.tri(a, b, top, tone, out);
      if (cap !== null && topRadius > 1e-4) this.tri(d, c, top, cap, new Vector3(0, 1, 0));
    }
  }

  /** A flat polygon (convex, or a simple fan from its first point) facing `outward`. */
  fan(points: Vector3[], tone: ColorRepresentation, outward: Vector3) {
    for (let k = 1; k + 1 < points.length; k++) this.tri(points[0], points[k], points[k + 1], tone, outward);
  }

  /** Adds a model made elsewhere, with its own colours and normals, and frees it. */
  graft(model: BufferGeometry, place: Matrix4) {
    const source = model.index ? model.toNonIndexed() : model;
    source.applyMatrix4(place);
    const { position, color, normal: facing } = source.attributes;
    this.grafts.push({ from: this.tints.length, normals: facing.array as Float32Array });
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.colours.push(color.getX(i), color.getY(i), color.getZ(i));
      this.tints.push(0);
    }
    source.dispose();
    model.dispose();
  }

  build() {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colours, 3));
    geometry.setAttribute("tint", new Float32BufferAttribute(this.tints, 1));
    geometry.computeVertexNormals();
    for (const [index, n] of this.smooth) geometry.attributes.normal.setXYZ(index, n.x, n.y, n.z);
    for (const { from, normals } of this.grafts) geometry.attributes.normal.array.set(normals, from * 3);
    return geometry;
  }
}

let unlitSky: CubeTexture | null = null;

/**
 * Three lights Lambert materials from scene.environment, and that sky map holds the sun itself,
 * which washes matte scenery out to pastel. A material with its own environment map skips the
 * scene's, so scenery carries a black one, mixed in at zero strength: sun and sky lights only.
 */
function withoutSkyMap<T extends MeshLambertMaterial>(material: T) {
  if (!unlitSky) {
    unlitSky = new CubeTexture(Array.from({ length: 6 }, () => new DataTexture(new Uint8Array(4), 1, 1)));
    unlitSky.needsUpdate = true;
  }
  material.envMap = unlitSky;
  material.combine = MixOperation;
  material.reflectivity = 0;
  return material;
}

/**
 * Light shared by every scenery material, set from the time of day: `fill` is the open-sky light
 * that reaches the shaded side of a tree or wall, `gain` brings sunlit surfaces up to the
 * brightness the boats get from their sky reflections.
 */
export const sceneryLight = { fill: { value: new Color(0.42, 0.47, 0.52) }, gain: { value: 1.4 } };

type Shader = Parameters<MeshLambertMaterial["onBeforeCompile"]>[0];

/** Gives a Lambert material the shared scenery lighting. `patch` can add to the shader; `key` names the variant. */
export function sceneryShader<T extends MeshLambertMaterial>(material: T, key: string, patch?: (shader: Shader) => void) {
  withoutSkyMap(material);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sceneryFill = sceneryLight.fill;
    shader.uniforms.sceneryGain = sceneryLight.gain;
    shader.fragmentShader = "uniform vec3 sceneryFill;\nuniform float sceneryGain;\n" + shader.fragmentShader
      // The black map is mixed in at zero strength, so leave out reading it at every pixel.
      .replace("#include <envmap_fragment>", "")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= sceneryGain;")
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        // Richer sky-blue shadow fill on shaded facets, gentle sun warmth on upward/sunlit surfaces.
        vec3 coolFill = sceneryFill * vec3(0.92, 0.99, 1.12);
        reflectedLight.indirectDiffuse += coolFill * BRDF_Lambert(diffuseColor.rgb);`,
      );
    patch?.(shader);
  };
  material.customProgramCacheKey = () => "scenery-" + key;
  return material;
}

/** Lets an instance colour tint only the vertices whose `tint` attribute is 1. */
export function tintPatch(shader: Shader) {
  shader.vertexShader = "attribute float tint;\n" + shader.vertexShader.replace(
    "#include <color_vertex>",
    `#include <color_vertex>
     #ifdef USE_INSTANCING_COLOR
       vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, tint);
     #endif`,
  );
}

/**
 * Scenery material: matte, vertex-coloured, lit by the sun and sky lights only. For instanced
 * meshes, a `tint` attribute of 1 lets the instance colour through and 0 keeps the vertex colour
 * (tree trunks under coloured crowns, masts on coloured hulls).
 */
export function sceneryMaterial(options: { tinted?: boolean; doubleSided?: boolean } = {}) {
  const material = new MeshLambertMaterial({ vertexColors: true });
  if (options.doubleSided) material.side = DoubleSide;
  return sceneryShader(material, options.tinted ? "tinted" : "plain", options.tinted ? tintPatch : undefined);
}

/** A lumpy ball of unit radius: foliage clumps and boulders. Smooth normals, so it shades softly. */
export function lump(detail: number, seed: number, roughness = 0.28) {
  const geometry = new IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position;
  const normals = geometry.attributes.normal;
  const p = new Vector3();
  for (let k = 0; k < position.count; k++) {
    p.fromBufferAttribute(position, k).normalize();
    // Displacement depends on direction only, so the duplicated vertices of each face stay joined.
    const wobble =
      Math.sin(p.x * 2.3 + seed) * Math.sin(p.y * 2.9 + seed * 1.7) * Math.sin(p.z * 2.1 + seed * 0.6) +
      0.5 * Math.sin(p.x * 5.1 + p.z * 4.3 + seed * 2.3) * Math.sin(p.y * 4.7 + seed);
    normals.setXYZ(k, p.x, p.y, p.z);
    p.multiplyScalar(1 + roughness * wobble);
    position.setXYZ(k, p.x, p.y, p.z);
  }
  return geometry;
}
