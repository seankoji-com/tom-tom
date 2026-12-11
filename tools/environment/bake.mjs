// Step 2 of the environment bake: turn the downloaded OSM and elevation data into the compact
// assets the game ships with.
//
//   node tools/environment/bake.mjs
//
// Reads  tools/environment/inputs/     the archived OpenStreetMap extracts
//        .artifacts/environment-raw/   elevation tiles (from fetch.mjs)
//        Every input must match its pinned SHA-256 checksum (inputs.mjs) or the bake stops.
// Writes public/environment/lane-cove.json   manifest, piers, moorings, club and wharf outlines
//        public/environment/lane-cove.bin    height grids, land cover, shore mask, trees, buildings, shoreline
//        .artifacts/environment-raw/bake-preview.png   a map for checking the result by eye
//
// Coordinates are sim metres: +x true east and +z true north of the course start (config ORIGIN).
import { mkdirSync, writeFileSync } from "node:fs";
import {
  FAR, FAR_CELL, FAR_ZOOM, MASK_CELL, NEAR, NEAR_CELL, NEAR_ZOOM, ORIGIN, OUT_DIR, RAW_DIR, SHORE_CELL, toLocal, WIND_FROM,
} from "./config.mjs";
import { loadDem } from "./dem.mjs";
import { osmMeta } from "./inputs.mjs";
import { area, boundingRectangle, centroid, isClosed, loadOsm, pointInRing, points, ringsOf, runs } from "./osm.mjs";
import { encodePng } from "./png.mjs";
import { blur, distanceTransform, flood, Grid, seeded, valueNoise } from "./raster.mjs";

const CLUB_WAY = 1531189174; // Lane Cove 12ft Sailing Skiff Club
const WHARF_WAY = 586147015; // Longueville Wharf
/** The Port Jackson relation repeats every bank of its component waters (Lane Cove River, Parramatta River, …). */
const PORT_JACKSON = 15522136;

/** Land cover classes stored per terrain vertex (low nibble) and used while scattering trees. */
const COVER = { water: 0, garden: 1, bush: 2, grass: 3, sand: 4, rock: 5, paved: 6, wetland: 7, building: 8, works: 9, pitch: 10 };
/** Shoreline treatments. */
const SHORE = { rock: 0, seawall: 1, beach: 2, mud: 3 };
/** Tree kinds; the renderer maps these to shapes and colours. */
const TREE = { gum: 0, broadleaf: 1, jacaranda: 2, deciduous: 3, casuarina: 4, norfolk: 5, cypress: 6, palm: 7, mangrove: 8, fig: 9 };

/** The detailed shoreline strip and full tree density stop at these distances from the course. */
const STRIP_RADIUS = 950;
const TREE_RADIUS = 2100;
const BUILDING_RADIUS = 1700;
const PIER_RADIUS = 1400;
/** Course centre and the clear-water circle around it (start to mark is 36 m). */
const COURSE = { x: 18, z: 2, clear: 150 };

/** The credit the elevation mosaic asks for, for the sources these Sydney tiles are made from. */
const ELEVATION_CREDIT =
  "Mapzen. Australia terrain data © Commonwealth of Australia (Geoscience Australia) 2017. Global ETOPO1 terrain data " +
  "U.S. National Oceanic and Atmospheric Administration. United States 3DEP (formerly NED) and global GMTED2010 and SRTM " +
  "terrain data courtesy of the U.S. Geological Survey.";

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const round1 = (v) => Math.round(v * 10) / 10;
const log = (...parts) => console.log(...parts);

// ---------------------------------------------------------------------------------------------
// 1. Land and water. The tidal rivers are OSM water multipolygons; their bank ways are drawn as
//    barriers and the water is whatever a flood fill from the course start can reach.
// ---------------------------------------------------------------------------------------------
const shoreData = loadOsm("shore");
const waterData = loadOsm("water");
const coverData = loadOsm("cover");
const buildingData = loadOsm("buildings");
const roadData = loadOsm("roads");
// Provenance of each extract: the instance asked, the snapshot asked for ("live" = current data)
// and the OSM data timestamp the instance reported.
const osmExtracts = Object.fromEntries(
  Object.entries({ shore: shoreData, water: waterData, cover: coverData, buildings: buildingData, roads: roadData }).map(([name, extract]) => {
    const meta = osmMeta(name);
    return [name, { endpoint: meta.endpoint ?? "unrecorded", requested: meta.snapshot ?? "unrecorded", osmBase: extract.osm3s?.timestamp_osm_base }];
  }),
);

const barrier = new Grid(NEAR, MASK_CELL);
const bankUses = new Map();
const waterRelations = waterData.elements.filter(
  (e) => e.type === "relation" && /^(water|bay|coastline)$/.test(e.tags?.natural ?? "") && !/^(pond|pool|reservoir|basin|lake)$/.test(e.tags?.water ?? ""),
);
for (const relation of waterRelations) {
  if (relation.id === PORT_JACKSON) continue;
  for (const member of relation.members ?? []) {
    if (member.type === "way") bankUses.set(member.ref, (bankUses.get(member.ref) ?? 0) + 1);
  }
}
let bankWays = 0;
const drawn = new Set();
for (const relation of waterRelations) {
  for (const member of relation.members ?? []) {
    // A way shared by two of the component waters is a line across open water (where the river
    // meets the harbour), not a bank.
    if (member.type !== "way" || (bankUses.get(member.ref) ?? 0) > 1 || drawn.has(member.ref)) continue;
    drawn.add(member.ref);
    bankWays++;
    for (const run of runs(member.geometry)) barrier.polyline(run, 1);
  }
}
for (const way of shoreData.elements) {
  if (way.type === "way" && way.tags?.natural === "coastline") {
    bankWays++;
    for (const run of runs(way.geometry)) barrier.polyline(run, 1);
  }
}
const waterMask = flood(barrier, [[barrier.col(0), barrier.row(0)]], (index) => !barrier.data[index]);
const MW = barrier.width;
const MH = barrier.height;
const waterShare = waterMask.reduce((sum, v) => sum + v, 0) / waterMask.length;
log(`water: ${waterRelations.length} relations, ${bankWays} bank ways, ${(waterShare * 100).toFixed(1)}% of the near field`);
if (!waterMask[barrier.row(0) * MW + barrier.col(0)]) throw new Error("the course start is not on water");
if (waterShare < 0.05 || waterShare > 0.6) throw new Error("implausible water share; the bank outline probably leaks");

