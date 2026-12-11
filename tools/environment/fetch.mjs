// Step 1 of the environment bake: download the pinned source data into .artifacts/environment-raw/.
//
//   NODE_USE_ENV_PROXY=1 node tools/environment/fetch.mjs      (add --force to refetch)
//
// Sources (credited in docs/CREDITS-environment.md):
//   - OpenStreetMap via the Overpass API, as at OSM_DATE (ODbL 1.0).
//   - AWS Terrain Tiles, terrarium encoding (Mapzen/Tilezen "joerd" open elevation mosaic).
// The game never fetches these at runtime; bake.mjs turns them into public/environment/*.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { bboxOf, DEM_URL, FAR, FAR_ZOOM, NEAR, NEAR_ZOOM, OSM_DATE, OVERPASS_URL, RAW_DIR, tilesFor } from "./config.mjs";

const force = process.argv.includes("--force");
const headers = { "User-Agent": "environment-bake/1.0" };

/**
 * The Overpass queries, split by theme so each stays inside the public server's memory limit.
 * Geometry is clipped to the bounding box, which keeps the harbour-wide relations small.
 */
export function overpassQueries() {
  const b = bboxOf(NEAR, 100);
  const box = `(${b.south.toFixed(5)},${b.west.toFixed(5)},${b.north.toFixed(5)},${b.east.toFixed(5)})`;
  // OSM_DATE=live asks for current data, for Overpass instances without history ("attic") files.
  // The snapshot actually served is recorded in each response and copied into the manifest.
  const pin = OSM_DATE === "live" ? "" : `[date:"${OSM_DATE}"]`;
  const wrap = (lines) =>
    `[out:json][timeout:170][maxsize:1073741824]${pin};\n(\n` +
    lines.map((line) => `  ${line}${box};`).join("\n") +
    `\n);\nout body geom${box};`;
  return {
    shore: wrap([
      'way["natural"="coastline"]',
      'way["natural"~"^(water|beach|bare_rock|cliff|wetland|sand|shingle)$"]',
      'nwr["man_made"~"^(pier|breakwater|groyne|quay)$"]',
      'way["leisure"~"^(marina|slipway)$"]',
      'way["waterway"]',
      'way["barrier"~"^(retaining_wall|wall)$"]',
      'node["seamark:type"]',
      'way["seamark:type"]',
      'node["mooring"]',
      'nwr["amenity"="ferry_terminal"]',
    ]),
    // The tidal rivers are mapped as water multipolygons here, not as coastline.
    water: wrap([
      'relation["natural"~"^(water|bay|coastline)$"]',
      'relation["waterway"="riverbank"]',
      'relation["place"~"^(island|islet)$"]',
      'way["place"~"^(island|islet)$"]',
    ]),
    cover: wrap([
      'way["natural"~"^(wood|scrub)$"]',
      'relation["natural"~"^(wood|scrub)$"]',
      'way["landuse"~"^(forest|grass|recreation_ground|cemetery|industrial|commercial|retail)$"]',
      'way["leisure"~"^(park|garden|nature_reserve|pitch|golf_course|playground|swimming_pool)$"]',
      'relation["leisure"~"^(park|nature_reserve)$"]',
      'node["natural"="tree"]',
    ]),
    buildings: wrap(['way["building"]']),
    roads: wrap(['way["highway"]', 'way["railway"]']),
  };
}

async function download(url, file, init) {
  const target = new URL(file, RAW_DIR);
  if (existsSync(target) && !force) {
    console.log("cached   " + file);
    return;
  }
  let problem = "";
  for (let attempt = 1; attempt <= 7; attempt++) {
    const response = await fetch(url, { ...init, headers: { ...headers, ...init?.headers } });
    if (response.ok) {
      const body = Buffer.from(await response.arrayBuffer());
      // Overpass reports a failed query inside a 200 response.
      const tail = body.toString("latin1", Math.max(0, body.length - 300));
      if (file.endsWith(".json") && /"remark":\s*"runtime error/.test(tail)) {
        problem = tail.trim();
        // Only a busy or out-of-memory server is worth another try.
        if (!/out of memory|timed out|load/i.test(problem)) throw new Error(`could not fetch ${file}: ${problem}`);
      } else {
        writeFileSync(target, body);
        console.log(`fetched  ${file} (${body.length} bytes)`);
        return;
      }
    } else {
      problem = `${response.status} ${response.statusText}`;
    }
    console.log(`attempt ${attempt} for ${file}: ${problem}`);
    if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 7500 * 2 ** attempt)); // exponential backoff, as the server asks
  }
  throw new Error(`could not fetch ${file}: ${problem}`);
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  mkdirSync(RAW_DIR, { recursive: true });
  for (const [name, query] of Object.entries(overpassQueries())) {
    const file = `osm-${name}.json`;
    const cached = existsSync(new URL(file, RAW_DIR)) && !force;
    await download(OVERPASS_URL, file, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "data=" + encodeURIComponent(query),
    });
    // Where each extract came from; bake.mjs copies this into the manifest.
    if (!cached) {
      writeFileSync(new URL(`osm-${name}.meta.json`, RAW_DIR), JSON.stringify({ endpoint: OVERPASS_URL, snapshot: OSM_DATE, query }, null, 2));
    }
  }
  for (const { zoom, x, y } of [...tilesFor(NEAR, NEAR_ZOOM), ...tilesFor(FAR, FAR_ZOOM)]) {
    await download(`${DEM_URL}/${zoom}/${x}/${y}.png`, `dem-${zoom}-${x}-${y}.png`);
  }
}
