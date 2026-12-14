// Loads the baked Lane Cove River assets (public/environment/, made by tools/environment/bake.mjs).
// Everything here is in sim metres: +x true east, +z true north of the course start.
import { fetchBinaryAsset } from "../gzip";

export interface GridSection {
  offset: number;
  bytes: number;
  west: number;
  east: number;
  south: number;
  north: number;
  cell: number;
  nx: number;
  nz: number;
  /** Stored value × step − offsetMetres = height in metres above the water. */
  offsetMetres: number;
  step: number;
}

export interface Rectangle {
  x: number;
  z: number;
  /** Long side, then short side, in metres. */
  w: number;
  d: number;
  /** Direction of the long side, radians from east toward north. */
  angle: number;
  /** Footprint corners as x, z pairs. */
  outline: number[];
}

export interface Pier {
  /** A deck polygon when true; otherwise a centreline. */
  area: boolean;
  floating: boolean;
  /** x, z pairs. */
  points: number[];
}

export interface Mooring {
  x: number;
  z: number;
  length: number;
  motor: boolean;
  hull: number;
  phase: number;
  /** True for a mooring mapped as a point; false for one placed inside a mapped mooring field. */
  mapped: boolean;
}

export interface Manifest {
  version: number;
  origin: { lat: number; lon: number };
  windFrom: number;
  stripRadius: number;
  cover: Record<string, number>;
  shore: Record<string, number>;
  tree: Record<string, number>;
  walls: Record<string, number>;
  roofs: Record<string, number>;
  sections: {
    nearHeights: GridSection;
    nearCover: { offset: number; bytes: number };
    farHeights: GridSection;
    shoreMask: { offset: number; bytes: number; west: number; south: number; cell: number; width: number; height: number; distanceRange: number };
    trees: { offset: number; bytes: number; count: number; stride: number };
    buildings: { offset: number; bytes: number; count: number; stride: number };
    shoreline: { offset: number; bytes: number; chains: number; points: number };
  };
  club: Rectangle;
  wharf: { outline: number[] };
  piers: Pier[];
  piles: number[];
  yachts: Mooring[];
}

export class HeightGrid {
  constructor(readonly section: GridSection, readonly raw: Uint16Array) {}

  /** Height at grid vertex (i, j); i counts east from the west edge, j north from the south edge. */
  vertex(i: number, j: number) {
    return this.raw[j * this.section.nx + i] * this.section.step - this.section.offsetMetres;
  }

  /** Bilinear height at a sim position, clamped to the grid. */
  at(x: number, z: number) {
    const { west, south, cell, nx, nz } = this.section;
    const fx = Math.min(nx - 1.001, Math.max(0, (x - west) / cell));
    const fz = Math.min(nz - 1.001, Math.max(0, (z - south) / cell));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    return (
      this.vertex(i, j) * (1 - tx) * (1 - tz) + this.vertex(i + 1, j) * tx * (1 - tz) +
      this.vertex(i, j + 1) * (1 - tx) * tz + this.vertex(i + 1, j + 1) * tx * tz
    );
  }

  contains(x: number, z: number, margin = 0) {
    const s = this.section;
    return x > s.west + margin && x < s.east - margin && z > s.south + margin && z < s.north - margin;
  }
}

export interface EnvironmentData {
  manifest: Manifest;
  near: HeightGrid;
  far: HeightGrid;
  /** Per near-grid vertex: land cover class in the low nibble, built-up share (0–15) in the high. */
  cover: Uint8Array;
  /** Two bytes per texel: distance from the bank over water, shelter from the breeze. */
  shoreMask: Uint8Array;
  trees: DataView;
  buildings: DataView;
  shoreline: DataView;
  /** Ground height in metres above the water at a sim position (negative under the river). */
  ground(x: number, z: number): number;
}

/** The manifest layout this build reads. The bake raises it when the layout changes. */
export const ENVIRONMENT_VERSION = 1;
/** Bytes per record, as written by tools/environment/bake.mjs and read by trees.ts, houses.ts and shore.ts. */
const TREE_BYTES = 8;
const BUILDING_BYTES = 14;
const CHAIN_HEADER_BYTES = 4;
const SHORE_POINT_BYTES = 8;