// Signed distance to the shoreline in metres: positive inland, negative on the water.
const landMask = waterMask.map((v) => 1 - v);
const toWater = distanceTransform(waterMask, MW, MH);
const toLand = distanceTransform(landMask, MW, MH);
const sdf = new Grid(NEAR, MASK_CELL, Float32Array);
for (let k = 0; k < sdf.data.length; k++) {
  sdf.data[k] = waterMask[k] ? -(Math.sqrt(toLand[k]) - 0.5) * MASK_CELL : (Math.sqrt(toWater[k]) - 0.5) * MASK_CELL;
}
blur(sdf.data, MW, MH, 2);
const shoreDistance = (x, z) => sdf.sample(x, z);

// ---------------------------------------------------------------------------------------------
// 2. Land cover raster, painted from the least to the most specific feature.
// ---------------------------------------------------------------------------------------------
const cover = new Grid(NEAR, MASK_CELL);
cover.data.fill(COVER.garden);
const paint = (elements, test, value) => {
  let count = 0;
  for (const element of elements) {
    if (!test(element.tags ?? {})) continue;
    const rings = ringsOf(element);
    if (rings.length) {
      cover.fill(rings, value);
      count++;
    }
  }
  return count;
};
const covers = coverData.elements;
const shores = shoreData.elements;
paint(covers, (t) => /^(industrial|commercial|retail)$/.test(t.landuse ?? ""), COVER.works);
paint(covers, (t) => /^(grass|recreation_ground|cemetery)$/.test(t.landuse ?? "") || /^(park|garden|playground|golf_course)$/.test(t.leisure ?? ""), COVER.grass);
const woods = paint(covers, (t) => /^(wood|scrub)$/.test(t.natural ?? "") || t.landuse === "forest" || t.leisure === "nature_reserve", COVER.bush);
paint(covers, (t) => t.leisure === "pitch", COVER.pitch);
paint(covers, (t) => t.leisure === "swimming_pool", COVER.paved);
paint(shores, (t) => t.natural === "wetland", COVER.wetland);
paint(shores, (t) => /^(beach|sand|shingle)$/.test(t.natural ?? ""), COVER.sand);
paint(shores, (t) => t.natural === "bare_rock", COVER.rock);
const ROAD_WIDTH = {
  motorway: 16, trunk: 14, primary: 13, secondary: 11, tertiary: 9, residential: 7.5, unclassified: 7.5,
  living_street: 6, service: 4, motorway_link: 8, trunk_link: 8, primary_link: 8, secondary_link: 7, tertiary_link: 7,
};
for (const way of roadData.elements) {
  const width = ROAD_WIDTH[way.tags?.highway];
  if (!width || way.tags?.tunnel) continue;
  for (const run of runs(way.geometry)) cover.stroke(run, width, COVER.paved);
}
const footprints = [];
for (const way of buildingData.elements) {
  if (way.type !== "way") continue;
  const ring = points(way);
  if (ring.length < 4 || !isClosed(ring)) continue;
  ring.pop();
  cover.fill([ring], COVER.building);
  footprints.push({ id: way.id, tags: way.tags ?? {}, ring });
}
for (let k = 0; k < cover.data.length; k++) if (waterMask[k]) cover.data[k] = COVER.water;
log(`cover: ${woods} bush polygons, ${footprints.length} building footprints`);

// ---------------------------------------------------------------------------------------------
// 3. Terrain heights. The open elevation mosaic is coarse here (about 30 m) and smeared across the
//    shoreline, so hills come from it and the banks are shaped from the shoreline distance.
// ---------------------------------------------------------------------------------------------
function sampleGrid(extent, cell, sampler) {
  const nx = Math.round((extent.east - extent.west) / cell) + 1;
  const nz = Math.round((extent.north - extent.south) / cell) + 1;
  const data = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) data[j * nx + i] = sampler(extent.west + i * cell, extent.south + j * cell);
  }
  // Remove single-sample spikes (voids in the source tiles).
  const clean = new Float32Array(data);
  const window = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      window.length = 0;
      for (let dj = -2; dj <= 2; dj += 2) {
        for (let di = -2; di <= 2; di += 2) {
          window.push(data[Math.min(nz - 1, Math.max(0, j + dj)) * nx + Math.min(nx - 1, Math.max(0, i + di))]);
        }
      }
      window.sort((a, b) => a - b);
      const median = window[4];
      const value = data[j * nx + i];
      clean[j * nx + i] = Math.max(-3, Math.abs(value - median) > 12 ? median : value);
    }
  }
  return { nx, nz, data: clean };
}

const nearDem = sampleGrid(NEAR, NEAR_CELL, loadDem(NEAR, NEAR_ZOOM));
const { nx: NX, nz: NZ } = nearDem;
blur(nearDem.data, NX, NZ, 2);
// Highest ground within about 60 m: where this is low the shore is flat (parks, beaches), not a bank.
const nearbyHigh = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++) {
  for (let i = 0; i < NX; i++) {
    let high = -Infinity;
    for (let dj = -7; dj <= 7; dj++) {
      for (let di = -7; di <= 7; di++) {
        if (di * di + dj * dj > 49) continue;
        const v = nearDem.data[Math.min(NZ - 1, Math.max(0, j + dj)) * NX + Math.min(NX - 1, Math.max(0, i + di))];
        if (v > high) high = v;
      }
    }
    nearbyHigh[j * NX + i] = high;
  }
}
blur(nearbyHigh, NX, NZ, 3);

const heights = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++) {
  for (let i = 0; i < NX; i++) {
    const x = NEAR.west + i * NEAR_CELL;
    const z = NEAR.south + j * NEAR_CELL;
    const d = shoreDistance(x, z);
    // Inside the strip radius the ground dips under the modelled shoreline strip; outside it the
    // terrain meets the water itself.
    const plain = smoothstep(STRIP_RADIUS - 60, STRIP_RADIUS + 60, Math.hypot(x, z));
    let h;
    if (d <= 0) {
      h = Math.max(-6, mix(-0.8, 0, plain) + 0.25 * d);
    } else {
      const bank = Math.min(1 + 0.25 * d, Math.max(1, nearbyHigh[j * NX + i]));
      const land = Math.max(nearDem.data[j * NX + i], bank, 0.9);
      const blendFrom = mix(9, 6, plain);
      const ramp = (at) => mix(at <= 5 ? -0.8 : -0.8 + (at - 5) * 0.55, 0.25 * at, plain);
      h = d < blendFrom ? Math.min(ramp(d), land) : mix(Math.min(ramp(blendFrom), land), land, smoothstep(blendFrom, blendFrom + 9, d));
    }
    heights[j * NX + i] = h;
  }
}
function groundAt(x, z) {
  const fx = Math.min(NX - 1.001, Math.max(0, (x - NEAR.west) / NEAR_CELL));
  const fz = Math.min(NZ - 1.001, Math.max(0, (z - NEAR.south) / NEAR_CELL));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const o = j * NX + i;
  return heights[o] * (1 - tx) * (1 - tz) + heights[o + 1] * tx * (1 - tz) + heights[o + NX] * (1 - tx) * tz + heights[o + NX + 1] * tx * tz;
}

