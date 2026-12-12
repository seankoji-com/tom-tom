// The pinned inputs of the environment bake, and the checks that hold the bake to them.
//
// OpenStreetMap changes every minute and four of the five extracts were taken from live data, so
// the exact Overpass responses are archived in tools/environment/inputs/ (gzip) with SHA-256
// checksums in inputs/SHA256SUMS. The elevation tiles are a fixed public mosaic: they are
// downloaded by fetch.mjs and pinned by checksum in inputs/DEM-SHA256SUMS.
//
//   cd tools/environment/inputs && shasum -a 256 -c SHA256SUMS
//   cd .artifacts/environment-raw && shasum -a 256 -c ../../tools/environment/inputs/DEM-SHA256SUMS
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { RAW_DIR } from "./config.mjs";

export const INPUT_DIR = new URL("./inputs/", import.meta.url);
export const OSM_EXTRACTS = ["shore", "water", "cover", "buildings", "roads"];
const OSM_SUMS = "SHA256SUMS";
const DEM_SUMS = "DEM-SHA256SUMS";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Parses `shasum -a 256` output: one "<hex>  <file name>" per line. */
export function parseSums(text) {
  const sums = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!match) throw new Error("not a SHA-256 checksum line: " + line);
    sums.set(match[2], match[1]);
  }
  return sums;
}

export const formatSums = (sums) => [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, sum]) => `${sum}  ${name}\n`).join("");

/** Returns `bytes` if they are the pinned content of `name`; throws otherwise. */
export function checkSum(name, bytes, sums) {
  const expected = sums.get(name);
  if (!expected) throw new Error(`${name} has no pinned SHA-256 checksum, so the bake will not use it`);
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(`${name} is not the pinned input: SHA-256 ${actual}, expected ${expected}`);
  }
  return bytes;
}

function pinned(sumsFile, directory, name, hint) {
  const sums = parseSums(readFileSync(new URL(sumsFile, INPUT_DIR), "utf8"));
  const file = new URL(name, directory);
  if (!existsSync(file)) throw new Error(`${name} is missing. ${hint}`);
  return checkSum(name, readFileSync(file), sums);
}

/** One archived Overpass extract, checked against its checksum and parsed. */
export function osmInput(name) {
  const file = `osm-${name}.json.gz`;
  return JSON.parse(gunzipSync(pinned(OSM_SUMS, INPUT_DIR, file, "It should be in tools/environment/inputs/.")).toString("utf8"));
}

/** Where an extract came from: the Overpass instance, the snapshot asked for and the query. */
export function osmMeta(name) {
  const file = `osm-${name}.meta.json`;
  return JSON.parse(pinned(OSM_SUMS, INPUT_DIR, file, "It should be in tools/environment/inputs/.").toString("utf8"));
}

/** One downloaded elevation tile, checked against its checksum. */
export const demTile = (file) => pinned(DEM_SUMS, RAW_DIR, file, "Run node tools/environment/fetch.mjs to download it.");

/**
 * Makes the downloads in .artifacts/environment-raw/ the pinned inputs: archives the Overpass
 * extracts found there and records the checksum of every extract and elevation tile. Only for a
 * deliberate new snapshot; the baked assets change with it.
 */
export function repin(demFiles) {
  const osm = new Map();
  for (const name of OSM_EXTRACTS) {
    const pair = [[`osm-${name}.json`, `osm-${name}.json.gz`], [`osm-${name}.meta.json`, `osm-${name}.meta.json`]];
    // An extract and its provenance must come from the same fetch: both fresh, or both archived.
    const fresh = pair.map(([raw]) => existsSync(new URL(raw, RAW_DIR)));
    if (fresh[0] !== fresh[1]) {
      throw new Error(`osm-${name}: found ${fresh[0] ? "the extract" : "the metadata"} in ${RAW_DIR.pathname} ` +
        `without its ${fresh[0] ? "metadata" : "extract"}. Fetch both again or remove both before repinning.`);
    }
    for (const [raw, archived] of pair) {
      const source = new URL(raw, RAW_DIR);
      // Extracts that were not fetched again keep their archived copy.
      const bytes = fresh[0]
        ? (archived.endsWith(".gz") ? gzipSync(readFileSync(source), { level: 9 }) : readFileSync(source))
        : readFileSync(new URL(archived, INPUT_DIR));
      writeFileSync(new URL(archived, INPUT_DIR), bytes);
      osm.set(archived, sha256(bytes));
    }
  }
  writeFileSync(new URL(OSM_SUMS, INPUT_DIR), formatSums(osm));
  const dem = new Map(demFiles.map((file) => [file, sha256(readFileSync(new URL(file, RAW_DIR)))]));
  writeFileSync(new URL(DEM_SUMS, INPUT_DIR), formatSums(dem));
  return { osm, dem };
}
