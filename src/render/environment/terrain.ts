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
function grainTexture() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const coarse = hash(Math.floor(x / 8), Math.floor(y / 8));
      const fine = hash(x + 31, y + 17);
      const value = Math.round(255 * (0.74 + 0.16 * coarse + 0.1 * fine));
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
) {
  const { nx, nz, west, south, cell } = grid.section;
  const columns = Math.floor((nx - 1) / step) + 1;
  const rows = Math.floor((nz - 1) / step) + 1;
  const positions = new Float32Array(columns * rows * 3);
  const normals = new Float32Array(columns * rows * 3);
  const colours = new Float32Array(columns * rows * 3);
  const uvs = new Float32Array(columns * rows * 2);
  const tone = new Color();
  const heightAt = (i: number, j: number) => grid.vertex(Math.min(nx - 1, Math.max(0, i)), Math.min(nz - 1, Math.max(0, j)));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = c * step;
      const j = r * step;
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
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
}

export function createTerrain(data: EnvironmentData, quality: Quality, lighting: Lighting) {
  const group = new Group();
  group.name = "terrain";
  const grain = grainTexture();
  const material = sceneryShader(new MeshLambertMaterial({ vertexColors: true, map: grain }), "terrain");
  const base = new Color();
  const { nx } = data.near.section;
  const { west, south, cell } = data.near.section;

  const near = gridMesh(
    data.near,
    quality === "high" ? 1 : 2,
    (i, j, height, out) => {
      const packed = data.cover[j * nx + i];
      const built = (packed >> 4) / 15;
      const range = Math.hypot(west + i * cell, south + j * cell);
      base.setHex(GROUND[packed & 15] ?? GROUND[1]);
      const kind = packed & 15;
      if (kind === 1 || kind === 8 || kind === 6) base.lerp(BUILT, built * 0.55);
      // Past the range where every tree is drawn, wooded ground takes the colour of its canopy.
      if (kind === 1 || kind === 2) base.lerp(CANOPY, 0.75 * Math.min(1, Math.max(0, (range - 900) / 900)));
      const shade = 0.95 + 0.08 * hash(i, j) + Math.min(0.1, height / 600);
      out.copy(base).multiplyScalar(shade);
    },
    () => false,
    () => 0,
  );
  // Far hills: only outside the near grid, and sunk slightly where the two overlap.
  const farCell = data.far.section.cell;
  const far = gridMesh(
    data.far,
    1,
    (i, j, _height, out) => out.copy(FAR_LAND).multiplyScalar(0.86 + 0.22 * hash(i * 3.1, j * 1.7)),
    (x, z) => data.near.contains(x, z, farCell),
    (x, z) => (data.near.contains(x, z, -farCell) ? 5 : 0),
  );
  const land = new Mesh(mergeGeometries([near, far]), material);
  land.name = "terrain";
  near.dispose();
  far.dispose();
  group.add(land);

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
  group.add(sheet);

  for (const mesh of [land, sheet]) {
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.frustumCulled = false;
  }
  return group;
}
