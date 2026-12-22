// Checks on the baked Lane Cove River assets and the sun model: the course must sit in clear
// water off the club with the sim's axes left true to the compass, and the assets must stay small.
import { readFileSync, statSync } from "node:fs";
import { InstancedMesh, KeepStencilOp, NotEqualStencilFunc, PerspectiveCamera, Texture, type BufferGeometry, type Mesh, type MeshBasicMaterial } from "three";
import { createTrees } from "../src/render/environment/trees";
import { createHouses } from "../src/render/environment/houses";
import { createYachts } from "../src/render/environment/yachts";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment, parseEnvironment, validateEnvironment, type Manifest } from "../src/render/environment/data";
import { lightingFor, parseTime, sunPosition } from "../src/render/environment/sun";
import { rowingPose } from "../src/render/traffic";
import { createTerrain } from "../src/render/environment/terrain";
import { COCKPIT_STENCIL } from "../src/render/frame";
import { featherShoreMask, OPEN_WATER, SHORE_BORDER, shoreBorderWeight, type ShoreMask } from "../src/render/water/shore";
import {
  coursePoint, finishLine, finishPin, lineCentre, makeBoat, markPoint, nearMark, RACE_MARKS, RIVER_COURSE, SAIL_ON_DISTANCE, sailOn,
  SPRINT, startLine, steadyWind, type Course,
} from "../src/sim/boat";
import { TICK } from "../src/sim/race";

