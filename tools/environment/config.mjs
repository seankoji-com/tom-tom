// Shared settings for the Lane Cove River environment bake.
// Everything that pins the result lives here: the place, the data snapshot and the extents.

/** OpenStreetMap snapshot used by the Overpass query (attic data, so reruns give the same answer). */
export const OSM_DATE = process.env.OSM_DATE ?? "2026-12-11T00:00:00Z";
/** Any public Overpass instance with attic data works; set OVERPASS_URL to use a mirror. */
export const OVERPASS_URL = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
/** AWS Terrain Tiles (Mapzen terrarium encoding). */
export const DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";

/**
 * Sim origin (course start), WGS84. On the Lane Cove River off Longueville, about 150 m
 * south-south-east of the Lane Cove 12ft Sailing Skiff Club (OSM way 1531189174).
 * Sim +x is true east and +z is true north from here, in metres.
 */
export const ORIGIN = { lat: -33.83725, lon: 151.1699 };

/** Near field: OSM detail and the fine height grid, metres east/north of the origin. */
export const NEAR = { west: -2200, east: 2200, south: -1800, north: 1800 };
/** Far field: coarse hills only, so the horizon is land where it really is. */
export const FAR = { west: -6400, east: 6400, south: -6400, north: 6400 };

export const NEAR_ZOOM = 14;
export const FAR_ZOOM = 12;

/** Height grid spacing in metres. */
export const NEAR_CELL = 8;
export const FAR_CELL = 80;
/** Land/water raster spacing used while baking, and the spacing of the shipped shore mask. */
export const MASK_CELL = 2;
export const SHORE_CELL = 4;

/** Steady breeze of the sim (src/sim/boat.ts steadyWind), used for the wind-shadow mask. */
export const WIND_FROM = 30;

export const RAW_DIR = new URL("../../.artifacts/environment-raw/", import.meta.url);
export const OUT_DIR = new URL("../../public/environment/", import.meta.url);

const EARTH = 6378137;
const rad = Math.PI / 180;
export const metresPerDegLat = (EARTH * Math.PI) / 180;
export const metresPerDegLon = metresPerDegLat * Math.cos(ORIGIN.lat * rad);

/** Local tangent-plane projection; error is under 0.1 m across the near field. */
export const toLocal = (lat, lon) => ({
  x: (lon - ORIGIN.lon) * metresPerDegLon,
  z: (lat - ORIGIN.lat) * metresPerDegLat,
});
export const toGeo = (x, z) => ({
  lat: ORIGIN.lat + z / metresPerDegLat,
  lon: ORIGIN.lon + x / metresPerDegLon,
});

export function bboxOf(extent, pad = 0) {
  const sw = toGeo(extent.west - pad, extent.south - pad);
  const ne = toGeo(extent.east + pad, extent.north + pad);
  return { south: sw.lat, west: sw.lon, north: ne.lat, east: ne.lon };
}

/** Slippy-map tile helpers (Web Mercator). */
export const tileX = (lon, zoom) => ((lon + 180) / 360) * 2 ** zoom;
export const tileY = (lat, zoom) =>
  ((1 - Math.log(Math.tan(lat * rad) + 1 / Math.cos(lat * rad)) / Math.PI) / 2) * 2 ** zoom;

export function tilesFor(extent, zoom) {
  const box = bboxOf(extent, 200);
  const tiles = [];
  for (let x = Math.floor(tileX(box.west, zoom)); x <= Math.floor(tileX(box.east, zoom)); x++) {
    for (let y = Math.floor(tileY(box.north, zoom)); y <= Math.floor(tileY(box.south, zoom)); y++) {
      tiles.push({ zoom, x, y });
    }
  }
  return tiles;
}
