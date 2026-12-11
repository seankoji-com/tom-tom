// Checks on the baked Lane Cove River assets and the sun model: the course must sit in clear
// water off the club with the sim's axes left true to the compass, and the assets must stay small.
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEnvironment, type Manifest } from "../src/render/environment/data";
import { lightingFor, parseTime, sunPosition } from "../src/render/environment/sun";
import { coursePoint, markAcross, markAlong, startLine, steadyWind } from "../src/sim/boat";

const manifestPath = "public/environment/lane-cove.json";
const binPath = "public/environment/lane-cove.bin";
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
const file = readFileSync(binPath);
const data = parseEnvironment(manifest, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);

describe("baked river", () => {
  it("keeps the whole course, and 100 m around it, on open water", () => {
    const course = [
      coursePoint(0, 0),
      coursePoint(startLine.along, -startLine.halfWidth),
      coursePoint(startLine.along, startLine.halfWidth),
      coursePoint(markAlong, markAcross),
      coursePoint(markAlong + 5, markAcross + 4),
    ];
    for (const point of course) {
      for (let radius = 0; radius <= 100; radius += 10) {
        for (let bearing = 0; bearing < 360; bearing += 15) {
          const x = point.x + radius * Math.sin((bearing * Math.PI) / 180);
          const z = point.z + radius * Math.cos((bearing * Math.PI) / 180);
          expect(data.ground(x, z), `ground ${radius} m from the course at ${bearing}°`).toBeLessThan(0);
        }
      }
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
