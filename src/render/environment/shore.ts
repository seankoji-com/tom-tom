// The waterline near the course: sandstone rock shelves under the bush, block seawalls in front
// of the houses, sand and mangrove mud where they are mapped. Built as a strip that follows the
// baked shoreline, over the terrain, which dips beneath it.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Quaternion,
  Vector3, type DataTexture,
} from "three";
import type { Quality } from "../frame";
import { lump, sceneryMaterial } from "./build";
import { hash, type EnvironmentData } from "./data";
import { GROUND_ORDER, surfaceMaterial } from "./surface";
import { grainTexture } from "./terrain";

/**
 * Cross-sections from under the water to the ground behind: distance inland from the waterline
 * (m), height (m) and colour for each of the first six columns. Two more columns join the ground.
 */
const PROFILES = [
  { // rock shelf and scarp
    inland: [-3.2, -0.8, 0, 1.8, 2.6, 4.2],
    height: [-1.2, -0.3, 0.1, 0.32, 1.0, 1.7],
    colour: [0x4b4a3a, 0x59543f, 0x7a715a, 0xb9a27a, 0x8e7a5a, 0xa9946c],
    rough: [0, 0.1, 0.1, 0.5, 0.9, 0.8],
  },
  { // sandstone block seawall
    inland: [-2.5, -0.3, 0, 0.06, 0.12, 1.3],
    height: [-1.2, -1.0, -0.2, 0.85, 1.7, 1.75],
    colour: [0x4b4a3a, 0x55523f, 0x6a6654, 0xb7a482, 0xc4b392, 0x7f8c58],
    rough: [0, 0, 0, 0, 0, 0],
  },
  { // beach
    inland: [-4, -1.5, 0, 1.5, 3, 5.5],
    height: [-0.9, -0.3, 0, 0.18, 0.38, 0.7],
    colour: [0x857f66, 0x9c9475, 0xb3a785, 0xc7ba96, 0xcdc19f, 0xb4ae88],
    rough: [0, 0, 0.05, 0.05, 0.05, 0.1],
  },
  { // mangrove mud
    inland: [-4, -1.5, 0, 1.5, 3, 5.5],
    height: [-0.6, -0.2, 0.02, 0.1, 0.18, 0.4],
    colour: [0x55533f, 0x5f5c46, 0x6a6750, 0x73715a, 0x76795b, 0x6c7753],
    rough: [0, 0, 0.05, 0.05, 0.05, 0.1],
  },
];
/** A sandstone block, one unit each way: split along its bedding with its corners knocked about. Flat faces. */
function ledge() {
  const source = new BoxGeometry(1, 1, 1, 2, 2, 1);
  const position = source.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    // Shifts depend only on where the corner is, so faces that share it stay closed.
    const jog = (seed: number) => hash(x * 3.1 + y * 5.7 + seed, z * 4.3 + y * 1.9) - 0.5;
    const corner = Math.abs(x) > 0.4 && Math.abs(z) > 0.4 ? 0.74 : 1;
    position.setXYZ(i, x * corner + 0.24 * jog(1), y * (y > 0 ? corner : 1) + 0.3 * jog(2), z * corner + 0.28 * jog(3));
  }
  const flat = source.toNonIndexed();
  flat.computeVertexNormals();
  source.dispose();
  return flat;
}

const COLUMNS = 8;
const JOIN = 9;
const SKIRT = 11.5;
const GROUND = 0x566b3e;

interface Boulder { x: number; y: number; z: number; size: number; seed: number; yaw?: number; high?: number; deep?: number }

