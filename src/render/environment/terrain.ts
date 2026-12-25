// The land: a fine height grid around the river from open elevation data, a coarse ring of far
// hills so the horizon is land where it really is, and a flat sheet of far water beyond the
// reach of the animated water grid.
import {
  BufferAttribute, BufferGeometry, CircleGeometry, Color, DataTexture, Float32BufferAttribute, Group, KeepStencilOp,
  LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, MeshLambertMaterial, NotEqualStencilFunc,
  RepeatWrapping, RGBAFormat,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { COCKPIT_STENCIL, type Quality } from "../frame";
import { sceneryShader } from "./build";
import { hash, type EnvironmentData, type HeightGrid } from "./data";
import { GROUND_ORDER, shadeTexture, surfaceMaterial } from "./surface";
import type { Lighting } from "./sun";

/** Ground colours by land cover class (see `cover` in the manifest). These sit under the trees. */
const GROUND: Record<number, number> = {
  0: 0x5b6850, // river bed, never seen
  1: 0x566e3e, // gardens
  2: 0x3c5330, // bush floor
  3: 0x6c8748, // parks and lawns
  4: 0xc4b792, // sand
  5: 0xae9a74, // sandstone
  6: 0x8f8d86, // paved
  7: 0x5d6348, // mangrove mud
  8: 0x8f8d86, // building pad
  9: 0x97948c, // works yards
  10: 0x789650, // playing fields
};
const BUILT = new Color(0x938f86);
/** What unbroken tree cover looks like from far enough away that single trees no longer read. */
const CANOPY = new Color(0x3f5a36);
const FAR_LAND = new Color(0x4a6146);

/** Tiling grain so large triangles are not flat colour. */
export function grainTexture(study = false) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const coarse = hash(Math.floor(x / 8), Math.floor(y / 8));
      const fine = hash(x + 31, y + 17);
      const value = Math.round(255 * (study ? .32 + .24 * coarse + .44 * fine : 0.74 + 0.16 * coarse + 0.1 * fine));
      data.set([value, value, value, 255], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function gridMesh(
  grid: HeightGrid, step: number, colourAt: (i: number, j: number, height: number, out: Color) => void,
  skip: (x: number, z: number) => boolean, lower: (x: number, z: number) => number,
  colStart = 0, colEnd?: number, rowStart = 0, rowEnd?: number,
) {
  const { nx, nz, west, south, cell } = grid.section;
  const totalCols = Math.floor((nx - 1) / step) + 1;
  const totalRows = Math.floor((nz - 1) / step) + 1;
  const c0 = colStart;
  const c1 = Math.min(totalCols - 1, colEnd ?? totalCols - 1);
  const r0 = rowStart;
  const r1 = Math.min(totalRows - 1, rowEnd ?? totalRows - 1);
  const columns = c1 - c0 + 1;
  const rows = r1 - r0 + 1;
  const positions = new Float32Array(columns * rows * 3);
  const normals = new Float32Array(columns * rows * 3);
  const colours = new Float32Array(columns * rows * 3);
  const uvs = new Float32Array(columns * rows * 2);
  const tone = new Color();
  const heightAt = (i: number, j: number) => grid.vertex(Math.min(nx - 1, Math.max(0, i)), Math.min(nz - 1, Math.max(0, j)));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = (c0 + c) * step;
      const j = (r0 + r) * step;
      const x = west + i * cell;
      const z = south + j * cell;
      const h = grid.vertex(i, j);
      const k = r * columns + c;
      positions.set([x, h - lower(x, z), -z], k * 3);
      // Sim north is Three −Z, so the slope toward the north tips the normal toward +Z.
      const dx = (heightAt(i + step, j) - heightAt(i - step, j)) / (2 * step * cell);
      const dz = (heightAt(i, j + step) - heightAt(i, j - step)) / (2 * step * cell);
      const length = Math.hypot(dx, 1, dz);
      normals.set([-dx / length, 1 / length, dz / length], k * 3);
      colourAt(i, j, h, tone);
      colours.set([tone.r, tone.g, tone.b], k * 3);
      uvs.set([x / 37, z / 37], k * 2);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < columns; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = a + columns;
      const e = d + 1;
      const heights = [positions[a * 3 + 1], positions[b * 3 + 1], positions[d * 3 + 1], positions[e * 3 + 1]];
      // Leave out quads that are wholly river bed, and those another mesh covers.
      if (Math.max(...heights) < -0.4) continue;
      if (skip(positions[a * 3] + (step * cell) / 2, -positions[a * 3 + 2] + (step * cell) / 2)) continue;
      indices.push(a, b, d, b, e, d);
    }
  }
  if (!indices.length) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
}