function fail(problem: string): never {
  throw new Error("environment data: " + problem);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isSize = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * Checks the manifest against the binary before anything is built from them: the version, each
 * section's place and size, and the record counts. Throws on the first problem, so a stale or
 * truncated download leaves the game without scenery instead of with a broken river.
 */
export function validateEnvironment(manifest: unknown, buffer: ArrayBuffer): asserts manifest is Manifest {
  if (!isRecord(manifest)) fail("the manifest is not an object");
  if (manifest.version !== ENVIRONMENT_VERSION) {
    fail(`manifest version ${String(manifest.version)} is not supported (this build reads version ${ENVIRONMENT_VERSION})`);
  }
  const sections = manifest.sections;
  if (!isRecord(sections)) fail("the manifest has no sections");

  const spans: { name: string; offset: number; end: number }[] = [];
  const section = (name: string) => {
    const entry = sections[name];
    if (!isRecord(entry)) fail(`section ${name} is missing`);
    const { offset, bytes } = entry;
    if (!isCount(offset) || !isCount(bytes)) fail(`section ${name} has no valid offset and size`);
    if (offset + bytes > buffer.byteLength) {
      fail(`section ${name} needs bytes ${offset} to ${offset + bytes}, but the data file has ${buffer.byteLength}`);
    }
    spans.push({ name, offset, end: offset + bytes });
    return entry as Record<string, unknown> & { offset: number; bytes: number };
  };
  const sized = (name: string, bytes: number, expected: number, what: string) => {
    if (bytes !== expected) fail(`section ${name} holds ${bytes} bytes, but ${what} needs ${expected}`);
  };
  const heights = (name: string) => {
    const grid = section(name);
    const { nx, nz, cell, step, offsetMetres, west, east, south, north } = grid;
    if (!isCount(nx) || !isCount(nz) || nx < 2 || nz < 2) fail(`section ${name} has no valid grid size`);
    if (!isSize(cell) || !isSize(step) || typeof offsetMetres !== "number" || !Number.isFinite(offsetMetres)) {
      fail(`section ${name} has no valid cell size or height scale`);
    }
    for (const edge of [west, east, south, north]) {
      if (typeof edge !== "number" || !Number.isFinite(edge)) fail(`section ${name} has no valid extent`);
    }
    if (Math.abs((west as number) + (nx - 1) * cell - (east as number)) > cell / 2 ||
        Math.abs((south as number) + (nz - 1) * cell - (north as number)) > cell / 2) {
      fail(`section ${name} has a ${nx} by ${nz} grid that does not span its extent`);
    }
    sized(name, grid.bytes, nx * nz * 2, `a ${nx} by ${nz} height grid`);
    return { nx, nz };
  };
  const records = (name: string, stride: number) => {
    const entry = section(name);
    if (entry.stride !== stride) fail(`section ${name} has ${String(entry.stride)}-byte records, but this build reads ${stride}-byte records`);
    if (!isCount(entry.count)) fail(`section ${name} has no valid record count`);
    sized(name, entry.bytes, entry.count * stride, `${entry.count} records`);
  };

  const near = heights("nearHeights");
  sized("nearCover", section("nearCover").bytes, near.nx * near.nz, "one byte per near-grid vertex");
  heights("farHeights");

  const mask = section("shoreMask");
  if (!isCount(mask.width) || !isCount(mask.height) || mask.width < 1 || mask.height < 1) fail("section shoreMask has no valid texture size");
  if (!isSize(mask.cell) || !isSize(mask.distanceRange) || typeof mask.west !== "number" || typeof mask.south !== "number" ||
      !Number.isFinite(mask.west) || !Number.isFinite(mask.south)) {
    fail("section shoreMask has no valid placement");
  }
  sized("shoreMask", mask.bytes, mask.width * mask.height * 2, `a ${mask.width} by ${mask.height} two-channel texture`);

  records("trees", TREE_BYTES);
  records("buildings", BUILDING_BYTES);

  const shoreline = section("shoreline");
  if (!isCount(shoreline.chains) || !isCount(shoreline.points)) fail("section shoreline has no valid chain and point counts");
  sized("shoreline", shoreline.bytes, shoreline.chains * CHAIN_HEADER_BYTES + shoreline.points * SHORE_POINT_BYTES,
    `${shoreline.chains} chains of ${shoreline.points} points`);
  // Each chain says how many points follow it; together they must use the section exactly.
  const chainView = new DataView(buffer, shoreline.offset, shoreline.bytes);
  let at = 0;
  let points = 0;
  for (let chain = 0; chain < shoreline.chains; chain++) {
    if (at + CHAIN_HEADER_BYTES > shoreline.bytes) fail(`shoreline chain ${chain} starts past the end of its section`);
    const count = chainView.getUint16(at, true);
    points += count;
    at += CHAIN_HEADER_BYTES + count * SHORE_POINT_BYTES;
  }
  if (points !== shoreline.points || at !== shoreline.bytes) {
    fail(`the shoreline chains hold ${points} points in ${at} bytes, but the manifest says ${shoreline.points} points in ${shoreline.bytes} bytes`);
  }

  spans.sort((a, b) => a.offset - b.offset);
  for (let k = 1; k < spans.length; k++) {
    if (spans[k].offset < spans[k - 1].end) fail(`sections ${spans[k - 1].name} and ${spans[k].name} overlap`);
  }

  const lists: [string, unknown][] = [
    ["piers", manifest.piers], ["piles", manifest.piles], ["yachts", manifest.yachts],
    ["club.outline", isRecord(manifest.club) ? manifest.club.outline : undefined],
    ["wharf.outline", isRecord(manifest.wharf) ? manifest.wharf.outline : undefined],
  ];
  for (const [name, list] of lists) if (!Array.isArray(list)) fail(`the manifest has no ${name} list`);
}

/** Heights are stored little-endian; read them that way whatever the machine's own byte order is. */
function readHeights(buffer: ArrayBuffer, section: GridSection) {
  const view = new DataView(buffer, section.offset, section.bytes);
  const heights = new Uint16Array(section.nx * section.nz);
  for (let k = 0; k < heights.length; k++) heights[k] = view.getUint16(k * 2, true);
  return heights;
}

/** Builds the scenery data from the two baked files. Throws if they do not belong together. */
export function parseEnvironment(manifest: Manifest, buffer: ArrayBuffer): EnvironmentData {
  validateEnvironment(manifest, buffer);
  const s = manifest.sections;
  const near = new HeightGrid(s.nearHeights, readHeights(buffer, s.nearHeights));
  const far = new HeightGrid(s.farHeights, readHeights(buffer, s.farHeights));
  return {
    manifest,
    near,
    far,
    cover: new Uint8Array(buffer, s.nearCover.offset, s.nearCover.bytes),
    shoreMask: new Uint8Array(buffer, s.shoreMask.offset, s.shoreMask.bytes),
    trees: new DataView(buffer, s.trees.offset, s.trees.bytes),
    buildings: new DataView(buffer, s.buildings.offset, s.buildings.bytes),
    shoreline: new DataView(buffer, s.shoreline.offset, s.shoreline.bytes),
    ground: (x, z) => (near.contains(x, z) ? near.at(x, z) : far.at(x, z)),
  };
}

/**
 * Fetches the two baked files that ship with the game. No remote data is used at runtime.
 * Rejects if either file is missing or they fail validation; the game then runs without scenery.
 */
export async function loadEnvironment(base = "environment/"): Promise<EnvironmentData> {
  const manifestPromise = fetch(base + "lane-cove.json").then((response) => {
    if (!response.ok) throw new Error("environment manifest: " + response.status);
    return response.json() as Promise<Manifest>;
  });
  const validateCandidate = async (candidate: ArrayBuffer): Promise<boolean> => {
    let manifest: unknown;
    try {
      manifest = await manifestPromise;
    } catch {
      // Let Promise.all surface the manifest error directly.
      return true;
    }
    // If the manifest itself is invalid (e.g. unsupported version), let parseEnvironment throw that exact error.
    if (!isRecord(manifest) || manifest.version !== ENVIRONMENT_VERSION || !isRecord(manifest.sections)) {
      return true;
    }
    try {
      validateEnvironment(manifest, candidate);
      return true;
    } catch (error) {
      // Only fall back to the raw binary when the binary payload itself failed validation
      // (truncated file or invalid shoreline binary bytes); manifest-internal defects (e.g.
      // missing sections or count/bytes mismatches) pass through to parseEnvironment directly.
      const msg = error instanceof Error ? error.message : String(error);
      const binaryMismatch = /but the data file has|shoreline chains hold|starts past the end/.test(msg);
      return !binaryMismatch;
    }
  };
  const [manifest, buffer] = await Promise.all([
    manifestPromise,
    fetchBinaryAsset(base + "lane-cove.bin", "environment data", validateCandidate),
  ]);
  return parseEnvironment(manifest, buffer);
}

/** Small deterministic hash in [0, 1) for per-vertex and per-instance variation. */
export function hash(a: number, b = 0) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
