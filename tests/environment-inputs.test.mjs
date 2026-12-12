// The environment bake's pinned inputs (tools/environment/inputs/): the archived OpenStreetMap
// extracts must be the ones the shipped river was baked from, and the bake must refuse anything else.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAR, FAR_ZOOM, NEAR, NEAR_ZOOM, tilesFor } from "../tools/environment/config.mjs";
import { checkSum, formatSums, OSM_EXTRACTS, osmInput, osmMeta, parseSums, sha256 } from "../tools/environment/inputs.mjs";

const inputs = "tools/environment/inputs/";
const sums = parseSums(readFileSync(inputs + "SHA256SUMS", "utf8"));
const manifest = JSON.parse(readFileSync("public/environment/lane-cove.json", "utf8"));

describe("archived bake inputs", () => {
  it("holds every Overpass extract and its record of origin, each matching its checksum", () => {
    const expected = OSM_EXTRACTS.flatMap((name) => [`osm-${name}.json.gz`, `osm-${name}.meta.json`]).sort();
    expect([...sums.keys()].sort()).toEqual(expected);
    for (const [name, sum] of sums) expect(sha256(readFileSync(inputs + name)), name).toBe(sum);
    // Nothing unpinned sits beside them.
    expect(readdirSync(inputs).sort()).toEqual([...expected, "DEM-SHA256SUMS", "SHA256SUMS"].sort());
  });

  it("stays under the 5 MB allowed for inputs kept in the repository", () => {
    const total = readdirSync(inputs).reduce((bytes, name) => bytes + statSync(inputs + name).size, 0);
    expect(total).toBeLessThan(5 * 1024 * 1024);
  });

  it("is the snapshot the shipped manifest says it was baked from", () => {
    for (const name of OSM_EXTRACTS) {
      const shipped = manifest.sources.osm.extracts[name];
      const meta = osmMeta(name);
      expect(osmInput(name).osm3s.timestamp_osm_base, name).toBe(shipped.osmBase);
      expect(meta.endpoint, name).toBe(shipped.endpoint);
      expect(meta.snapshot, name).toBe(shipped.requested);
    }
  });

  it("pins every elevation tile the bake reads", () => {
    const pinned = parseSums(readFileSync(inputs + "DEM-SHA256SUMS", "utf8"));
    const tiles = [...tilesFor(NEAR, NEAR_ZOOM), ...tilesFor(FAR, FAR_ZOOM)].map(({ zoom, x, y }) => `dem-${zoom}-${x}-${y}.png`);
    expect([...pinned.keys()].sort()).toEqual(tiles.sort());
  });
});

describe("input checksums", () => {
  const bytes = Buffer.from("the exact response");
  const pins = new Map([["osm-shore.json.gz", sha256(bytes)]]);

  it("passes the pinned bytes through", () => {
    expect(checkSum("osm-shore.json.gz", bytes, pins)).toBe(bytes);
  });

  it("refuses an input that differs from its pin", () => {
    expect(() => checkSum("osm-shore.json.gz", Buffer.from("the exact response."), pins)).toThrow(/osm-shore\.json\.gz is not the pinned input: SHA-256 [0-9a-f]{64}, expected [0-9a-f]{64}/);
  });

  it("refuses an input that has no pin", () => {
    expect(() => checkSum("osm-extra.json.gz", bytes, pins)).toThrow(/osm-extra\.json\.gz has no pinned SHA-256 checksum/);
  });

  it("reads and writes the shasum file format", () => {
    const text = formatSums(new Map([["b.png", "b".repeat(64)], ["a.json.gz", "a".repeat(64)]]));
    expect(text).toBe(`${"a".repeat(64)}  a.json.gz\n${"b".repeat(64)}  b.png\n`);
    expect([...parseSums(text)]).toEqual([["a.json.gz", "a".repeat(64)], ["b.png", "b".repeat(64)]]);
    expect(() => parseSums("not a checksum line\n")).toThrow(/not a SHA-256 checksum line/);
  });
});