// Bake soft shade under the mapped crowns into the terrain vertices once at load.
function canopyShade(data: EnvironmentData, lighting: Lighting) {
  const { nx, nz, west, south, cell } = data.near.section;
  const shade = new Float32Array(nx * nz);
  const { count, stride } = data.manifest.sections.trees;
  const sun = lighting.direction;
  for (let k = 0; k < count; k++) {
    const o = k * stride;
    const h = data.trees.getUint8(o + 4) * .2;
    const x = (data.trees.getInt16(o, true) * .1 - west - sun.x * h * .25) / cell;
    const z = (data.trees.getInt16(o + 2, true) * .1 - south + sun.z * h * .25) / cell;
    const r = Math.max(1, h * .64 / cell);
    for (let j = Math.max(0, Math.ceil(z - r)); j <= Math.min(nz - 1, z + r); j++) {
      for (let i = Math.max(0, Math.ceil(x - r)); i <= Math.min(nx - 1, x + r); i++) {
        const falloff = 1 - ((x - i) ** 2 + (z - j) ** 2) / (r * r);
        shade[j * nx + i] = Math.max(shade[j * nx + i], falloff * .42);
      }
    }
  }
  return shade;
}

export function createTerrain(data: EnvironmentData, quality: Quality, lighting: Lighting, study = false) {
  const group = new Group();
  group.name = "terrain";
  // High quality draws the ground's own grain and shade from world position; low keeps one tiling grain.
  const fine = study && quality === "high";
  const grain = fine ? null : grainTexture(study);
  if (study) grain?.repeat.setScalar(3.8);
  const shade = fine ? shadeTexture(data, lighting) : undefined;
  const material = fine
    ? surfaceMaterial(new MeshLambertMaterial({ vertexColors: true }), "land", shade)
    : sceneryShader(new MeshLambertMaterial({ vertexColors: true, map: grain }), "terrain");
  if (shade) material.addEventListener("dispose", () => shade.dispose());
  material.name = "ground";
  const base = new Color();
  const { nx } = data.near.section;
  const shadows = study && !fine ? canopyShade(data, lighting) : null;
  const { west, south, cell } = data.near.section;

  const nearColour = (i: number, j: number, height: number, out: Color) => {
    const packed = data.cover[j * nx + i];
    const built = (packed >> 4) / 15;
    const range = Math.hypot(west + i * cell, south + j * cell);
    base.setHex(GROUND[packed & 15] ?? GROUND[1]);
    const kind = packed & 15;
    if (kind === 1 || kind === 8 || kind === 6) base.lerp(BUILT, built * 0.55);
    // Past the range where every tree is drawn, wooded ground takes the colour of its canopy.
    if (kind === 1 || kind === 2) base.lerp(CANOPY, 0.75 * Math.min(1, Math.max(0, (range - 900) / 900)));
    const shade = 0.95 + 0.08 * hash(i, j) + Math.min(0.1, height / 600);
    out.copy(base).multiplyScalar(shade * (1 - (shadows?.[j * nx + i] ?? 0)));
  };
  const farCell = data.far.section.cell;
  const farColour = (i: number, j: number, _height: number, out: Color) =>
    out.copy(FAR_LAND).multiplyScalar(0.86 + 0.22 * hash(i * 3.1, j * 1.7));
  const farSkip = (x: number, z: number) => data.near.contains(x, z, farCell);
  const farLower = (x: number, z: number) => (data.near.contains(x, z, -farCell) ? 5 : 0);
  if (study) {
    // Partition near and far terrain into 2x2 frustum-culled quadrants so off-screen banks
    // are skipped without inflating draw calls on overview cameras.
    const addTiled = (
      grid: HeightGrid, step: number, tiles: number, prefix: string,
      colourAt: (i: number, j: number, height: number, out: Color) => void,
      skip: (x: number, z: number) => boolean, lower: (x: number, z: number) => number,
    ) => {
      const totalCols = Math.floor((grid.section.nx - 1) / step) + 1;
      const totalRows = Math.floor((grid.section.nz - 1) / step) + 1;
      for (let tr = 0; tr < tiles; tr++) {
        const r0 = Math.floor((tr * (totalRows - 1)) / tiles);
        const r1 = Math.floor(((tr + 1) * (totalRows - 1)) / tiles);
        for (let tc = 0; tc < tiles; tc++) {
          const c0 = Math.floor((tc * (totalCols - 1)) / tiles);
          const c1 = Math.floor(((tc + 1) * (totalCols - 1)) / tiles);
          const chunk = gridMesh(grid, step, colourAt, skip, lower, c0, c1, r0, r1);
          if (!chunk) continue;
          chunk.computeBoundingSphere();
          const mesh = new Mesh(chunk, material);
          mesh.name = `${prefix}-${tr}-${tc}`;
          mesh.matrixAutoUpdate = false;
          mesh.updateMatrix();
          group.add(mesh);
        }
      }
    };
    addTiled(data.near, 2, 2, "terrain", nearColour, () => false, () => 0);
    const far = gridMesh(data.far, 2, farColour, farSkip, farLower)!;
    // The far hills are behind the haze, where the ground's grain could not be seen: plain colour, which costs least.
    const plain = fine ? sceneryShader(new MeshLambertMaterial({ vertexColors: true }), "terrain-far") : material;
    const farMesh = new Mesh(far, plain);
    farMesh.name = "terrain-far";
    farMesh.matrixAutoUpdate = false;
    farMesh.updateMatrix();
    farMesh.frustumCulled = false;
    group.add(farMesh);
  } else {
    const near = gridMesh(data.near, quality === "high" ? 1 : 2, nearColour, () => false, () => 0)!;
    const far = gridMesh(data.far, 1, farColour, farSkip, farLower)!;
    const land = new Mesh(mergeGeometries([near, far]), material);
    land.name = "terrain";
    near.dispose();
    far.dispose();
    land.matrixAutoUpdate = false;
    land.updateMatrix();
    land.frustumCulled = false;
    group.add(land);
  }

  // The animated water grid reaches about 1.2 km and has already faded to this colour by then.
  // It lies under every boat, so like the animated water it skips pixels marked by a cockpit lid.
  // Without that it paints over the inside of a heeled hull, whose floor dips below the sheet.
  const sheet = new Mesh(new CircleGeometry(4700, 48), new MeshBasicMaterial({
    color: lighting.waterHorizon,
    stencilWrite: true,
    stencilRef: COCKPIT_STENCIL,
    stencilFunc: NotEqualStencilFunc,
    stencilFail: KeepStencilOp,
    stencilZFail: KeepStencilOp,
    stencilZPass: KeepStencilOp,
  }));
  sheet.rotation.x = -Math.PI / 2;
  sheet.position.y = -0.2;
  sheet.name = "far-water";
  sheet.matrixAutoUpdate = false;
  sheet.updateMatrix();
  sheet.frustumCulled = false;
  if (fine) for (const mesh of group.children) if (mesh !== sheet) mesh.renderOrder = GROUND_ORDER;
  group.add(sheet);
  group.userData = { shade };
  return group;
}