// Cover per terrain vertex: the commonest class in the 8 m around it, plus how built-up it is.
const vertexCover = new Uint8Array(NX * NZ);
const tally = new Uint16Array(16);
for (let j = 0; j < NZ; j++) {
  for (let i = 0; i < NX; i++) {
    tally.fill(0);
    const ci = cover.col(NEAR.west + i * NEAR_CELL);
    const cj = cover.row(NEAR.south + j * NEAR_CELL);
    let built = 0;
    let total = 0;
    for (let dj = -2; dj <= 1; dj++) {
      for (let di = -2; di <= 1; di++) {
        if (!cover.inside(ci + di, cj + dj)) continue;
        const c = cover.data[(cj + dj) * MW + ci + di];
        total++;
        if (c === COVER.building || c === COVER.paved) {
          built++;
          tally[COVER.garden]++;
        } else {
          tally[c]++;
        }
      }
    }
    let best = COVER.garden;
    for (let c = 0; c < 16; c++) if (tally[c] > tally[best]) best = c;
    if (heights[j * NX + i] > 0.05 && best === COVER.water) best = COVER.rock;
    vertexCover[j * NX + i] = best | (Math.min(15, Math.round((15 * built) / Math.max(1, total))) << 4);
  }
}

const farDem = sampleGrid(FAR, FAR_CELL, loadDem(FAR, FAR_ZOOM));
blur(farDem.data, farDem.nx, farDem.nz, 1);
const farHeights = farDem.data.map((h) => (h > 1.2 ? Math.max(h, 1.5) : -3));
log(`terrain: near ${NX}×${NZ} at ${NEAR_CELL} m, far ${farDem.nx}×${farDem.nz} at ${FAR_CELL} m, highest ${heights.reduce((a, b) => Math.max(a, b)).toFixed(0)} m`);

// ---------------------------------------------------------------------------------------------
// 4. Buildings: each footprint becomes its smallest enclosing rectangle with a height and a style.
// ---------------------------------------------------------------------------------------------
const WALLS = { cream: 0, brick: 1, white: 2, sandstone: 3, grey: 4, weatherboard: 5 };
const ROOFS = { terracotta: 0, darkTile: 1, slate: 2, flat: 3, metal: 4 };
const buildings = [];
let club = null;
/** Adds one building from its rectangle; `size` is the footprint area in square metres. */
function addBuilding({ box, size, seed, levelsTag = NaN, synthetic = false }) {
  const d = shoreDistance(box.x, box.z);
  const random = seeded(seed);
  const fill = size / (box.w * box.d);
  let levels = Number.isFinite(levelsTag) && levelsTag > 0 ? levelsTag : size > 260 ? 2 + (random() < 0.35 ? 1 : 0) : size > 110 ? (random() < 0.62 ? 2 : 1) : 1;
  levels = Math.min(levels, 8);
  const c = Math.cos(box.angle);
  const s = Math.sin(box.angle);
  const corners = [-1, 1].flatMap((su) => [-1, 1].map((sv) =>
    groundAt(box.x + (su * box.w * c - sv * box.d * s) / 2, box.z + (su * box.w * s + sv * box.d * c) / 2)));
  const base = Math.min(...corners, groundAt(box.x, box.z));
  const rise = Math.min(6, Math.max(...corners) - base);
  const boatshed = size < 70 && d < 14;
  const large = size > 520;
  let wall;
  let roof;
  const pick = random();
  if (boatshed) {
    wall = WALLS.weatherboard;
    roof = random() < 0.6 ? ROOFS.metal : ROOFS.terracotta;
    levels = 1;
  } else if (large) {
    wall = pick < 0.4 ? WALLS.brick : pick < 0.7 ? WALLS.cream : WALLS.grey;
    roof = random() < 0.55 ? ROOFS.flat : ROOFS.metal;
  } else {
    wall = pick < 0.36 ? WALLS.cream : pick < 0.62 ? WALLS.brick : pick < 0.8 ? WALLS.white : pick < 0.92 ? WALLS.sandstone : WALLS.grey;
    const r = random();
    roof = wall === WALLS.white && r < 0.45 ? ROOFS.flat : r < 0.6 ? ROOFS.terracotta : r < 0.78 ? ROOFS.darkTile : r < 0.92 ? ROOFS.slate : ROOFS.metal;
  }
  buildings.push({
    x: box.x, z: box.z, base,
    // L-shaped and courtyard footprints fill less of their rectangle; shrink it so the bulk is about right.
    w: box.w * Math.sqrt(Math.max(0.62, fill)), d: box.d * Math.sqrt(Math.max(0.62, fill)),
    angle: box.angle, height: levels * 3 + rise + (boatshed ? -0.4 : 0.3), wall, roof, tone: Math.floor(random() * 256), synthetic,
  });
}
for (const { id, tags, ring } of footprints) {
  const size = Math.abs(area(ring));
  const box = boundingRectangle(ring);
  if (!box) continue;
  if (id === CLUB_WAY) {
    club = { x: round1(box.x), z: round1(box.z), w: round1(box.w), d: round1(box.d), angle: +box.angle.toFixed(4), outline: ring.flatMap((p) => [round1(p.x), round1(p.z)]) };
    continue;
  }
  const range = Math.hypot(box.x, box.z);
  const d = shoreDistance(box.x, box.z);
  if (size < 22 || range > BUILDING_RADIUS || d < -1) continue;
  // Keep the foreshore and the slopes that face the river; skip the hidden back streets further out.
  if (d > 420 && range > 700) continue;
  addBuilding({ box, size, seed: id, levelsTag: Number(tags["building:levels"]) });
}
if (!club) throw new Error("the clubhouse footprint is missing from the building extract");
const mappedBuildings = buildings.length;