const manifestPath = "public/environment/lane-cove.json";
const binPath = "public/environment/lane-cove.bin";
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
const file = readFileSync(binPath);
const data = parseEnvironment(manifest, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

describe("baked river", () => {
  it("keeps curved yachts instanced with outward normals on both sides of the hull", () => {
    const fleet = createYachts(data, "high", true);
    expect(fleet.group.children).toHaveLength(4);
    for (const name of ["yachts-sloops", "yachts-cruisers"]) {
      const boat = fleet.group.getObjectByName(name);
      if (!(boat instanceof InstancedMesh)) throw Error(name);
      const { position, normal, tint } = boat.geometry.attributes;
      const sides = new Set<number>();
      for (let i = 0; i < position.count; i++) {
        // Only the painted topsides, excluding the fenders hanging alongside.
        if (!tint.getX(i) || Math.abs(position.getZ(i)) > .1 || position.getY(i) < .02 || position.getY(i) > .08) continue;
        const side = Math.sign(position.getX(i));
        expect(side * normal.getX(i)).toBeGreaterThan(.8);
        sides.add(side);
      }
      expect(sides.size).toBe(2);
    }
    // Distance LOD and frustum culling hide off-screen yachts and simplify distant ones.
    const cam = new PerspectiveCamera(55, 16 / 9, 0.5, 2500);
    cam.position.set(0, 5, 0);
    cam.lookAt(0, 0, -500);
    cam.updateMatrixWorld();
    fleet.update(1, 30, cam);
    const sloopsNear = fleet.group.getObjectByName("yachts-sloops") as InstancedMesh;
    const sloopsFar = fleet.group.getObjectByName("yachts-sloops-far") as InstancedMesh;
    expect(sloopsNear.count + sloopsFar.count).toBeLessThan(data.manifest.yachts.filter((y) => !y.motor).length);
    expect(sloopsFar.count).toBeGreaterThan(0);
  });

  it("keeps the same houses and roof positions when the facade texture fails", () => {
    const light = lightingFor("afternoon");
    const textured = createHouses(data, "low", light, true, new Texture());
    const fallback = createHouses(data, "low", light, true);
    expect(textured.userData.houses).toBeGreaterThan(0);
    expect(fallback.userData.houses).toBe(textured.userData.houses);
    for (const name of ["house-walls", "house-roofs"]) {
      const original = textured.getObjectByName(name);
      const replacement = fallback.getObjectByName(name);
      if (!(original instanceof InstancedMesh && replacement instanceof InstancedMesh)) throw Error(name);
      expect(replacement.instanceMatrix.array).toEqual(original.instanceMatrix.array);
    }
  });

  it("retains the mapped trees if either river study texture is unavailable", () => {
    const original = createTrees(data, "low");
    for (const [broad, narrow] of [[true, false], [false, true], [true, true], [false, false]]) {
      const trees = createTrees(data, "low", true, broad ? new Texture() : undefined, narrow ? new Texture() : undefined);
      expect(trees.userData.trees).toBe(original.userData.trees);
      expect(!!trees.getObjectByName("trees-atlas-0")).toBe(broad);
      expect(!!trees.getObjectByName("trees-atlas-5")).toBe(narrow);
      expect(!!trees.getObjectByName("trees-near-gum")).toBe(!broad);
      expect(!!trees.getObjectByName("trees-near-spire")).toBe(!narrow);
    }
  });

  it("keeps the rowing circuit on water and clear of the marks", () => {
    const marks = [...RACE_MARKS, ...RIVER_COURSE.marks].map(markPoint);
    for (let t = 0; t < 158; t++) {
      const { x, z } = rowingPose(t, 1);
      for (const mark of marks) expect(Math.hypot(x - mark.x, z - mark.z)).toBeGreaterThan(25);
      for (const dx of [-7, 0, 7]) for (const dz of [-7, 0, 7]) expect(data.ground(x + dx, z + dz)).toBeLessThan(0);
    }
  });

  it("keeps the whole river course, and 80 m around it, on open water", () => {
    // Every leg, start to finish, sampled every 5 m.
    const turns = [lineCentre(), ...RACE_MARKS.map(markPoint), markPoint(RACE_MARKS[0]), lineCentre()];
    const legs = turns.slice(1).flatMap((to, i) => {
      const from = turns[i];
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 5);
      return Array.from({ length: steps + 1 }, (_, k) => ({
        x: from.x + ((to.x - from.x) * k) / steps, z: from.z + ((to.z - from.z) * k) / steps,
      }));
    });
    const course = [
      coursePoint(0, 0),
      coursePoint(startLine.along, -startLine.halfWidth),
      coursePoint(startLine.along, startLine.halfWidth),
      // The sprint's own finish buoy.
      finishPin(SPRINT)!,
      // Every orange mark, and the water each is rounded in.
      ...RACE_MARKS.flatMap((mark) => [markPoint(mark), nearMark(mark, 5, 4), nearMark(mark, -12, -3.6)]),
      ...legs,
    ];
    for (const point of course) {
      for (let radius = 0; radius <= 80; radius += 10) {
        for (let bearing = 0; bearing < 360; bearing += 15) {
          const x = point.x + radius * Math.sin((bearing * Math.PI) / 180);
          const z = point.z + radius * Math.cos((bearing * Math.PI) / 180);
          expect(data.ground(x, z), `ground ${radius} m from the course at ${bearing}°`).toBeLessThan(0);
        }
      }
    }
  });

  it.each([["club", RACE_MARKS], ["full river", RIVER_COURSE], ["sprint", SPRINT]] as const)(
    "leaves open water for the %s course's boats to sail on after they finish", (_, course) => {
      const raced: Course = Array.isArray(course) ? { marks: course, laps: 1 } : course as Course;
      const line = finishLine(raced);
      // Her heading as she crosses, up to 45° either side of the line's, then straightening onto it.
      for (const off of [-45, 0, 45]) {
        const boat = { ...makeBoat(null, raced), ...line.centre, heading: line.heading + off, speed: 2.5, finished: true };
        for (let t = 0; t < 400; t += TICK) {
          sailOn(boat, TICK);
          if (Math.round(t / TICK) % 60) continue;
          for (let bearing = 0; bearing < 360; bearing += 30) {
            const x = boat.x + 30 * Math.sin((bearing * Math.PI) / 180), z = boat.z + 30 * Math.cos((bearing * Math.PI) / 180);
            expect(data.ground(x, z), `ground 30 m from (${boat.x.toFixed(0)}, ${boat.z.toFixed(0)})`).toBeLessThan(0);
          }
        }
        expect(Math.hypot(boat.x - line.centre.x, boat.z - line.centre.z)).toBeGreaterThan(SAIL_ON_DISTANCE - 5);
      }
    });

  it("keeps the full river course, its long straights included, and 80 m around it on open water", () => {
    const turns = [lineCentre(), ...RIVER_COURSE.marks.map(markPoint), markPoint(RIVER_COURSE.marks[0]), lineCentre()];
    const legs = turns.slice(1).flatMap((to, i) => {
      const from = turns[i];
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 5);
      return Array.from({ length: steps + 1 }, (_, k) => ({
        x: from.x + ((to.x - from.x) * k) / steps, z: from.z + ((to.z - from.z) * k) / steps,
      }));
    });
    const course = [...RIVER_COURSE.marks.flatMap((mark) => [markPoint(mark), nearMark(mark, 5, 4), nearMark(mark, -12, -3.6)]), ...legs];
    for (const point of course) {
      for (let radius = 0; radius <= 80; radius += 10) {
        for (let bearing = 0; bearing < 360; bearing += 15) {
          const x = point.x + radius * Math.sin((bearing * Math.PI) / 180);
          const z = point.z + radius * Math.cos((bearing * Math.PI) / 180);
          expect(data.ground(x, z), `ground ${radius} m from (${point.x.toFixed(0)}, ${point.z.toFixed(0)}) at ${bearing}°`).toBeLessThan(0);
        }
      }
    }
    // The straights up the river and back pass between the moorings, well clear of every moored boat.
    for (const yacht of manifest.yachts) {
      for (const point of course) expect(Math.hypot(yacht.x - point.x, yacht.z - point.z)).toBeGreaterThan(50);
    }
  });

  it("puts the club on the Longueville bank just off the start", () => {
    const { club, wharf } = manifest;
    // North-north-west of the start, within a couple of hundred metres, and on land.
    expect(Math.hypot(club.x, club.z)).toBeLessThan(200);
    expect(club.z).toBeGreaterThan(100);
    expect(club.x).toBeLessThan(0);
    expect(data.ground(club.x - 6, club.z + 8)).toBeGreaterThan(0);
    expect(wharf.outline.length).toBeGreaterThanOrEqual(8);
    // The origin is the pinned place, not a fitted one: the course keeps its 085° compass heading.
    expect(manifest.origin.lat).toBeCloseTo(-33.83725, 5);
    expect(manifest.origin.lon).toBeCloseTo(151.1699, 5);
  });

  it("was baked for the sim's breeze", () => {
    expect(manifest.windFrom).toBe(steadyWind.from);
    // Shelter is strongest tucked under the windward (north-east) bank and absent mid-river.
    const mask = manifest.sections.shoreMask;
    const shelterAt = (x: number, z: number) => {
      const i = Math.floor((x - mask.west) / mask.cell);
      const j = Math.floor((z - mask.south) / mask.cell);
      return data.shoreMask[(j * mask.width + i) * 2 + 1] / 255;
    };
    expect(shelterAt(0, 0)).toBeLessThan(0.05);
    let sheltered = 0;
    for (let z = 0; z < 200; z += 4) if (data.ground(-20, z) < 0 && shelterAt(-20, z) > 0.5) sheltered++;
    expect(sheltered).toBeGreaterThan(2);
  });

  it("has banks, trees, houses and moorings, with moorings clear of the course", () => {
    expect(manifest.sections.trees.count).toBeGreaterThan(5000);
    expect(manifest.sections.buildings.count).toBeGreaterThan(500);
    expect(manifest.sections.shoreline.points).toBeGreaterThan(500);
    expect(manifest.piers.length).toBeGreaterThan(50);
    expect(manifest.yachts.length).toBeGreaterThan(50);
    for (const yacht of manifest.yachts) {
      expect(Math.hypot(yacht.x - 18, yacht.z - 2)).toBeGreaterThan(140);
      expect(data.ground(yacht.x, yacht.z)).toBeLessThan(0);
    }
    // Hills on both banks.
    expect(data.ground(-250, 450)).toBeGreaterThan(15);
    expect(data.ground(-200, -450)).toBeGreaterThan(15);
  });

  it("stays well inside the 8 MB asset budget", () => {
    expect(statSync(manifestPath).size + statSync(binPath).size).toBeLessThan(2 * 1024 * 1024);
  });
});

