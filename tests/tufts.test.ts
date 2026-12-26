// Clumps of grass stand on dry ground near the river, and there are never too many of them to draw.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEnvironment } from "../src/render/environment/data";
import { MeshBuilder } from "../src/render/environment/build";
import { addMirroredJetties } from "../src/render/environment/jetties";
import { waterside } from "../src/render/environment/trees";
import { tuftPlaces } from "../src/render/environment/tufts";

const folder = new URL("../public/environment/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("lane-cove.json", folder), "utf8"));
const packed = readFileSync(new URL("lane-cove.bin", folder));
const data = parseEnvironment(manifest, packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer);

describe("grass on the banks", () => {
  const places = tuftPlaces(data, waterside(data));

  it("is there, and costs little", () => {
    expect(places.length).toBeGreaterThan(600);
    expect(places.length).toBeLessThan(7000);
  });

  it("stands on dry ground", () => {
    for (const { x, z, y } of places) {
      expect(y).toBeGreaterThan(1);
      expect(y).toBeCloseTo(data.ground(x, z));
    }
  });
});

it("mirrors the near jetties for next to nothing", () => {
  const builder = new MeshBuilder();
  addMirroredJetties(builder, data);
  // They are drawn every other frame, which has little time to spare.
  expect(builder.triangles).toBeGreaterThan(100);
  expect(builder.triangles).toBeLessThan(6000);
});