// OpenStreetMap has few house footprints on the Hunters Hill and Woolwich side. Where a mapped
// residential street has no mapped building nearby, houses are placed along it at a typical lot
// spacing. These are flagged as synthetic: the street and the land use are real, the house is not.
const builtDistance = (() => {
  const mask = new Uint8Array(cover.data.length);
  for (let k = 0; k < mask.length; k++) mask[k] = cover.data[k] === COVER.building ? 1 : 0;
  const squared = distanceTransform(mask, MW, MH);
  const grid = new Grid(NEAR, MASK_CELL, Float32Array);
  for (let k = 0; k < squared.length; k++) grid.data[k] = Math.min(1e4, Math.sqrt(squared[k]) * MASK_CELL);
  return grid;
})();
const placed = [];
function placeHouse(x, z, angle, random) {
  const range = Math.hypot(x, z);
  if (range > BUILDING_RADIUS || shoreDistance(x, z) < 9 || builtDistance.at(x, z, 0) < 30) return false;
  if (shoreDistance(x, z) > 420 && range > 700) return false;
  const w = 11 + random() * 7;
  const d = 8.5 + random() * 4.5;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const corner = (su, sv) => ({ x: x + (su * w * c - sv * d * s) / 2, z: z + (su * w * s + sv * d * c) / 2 });
  const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  for (const p of [...ring, { x, z }]) if (cover.at(p.x, p.z, COVER.water) !== COVER.garden) return false;
  if (placed.some((other) => Math.hypot(other.x - x, other.z - z) < 17)) return false;
  placed.push({ x, z });
  cover.fill([ring], COVER.building);
  addBuilding({ box: { x, z, w, d, angle }, size: w * d * (0.8 + random() * 0.2), seed: Math.round(x * 31 + z * 17) + 9000, synthetic: true });
  return true;
}
{
  const random = seeded(85);
  for (const way of roadData.elements) {
    if (!/^(residential|unclassified|tertiary|secondary|living_street)$/.test(way.tags?.highway ?? "") || way.tags?.tunnel || way.tags?.bridge) continue;
    for (const run of runs(way.geometry)) {
      let carry = 6 + random() * 10;
      for (let k = 1; k < run.length; k++) {
        const a = run[k - 1];
        const b = run[k];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 1e-6) continue;
        const ux = (b.x - a.x) / length;
        const uz = (b.z - a.z) / length;
        let at = carry;
        for (; at < length; at += 18 + random() * 6) {
          for (const side of [-1, 1]) {
            const setback = 12 + random() * 5;
            placeHouse(a.x + ux * at - uz * side * setback, a.z + uz * at + ux * side * setback, Math.atan2(uz, ux), random);
          }
        }
        carry = at - length;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 5. Shoreline chains: the zero contour of the shoreline distance near the course, with the land
//    direction and a treatment (rock shelf, seawall, beach, mud) at each point.
// ---------------------------------------------------------------------------------------------
function contourChains() {
  const edgePoint = new Map();
  const links = new Map();
  const value = (i, j) => sdf.data[j * MW + i];
  const position = (i, j) => ({ x: NEAR.west + (i + 0.5) * MASK_CELL, z: NEAR.south + (j + 0.5) * MASK_CELL });
  const horizontal = (i, j) => (j * MW + i) * 2;
  const vertical = (i, j) => (j * MW + i) * 2 + 1;
  const cross = (key, a, b, va, vb) => {
    if (!edgePoint.has(key)) {
      const t = va / (va - vb);
      edgePoint.set(key, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    return key;
  };
  const link = (p, q) => {
    if (!links.has(p)) links.set(p, []);
    if (!links.has(q)) links.set(q, []);
    links.get(p).push(q);
    links.get(q).push(p);
  };
  const reach = STRIP_RADIUS + 20;
  for (let j = Math.max(0, sdf.row(-reach)); j < Math.min(MH - 1, sdf.row(reach)); j++) {
    for (let i = Math.max(0, sdf.col(-reach)); i < Math.min(MW - 1, sdf.col(reach)); i++) {
      const a = position(i, j);
      if (a.x * a.x + a.z * a.z > reach * reach) continue;
      const v00 = value(i, j);
      const v10 = value(i + 1, j);
      const v11 = value(i + 1, j + 1);
      const v01 = value(i, j + 1);
      const code = (v00 > 0 ? 1 : 0) | (v10 > 0 ? 2 : 0) | (v11 > 0 ? 4 : 0) | (v01 > 0 ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const b = position(i + 1, j);
      const c = position(i + 1, j + 1);
      const e = position(i, j + 1);
      const bottom = () => cross(horizontal(i, j), a, b, v00, v10);
      const right = () => cross(vertical(i + 1, j), b, c, v10, v11);
      const top = () => cross(horizontal(i, j + 1), e, c, v01, v11);
      const left = () => cross(vertical(i, j), a, e, v00, v01);
      const centre = v00 + v10 + v11 + v01 > 0;
      switch (code) {
        case 1: case 14: link(left(), bottom()); break;
        case 2: case 13: link(bottom(), right()); break;
        case 4: case 11: link(right(), top()); break;
        case 8: case 7: link(top(), left()); break;
        case 3: case 12: link(left(), right()); break;
        case 6: case 9: link(bottom(), top()); break;
        case 5:
          if (centre) (link(left(), top()), link(bottom(), right()));
          else (link(left(), bottom()), link(right(), top()));
          break;
        case 10:
          if (centre) (link(left(), bottom()), link(right(), top()));
          else (link(left(), top()), link(bottom(), right()));
          break;
      }
    }
  }
  const used = new Set();
  const chains = [];
  const walk = (start) => {
    const chain = [start];
    used.add(start);
    let current = start;
    for (;;) {
      const next = links.get(current).find((key) => !used.has(key));
      if (next === undefined) break;
      used.add(next);
      chain.push(next);
      current = next;
    }
    return chain;
  };
  for (const [key, neighbours] of links) if (neighbours.length === 1 && !used.has(key)) chains.push({ keys: walk(key), loop: false });
  for (const key of links.keys()) if (!used.has(key)) chains.push({ keys: walk(key), loop: true });
  return chains.map(({ keys, loop }) => ({ loop, points: keys.map((key) => edgePoint.get(key)) }));
}

function resample(pts, loop, spacing) {
  const source = loop ? [...pts, pts[0]] : pts;
  let length = 0;
  for (let k = 1; k < source.length; k++) length += Math.hypot(source[k].x - source[k - 1].x, source[k].z - source[k - 1].z);
  const count = Math.max(2, Math.round(length / spacing));
  const step = length / count;
  const out = [{ ...source[0] }];
  let walked = 0;
  let target = step;
  for (let k = 1; k < source.length; k++) {
    const a = source[k - 1];
    const b = source[k];
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    while (target <= walked + segment + 1e-9 && out.length < count + (loop ? 0 : 1)) {
      const t = segment ? (target - walked) / segment : 0;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      target += step;
    }
    walked += segment;
  }
  if (!loop && out.length < count + 1) out.push({ ...source[source.length - 1] });
  return { points: out, length };
}

const retainingWalls = new Grid(NEAR, MASK_CELL);
for (const way of shores) {
  if (way.type === "way" && /^(retaining_wall|wall)$/.test(way.tags?.barrier ?? "")) {
    for (const run of runs(way.geometry)) retainingWalls.stroke(run, 10, 1);
  }
}

const shoreChains = [];
for (const chain of contourChains()) {
  const { points: pts, length } = resample(chain.points, chain.loop, 3);
  if (length < 14) continue;
  for (let pass = 0; pass < 2; pass++) {
    const copy = pts.map((p) => ({ ...p }));
    for (let k = 0; k < pts.length; k++) {
      if (!chain.loop && (k === 0 || k === pts.length - 1)) continue;
      const a = copy[(k - 1 + pts.length) % pts.length];
      const b = copy[(k + 1) % pts.length];
      pts[k].x = 0.25 * a.x + 0.5 * copy[k].x + 0.25 * b.x;
      pts[k].z = 0.25 * a.z + 0.5 * copy[k].z + 0.25 * b.z;
    }
  }
  const kinds = pts.map((p) => {
    const gx = shoreDistance(p.x + 2, p.z) - shoreDistance(p.x - 2, p.z);
    const gz = shoreDistance(p.x, p.z + 2) - shoreDistance(p.x, p.z - 2);
    const g = Math.hypot(gx, gz) || 1;
    p.nx = gx / g;
    p.nz = gz / g;
    let sand = 0;
    let wet = 0;
    let built = 0;
    let bush = 0;
    for (let reach = 3; reach <= 48; reach += 5) {
      const c = cover.at(p.x + p.nx * reach, p.z + p.nz * reach, COVER.garden);
      if (reach <= 13 && c === COVER.sand) sand++;
      if (reach <= 18 && c === COVER.wetland) wet++;
      if (c === COVER.building || c === COVER.paved) built++;
      if (c === COVER.bush || c === COVER.grass) bush++;
    }
    if (sand) return SHORE.beach;
    if (wet) return SHORE.mud;
    if (retainingWalls.at(p.x, p.z)) return SHORE.seawall;
    // House frontages are mostly walled; bush and parkland keep their natural rock.
    if (built >= 2 && bush <= 4) return valueNoise(p.x, p.z, 46, 3) < 0.74 ? SHORE.seawall : SHORE.rock;
    return SHORE.rock;
  });
  // Majority filter so a treatment runs for at least a few points.
  const settled = kinds.map((kind, k) => {
    const votes = [0, 0, 0, 0];
    for (let o = -3; o <= 3; o++) {
      const index = chain.loop ? (k + o + kinds.length) % kinds.length : Math.min(kinds.length - 1, Math.max(0, k + o));
      votes[kinds[index]]++;
    }
    return votes.indexOf(Math.max(...votes)) === kind ? kind : votes.indexOf(Math.max(...votes));
  });
  shoreChains.push({ loop: chain.loop, points: pts.map((p, k) => ({ ...p, kind: settled[k] })) });
}
const shorePoints = shoreChains.reduce((sum, chain) => sum + chain.points.length, 0);
log(`shoreline: ${shoreChains.length} chains, ${shorePoints} points (${(shorePoints * 3 / 1000).toFixed(1)} km)`);

// Waterfront lots: one more row of synthetic houses behind unmapped garden foreshore, facing the water.
{
  const random = seeded(86);
  for (const chain of shoreChains) {
    for (let k = 4; k < chain.points.length; k += 7) {
      const p = chain.points[k];
      const inland = 24 + random() * 16;
      placeHouse(p.x + p.nx * inland, p.z + p.nz * inland, Math.atan2(p.nx, -p.nz), random);
    }
  }
}
log(`buildings: ${mappedBuildings} from OSM footprints (of ${footprints.length}), ${buildings.length - mappedBuildings} synthetic along mapped streets`);

// ---------------------------------------------------------------------------------------------
// 6. Trees: mapped trees plus a seeded scatter whose density and mix follow the land cover.
// ---------------------------------------------------------------------------------------------
const trees = [];
{
  const random = seeded(7000);
  const spacing = 5;
  const blocked = (x, z) => {
    for (const [dx, dz] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
      const c = cover.at(x + dx, z + dz, COVER.paved);
      if (c === COVER.building || c === COVER.paved || c === COVER.water || c === COVER.pitch) return true;
    }
    return false;
  };
  const DENSITY = { [COVER.garden]: 0.25, [COVER.bush]: 0.86, [COVER.grass]: 0.17, [COVER.wetland]: 0.75, [COVER.rock]: 0.12, [COVER.works]: 0.05, [COVER.sand]: 0 };
  const plant = (x, z, c, thin) => {
    const d = shoreDistance(x, z);
    if (d < 2.5) return;
    const r = random();
    const patch = valueNoise(x, z, 60, 1);
    const fine = valueNoise(x, z, 17, 2);
    let kind;
    let height;
    if (c === COVER.wetland) {
      kind = TREE.mangrove;
      height = 3 + random() * 2.5;
    } else if (c === COVER.bush || c === COVER.rock) {
      // She-oaks crowd the foreshore; tall gums and angophoras fill the slopes behind.
      if (d < 26 && r < 0.55) (kind = TREE.casuarina), (height = 6.5 + random() * 5.5);
      else if (r < 0.8) (kind = TREE.gum), (height = (d < 30 ? 9 : 12) + random() * 8);
      else (kind = TREE.broadleaf), (height = 8 + random() * 6);
    } else if (c === COVER.grass) {
      if (r < 0.3) (kind = TREE.fig), (height = 12 + random() * 6);
      else if (r < 0.65) (kind = TREE.gum), (height = 13 + random() * 9);
      else (kind = TREE.broadleaf), (height = 8 + random() * 5);
    } else if (d < 34 && r < 0.6) {
      // Garden foreshore: she-oaks and gums over the rock, as on the bush banks.
      if (r < 0.26) (kind = TREE.casuarina), (height = 6 + random() * 5);
      else (kind = TREE.gum), (height = 8.5 + random() * 6.5);
    } else {
      // Gardens and street trees: jacarandas come in drifts, as they do in December on these slopes.
      const jacaranda = patch > 0.55 ? 0.2 : 0.05;
      if (r < jacaranda) (kind = TREE.jacaranda), (height = 8 + random() * 5);
      else if (r < jacaranda + 0.27) (kind = TREE.gum), (height = 10 + random() * 8);
      else if (r < jacaranda + 0.55) (kind = TREE.broadleaf), (height = 7 + random() * 7);
      else if (r < jacaranda + 0.63) (kind = TREE.deciduous), (height = 8 + random() * 6);
      else if (r < jacaranda + 0.69 && fine > 0.45) (kind = TREE.palm), (height = 7 + random() * 7);
      else if (r < jacaranda + 0.74) (kind = TREE.cypress), (height = 6 + random() * 6);
      else if (r < jacaranda + 0.775 && fine > 0.4) (kind = TREE.norfolk), (height = 18 + random() * 14);
      else if (r < jacaranda + 0.8) (kind = TREE.fig), (height = 11 + random() * 6);
      else (kind = TREE.broadleaf), (height = 6 + random() * 6);
    }
    // Far trees stand in for a clump: wider crowns, slightly taller.
    trees.push({ x, z, kind, height: height * thin ** 0.22, spread: thin ** 0.85, tone: Math.floor(random() * 256), range: Math.hypot(x, z) });
  };
  for (const node of coverData.elements) {
    if (node.type !== "node" || node.tags?.natural !== "tree") continue;
    const local = toLocal(node.lat, node.lon);
    if (Math.hypot(local.x, local.z) < 900 && cover.at(local.x, local.z, COVER.water) !== COVER.water) {
      plant(local.x, local.z, COVER.garden, 1);
    }
  }
  const mapped = trees.length;
  for (let z = NEAR.south + 30; z < NEAR.north - 30; z += spacing) {
    for (let x = NEAR.west + 30; x < NEAR.east - 30; x += spacing) {
      const px = x + (random() - 0.5) * spacing * 0.9;
      const pz = z + (random() - 0.5) * spacing * 0.9;
      const range = Math.hypot(px, pz);
      const roll = random();
      if (range > TREE_RADIUS) continue;
      const c = cover.at(px, pz, COVER.water);
      let density = DENSITY[c];
      if (!density) continue;
      // The steep banks below the houses are thick with trees right down to the rock.
      if (c === COVER.garden) density = mix(0.5, density, smoothstep(22, 60, shoreDistance(px, pz)));
      const thin = 1 + 3.4 * smoothstep(480, TREE_RADIUS, range) ** 1.15;
      if (roll > density / (thin * thin) || blocked(px, pz)) continue;
      plant(px, pz, c, thin);
    }
  }
  // Nearest first, so the renderer can pick levels of detail by slicing the list.
  trees.sort((a, b) => a.range - b.range);
  log(`trees: ${trees.length} (${mapped} mapped)`);
}

// ---------------------------------------------------------------------------------------------
// 7. Piers, piles, moorings, the wharf.
// ---------------------------------------------------------------------------------------------
const piers = [];
let wharf = null;
for (const element of shores) {
  if (element.tags?.man_made !== "pier") continue;
  const rings = element.type === "relation" ? ringsOf(element) : [points(element)];
  for (const ring of rings) {
    if (ring.length < 2) continue;
    const c = centroid(ring);
    if (Math.hypot(c.x, c.z) > PIER_RADIUS) continue;
    const closed = isClosed(ring) || element.type === "relation";
    const outline = (closed && isClosed(ring) ? ring.slice(0, -1) : ring).flatMap((p) => [round1(p.x), round1(p.z)]);
    const pier = { area: closed && ring.length > 3, floating: element.tags.floating === "yes" || element.tags["seamark:type"] === "pontoon", points: outline };
    if (element.id === WHARF_WAY) wharf = { outline };
    else piers.push(pier);
  }
}
if (!wharf) throw new Error("Longueville Wharf is missing from the shore extract");
const piles = shores
  .filter((e) => e.type === "node" && e.tags?.["seamark:type"] === "pile")
  .map((e) => toLocal(e.lat, e.lon))
  .filter((p) => Math.hypot(p.x, p.z) < PIER_RADIUS)
  .flatMap((p) => [round1(p.x), round1(p.z)]);

const yachts = [];
{
  const random = seeded(2026);
  const fields = shores.filter((e) => e.type === "way" && e.tags?.["seamark:type"] === "anchorage").map((e) => points(e)).filter((ring) => ring.length > 3);
  const clear = (x, z, gap) =>
    // Moorings hug the banks and leave the channel clear; nothing swings near the course.
    shoreDistance(x, z) < -20 && shoreDistance(x, z) > -125 && Math.hypot(x - COURSE.x, z - COURSE.z) > COURSE.clear && Math.hypot(x, z) < 1500 &&
    yachts.every((y) => Math.hypot(y.x - x, y.z - z) > gap);
  const add = (x, z, mapped) => {
    const length = 7 + random() * 5.5;
    yachts.push({ x: round1(x), z: round1(z), length: round1(length), motor: random() < 0.24, hull: Math.floor(random() * 5), phase: round1(random() * 6.28), mapped });
  };
  for (const e of shores) {
    if (e.type !== "node" || e.tags?.["seamark:type"] !== "mooring") continue;
    const { x, z } = toLocal(e.lat, e.lon);
    if (clear(x, z, 16)) add(x, z, true);
  }
  // Mooring fields are mapped as areas; fill each with boats a swinging circle apart.
  for (const ring of fields) {
    const xs = ring.map((p) => p.x);
    const zs = ring.map((p) => p.z);
    const tries = Math.min(600, Math.round(Math.abs(area(ring)) / 160));
    for (let t = 0; t < tries; t++) {
      const x = mix(Math.min(...xs), Math.max(...xs), random());
      const z = mix(Math.min(...zs), Math.max(...zs), random());
      if (pointInRing(x, z, ring) && clear(x, z, 27)) add(x, z, false);
    }
  }
  log(`moorings: ${yachts.length} boats in ${fields.length} mapped mooring fields, ${piers.length} piers, ${piles.length / 2} piles`);
}

// ---------------------------------------------------------------------------------------------
// 8. Shore mask for the water shader: distance from the bank and shelter from the 030° breeze.
// ---------------------------------------------------------------------------------------------
const MASK_EXTENT = { west: -512, east: 512, south: -512, north: 512 };
const shoreMask = new Grid(MASK_EXTENT, SHORE_CELL);
const shelter = new Float32Array(shoreMask.data.length);
const SW = shoreMask.width;
{
  const upwind = { x: Math.sin((WIND_FROM * Math.PI) / 180), z: Math.cos((WIND_FROM * Math.PI) / 180) };
  for (let j = 0; j < shoreMask.height; j++) {
    for (let i = 0; i < SW; i++) {
      const x = MASK_EXTENT.west + (i + 0.5) * SHORE_CELL;
      const z = MASK_EXTENT.south + (j + 0.5) * SHORE_CELL;
      let fetch = 200;
      for (let s = 0; s <= 120; s += 3) {
        if (shoreDistance(x + upwind.x * s, z + upwind.z * s) > 0) {
          fetch = s;
          break;
        }
      }
      shelter[j * SW + i] = 1 - smoothstep(18, 62, fetch);
    }
  }
  blur(shelter, SW, shoreMask.height, 2);
}
const shoreBytes = new Uint8Array(SW * shoreMask.height * 2);
for (let j = 0; j < shoreMask.height; j++) {
  for (let i = 0; i < SW; i++) {
    const x = MASK_EXTENT.west + (i + 0.5) * SHORE_CELL;
    const z = MASK_EXTENT.south + (j + 0.5) * SHORE_CELL;
    const k = j * SW + i;
    shoreBytes[k * 2] = Math.round(255 * Math.min(1, Math.max(0, -shoreDistance(x, z) / 48)));
    shoreBytes[k * 2 + 1] = Math.round(255 * shelter[k]);
  }
}

// ---------------------------------------------------------------------------------------------
// 9. Write the assets.
// ---------------------------------------------------------------------------------------------
const sections = {};
const chunks = [];
let offset = 0;
function section(name, typed, extra = {}) {
  const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
  sections[name] = { offset, bytes: bytes.length, ...extra };
  chunks.push(bytes);
  offset += bytes.length;
  const padding = (4 - (offset % 4)) % 4;
  if (padding) {
    chunks.push(Buffer.alloc(padding));
    offset += padding;
  }
}
const HEIGHT_OFFSET = 20;
const HEIGHT_STEP = 0.02;
const packHeights = (data) => Uint16Array.from(data, (h) => Math.round((Math.min(1200, Math.max(-HEIGHT_OFFSET, h)) + HEIGHT_OFFSET) / HEIGHT_STEP));
const i16 = (value, scale, what) => {
  const q = Math.round(value / scale);
  if (q < -32768 || q > 32767) throw new Error(`${what} out of range: ${value}`);
  return q;
};
const u8 = (value) => Math.min(255, Math.max(0, Math.round(value)));

section("nearHeights", packHeights(heights), { ...NEAR, cell: NEAR_CELL, nx: NX, nz: NZ, offsetMetres: HEIGHT_OFFSET, step: HEIGHT_STEP });
section("nearCover", vertexCover);
section("farHeights", packHeights(farHeights), { ...FAR, cell: FAR_CELL, nx: farDem.nx, nz: farDem.nz, offsetMetres: HEIGHT_OFFSET, step: HEIGHT_STEP });
section("shoreMask", shoreBytes, { ...MASK_EXTENT, cell: SHORE_CELL, width: SW, height: shoreMask.height, distanceRange: 48 });

// Trees: x, z (int16, 0.1 m), height (uint8, 0.2 m), spread (uint8, 1/32), kind, tone. 8 bytes each.
{
  const view = new DataView(new ArrayBuffer(trees.length * 8));
  trees.forEach((tree, k) => {
    view.setInt16(k * 8, i16(tree.x, 0.1, "tree x"), true);
    view.setInt16(k * 8 + 2, i16(tree.z, 0.1, "tree z"), true);
    view.setUint8(k * 8 + 4, u8(tree.height / 0.2));
    view.setUint8(k * 8 + 5, u8(tree.spread * 32));
    view.setUint8(k * 8 + 6, tree.kind);
    view.setUint8(k * 8 + 7, tree.tone);
  });
  section("trees", new Uint8Array(view.buffer), { count: trees.length, stride: 8 });
}
// Buildings: x, z (int16, 0.1 m), base (int16, 0.05 m), w, d (uint8, 0.25 m), angle (uint8, π/256),
// height (uint8, 0.1 m), wall, roof, tone, flags (1 = synthetic placement). 14 bytes each.
{
  buildings.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const view = new DataView(new ArrayBuffer(buildings.length * 14));
  buildings.forEach((b, k) => {
    const o = k * 14;
    view.setInt16(o, i16(b.x, 0.1, "building x"), true);
    view.setInt16(o + 2, i16(b.z, 0.1, "building z"), true);
    view.setInt16(o + 4, i16(b.base, 0.05, "building base"), true);
    view.setUint8(o + 6, u8(b.w / 0.25));
    view.setUint8(o + 7, u8(b.d / 0.25));
    view.setUint8(o + 8, u8((b.angle / Math.PI) * 256) & 255);
    view.setUint8(o + 9, u8(b.height / 0.1));
    view.setUint8(o + 10, b.wall);
    view.setUint8(o + 11, b.roof);
    view.setUint8(o + 12, b.tone);
    view.setUint8(o + 13, b.synthetic ? 1 : 0);
  });
  section("buildings", new Uint8Array(view.buffer), { count: buildings.length, stride: 14 });
}
// Shoreline: per chain a uint16 count and a loop flag, then points of x, z (int16, 0.1 m),
// land normal (int8 ×127) and treatment. 8 bytes per point, 4 per chain header.
{
  const view = new DataView(new ArrayBuffer(shoreChains.length * 4 + shorePoints * 8));
  let o = 0;
  for (const chain of shoreChains) {
    view.setUint16(o, chain.points.length, true);
    view.setUint8(o + 2, chain.loop ? 1 : 0);
    o += 4;
    for (const p of chain.points) {
      view.setInt16(o, i16(p.x, 0.1, "shore x"), true);
      view.setInt16(o + 2, i16(p.z, 0.1, "shore z"), true);
      view.setInt8(o + 4, Math.round(p.nx * 127));
      view.setInt8(o + 5, Math.round(p.nz * 127));
      view.setUint8(o + 6, p.kind);
      o += 8;
    }
  }
  section("shoreline", new Uint8Array(view.buffer), { chains: shoreChains.length, points: shorePoints });
}

const manifest = {
  version: 1,
  about: "Lane Cove River around the Lane Cove 12ft Sailing Skiff Club, baked by tools/environment/bake.mjs. See docs/CREDITS-environment.md.",
  origin: ORIGIN,
  axes: "x east, z north, metres from the origin (the sim's course start); heights in metres above the water",
  sources: {
    osm: {
      licence: "ODbL 1.0",
      licenceUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
      attribution: "© OpenStreetMap contributors",
      attributionUrl: "https://www.openstreetmap.org/copyright",
      extracts: osmExtracts,
    },
    elevation: {
      tiles: "AWS Terrain Tiles (terrarium)",
      tilesUrl: "https://registry.opendata.aws/terrain-tiles/",
      attribution: ELEVATION_CREDIT,
      attributionUrl: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
      nearZoom: NEAR_ZOOM,
      farZoom: FAR_ZOOM,
    },
    /** The page shipped with the game that lists every source and licence. */
    credits: "credits.html",
  },
  windFrom: WIND_FROM,
  stripRadius: STRIP_RADIUS,
  cover: COVER, shore: SHORE, tree: TREE, walls: WALLS, roofs: ROOFS,
  sections,
  club,
  wharf,
  piers,
  piles,
  yachts,
};
mkdirSync(OUT_DIR, { recursive: true });
const bin = Buffer.concat(chunks);
writeFileSync(new URL("lane-cove.bin", OUT_DIR), bin);
writeFileSync(new URL("lane-cove.json", OUT_DIR), JSON.stringify(manifest));
log(`wrote lane-cove.bin ${(bin.length / 1024).toFixed(0)} KB, lane-cove.json ${(JSON.stringify(manifest).length / 1024).toFixed(0)} KB`);

// ---------------------------------------------------------------------------------------------
// 10. Preview map (not shipped): 2 m per pixel around the course.
// ---------------------------------------------------------------------------------------------
{
  const half = Number(process.env.PREVIEW_HALF ?? 700);
  const scale = Number(process.env.PREVIEW_SCALE ?? 1);
  const size = Math.round((2 * half) / scale);
  const pixels = new Uint8Array(size * size * 3);
  const colours = {
    [COVER.water]: [70, 110, 160], [COVER.garden]: [120, 160, 96], [COVER.bush]: [52, 104, 60], [COVER.grass]: [150, 196, 110],
    [COVER.sand]: [226, 208, 150], [COVER.rock]: [190, 170, 130], [COVER.paved]: [150, 150, 150], [COVER.wetland]: [90, 120, 90],
    [COVER.building]: [200, 100, 70], [COVER.works]: [170, 150, 170], [COVER.pitch]: [170, 210, 120],
  };
  const put = (x, z, colour, radius = 0) => {
    const ci = Math.round((x + half) / scale);
    const cj = Math.round((half - z) / scale);
    for (let j = cj - radius; j <= cj + radius; j++) {
      for (let i = ci - radius; i <= ci + radius; i++) {
        if (i >= 0 && j >= 0 && i < size && j < size) pixels.set(colour, (j * size + i) * 3);
      }
    }
  };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = -half + (i + 0.5) * scale;
      const z = half - (j + 0.5) * scale;
      const base = colours[cover.at(x, z, COVER.water)] ?? [255, 0, 255];
      const h = groundAt(x, z);
      const shade = cover.at(x, z, COVER.water) === COVER.water ? 1 - 0.3 * shelterAt(x, z) : 0.75 + Math.min(0.35, h / 160);
      pixels.set(base.map((v) => Math.min(255, v * shade)), (j * size + i) * 3);
    }
  }
  function shelterAt(x, z) {
    const i = shoreMask.col(x);
    const j = shoreMask.row(z);
    return shoreMask.inside(i, j) ? shelter[j * SW + i] : 0;
  }
  const treeColours = { [TREE.jacaranda]: [150, 100, 220], [TREE.palm]: [220, 220, 60], [TREE.norfolk]: [10, 50, 30], [TREE.casuarina]: [40, 70, 60] };
  for (const tree of trees) put(tree.x, tree.z, treeColours[tree.kind] ?? [30, 90, 40]);
  for (const chain of shoreChains) {
    for (const p of chain.points) put(p.x, p.z, [[120, 80, 30], [255, 255, 255], [255, 220, 120], [60, 60, 40]][p.kind]);
  }
  for (const pier of piers) for (let k = 0; k < pier.points.length; k += 2) put(pier.points[k], pier.points[k + 1], [60, 40, 20], 1);
  for (let k = 0; k < wharf.outline.length; k += 2) put(wharf.outline[k], wharf.outline[k + 1], [255, 0, 255], 1);
  for (let k = 0; k < club.outline.length; k += 2) put(club.outline[k], club.outline[k + 1], [255, 0, 0], 1);
  for (const yacht of yachts) put(yacht.x, yacht.z, yacht.mapped ? [255, 255, 255] : [230, 230, 255], 1);
  // The course: start, start line marks and the turning mark, along 085°.
  const forward = { x: Math.sin((85 * Math.PI) / 180), z: Math.cos((85 * Math.PI) / 180) };
  const starboard = { x: forward.z, z: -forward.x };
  const course = (along, across) => ({ x: forward.x * along + starboard.x * across, z: forward.z * along + starboard.z * across });
  for (const [along, across, colour] of [[0, 0, [255, 0, 0]], [12, -7.5, [255, 230, 0]], [12, 7.5, [255, 230, 0]], [36, 6.5, [255, 110, 0]]]) {
    const p = course(along, across);
    put(p.x, p.z, colour, 2);
  }
  for (let a = 0; a < 360; a += 1) {
    put(COURSE.x + 100 * Math.cos((a * Math.PI) / 180), COURSE.z + 100 * Math.sin((a * Math.PI) / 180), [255, 60, 60]);
  }
  writeFileSync(new URL("bake-preview.png", RAW_DIR), encodePng(size, size, 3, pixels));
  let nearestShore = Infinity;
  for (let a = 0; a < 360; a += 2) {
    for (const [along, across] of [[0, 0], [12, -7.5], [12, 7.5], [36, 6.5], [41, 10.5]]) {
      const p = course(along, across);
      nearestShore = Math.min(nearestShore, -shoreDistance(p.x, p.z));
    }
  }
  log(`course: nearest bank is ${nearestShore.toFixed(0)} m from the start, line marks and turning mark`);
}