describe("credits in the shipped files", () => {
  it("names the licence, its URI and the credits page in the manifest", () => {
    const sources = (manifest as unknown as { sources: Record<string, Record<string, string>> }).sources;
    expect(sources.osm.licence).toBe("ODbL 1.0");
    expect(sources.osm.licenceUrl).toBe("https://opendatacommons.org/licenses/odbl/1-0/");
    expect(sources.osm.attribution).toBe("© OpenStreetMap contributors");
    expect(sources.osm.attributionUrl).toBe("https://www.openstreetmap.org/copyright");
    expect(sources.elevation.attribution).toContain("Geoscience Australia");
    expect(sources.elevation.attributionUrl).toMatch(/^https:\/\//);
    expect(sources.credits).toBe("credits.html");
  });

  it("ships a credits page with every source and licence", () => {
    const page = readFileSync("public/credits.html", "utf8");
    for (const text of [
      "https://www.openstreetmap.org/copyright",
      "https://opendatacommons.org/licenses/odbl/1-0/",
      "© OpenStreetMap contributors",
      "Mapzen",
      "© Commonwealth of Australia (Geoscience Australia) 2017",
      "U.S. National Oceanic and Atmospheric Administration",
      "U.S. Geological Survey",
      "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
      "MakeHuman",
      "https://creativecommons.org/publicdomain/zero/1.0/",
      "lane-cove-river-view.jpg",
    ]) expect(page, text).toContain(text);
    // Self-contained: no script, stylesheet or image is loaded from anywhere.
    expect(page).not.toMatch(/<script|<link|<img|@import|url\(/);
  });
});

describe("baked data that does not fit its manifest", () => {
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  /** The shipped manifest with one thing changed. */
  const changed = (change: (copy: Manifest) => void) => {
    const copy = structuredClone(manifest);
    change(copy);
    return copy;
  };
  const rejects = (bad: unknown, data: ArrayBuffer, problem: RegExp) => {
    expect(() => parseEnvironment(bad as Manifest, data)).toThrow(problem);
  };

  it("accepts the shipped files", () => {
    expect(() => validateEnvironment(manifest, buffer)).not.toThrow();
  });

  it("rejects a manifest version it does not know", () => {
    rejects(changed((m) => { m.version = 99; }), buffer, /manifest version 99 is not supported/);
    rejects(changed((m) => { delete (m as Partial<Manifest>).version; }), buffer, /manifest version undefined is not supported/);
  });

  it("rejects something that is not a manifest", () => {
    rejects(null, buffer, /manifest is not an object/);
    rejects([], buffer, /manifest is not an object/);
    rejects({ version: 1 }, buffer, /has no sections/);
  });

  it("rejects a missing section", () => {
    rejects(changed((m) => { delete (m.sections as Partial<Manifest["sections"]>).trees; }), buffer, /section trees is missing/);
  });

  it("rejects a section offset or size that is not a whole number of bytes", () => {
    rejects(changed((m) => { m.sections.trees.offset = -8; }), buffer, /section trees has no valid offset and size/);
    rejects(changed((m) => { m.sections.nearCover.bytes = 1.5; }), buffer, /section nearCover has no valid offset and size/);
  });

  it("rejects a data file that stops short of a section", () => {
    rejects(manifest, buffer.slice(0, 1000), /section nearHeights needs bytes 0 to \d+, but the data file has 1000/);
    rejects(manifest, buffer.slice(0, buffer.byteLength - 1), /section shoreline needs bytes/);
    rejects(changed((m) => { m.sections.buildings.offset = buffer.byteLength; }), buffer, /section buildings needs bytes/);
  });

  it("rejects a two-byte payload for the shore texture", () => {
    const { width, height } = manifest.sections.shoreMask;
    rejects(changed((m) => { m.sections.shoreMask.bytes = 2; }), buffer,
      new RegExp(`section shoreMask holds 2 bytes, but a ${width} by ${height} two-channel texture needs ${width * height * 2}`));
  });

  it("rejects a shore texture with no size or placement", () => {
    rejects(changed((m) => { m.sections.shoreMask.width = 0; }), buffer, /shoreMask has no valid texture size/);
    rejects(changed((m) => { m.sections.shoreMask.cell = 0; }), buffer, /shoreMask has no valid placement/);
  });

  it("rejects a height grid whose size, scale or extent does not match", () => {
    rejects(changed((m) => { m.sections.nearHeights.nx += 1; }), buffer, /section nearHeights has a \d+ by \d+ grid that does not span its extent/);
    rejects(changed((m) => { m.sections.farHeights.bytes -= 2; }), buffer, /section farHeights holds \d+ bytes, but a \d+ by \d+ height grid needs \d+/);
    rejects(changed((m) => { m.sections.nearHeights.nz = 1; }), buffer, /section nearHeights has no valid grid size/);
    rejects(changed((m) => { m.sections.farHeights.step = 0; }), buffer, /section farHeights has no valid cell size or height scale/);
    rejects(changed((m) => { m.sections.farHeights.west = Number.NaN; }), buffer, /section farHeights has no valid extent/);
  });

  it("rejects land cover that does not cover the near grid", () => {
    rejects(changed((m) => { m.sections.nearCover.bytes -= 1; }), buffer, /section nearCover holds \d+ bytes, but one byte per near-grid vertex needs \d+/);
  });

  it("rejects tree and building counts that do not match their sections", () => {
    rejects(changed((m) => { m.sections.trees.count += 1; }), buffer, /section trees holds \d+ bytes, but \d+ records needs \d+/);
    rejects(changed((m) => { m.sections.buildings.count -= 1; }), buffer, /section buildings holds \d+ bytes, but \d+ records needs \d+/);
    rejects(changed((m) => { m.sections.trees.count = -1; }), buffer, /section trees has no valid record count/);
  });

  it("rejects a record layout this build does not read", () => {
    rejects(changed((m) => { m.sections.trees.stride = 12; }), buffer, /section trees has 12-byte records, but this build reads 8-byte records/);
    rejects(changed((m) => { m.sections.buildings.stride = 16; }), buffer, /section buildings has 16-byte records, but this build reads 14-byte records/);
  });

  it("rejects shoreline counts that do not match the section or its chains", () => {
    rejects(changed((m) => { m.sections.shoreline.points += 1; }), buffer, /section shoreline holds \d+ bytes, but \d+ chains of \d+ points needs \d+/);
    // Same total size, but the last chain now claims one point more than it has.
    const { offset, chains } = manifest.sections.shoreline;
    const corrupt = buffer.slice(0);
    const view = new DataView(corrupt, offset);
    let last = 0;
    for (let chain = 0; chain + 1 < chains; chain++) last += 4 + view.getUint16(last, true) * 8;
    view.setUint16(last, view.getUint16(last, true) + 1, true);
    rejects(manifest, corrupt, /shoreline chains hold \d+ points in \d+ bytes, but the manifest says/);
    // The first chain claims more points than the whole section holds, so a later chain has nowhere to start.
    view.setUint16(0, 65535, true);
    rejects(manifest, corrupt, /shoreline chain 1 starts past the end of its section/);
  });

  it("rejects sections that overlap", () => {
    rejects(changed((m) => { m.sections.nearCover.offset = m.sections.nearHeights.offset; }), buffer, /sections nearHeights and nearCover overlap|sections nearCover and nearHeights overlap/);
  });

  it("rejects a manifest without its pier, pile, yacht, club or wharf lists", () => {
    rejects(changed((m) => { delete (m as Partial<Manifest>).piers; }), buffer, /manifest has no piers list/);
    rejects(changed((m) => { delete (m as Partial<Manifest>).yachts; }), buffer, /manifest has no yachts list/);
    rejects(changed((m) => { delete (m as Partial<Manifest>).club; }), buffer, /manifest has no club.outline list/);
    rejects(changed((m) => { (m.wharf as { outline: unknown }).outline = "none"; }), buffer, /manifest has no wharf.outline list/);
  });

  it("reads heights as little-endian from any byte offset", () => {
    // The smallest files that fit together: 2 by 2 grids, a 1 by 1 shore texture and nothing else.
    // The near heights start at an odd offset, where a Uint16Array view could not be made.
    const grid = { west: 0, east: 10, south: 0, north: 10, cell: 10, nx: 2, nz: 2, offsetMetres: 20, step: 0.02 };
    const tiny = changed((m) => {
      m.sections = {
        nearHeights: { ...grid, offset: 1, bytes: 8 },
        nearCover: { offset: 9, bytes: 4 },
        farHeights: { ...grid, offset: 13, bytes: 8 },
        shoreMask: { offset: 21, bytes: 2, west: 0, south: 0, cell: 4, width: 1, height: 1, distanceRange: 48 },
        trees: { offset: 23, bytes: 0, count: 0, stride: 8 },
        buildings: { offset: 23, bytes: 0, count: 0, stride: 14 },
        shoreline: { offset: 23, bytes: 0, chains: 0, points: 0 },
      };
    });
    const bytes = new Uint8Array(23);
    bytes.set([0x34, 0x12, 0xe8, 0x03], 1); // 0x1234 then 1000, low byte first
    const parsed = parseEnvironment(tiny, bytes.buffer);
    expect(parsed.near.vertex(0, 0)).toBeCloseTo(0x1234 * 0.02 - 20, 9);
    expect(parsed.near.vertex(1, 0)).toBeCloseTo(1000 * 0.02 - 20, 9);
    expect(parsed.far.vertex(0, 0)).toBe(-20);
  });

  it("makes the loader reject, so the game carries on without scenery", async () => {
    const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => buffer });
    vi.stubGlobal("fetch", async (url: string) => respond(url.endsWith(".json") ? changed((m) => { m.version = 99; }) : null));
    await expect(loadEnvironment()).rejects.toThrow(/environment data: manifest version 99 is not supported/);
    vi.stubGlobal("fetch", async (url: string) => respond(url.endsWith(".json") ? manifest : null));
    await expect(loadEnvironment()).resolves.toMatchObject({ manifest: { version: 1 } });
    vi.unstubAllGlobals();
  });
});

