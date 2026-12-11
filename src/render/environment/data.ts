// Loads the baked Lane Cove River assets (public/environment/, made by tools/environment/bake.mjs).
// Everything here is in sim metres: +x true east, +z true north of the course start.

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

export function parseEnvironment(manifest: Manifest, buffer: ArrayBuffer): EnvironmentData {
  const s = manifest.sections;
  const near = new HeightGrid(s.nearHeights, new Uint16Array(buffer, s.nearHeights.offset, s.nearHeights.nx * s.nearHeights.nz));
  const far = new HeightGrid(s.farHeights, new Uint16Array(buffer, s.farHeights.offset, s.farHeights.nx * s.farHeights.nz));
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

/** Fetches the two baked files that ship with the game. No remote data is used at runtime. */
export async function loadEnvironment(base = "environment/"): Promise<EnvironmentData> {
  const [manifest, buffer] = await Promise.all([
    fetch(base + "lane-cove.json").then((response) => {
      if (!response.ok) throw new Error("environment manifest: " + response.status);
      return response.json() as Promise<Manifest>;
    }),
    fetch(base + "lane-cove.bin").then((response) => {
      if (!response.ok) throw new Error("environment data: " + response.status);
      return response.arrayBuffer();
    }),
  ]);
  return parseEnvironment(manifest, buffer);
}

/** Small deterministic hash in [0, 1) for per-vertex and per-instance variation. */
export function hash(a: number, b = 0) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