export function createShore(data: EnvironmentData, quality: Quality, study = false, shade?: DataTexture) {
  const fine = study && quality === "high" && !!shade;
  const surf: number[] = [];
  const ledges: Boulder[] = [];
  const group = new Group();
  group.name = "shore";
  const view = data.shoreline;
  const { chains } = data.manifest.sections.shoreline;
  const positions: number[] = [];
  const shoreUV: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const boulders: Boulder[] = [];
  const tone = new Color();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();

  let offset = 0;
  for (let chain = 0; chain < chains; chain++) {
    const count = view.getUint16(offset, true);
    const loop = view.getUint8(offset + 2) === 1;
    offset += 4;
    const first = positions.length / 3;
    let along = 0;
    for (let k = 0; k < count; k++) {
      const o = offset + k * 8;
      const x = view.getInt16(o, true) * 0.1;
      const z = view.getInt16(o + 2, true) * 0.1;
      if (study && k) along += Math.hypot(x - view.getInt16(o - 8, true) * .1, z - view.getInt16(o - 6, true) * .1);
      const nx = view.getInt8(o + 4) / 127;
      const nz = view.getInt8(o + 5) / 127;
      const kind = view.getUint8(o + 6);
      const profile = PROFILES[kind] ?? PROFILES[0];
      const wobble = hash(x * 0.37, z * 0.41) - 0.5;
      const drift = hash(x * 0.11 + 5, z * 0.13) - 0.5;
      // Seawall stones are laid in runs, so their shade changes every few metres, not every point.
      const block = kind === 1 ? 0.9 + 0.2 * hash(Math.floor(k / 2), chain) : 0.9 + 0.2 * hash(k, chain + 7);
      const joinX = x + nx * JOIN;
      const joinZ = z + nz * JOIN;
      const ground = Math.max(data.ground(joinX, joinZ), data.ground(x + nx * (JOIN - 2), z + nz * (JOIN - 2))) + 0.3;
      for (let column = 0; column < COLUMNS; column++) {
        let inland: number;
        let height: number;
        if (column < 6) {
          const rough = profile.rough[column];
          inland = profile.inland[column] + rough * drift * 1.6;
          height = profile.height[column] + rough * wobble * 0.7;
          tone.setHex(profile.colour[column]).multiplyScalar(block);
        } else {
          inland = column === 6 ? JOIN : SKIRT;
          height = column === 6 ? Math.max(ground, profile.height[5] + 0.15) : ground - 1.6;
          tone.setHex(GROUND).multiplyScalar(0.9 + 0.2 * hash(k, column));
        }
        positions.push(x + nx * inland, height, -(z + nz * inland));
        if (fine) surf.push(along, kind === 1 ? 1 : 0, kind >= 2 ? 1 : 0, column < 5 ? 0 : column === 5 ? (kind === 1 ? 0.8 : 0.45) : 1);
        if (study) shoreUV.push(along / 7, (inland + height * .5) / 7);
        colours.push(tone.r, tone.g, tone.b);
      }
      // Sandstone ledges: flat-bedded blocks at the water and a broken second tier behind, along the rock and here
      // and there on the beaches.
      if (fine && k + 1 < count && Math.hypot(x, z) < 440) {
        const nextX = view.getInt16(o + 8, true) * 0.1, nextZ = view.getInt16(o + 10, true) * 0.1;
        const run = Math.hypot(nextX - x, nextZ - z);
        const yaw = Math.atan2(nextZ - z, nextX - x);
        const often = kind === 0 ? 0.75 : kind === 2 ? 0.14 : kind === 1 ? 0.07 : 0;
        for (let i = 0; i * 1.9 < run; i++) {
          const seed = k * 16 + i + chain * 7, t = (i + hash(seed, 1)) * 1.9 / Math.max(run, 1.9);
          for (let tier = 0; tier < 2; tier++) {
            if (hash(seed, 20 + tier) >= often * (tier ? 0.55 : 1)) continue;
            const out = tier ? 1.2 + 1.8 * hash(seed, 2) : -0.9 + 1.2 * hash(seed, 3);
            const size = 0.9 + 1.7 * hash(seed, 4 + tier) ** 2;
            const high = 0.28 + 0.6 * hash(seed, 6 + tier) * (tier ? 1 : 0.7);
            ledges.push({
              x: x + (nextX - x) * t + nx * out, z: z + (nextZ - z) * t + nz * out, size, high, deep: 0.8 + 1.1 * hash(seed, 8),
              y: tier ? 0.6 + 0.55 * hash(seed, 9) : 0.14 + 0.2 * hash(seed, 9), seed, yaw: yaw + (hash(seed, 11) - 0.5) * 0.5,
            });
          }
        }
      }
      if (!fine && kind === 0 && hash(k, chain) < (quality === "high" ? 0.42 : 0.2)) {
        const out = -1.4 + 4.5 * hash(k + 3, chain);
        boulders.push({ x: x + nx * out, y: out < 0 ? -0.15 : 0.3, z: z + nz * out, size: 0.45 + 0.9 * hash(k + 9, chain), seed: k });
      }
      if (study && !fine && kind === 2 && Math.hypot(x, z) < 360) {
        // Low, broken shelves around the high-tide line. Leave the sandy gaps open.
        for (let i = 0; i < 2; i++) {
          const seed = k * 4 + i;
          const along = hash(seed, 10) * 4 - 2;
          const out = hash(seed, 12) * 2.8 - .6;
          const size = .12 + hash(seed, 13) ** 2 * .66;
          boulders.push({ x: x + nx * out - nz * along, z: z + nz * out + nx * along,
            y: .1 + out * .09 - size * .16, size, seed });
        }
      }
    }
    // Which way round the chain runs decides the winding; test one quad on the flat top.
    const at = (k: number, column: number, out: Vector3) => out.fromArray(positions, (first + k * COLUMNS + column) * 3);
    const flip = b.subVectors(at(1, 5, b), at(0, 5, a)).cross(c.subVectors(at(0, 6, c), a)).y < 0;
    const last = loop ? count : count - 1;
    for (let k = 0; k < last; k++) {
      const next = (k + 1) % count;
      for (let column = 0; column + 1 < COLUMNS; column++) {
        const p = first + k * COLUMNS + column;
        const q = first + next * COLUMNS + column;
        if (flip) indices.push(p, p + 1, q, q, p + 1, q + 1);
        else indices.push(p, q, p + 1, q, q + 1, p + 1);
      }
    }
    offset += count * 8;
  }

  const buildStrip = (pos: number[], uv: number[], col: number[], idx: number[], mat: ReturnType<typeof sceneryMaterial>, name: string, cull: boolean) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(col, 3));
    if (study) geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    if (fine) geometry.setAttribute("surf", new Float32BufferAttribute(surf, 4));
    geometry.setIndex(new BufferAttribute(new Uint32Array(idx), 1));
    geometry.computeVertexNormals();
    if (cull) geometry.computeBoundingSphere();
    const strip = new Mesh(geometry, mat);
    strip.name = name;
    strip.frustumCulled = cull;
    if (fine) strip.renderOrder = GROUND_ORDER;
    strip.matrixAutoUpdate = false;
    group.add(strip);
  };
  const stripMat = fine ? surfaceMaterial(new MeshLambertMaterial({ vertexColors: true }), "shore", shade) : sceneryMaterial();
  if (study && !fine) {
    const grain = grainTexture(true);
    stripMat.map = grain;
    stripMat.addEventListener("dispose", () => grain.dispose());
  }
  buildStrip(positions, shoreUV, colours, indices, stripMat, "shore-strip", false);

  // Loose sandstone along the rock shelves: broken blocks on high quality, rounded lumps on low.
  const rockGeom = fine ? ledge() : lump(quality === "high" && !study ? 1 : 0, 4, 0.34);
  const count = rockGeom.attributes.position.count;
  rockGeom.setAttribute("color", new Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  if (fine) rockGeom.setAttribute("tint", new Float32BufferAttribute(new Float32Array(count).fill(1), 1));
  const rockMat = fine ? surfaceMaterial(new MeshLambertMaterial({ vertexColors: true }), "rock") : sceneryMaterial();
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const axis = new Vector3(0, 1, 0);
  const rockGroups = fine ? [ledges.filter(r => r.x < 0), ledges.filter(r => r.x >= 0)] : [boulders];
  const rockContainer = new Group();
  rockContainer.name = "shore-boulders";
  rockGroups.forEach((sector, sIdx) => {
    const rocks = new InstancedMesh(rockGeom, rockMat, sector.length);
    rocks.name = sIdx === 0 ? "shore-boulders-0" : `shore-boulders-${sIdx}`;
    sector.forEach((boulder, k) => {
      turn.setFromAxisAngle(axis, boulder.yaw ?? hash(boulder.seed, 3) * 6.28);
      matrix.compose(
        a.set(boulder.x, boulder.y, -boulder.z), turn,
        boulder.high ? b.set(boulder.size, boulder.high, boulder.deep!) : b.set(boulder.size * (0.8 + 0.6 * hash(boulder.seed, 5)), boulder.size * 0.55, boulder.size),
      );
      rocks.setMatrixAt(k, matrix);
      // The high-quality rock draws its own stone; the colour only weathers one block against the next.
      if (fine) rocks.setColorAt(k, tone.setScalar(0.3 + 0.28 * hash(boulder.seed, 11)));
      else rocks.setColorAt(k, tone.setHex(hash(boulder.seed, 8) < 0.3 ? 0x85755a : 0xb09a74).multiplyScalar(0.85 + 0.3 * hash(boulder.seed, 11)));
    });
    rocks.instanceMatrix.needsUpdate = true;
    rocks.matrixAutoUpdate = false;
    if (rockGroups.length > 1) {
      rocks.computeBoundingSphere();
      rocks.frustumCulled = true;
    } else {
      rocks.frustumCulled = false;
    }
    rockContainer.add(rocks);
  });
  group.add(rockContainer);
  return group;
}