describe("shore mask border", () => {
  const section = manifest.sections.shoreMask;
  const mask: ShoreMask = {
    data: data.shoreMask, width: section.width, height: section.height, west: section.west, south: section.south,
    cell: section.cell, distanceRange: section.distanceRange,
  };
  const feathered = featherShoreMask(mask);
  const texel = (bytes: Uint8Array, i: number, j: number) => [bytes[(j * mask.width + i) * 2], bytes[(j * mask.width + i) * 2 + 1]];
  /** What the water shader reads at a sim position: bilinear, clamped to the texture's edge. Returns [metres offshore, shelter]. */
  const sample = (bytes: Uint8Array, x: number, z: number) => {
    const u = Math.min(mask.width - 1, Math.max(0, (x - mask.west) / mask.cell - 0.5));
    const v = Math.min(mask.height - 1, Math.max(0, (z - mask.south) / mask.cell - 0.5));
    const i = Math.min(mask.width - 2, Math.floor(u));
    const j = Math.min(mask.height - 2, Math.floor(v));
    const tx = u - i;
    const tz = v - j;
    const blend = (channel: number) =>
      texel(bytes, i, j)[channel] * (1 - tx) * (1 - tz) + texel(bytes, i + 1, j)[channel] * tx * (1 - tz) +
      texel(bytes, i, j + 1)[channel] * (1 - tx) * tz + texel(bytes, i + 1, j + 1)[channel] * tx * tz;
    return [(blend(0) / 255) * mask.distanceRange, blend(1) / 255];
  };
  const east = mask.west + mask.width * mask.cell;
  const north = mask.south + mask.height * mask.cell;

  it("starts from a baked mask that is sheltered right up to its west edge", () => {
    // The seam the review found: 12 m off the north bank at sim north 358 m, fully in the bank's lee
    // at the very edge of the mask, with open water assumed one step further west.
    const [offshore, shelter] = sample(mask.data, mask.west + 0.1, 358);
    expect(offshore).toBeGreaterThan(8);
    expect(offshore).toBeLessThan(16);
    expect(shelter).toBeGreaterThan(0.95);
  });

  it("weights the mask from nothing at every edge to full strength one border in", () => {
    const { width, height, cell } = mask;
    const last = SHORE_BORDER / cell;
    for (const [i, j] of [[0, 100], [width - 1, 100], [100, 0], [100, height - 1], [0, 0], [width - 1, height - 1]]) {
      expect(shoreBorderWeight(i, j, width, height, cell)).toBe(0);
    }
    for (const [i, j] of [[last, 100], [width - 1 - last, 100], [100, last], [100, height - 1 - last], [128, 128]]) {
      expect(shoreBorderWeight(i, j, width, height, cell)).toBe(1);
    }
    expect(shoreBorderWeight(last / 2, 100, width, height, cell)).toBeCloseTo(0.5, 9);
    // The same on all four sides.
    const inset = 5;
    const sides = [[inset, 100], [width - 1 - inset, 100], [100, inset], [100, height - 1 - inset]].map(([i, j]) => shoreBorderWeight(i, j, width, height, cell));
    expect(new Set(sides).size).toBe(1);
    expect(sides[0]).toBeGreaterThan(0);
    expect(sides[0]).toBeLessThan(1);
  });

  it("is open water along all four edges, so nothing changes where the mask ends", () => {
    for (let k = 0; k < mask.width; k++) {
      for (const [i, j] of [[0, k], [mask.width - 1, k], [k, 0], [k, mask.height - 1]]) {
        expect(texel(feathered, i, j), `texel ${i}, ${j}`).toEqual([...OPEN_WATER]);
      }
    }
    // Just inside and just outside each edge the shader reads the same thing: far offshore, no shelter.
    for (let along = -510; along <= 510; along += 6) {
      for (const [x, z] of [
        [mask.west + 0.05, along], [mask.west - 0.05, along], [east - 0.05, along], [east + 0.05, along],
        [along, mask.south + 0.05], [along, mask.south - 0.05], [along, north - 0.05], [along, north + 0.05],
      ]) {
        const [offshore, shelter] = sample(feathered, x, z);
        expect(offshore, `offshore at ${x}, ${z}`).toBe(mask.distanceRange);
        expect(shelter, `shelter at ${x}, ${z}`).toBe(0);
      }
    }
  });

  it("fades the west-edge shelter in gradually instead of cutting it", () => {
    let before = 0;
    let largestStep = 0;
    for (let x = mask.west - 4; x <= mask.west + SHORE_BORDER + 8; x += 1) {
      const shelter = sample(feathered, x, 358)[1];
      expect(shelter, `shelter at ${x}`).toBeGreaterThanOrEqual(before - 1e-9);
      largestStep = Math.max(largestStep, shelter - before);
      before = shelter;
    }
    // Fully sheltered again once past the border, and never more than 3% of the way per metre.
    expect(before).toBeGreaterThan(0.95);
    expect(largestStep).toBeLessThan(0.03);
  });

  it("leaves the mask alone inside the border, and the baked data untouched", () => {
    const inset = SHORE_BORDER / mask.cell;
    for (let j = inset; j < mask.height - inset; j += 3) {
      for (let i = inset; i < mask.width - inset; i += 3) {
        expect(texel(feathered, i, j)).toEqual(texel(mask.data, i, j));
      }
    }
    expect(feathered).not.toBe(mask.data);
    // The course and the club's bank are well inside it.
    expect(sample(feathered, 0, 0)).toEqual(sample(mask.data, 0, 0));
    expect(sample(feathered, -20, 120)).toEqual(sample(mask.data, -20, 120));
  });
});

describe("far water", () => {
  it("skips pixels marked by a cockpit lid, like the animated water", () => {
    const sheet = createTerrain(data, "low", lightingFor("afternoon")).getObjectByName("far-water") as Mesh<BufferGeometry, MeshBasicMaterial>;
    const { material } = sheet;
    expect(material.stencilWrite).toBe(true);
    expect(material.stencilRef).toBe(COCKPIT_STENCIL);
    expect(material.stencilFunc).toBe(NotEqualStencilFunc);
    // It tests the mark and never changes it.
    expect([material.stencilFail, material.stencilZFail, material.stencilZPass]).toEqual([KeepStencilOp, KeepStencilOp, KeepStencilOp]);
    // Drawn after the boats (order −2) and their lids (order −1), which write the mark.
    expect(sheet.renderOrder).toBe(0);
  });
});

describe("sun over the river in mid-December", () => {
  it("is high in the north at solar noon and sets south of west", () => {
    const noon = sunPosition(12.85);
    expect(noon.elevation).toBeGreaterThan(78);
    expect(noon.elevation).toBeLessThan(80.5);
    const sunset = sunPosition(20.05);
    expect(Math.abs(sunset.elevation)).toBeLessThan(1.5);
    expect(sunset.azimuth).toBeGreaterThan(238);
    expect(sunset.azimuth).toBeLessThan(244);
  });

  it("gives each time of day its own sun", () => {
    const morning = lightingFor("morning");
    const afternoon = lightingFor("afternoon");
    const evening = lightingFor("evening");
    expect(morning.azimuth).toBeGreaterThan(85);
    expect(morning.azimuth).toBeLessThan(105);
    expect(afternoon.azimuth).toBeGreaterThan(270);
    expect(afternoon.elevation).toBeGreaterThan(45);
    expect(evening.elevation).toBeGreaterThan(4);
    expect(evening.elevation).toBeLessThan(14);
    // Three space: +X east, +Y up, −Z north. The evening sun is in the west, a little south.
    expect(evening.direction.x).toBeLessThan(-0.8);
    expect(evening.direction.z).toBeGreaterThan(0);
    expect(evening.direction.length()).toBeCloseTo(1, 6);
  });

  it("defaults to the afternoon", () => {
    expect(parseTime(null)).toBe("afternoon");
    expect(parseTime("noon")).toBe("afternoon");
    expect(parseTime("evening")).toBe("evening");
  });
});
